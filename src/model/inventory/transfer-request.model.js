import { pool, withTransaction } from '../../config/inventory-db.js';
import { badRequest, forbidden, notFound, conflict } from '../../utils/inventory/AppError.js';
import { parseQuantity, fromMilli, toMilli } from '../../utils/inventory/quantity.js';
import { makeCode } from '../../utils/inventory/codes.js';
import { isOwner, managesBranch, canViewRequest } from '../../utils/inventory/permissions.js';
import Ingredient from './ingredient.model.js';
import Warehouse from './warehouse.model.js';
import StockBalance from './stock-balance.model.js';
import AuditLog from './audit-log.model.js';

/**
 * YÊU CẦU ĐIỀU PHỐI NGUYÊN LIỆU — UC20 (tạo), UC22 (cập nhật), UC21 (xóa), UC25 (duyệt / từ chối).
 *
 * Trình tự trạng thái (BR083, trigger ở migration 005 chặn mọi bước nhảy sai):
 *   Chờ duyệt → Đã duyệt → Đã xuất kho → Đã nhập kho
 *   Chờ duyệt → Từ chối
 *
 * Bảng liên quan:
 *   transfer_requests : yêu cầu (1 dòng / yêu cầu)
 *   transfer_items    : danh sách nguyên liệu của yêu cầu (n dòng / yêu cầu, xóa theo yêu cầu — ON DELETE CASCADE)
 */

const STATUS = Object.freeze({
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  EXPORTED: 'EXPORTED',
  IMPORTED: 'IMPORTED',
  REJECTED: 'REJECTED',
});

const STATUS_LABELS = {
  PENDING_APPROVAL: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  EXPORTED: 'Đã xuất kho',
  IMPORTED: 'Đã nhập kho',
  REJECTED: 'Từ chối',
};

const LIMITS = {
  reasonMin: 5, // lý do 5–500 ký tự (BR077)
  reasonMax: 500,
  noteMax: 255, // ghi chú mỗi dòng tối đa 255 ký tự
  maxLines: 50, // tối đa 50 nguyên liệu / yêu cầu
};

// Câu SELECT dùng chung: yêu cầu + tên chi nhánh yêu cầu, chi nhánh cấp, kho cấp, người tạo.
const SELECT_REQUEST = `
  SELECT tr.*,
         rb.name AS requester_name,
         sb.name AS supplier_name,
         w.name  AS supplier_warehouse_name,
         u.email AS created_by_name
    FROM transfer_requests tr
    JOIN branches rb ON rb.id = tr.requester_branch_id
    LEFT JOIN branches sb ON sb.id = tr.supplier_branch_id
    LEFT JOIN warehouses w ON w.id = tr.supplier_warehouse_id
    JOIN accounts u ON u.id = tr.created_by`;

// ---------------------------------------------------------------------------------------------
// KIỂM TRA DỮ LIỆU NHẬP
// ---------------------------------------------------------------------------------------------

/** Lý do dài 5–500 ký tự (UC20 12.7, UC22 11.6, UC25 7.1.3a). Trả về lý do đã bỏ khoảng trắng thừa. */
function checkReason(value, field = 'reason') {
  const reason = String(value ?? '').trim();
  if (reason.length < LIMITS.reasonMin || reason.length > LIMITS.reasonMax) {
    throw badRequest(`Lý do dài từ ${LIMITS.reasonMin} đến ${LIMITS.reasonMax} ký tự`, { field });
  }
  return reason;
}

/** Dòng hoàn toàn trống (người dùng bấm "Thêm nguyên liệu" nhưng không nhập gì) thì bỏ qua. */
function isBlankRow(row) {
  if (!row) {
    return true;
  }
  const hasIngredient = String(row.ingredientId || '').trim() !== '';
  const hasQuantity = String(row.quantity || '').trim() !== '';
  return !hasIngredient && !hasQuantity;
}

