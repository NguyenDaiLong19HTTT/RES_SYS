import {randomUUID} from 'node:crypto';
import pool from '../config/db.js';
import DiningTable from './order-table.model.js';

const MAX_QUANTITY = 10000;
const MAX_TOTAL_VND = 9999999999n;

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 100) {
    throw fail(422, 'Vui lòng chọn ít nhất một món.');
  }
  const quantities = new Map();
  for (const item of rawItems) {
    const id = typeof item?.dishId === 'string' ? item.dishId : '';
    const quantity = Number(item?.quantity);
    if (!id || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw fail(422, 'Số lượng món phải là số nguyên từ 1 đến 10.000.');
    }
    quantities.set(id, (quantities.get(id) || 0) + quantity);
  }
  for (const quantity of quantities.values()) {
    if (quantity > MAX_QUANTITY) throw fail(422, 'Tổng số lượng mỗi món không được vượt quá 10.000.');
  }
  return quantities;
}

async function findOpenForTable(tableId, branchId, connection = pool, lock = false) {
  const [rows] = await connection.execute(
    `SELECT id, code, status, payment_status AS paymentStatus, total_vnd AS totalVnd,
            version, created_at AS createdAt, updated_at AS updatedAt
     FROM orders WHERE table_id = ? AND branch_id = ? AND status = 'SUBMITTED'
       AND payment_status = 'UNPAID' ORDER BY updated_at DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [tableId, branchId],
  );
  return rows[0] || null;
}

async function findDetail(id, branchId) {
  const [orders] = await pool.execute(
    `SELECT o.id, o.code, o.branch_id AS branchId, o.table_id AS tableId,
            o.status, o.payment_status AS paymentStatus, o.total_vnd AS totalVnd,
            o.version, o.created_at AS createdAt, o.updated_at AS updatedAt,
            t.name AS tableName
     FROM orders o JOIN dining_tables t ON t.id = o.table_id
     WHERE o.id = ? AND o.branch_id = ?`,
    [id, branchId],
  );
  if (!orders.length) return null;
  const order = orders[0];
  const [items] = await pool.execute(
    `SELECT id, menu_item_id AS dishId, dish_name_snapshot AS name,
            unit_price_vnd AS unitPriceVnd, quantity, line_total_vnd AS lineTotalVnd
     FROM order_items WHERE order_id = ? ORDER BY created_at, id`,
    [id],
  );
  order.totalVnd = Number(order.totalVnd);
  order.items = items.map((item) => ({
    ...item,
    unitPriceVnd: Number(item.unitPriceVnd),
    quantity: Number(item.quantity),
    lineTotalVnd: Number(item.lineTotalVnd),
  }));
  order.totalQuantity = order.items.reduce((sum, item) => sum + item.quantity, 0);
  return order;
}

async function confirmAdditions({ tableId, branchId, userId, rawItems }) {
  const quantities = normalizeItems(rawItems);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const table = await DiningTable.findActiveById(tableId, branchId, connection, true);
    if (!table) throw fail(404, 'Không tìm thấy bàn đang hoạt động trong chi nhánh.');

    const ids = [...quantities.keys()];
    const marks = ids.map(() => '?').join(',');
    const [dishes] = await connection.execute(
      `SELECT d.id,d.name,COALESCE(bd.price_vnd,d.price_vnd) AS unitPriceVnd
       FROM dishes d LEFT JOIN branch_dishes bd ON bd.dish_id=d.id AND bd.branch_id=?
       WHERE d.status='ACTIVE' AND COALESCE(bd.is_available,1)=1 AND d.id IN (${marks})`,
      [branchId,...ids],
    );
    const dishById = new Map(dishes.map((dish) => [dish.id, dish]));
    if (dishById.size !== ids.length) throw fail(422, 'Một hoặc nhiều món đã ngừng bán. Hãy tải lại thực đơn.');

    let order = await findOpenForTable(tableId, branchId, connection, true);
    if (order) {
      const [payments] = await connection.execute("SELECT id FROM payment_attempts WHERE order_id=? AND status IN ('PENDING','REVIEW') LIMIT 1", [order.id]);
      if (payments.length) throw fail(409, 'Order đang được nhân viên tiếp nhận xử lý thanh toán. Vui lòng hoàn tất hoặc hủy giao dịch tiền mặt trước khi thêm món.');
    }
    let reservationId=null;
    if(!order) {
      const [[booking]]=await connection.execute(`SELECT id,status FROM reservations WHERE table_id=? AND status IN ('CONFIRMED','CANCEL_PENDING')
        AND starts_at<=UTC_TIMESTAMP(3) AND ends_at>UTC_TIMESTAMP(3) ORDER BY starts_at LIMIT 1 FOR UPDATE`,[tableId]);
      if(booking?.status==='CANCEL_PENDING')throw fail(409,'Đơn đặt bàn đang được hủy. Vui lòng chọn lại bàn.');
      reservationId=booking?.id||null;
      if(reservationId) {
        const [[draft]]=await connection.execute("SELECT id,code FROM orders WHERE reservation_id=? AND status='DRAFT' ORDER BY created_at LIMIT 1 FOR UPDATE",[reservationId]);
        if(draft) {
          order=draft;
          await connection.execute("UPDATE orders SET table_id=?,status='SUBMITTED',created_by=?,version=version+1 WHERE id=?",[tableId,userId,draft.id]);
        }
      }
    }
    const created = !order;
    if (created) {
      order = { id: randomUUID(), code: `ORD-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 5).toUpperCase()}` };
      await connection.execute(
        `INSERT INTO orders (id, code, branch_id, table_id, status, payment_status, total_vnd, created_by, reservation_id)
         VALUES (?, ?, ?, ?, 'SUBMITTED', 'UNPAID', 0, ?, ?)`,
        [order.id, order.code, branchId, tableId, userId,reservationId],
      );
    }

    for (const [dishId, quantityToAdd] of quantities) {
      const [existingItems] = await connection.execute(
        'SELECT id, unit_price_vnd AS unitPriceVnd, quantity FROM order_items WHERE order_id = ? AND menu_item_id = ? FOR UPDATE',
        [order.id, dishId],
      );
      if (existingItems.length) {
        const item = existingItems[0];
        const quantity = Number(item.quantity) + quantityToAdd;
        if (quantity > MAX_QUANTITY) throw fail(422, 'Tổng số lượng mỗi món không được vượt quá 10.000.');
        const lineTotal = BigInt(item.unitPriceVnd) * BigInt(quantity);
        await connection.execute(
          'UPDATE order_items SET quantity = ?, line_total_vnd = ? WHERE id = ?',
          [quantity, lineTotal.toString(), item.id],
        );
      } else {
        const dish = dishById.get(dishId);
        const unitPrice = BigInt(dish.unitPriceVnd);
        const lineTotal = unitPrice * BigInt(quantityToAdd);
        await connection.execute(
          `INSERT INTO order_items (id, order_id, menu_item_id, dish_name_snapshot, unit_price_vnd, quantity, line_total_vnd)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [randomUUID(), order.id, dishId, dish.name, unitPrice.toString(), quantityToAdd, lineTotal.toString()],
        );
      }
    }

    const [[totals]] = await connection.execute(
      'SELECT COALESCE(SUM(line_total_vnd), 0) AS total FROM order_items WHERE order_id = ?',
      [order.id],
    );
    const total = BigInt(totals.total);
    if (total > MAX_TOTAL_VND) throw fail(422, 'Tổng tiền order vượt giới hạn được hỗ trợ.');
    await connection.execute(
      'UPDATE orders SET total_vnd = ?, version = version + 1 WHERE id = ?',
      [total.toString(), order.id],
    );
    await connection.commit();
    return { orderId: order.id, created };
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') throw fail(409, 'Bàn đang có order chưa thanh toán. Hãy tải lại để tiếp tục order hiện tại.');
    throw error;
  } finally {
    connection.release();
  }
}

export {findOpenForTable,findDetail,confirmAdditions};
export default {findOpenForTable,findDetail,confirmAdditions};
