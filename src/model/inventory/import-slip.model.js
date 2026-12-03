import { pool, withTransaction } from '../../config/inventory-db.js';
import { forbidden, notFound, conflict } from '../../utils/inventory/AppError.js';
import { toMilli, fromMilli } from '../../utils/inventory/quantity.js';
import { isOwner, canConfirmSlip } from '../../utils/inventory/permissions.js';
import TransferRequest from './transfer-request.model.js';
import StockBalance from './stock-balance.model.js';
import Warehouse from './warehouse.model.js';
import AuditLog from './audit-log.model.js';

/**
 * PHIẾU NHẬP KHO — UC24.
 * Tạo tự động khi chi nhánh cấp xác nhận xuất (UC23), đã GẮN SẴN kho nhận (v4: mỗi chi nhánh một kho).
 * Quản lý chi nhánh YÊU CẦU xác nhận nhập → cộng kho → yêu cầu hoàn tất "Đã nhập kho".
 * import_slips.branch_id = chi nhánh yêu cầu; warehouse_id = kho chính của chi nhánh yêu cầu (NOT NULL).
 */

const SELECT_IMPORT_SLIP = `
  SELECT s.*,
         w.name    AS warehouse_name,
         tr.code   AS request_code,
         tr.reason AS request_reason,
         tr.status AS request_status,
         tr.requester_branch_id,
         tr.supplier_branch_id,
         rb.name   AS requester_name,
         sb.name   AS supplier_name,
         sw.name   AS supplier_warehouse_name,
         u.email   AS confirmed_by_name
    FROM import_slips s
    JOIN warehouses w ON w.id = s.warehouse_id
    JOIN transfer_requests tr ON tr.id = s.request_id
    JOIN branches rb ON rb.id = tr.requester_branch_id
    JOIN branches sb ON sb.id = tr.supplier_branch_id
    LEFT JOIN warehouses sw ON sw.id = tr.supplier_warehouse_id
    LEFT JOIN accounts u ON u.id = s.confirmed_by`;

const ImportSlip = {
  STATUS_LABELS: { PENDING: 'Chờ nhập', CONFIRMED: 'Đã nhập' },

  /**
   * Danh sách phiếu nhập (UC24 bước 5): phiếu chờ nhập lên đầu.
   * Quản lý chỉ thấy phiếu của chi nhánh mình (chi nhánh yêu cầu — BR076); chủ chuỗi thấy tất cả.
   */
  async list(user, { status } = {}) {
    const conditions = [];
    const params = [];
    if (!isOwner(user)) {
      conditions.push('s.branch_id = ?');
      params.push(user.branchId);
    }
    if (status === 'PENDING' || status === 'CONFIRMED') {
      conditions.push('s.status = ?');
      params.push(status);
    }

    let sql = SELECT_IMPORT_SLIP;
    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += " ORDER BY s.status = 'PENDING' DESC, s.id DESC";

    const [rows] = await pool.query(sql, params);
    const itemsByRequest = await TransferRequest.itemsFor(rows.map((row) => row.request_id));
    return rows.map((row) => ({ ...row, items: itemsByRequest.get(row.request_id) || [] }));
  },

  /** Chi tiết phiếu (UC24 bước 7): từng nguyên liệu kèm tồn hiện tại → tồn sau khi nhập vào kho nhận. */
  async findForUser(user, id) {
    const [rows] = await pool.query(`${SELECT_IMPORT_SLIP} WHERE s.id = ?`, [id]);
    if (rows.length === 0) {
      throw notFound('Không tìm thấy phiếu nhập');
    }
    const slip = rows[0];
    if (!isOwner(user) && String(user.branchId) !== String(slip.branch_id)) {
      throw forbidden('Phiếu nhập không thuộc chi nhánh của bạn');
    }

    const itemsByRequest = await TransferRequest.itemsFor([slip.request_id]);
    const items = itemsByRequest.get(slip.request_id) || [];
    const ingredientIds = items.map((item) => item.ingredient_id);
    const onHand = await StockBalance.quantities(pool, slip.warehouse_id, ingredientIds);

    const lines = [];
    for (const item of items) {
      const current = onHand.get(item.ingredient_id) || 0;
      const after = current + toMilli(item.quantity);
      lines.push({ ...item, current: fromMilli(current), after: fromMilli(after) });
    }

    return { ...slip, lines, canConfirm: canConfirmSlip(user, slip) };
  },

  /**
   * UC24 — XÁC NHẬN NHẬP KHO. Toàn bộ trong MỘT transaction:
   *   cộng kho từng nguyên liệu → phiếu "Đã nhập" → yêu cầu "Đã nhập kho" → nhật ký (BR090).
   */
  async confirm(user, id) {
    return withTransaction(async (conn) => {
      // Khóa phiếu: hai lần bấm cùng lúc → lần sau thấy phiếu đã xác nhận, kho chỉ được cộng một lần (9.1).
      const [slipRows] = await conn.query('SELECT * FROM import_slips WHERE id = ? FOR UPDATE', [id]);
      if (slipRows.length === 0) {
        throw notFound('Không tìm thấy phiếu nhập');
      }
      const slip = slipRows[0];

      if (String(user.branchId) !== String(slip.branch_id)) {
        throw forbidden('Chỉ quản lý chi nhánh yêu cầu được xác nhận nhập kho');
      }
      if (slip.status !== 'PENDING') {
        throw conflict('Phiếu nhập đã được xác nhận trước đó'); // 9.1
      }

      const [requestRows] = await conn.query('SELECT * FROM transfer_requests WHERE id = ? FOR UPDATE', [slip.request_id]);
      const request = requestRows[0];
      if (request.status !== 'EXPORTED') {
        throw conflict('Yêu cầu điều phối chưa được xuất kho');
      }

      // 9.2: chi nhánh yêu cầu đã ngừng hoạt động sau khi bên cấp xuất kho.
      const activeWarehouse = await Warehouse.findMainByBranch(slip.branch_id, conn);
      if (!activeWarehouse) {
        throw conflict('Chi nhánh đang ngừng hoạt động, chưa thể nhập kho');
      }

      // Cộng kho từng nguyên liệu vào kho đã gắn trên phiếu + ghi sổ biến động.
      const itemsByRequest = await TransferRequest.itemsFor([request.id], conn);
      const items = itemsByRequest.get(request.id) || [];
      const ingredientIds = items.map((item) => item.ingredient_id);
      await StockBalance.quantities(conn, slip.warehouse_id, ingredientIds, { lock: true }); // khóa các dòng tồn

      for (const item of items) {
        await StockBalance.apply(conn, {
          warehouseId: slip.warehouse_id,
          ingredientId: item.ingredient_id,
          deltaMilli: toMilli(item.quantity),
          sourceType: 'IMPORT_SLIP',
          sourceId: slip.id,
          userId: user.id,
        });
      }

      await conn.query("UPDATE import_slips SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = NOW() WHERE id = ?", [
        user.id,
        slip.id,
      ]);
      await conn.query("UPDATE transfer_requests SET status = 'IMPORTED', version = version + 1 WHERE id = ?", [request.id]);

      await AuditLog.write(conn, {
        request,
        action: 'IMPORT_CONFIRMED',
        user,
        fromStatus: 'EXPORTED',
        toStatus: 'IMPORTED',
        details: { importSlip: slip.code, warehouse: activeWarehouse.name },
      });
      return slip;
    });
  },
};

export default ImportSlip;