/**
 * Kiểm tra lý do + danh sách nguyên liệu (UC20 bước 12, UC22 bước 11).
 * GOM TẤT CẢ lỗi rồi mới báo, để form hiện lỗi đúng từng dòng/ô cùng một lúc.
 * Hợp lệ → trả về { reason, items } đã làm sạch. Không hợp lệ → ném lỗi 400 kèm danh sách lỗi.
 */
async function validateInput({ reason, items }, { updating = false } = {}) {
  const errors = {};

  const allRows = Array.isArray(items) ? items : [];
  const rows = allRows.filter((row) => !isBlankRow(row));

  // Lý do (12.7 / 11.6)
  let cleanReason = '';
  try {
    cleanReason = checkReason(reason);
  } catch (error) {
    errors.reason = error.message;
  }

  // Danh sách rỗng (12.1 / 11.1) hoặc quá dài (12.6)
  if (rows.length === 0) {
    if (updating) {
      errors.items = 'Yêu cầu phải có ít nhất một nguyên liệu. Nếu không cần nữa, hãy xóa yêu cầu';
    } else {
      errors.items = 'Chưa có nguyên liệu nào trong danh sách';
    }
  } else if (rows.length > LIMITS.maxLines) {
    errors.items = `Tối đa ${LIMITS.maxLines} nguyên liệu trong một yêu cầu`;
  }

  // Lấy từ CSDL các nguyên liệu có mã được gửi lên, để biết mã nào không tồn tại.
  const ingredientIds = [];
  for (const row of rows) {
    const id = Number(row.ingredientId);
    if (Number.isInteger(id)) {
      ingredientIds.push(id);
    }
  }
  const ingredients = await Ingredient.mapByIds(ingredientIds);

  // Kiểm tra từng dòng
  const rowErrors = {};
  const cleanItems = [];
  const seenIngredientIds = new Set();

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const ingredientId = Number(row.ingredientId);
    const quantityMilli = parseQuantity(row.quantity);
    const note = String(row.note ?? '').trim();

    if (!ingredients.has(ingredientId)) {
      rowErrors[index] = 'Chọn nguyên liệu'; // 12.2
    } else if (seenIngredientIds.has(ingredientId)) {
      rowErrors[index] = 'Nguyên liệu đã có trong danh sách, hãy sửa số lượng ở dòng đó'; // 12.3 (BR078)
    } else if (quantityMilli === null) {
      rowErrors[index] = 'Số lượng nguyên liệu không hợp lệ'; // 12.4 (BR078)
    } else if (note.length > LIMITS.noteMax) {
      rowErrors[index] = `Ghi chú tối đa ${LIMITS.noteMax} ký tự`; // 12.5
    }

    seenIngredientIds.add(ingredientId);

    if (!rowErrors[index]) {
      cleanItems.push({ ingredientId, quantity: fromMilli(quantityMilli), note: note || null });
    }
  }

  if (Object.keys(rowErrors).length > 0) {
    errors.rows = rowErrors;
  }
  if (Object.keys(errors).length > 0) {
    // details.rows: dữ liệu người dùng đã nhập, để hiển thị lại form không bị mất.
    throw badRequest('Vui lòng kiểm tra lại thông tin yêu cầu', { details: { errors, rows } });
  }
  return { reason: cleanReason, items: cleanItems };
}

// ---------------------------------------------------------------------------------------------
// KHÓA VÀ KIỂM TRA TRẠNG THÁI (dùng trong transaction)
// ---------------------------------------------------------------------------------------------

/**
 * Đọc yêu cầu và KHÓA dòng đó (FOR UPDATE) đến hết transaction.
 * Hai người thao tác cùng một yêu cầu cùng lúc → người sau phải chờ người trước xong.
 */
async function lockRequest(conn, id) {
  const [rows] = await conn.query('SELECT * FROM transfer_requests WHERE id = ? FOR UPDATE', [id]);
  if (rows.length === 0) {
    throw notFound('Không tìm thấy yêu cầu điều phối');
  }
  return rows[0];
}

/** Chỉ yêu cầu "Chờ duyệt" mới được sửa, xóa, duyệt, từ chối (BR081). */
function assertPending(row) {
  if (row.status !== STATUS.PENDING_APPROVAL) {
    throw conflict(`Không thể thực hiện khi yêu cầu đang ở trạng thái “${STATUS_LABELS[row.status]}”`);
  }
}

/**
 * KHÓA LẠC QUAN (optimistic locking): form gửi kèm `version` lúc người dùng mở trang.
 * Nếu từ đó đến giờ có người khác sửa (version đã tăng) → từ chối, buộc tải lại để thấy dữ liệu mới.
 * (UC22 11.8, UC21 9.2, UC25 8.4)
 */
function assertVersion(row, version) {
  if (Number(version) !== row.version) {
    throw conflict('Dữ liệu đã được người khác cập nhật, vui lòng tải lại');
  }
}

// ---------------------------------------------------------------------------------------------
// TỒN KHẢ DỤNG VÀ ĐIỀU KIỆN ĐÁP ỨNG (UC25)
// ---------------------------------------------------------------------------------------------

/**
 * Lượng ĐÃ HỨA CẤP từ một kho (phần nghìn): tổng số lượng của các yêu cầu "Đã duyệt" chọn kho này
 * nhưng CHƯA xuất. Khi đã xuất, hàng đã bị trừ khỏi tồn thực tế nên không tính nữa.
 * lock = true: đọc có khóa (FOR SHARE) để thấy cả lần duyệt vừa xong của người khác.
 */
async function reservedQuantities(conn, warehouseId, ingredientIds, { lock = false } = {}) {
  const result = new Map();
  for (const id of ingredientIds) {
    result.set(Number(id), 0);
  }
  if (ingredientIds.length === 0) {
    return result;
  }

  let sql = `SELECT ti.ingredient_id, ti.quantity
               FROM transfer_items ti
               JOIN transfer_requests tr ON tr.id = ti.request_id
              WHERE tr.status = 'APPROVED' AND tr.supplier_warehouse_id = ? AND ti.ingredient_id IN (?)`;
  if (lock) {
    sql += ' FOR SHARE';
  }
  const [rows] = await conn.query(sql, [warehouseId, ingredientIds]);
  for (const row of rows) {
    const current = result.get(row.ingredient_id) || 0;
    result.set(row.ingredient_id, current + toMilli(row.quantity));
  }
  return result;
}

/**
 * TỒN KHẢ DỤNG = tồn thực tế − lượng đã hứa cấp.
 * Duyệt dựa trên số này để không hứa cấp vượt số hàng đang có.
 * Trả về Map: mã nguyên liệu → { onHand, reserved, available } (đơn vị phần nghìn).
 */
async function availableQuantities(conn, warehouseId, ingredientIds, { lock = false } = {}) {
  // Khóa dòng tồn TRƯỚC rồi mới đọc phần đã hứa → hai lần duyệt cùng kho chạy lần lượt.
  const onHandMap = await StockBalance.quantities(conn, warehouseId, ingredientIds, { lock });
  const reservedMap = await reservedQuantities(conn, warehouseId, ingredientIds, { lock });

  const result = new Map();
  for (const [ingredientId, onHand] of onHandMap) {
    const reserved = reservedMap.get(ingredientId) || 0;
    result.set(ingredientId, { onHand, reserved, available: onHand - reserved });
  }
  return result;
}

/**
 * Một nguyên liệu "ĐÁP ỨNG" khi:  tồn khả dụng − số lượng yêu cầu ≥ mức tồn tối thiểu  (UC25 bước 5).
 * Mức tồn tối thiểu (ingredients.min_quantity) giữ cho chi nhánh cấp không bị lấy cạn hàng.
 * Dùng chung cho màn hình chọn chi nhánh VÀ lần kiểm tra lại lúc duyệt → hai nơi không thể lệch nhau.
 */
function checkLine(item, stock) {
  const quantities = stock.get(item.ingredient_id) || { onHand: 0, reserved: 0, available: 0 };
  const remaining = quantities.available - toMilli(item.quantity);
  const minimum = toMilli(item.min_quantity);

  return {
    ...item,
    onHand: fromMilli(quantities.onHand),
    reserved: fromMilli(quantities.reserved),
    available: fromMilli(Math.max(quantities.available, 0)),
    remaining: fromMilli(remaining),
    ok: remaining >= minimum,
  };
}

/** Ghi danh sách nguyên liệu của yêu cầu (dùng khi tạo và khi cập nhật). */
async function insertItems(conn, requestId, items) {
  for (const item of items) {
    await conn.query('INSERT INTO transfer_items (request_id, ingredient_id, quantity, note) VALUES (?, ?, ?, ?)', [
      requestId,
      item.ingredientId,
      item.quantity,
      item.note,
    ]);
  }
}

// ---------------------------------------------------------------------------------------------
// CÁC CHỨC NĂNG
// ---------------------------------------------------------------------------------------------

const TransferRequest = {
  STATUS,
  STATUS_LABELS,
  LIMITS,
  validateInput,

  /**
   * Danh sách yêu cầu theo quyền:
   * - Chủ chuỗi: mọi yêu cầu.
   * - Quản lý: yêu cầu chi nhánh mình gửi (side=requester), được chọn cấp (side=supplier), hoặc cả hai.
   */
  async list(user, { status, side } = {}) {
    const conditions = [];
    const params = [];

    if (!isOwner(user)) {
      if (side === 'requester') {
        conditions.push('tr.requester_branch_id = ?');
        params.push(user.branchId);
      } else if (side === 'supplier') {
        conditions.push('tr.supplier_branch_id = ?');
        params.push(user.branchId);
      } else {
        conditions.push('(tr.requester_branch_id = ? OR tr.supplier_branch_id = ?)');
        params.push(user.branchId, user.branchId);
      }
    }
    if (status && STATUS[status]) {
      conditions.push('tr.status = ?');
      params.push(status);
    }

    let sql = SELECT_REQUEST;
    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += ' ORDER BY tr.created_at DESC, tr.id DESC LIMIT 200';

    const [rows] = await pool.query(sql, params);

    // Gắn danh sách nguyên liệu cho từng yêu cầu.
    const itemsByRequest = await TransferRequest.itemsFor(rows.map((row) => row.id));
    return rows.map((row) => ({ ...row, items: itemsByRequest.get(row.id) || [] }));
  },

  /**
   * Danh sách nguyên liệu của nhiều yêu cầu → Map (mã yêu cầu → mảng dòng nguyên liệu).
   * Lấy kèm tên, đơn vị và mức tồn tối thiểu của nguyên liệu.
   */
  async itemsFor(requestIds, conn = pool) {
    const result = new Map();
    if (requestIds.length === 0) {
      return result;
    }
    const [rows] = await conn.query(
      `SELECT ti.*, i.code AS ingredient_code, i.name AS ingredient_name, i.unit, i.min_quantity
         FROM transfer_items ti
         JOIN ingredients i ON i.id = ti.ingredient_id
        WHERE ti.request_id IN (?)
        ORDER BY i.name`,
      [requestIds],
    );
    for (const row of rows) {
      if (!result.has(row.request_id)) {
        result.set(row.request_id, []);
      }
      result.get(row.request_id).push(row);
    }
    return result;
  },

  /** Chi tiết một yêu cầu + kiểm tra người dùng có quyền xem không. */
  async findForUser(user, id) {
    const [rows] = await pool.query(`${SELECT_REQUEST} WHERE tr.id = ?`, [id]);
    if (rows.length === 0) {
      throw notFound('Không tìm thấy yêu cầu điều phối');
    }
    const request = rows[0];
    if (!canViewRequest(user, request)) {
      throw forbidden('Yêu cầu này không thuộc chi nhánh của bạn');
    }
    const itemsByRequest = await TransferRequest.itemsFor([request.id]);
    return { ...request, items: itemsByRequest.get(request.id) || [] };
  },

  /** Phiếu xuất và phiếu nhập sinh ra từ yêu cầu (mỗi loại tối đa 1 phiếu — request_id UNIQUE). */
  async slipsFor(requestId) {
    const [exportRows] = await pool.query(
      `SELECT s.*, w.name AS warehouse_name
         FROM export_slips s JOIN warehouses w ON w.id = s.warehouse_id
        WHERE s.request_id = ?`,
      [requestId],
    );
    const [importRows] = await pool.query(
      `SELECT s.*, w.name AS warehouse_name
         FROM import_slips s JOIN warehouses w ON w.id = s.warehouse_id
        WHERE s.request_id = ?`,
      [requestId],
    );
    return { exportSlip: exportRows[0] || null, importSlip: importRows[0] || null };
  },

  /**
   * UC20 — TẠO YÊU CẦU.
   * Kiểm tra dữ liệu và trạng thái chi nhánh TRƯỚC khi mở transaction (sai thì từ chối ngay, không giữ khóa).
   * Sau đó trong MỘT transaction: tạo yêu cầu "Chờ duyệt" + các dòng nguyên liệu + nhật ký.
   */
  async create(user, input) {
    if (!user.branchId) {
      throw forbidden('Chỉ quản lý chi nhánh được tạo yêu cầu điều phối');
    }
    const data = await validateInput(input);

    // 12.8: chi nhánh đã ngừng hoạt động thì không tạo được yêu cầu.
    const warehouse = await Warehouse.findMainByBranch(user.branchId);
    if (!warehouse) {
      throw conflict('Chi nhánh của bạn đang ngừng hoạt động, không thể tạo yêu cầu điều phối');
    }

    return withTransaction(async (conn) => {
      const code = makeCode('DP');
      const [result] = await conn.query(
        'INSERT INTO transfer_requests (code, requester_branch_id, reason, created_by) VALUES (?, ?, ?, ?)',
        [code, user.branchId, data.reason, user.id],
      );
      const request = { id: result.insertId, code };

      await insertItems(conn, request.id, data.items);
      await AuditLog.write(conn, {
        request,
        action: 'CREATED',
        user,
        toStatus: STATUS.PENDING_APPROVAL,
        details: { reason: data.reason, items: data.items },
      });
      return request;
    });
  },

  /**
   * UC22 — CẬP NHẬT YÊU CẦU (chỉ khi "Chờ duyệt"; trạng thái giữ nguyên — BR080).
   * Cách cập nhật danh sách: xóa hết dòng cũ rồi ghi lại dòng mới (đơn giản, không sót).
   */
  async update(user, id, version, input) {
    const data = await validateInput(input, { updating: true });

    return withTransaction(async (conn) => {
      const row = await lockRequest(conn, id);
      if (!managesBranch(user, row.requester_branch_id)) {
        throw forbidden('Chỉ quản lý chi nhánh tạo yêu cầu được cập nhật');
      }
      assertPending(row); // 11.7
      assertVersion(row, version); // 11.8

      // Lưu nội dung cũ để ghi nhật ký "trước / sau".
      const itemsByRequest = await TransferRequest.itemsFor([row.id], conn);
      const oldItems = itemsByRequest.get(row.id) || [];

      await conn.query('UPDATE transfer_requests SET reason = ?, version = version + 1 WHERE id = ?', [data.reason, row.id]);
      await conn.query('DELETE FROM transfer_items WHERE request_id = ?', [row.id]);
      await insertItems(conn, row.id, data.items);

      await AuditLog.write(conn, {
        request: row,
        action: 'UPDATED',
        user,
        fromStatus: row.status,
        toStatus: row.status,
        details: {
          before: {
            reason: row.reason,
            items: oldItems.map((item) => ({ ingredientId: item.ingredient_id, quantity: item.quantity })),
          },
          after: { reason: data.reason, items: data.items },
        },
      });
      return row;
    });
  },

  /**
   * UC21 — XÓA YÊU CẦU (chỉ khi "Chờ duyệt").
   * Dòng nguyên liệu bị xóa theo nhờ khóa ngoại ON DELETE CASCADE (BR082).
   * Ghi nhật ký TRƯỚC khi xóa, lưu lại nội dung đã xóa.
   */
  async remove(user, id, version) {
    return withTransaction(async (conn) => {
      const row = await lockRequest(conn, id);
      if (!managesBranch(user, row.requester_branch_id)) {
        throw forbidden('Chỉ quản lý chi nhánh tạo yêu cầu được xóa');
      }
      assertPending(row); // 9.1
      assertVersion(row, version); // 9.2

      const itemsByRequest = await TransferRequest.itemsFor([row.id], conn);
      const items = itemsByRequest.get(row.id) || [];

      await AuditLog.write(conn, {
        request: row,
        action: 'DELETED',
        user,
        fromStatus: row.status,
        details: {
          reason: row.reason,
          items: items.map((item) => ({ ingredient: item.ingredient_name, quantity: item.quantity, unit: item.unit })),
        },
      });
      await conn.query('DELETE FROM transfer_requests WHERE id = ?', [row.id]);
      return row;
    });
  },

  /**
   * UC25 bước 5 — DANH SÁCH CHI NHÁNH CÓ THỂ CẤP HÀNG.
   * Với mỗi chi nhánh khác đang hoạt động: tính từng dòng nguyên liệu theo kho chính của chi nhánh đó.
   * Chi nhánh "đáp ứng" khi MỌI nguyên liệu đều đáp ứng (BR084: một chi nhánh cấp toàn bộ danh sách).
   */
  async eligibleSuppliers(request, conn = pool) {
    const [branches] = await conn.query(
      "SELECT * FROM branches WHERE status = 'ACTIVE' AND id <> ? ORDER BY name",
      [request.requester_branch_id],
    );
    const ingredientIds = request.items.map((item) => item.ingredient_id);

    const suppliers = [];
    for (const branch of branches) {
      const warehouse = await Warehouse.findMainByBranch(branch.id, conn);
      if (!warehouse) {
        continue; // chi nhánh chưa có kho thì không thể cấp hàng
      }
      const stock = await availableQuantities(conn, warehouse.id, ingredientIds);
      const lines = request.items.map((item) => checkLine(item, stock));
      const eligible = lines.every((line) => line.ok);

      suppliers.push({ ...branch, warehouseName: warehouse.name, lines, eligible });
    }
    return suppliers;
  },

  /**
   * UC25 — DUYỆT: chủ chuỗi chọn CHI NHÁNH cung cấp.
   * Trong MỘT transaction: kiểm tra lại điều kiện (có khóa) → "Đã duyệt" → tạo phiếu xuất "Chờ xuất" (BR087).
   * Tồn kho CHƯA thay đổi; hàng chỉ bị trừ khi chi nhánh cấp xác nhận xuất (UC23).
   */
  async approve(user, id, version, supplierBranchId) {
    if (!isOwner(user)) {
      throw forbidden('Chỉ chủ chuỗi được duyệt yêu cầu điều phối');
    }

    return withTransaction(async (conn) => {
      const row = await lockRequest(conn, id);
      assertPending(row); // 8.4
      assertVersion(row, version); // 8.4

      // 8.1: chưa chọn chi nhánh.
      if (!supplierBranchId) {
        throw badRequest('Chọn chi nhánh cung cấp', { field: 'supplierBranchId' });
      }
      // 8.2: không thể tự cấp cho chính mình.
      if (String(supplierBranchId) === String(row.requester_branch_id)) {
        throw badRequest('Không thể chọn chính chi nhánh yêu cầu làm chi nhánh cung cấp', { field: 'supplierBranchId' });
      }

      const NOT_ENOUGH = 'Chi nhánh được chọn không còn đủ toàn bộ nguyên liệu, vui lòng chọn chi nhánh khác';

      // 8.3: chi nhánh vừa ngừng hoạt động → không còn đáp ứng.
      const warehouse = await Warehouse.findMainByBranch(String(supplierBranchId), conn);
      if (!warehouse) {
        throw conflict(NOT_ENOUGH);
      }

      // 8.3: kiểm tra LẠI ngay lúc duyệt, có khóa dòng tồn — tồn có thể đã đổi từ lúc chủ chuỗi mở trang.
      const itemsByRequest = await TransferRequest.itemsFor([row.id], conn);
      const items = itemsByRequest.get(row.id) || [];
      const ingredientIds = items.map((item) => item.ingredient_id);
      const stock = await availableQuantities(conn, warehouse.id, ingredientIds, { lock: true });

      const shortLines = [];
      for (const item of items) {
        const line = checkLine(item, stock);
        if (!line.ok) {
          shortLines.push(line);
        }
      }
      if (shortLines.length > 0) {
        const shortages = shortLines.map((line) => ({
          name: line.ingredient_name,
          required: line.quantity,
          available: line.available,
          unit: line.unit,
        }));
        throw conflict(NOT_ENOUGH, { details: { shortages } });
      }

      // Đủ điều kiện → "Đã duyệt", ghi chi nhánh + kho cấp (BR087).
      await conn.query(
        `UPDATE transfer_requests
            SET status = 'APPROVED', supplier_branch_id = ?, supplier_warehouse_id = ?,
                approved_by = ?, approved_at = NOW(), version = version + 1
          WHERE id = ?`,
        [warehouse.branch_id, warehouse.id, user.id, row.id],
      );

      // Tạo phiếu xuất "Chờ xuất" cho chi nhánh cấp.
      const exportSlipCode = makeCode('PX');
      await conn.query('INSERT INTO export_slips (code, request_id, branch_id, warehouse_id) VALUES (?, ?, ?, ?)', [
        exportSlipCode,
        row.id,
        warehouse.branch_id,
        warehouse.id,
      ]);

      await AuditLog.write(conn, {
        request: row,
        action: 'APPROVED',
        user,
        fromStatus: row.status,
        toStatus: STATUS.APPROVED,
        details: { supplierBranchId: warehouse.branch_id, warehouse: warehouse.name, exportSlip: exportSlipCode },
      });
      return { ...row, exportSlipCode };
    });
  },

  /** UC25 nhánh 7.1 — TỪ CHỐI: bắt buộc có lý do 5–500 ký tự (BR086). */
  async reject(user, id, version, reason) {
    if (!isOwner(user)) {
      throw forbidden('Chỉ chủ chuỗi được từ chối yêu cầu điều phối');
    }
    const cleanReason = checkReason(reason, 'rejectionReason'); // 7.1.3a

    return withTransaction(async (conn) => {
      const row = await lockRequest(conn, id);
      assertPending(row);
      assertVersion(row, version);

      await conn.query(
        `UPDATE transfer_requests
            SET status = 'REJECTED', rejection_reason = ?, rejected_by = ?, rejected_at = NOW(), version = version + 1
          WHERE id = ?`,
        [cleanReason, user.id, row.id],
      );
      await AuditLog.write(conn, {
        request: row,
        action: 'REJECTED',
        user,
        fromStatus: row.status,
        toStatus: STATUS.REJECTED,
        details: { reason: cleanReason },
      });
      return row;
    });
  },
};

export default TransferRequest;
