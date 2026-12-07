// ============================================================================
// FILE: src/model/inventory/transfer-request.model.js
// VAI TRÒ: MODEL chính của YÊU CẦU ĐIỀU PHỐI. Chứa toàn bộ quy tắc nghiệp vụ của
//   UC20 (tạo), UC22 (cập nhật), UC21 (xóa), UC25 (duyệt / từ chối) và phần đọc danh sách, chi tiết.
// AI DÙNG: inventory-transfer.controller.js (qua src/model/inventory.model.js với tên TransferRequest);
//          export-slip.model.js dùng itemsFor() để lấy danh sách nguyên liệu khi xuất kho.
// Trong sequence diagram, file này là lớp thực thể M_YeuCauDieuPhoi.
// ============================================================================
// pool: bể kết nối MySQL (cho câu đọc); withTransaction: chạy nhiều câu SQL trong một giao dịch.
import { pool, withTransaction } from '../../config/inventory-db.js';
// Các hàm tạo lỗi nghiệp vụ: 400 dữ liệu sai, 403 không quyền, 404 không thấy, 409 sai trạng thái.
import { badRequest, forbidden, notFound, conflict } from '../../utils/inventory/AppError.js';
// parseQuantity: kiểm tra số lượng nhập; fromMilli/toMilli: đổi qua lại số nguyên phần nghìn.
import { parseQuantity, fromMilli, toMilli } from '../../utils/inventory/quantity.js';
// insertWithUniqueCode: sinh mã DP-... (yêu cầu) / PX-... (phiếu xuất) rồi INSERT; lỡ trùng mã thì tự sinh lại.
// [TỐI ƯU 2026-12-07] trước đây import makeCode và tự INSERT, trùng mã là báo lỗi.
import { insertWithUniqueCode } from '../../utils/inventory/codes.js';
// [TỐI ƯU 2026-12-07] paginate: tính số trang, OFFSET... cho danh sách có phân trang (utils/inventory/pagination.js).
import { paginate } from '../../utils/inventory/pagination.js';
// Các hàm phân quyền: chủ chuỗi? quản lý đúng chi nhánh? được xem yêu cầu này không?
import { isOwner, managesBranch, canViewRequest } from '../../utils/inventory/permissions.js';
// Model khác cùng thư mục mà model này PHỤ THUỘC:
// Ingredient: kiểm tra mã nguyên liệu có tồn tại.
import Ingredient from './ingredient.model.js';
// Warehouse: tìm kho của chi nhánh yêu cầu / chi nhánh cung cấp.
import Warehouse from './warehouse.model.js';
// StockBalance: đọc tồn kho thực tế (có thể khóa dòng).
import StockBalance from './stock-balance.model.js';
// AuditLog: ghi nhật ký mỗi thao tác.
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

// Các giá trị trạng thái lưu ở cột transfer_requests.status. Object.freeze: không cho sửa lúc chạy.
const STATUS = Object.freeze({
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  EXPORTED: 'EXPORTED',
  IMPORTED: 'IMPORTED',
  REJECTED: 'REJECTED',
});

// Trạng thái → chữ tiếng Việt hiện trên giao diện và trong thông báo lỗi.
const STATUS_LABELS = {
  PENDING_APPROVAL: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  EXPORTED: 'Đã xuất kho',
  IMPORTED: 'Đã nhập kho',
  REJECTED: 'Từ chối',
};

// Các giới hạn nhập liệu (cũng được controller gửi sang view để đặt maxlength cho ô nhập).
const LIMITS = {
  reasonMin: 5, // lý do 5–500 ký tự (BR077)
  reasonMax: 500,
  noteMax: 255, // ghi chú mỗi dòng tối đa 255 ký tự
  maxLines: 50, // tối đa 50 nguyên liệu / yêu cầu
};

// Câu SELECT dùng chung: yêu cầu + tên chi nhánh yêu cầu, chi nhánh cấp, kho cấp, người tạo.
// tr.* = mọi cột của transfer_requests. JOIN branches rb: chi nhánh yêu cầu (luôn có).
// LEFT JOIN branches sb / warehouses w: chi nhánh + kho cấp (chưa duyệt thì NULL, vẫn phải lấy được dòng).
// JOIN accounts u: email người tạo. Các hàm list / findForUser nối thêm WHERE vào sau câu này.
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
// field: tên ô nhập để gắn vào lỗi ('reason' khi tạo/sửa, 'rejectionReason' khi từ chối).
function checkReason(value, field = 'reason') {
  // value ?? '' : null/undefined → chuỗi rỗng; trim(): bỏ khoảng trắng hai đầu (chỉ gõ dấu cách = rỗng).
  const reason = String(value ?? '').trim();
  // Ngắn hơn 5 hoặc dài hơn 500 ký tự → ném lỗi 400.
  if (reason.length < LIMITS.reasonMin || reason.length > LIMITS.reasonMax) {
    throw badRequest(`Lý do dài từ ${LIMITS.reasonMin} đến ${LIMITS.reasonMax} ký tự`, { field });
  }
  return reason;
}

/** Dòng hoàn toàn trống (người dùng bấm "Thêm nguyên liệu" nhưng không nhập gì) thì bỏ qua. */
// row: một dòng form { ingredientId, quantity, note }.
function isBlankRow(row) {
  if (!row) {
    return true;
  }
  // Có chọn nguyên liệu không / có nhập số lượng không.
  const hasIngredient = String(row.ingredientId || '').trim() !== '';
  const hasQuantity = String(row.quantity || '').trim() !== '';
  // Trống khi KHÔNG có cả hai.
  return !hasIngredient && !hasQuantity;
}

/**
 * Kiểm tra lý do + danh sách nguyên liệu (UC20 bước 12, UC22 bước 11).
 * GOM TẤT CẢ lỗi rồi mới báo, để form hiện lỗi đúng từng dòng/ô cùng một lúc.
 * Hợp lệ → trả về { reason, items } đã làm sạch. Không hợp lệ → ném lỗi 400 kèm danh sách lỗi.
 */
// Tham số 1: { reason, items } — dữ liệu form do controller gom lại.
// Tham số 2: { updating } — true khi cập nhật (UC22) để đổi câu thông báo danh sách rỗng.
async function validateInput({ reason, items }, { updating = false } = {}) {
  // errors: gom mọi lỗi. Dạng { reason: '...', items: '...', rows: { 0: '...', 2: '...' } }.
  const errors = {};

  // items không phải mảng (form bị sửa) → coi như rỗng.
  const allRows = Array.isArray(items) ? items : [];
  // Bỏ các dòng trống hoàn toàn.
  const rows = allRows.filter((row) => !isBlankRow(row));

  // Lý do (12.7 / 11.6)
  // Gọi checkReason trong try...catch: lỗi thì chỉ GHI LẠI vào errors, chưa ném ngay (để gom đủ lỗi).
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
  // Gom các mã là số nguyên hợp lệ.
  const ingredientIds = [];
  for (const row of rows) {
    const id = Number(row.ingredientId);
    if (Number.isInteger(id)) {
      ingredientIds.push(id);
    }
  }
  // Map (mã → nguyên liệu) của các mã CÓ trong CSDL. Một câu SQL cho cả danh sách.
  const ingredients = await Ingredient.mapByIds(ingredientIds);

  // Kiểm tra từng dòng
  // rowErrors: lỗi theo vị trí dòng, ví dụ { 1: 'Chọn nguyên liệu' }.
  const rowErrors = {};
  // cleanItems: các dòng hợp lệ đã làm sạch, dùng để lưu CSDL.
  const cleanItems = [];
  // seenIngredientIds: các nguyên liệu đã gặp ở dòng trước → phát hiện chọn trùng.
  const seenIngredientIds = new Set();

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const ingredientId = Number(row.ingredientId);
    // Số lượng hợp lệ → số phần nghìn; sai → null.
    const quantityMilli = parseQuantity(row.quantity);
    // Ghi chú đã bỏ khoảng trắng thừa.
    const note = String(row.note ?? '').trim();

    // Mỗi dòng chỉ báo MỘT lỗi đầu tiên gặp phải (chuỗi if...else if).
    if (!ingredients.has(ingredientId)) {
      rowErrors[index] = 'Chọn nguyên liệu'; // 12.2
    } else if (seenIngredientIds.has(ingredientId)) {
      rowErrors[index] = 'Nguyên liệu đã có trong danh sách, hãy sửa số lượng ở dòng đó'; // 12.3 (BR078)
    } else if (quantityMilli === null) {
      rowErrors[index] = 'Số lượng nguyên liệu không hợp lệ'; // 12.4 (BR078)
    } else if (note.length > LIMITS.noteMax) {
      rowErrors[index] = `Ghi chú tối đa ${LIMITS.noteMax} ký tự`; // 12.5
    }

    // Đánh dấu đã gặp nguyên liệu này.
    seenIngredientIds.add(ingredientId);

    // Dòng không lỗi → đưa vào danh sách sạch. quantity lưu dạng chuỗi ("10.5"); ghi chú rỗng → null.
    if (!rowErrors[index]) {
      cleanItems.push({ ingredientId, quantity: fromMilli(quantityMilli), note: note || null });
    }
  }

  // Object.keys(obj).length > 0: đối tượng có ít nhất một thuộc tính (có lỗi).
  if (Object.keys(rowErrors).length > 0) {
    errors.rows = rowErrors;
  }
  if (Object.keys(errors).length > 0) {
    // details.rows: dữ liệu người dùng đã nhập, để hiển thị lại form không bị mất.
    throw badRequest('Vui lòng kiểm tra lại thông tin yêu cầu', { details: { errors, rows } });
  }
  // Mọi thứ hợp lệ.
  return { reason: cleanReason, items: cleanItems };
}

// ---------------------------------------------------------------------------------------------
// KHÓA VÀ KIỂM TRA TRẠNG THÁI (dùng trong transaction)
// ---------------------------------------------------------------------------------------------

/**
 * Đọc yêu cầu và KHÓA dòng đó (FOR UPDATE) đến hết transaction.
 * Hai người thao tác cùng một yêu cầu cùng lúc → người sau phải chờ người trước xong.
 */
// conn: kết nối của transaction; id: mã (khóa chính) yêu cầu.
async function lockRequest(conn, id) {
  const [rows] = await conn.query('SELECT * FROM transfer_requests WHERE id = ? FOR UPDATE', [id]);
  // Không có dòng (sai id hoặc đã bị xóa) → 404.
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
// row.version: phiên bản hiện tại trong CSDL; version: phiên bản form gửi lên (chuỗi → Number để so).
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
  // Map mã nguyên liệu → lượng đã hứa; khởi tạo 0 cho mọi nguyên liệu.
  const result = new Map();
  for (const id of ingredientIds) {
    result.set(Number(id), 0);
  }
  if (ingredientIds.length === 0) {
    return result;
  }

  // Lấy các dòng nguyên liệu của yêu cầu ĐÃ DUYỆT có kho cấp là kho này.
  let sql = `SELECT ti.ingredient_id, ti.quantity
               FROM transfer_items ti
               JOIN transfer_requests tr ON tr.id = ti.request_id
              WHERE tr.status = 'APPROVED' AND tr.supplier_warehouse_id = ? AND ti.ingredient_id IN (?)`;
  // FOR SHARE: khóa chia sẻ — người khác vẫn đọc được nhưng không sửa được các dòng này đến hết giao dịch.
  if (lock) {
    sql += ' FOR SHARE';
  }
  const [rows] = await conn.query(sql, [warehouseId, ingredientIds]);
  // Cộng dồn: một nguyên liệu có thể nằm trong nhiều yêu cầu đã duyệt.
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
  // onHandMap: tồn thực tế (bảng stock_balances).
  const onHandMap = await StockBalance.quantities(conn, warehouseId, ingredientIds, { lock });
  // reservedMap: lượng đã hứa cấp (hàm ngay phía trên).
  const reservedMap = await reservedQuantities(conn, warehouseId, ingredientIds, { lock });

  const result = new Map();
  // Duyệt Map bằng for...of: mỗi phần tử là cặp [khóa, giá trị] → tách thành ingredientId, onHand.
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
// item: một dòng nguyên liệu của yêu cầu (có ingredient_id, quantity, min_quantity...).
// stock: Map kết quả của availableQuantities.
function checkLine(item, stock) {
  // Nguyên liệu kho chưa từng có → coi mọi số bằng 0.
  const quantities = stock.get(item.ingredient_id) || { onHand: 0, reserved: 0, available: 0 };
  // Còn lại sau khi cấp = khả dụng − số lượng yêu cầu.
  const remaining = quantities.available - toMilli(item.quantity);
  // Mức tồn tối thiểu của nguyên liệu.
  const minimum = toMilli(item.min_quantity);

  // Trả về dòng cũ + các số đã đổi sang chuỗi để view hiển thị + cờ ok (đáp ứng hay không).
  return {
    ...item,
    onHand: fromMilli(quantities.onHand),
    reserved: fromMilli(quantities.reserved),
    // Math.max(..., 0): khả dụng âm (hứa nhiều hơn tồn) thì hiện 0.
    available: fromMilli(Math.max(quantities.available, 0)),
    remaining: fromMilli(remaining),
    ok: remaining >= minimum,
  };
}

/** Ghi danh sách nguyên liệu của yêu cầu (dùng khi tạo và khi cập nhật). */
// Mỗi dòng nguyên liệu → một câu INSERT vào transfer_items.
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

// Đối tượng model được export. Các hàm ở trên (không nằm trong đối tượng) là hàm "riêng" của file.
const TransferRequest = {
  // Đưa hằng số ra ngoài để controller/view dùng: TransferRequest.STATUS_LABELS...
  STATUS,
  STATUS_LABELS,
  LIMITS,
  validateInput,

  /**
   * Danh sách yêu cầu theo quyền, CÓ PHÂN TRANG (20 dòng/trang):
   * - Chủ chuỗi: mọi yêu cầu.
   * - Quản lý: yêu cầu chi nhánh mình gửi (side=requester), được chọn cấp (side=supplier), hoặc cả hai.
   *
   * [TỐI ƯU 2026-12-07] Trước đây lấy tối đa 200 dòng mới nhất (yêu cầu cũ hơn không xem được).
   * Bây giờ chạy 2 câu SQL dùng CHUNG điều kiện WHERE:
   *   1. SELECT COUNT(*)   → tổng số yêu cầu khớp bộ lọc → biết có bao nhiêu trang
   *   2. LIMIT ? OFFSET ?  → chỉ lấy 20 yêu cầu của trang đang xem
   * Trả về { rows, pagination } (trước đây chỉ trả mảng rows).
   */
  // Dùng cho trang danh sách /transfers (bước "Hiển thị danh sách yêu cầu điều phối").
  // status: lọc theo trạng thái ('' = tất cả); side: lọc theo vai trò chi nhánh trong yêu cầu;
  // page: số trang lấy từ URL (?page=2), có thể sai/thiếu → paginate() tự sửa về trang hợp lệ.
  async list(user, { status, side, page } = {}) {
    // conditions: các điều kiện WHERE; params: giá trị cho các dấu "?" tương ứng (cùng thứ tự).
    const conditions = [];
    const params = [];

    // Quản lý chỉ thấy yêu cầu liên quan tới chi nhánh mình.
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
    // Chỉ lọc khi status là một trạng thái hợp lệ (STATUS[status] có giá trị) → chống giá trị lạ.
    if (status && STATUS[status]) {
      conditions.push('tr.status = ?');
      params.push(status);
    }

    // Ghép phần WHERE một lần, dùng cho CẢ câu đếm lẫn câu lấy dữ liệu (hai câu phải lọc giống hệt nhau).
    let where = '';
    if (conditions.length > 0) {
      where = ' WHERE ' + conditions.join(' AND ');
    }

    // 1) Đếm tổng số dòng khớp bộ lọc. COUNT(*) AS total → MySQL trả một dòng { total: 45 }.
    const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM transfer_requests tr${where}`, params);
    // countRows[0].total có thể là chuỗi/BigInt tùy driver → Number() đổi về số thường.
    // paginate(trang xin, tổng) → { page, pageSize, offset, totalPages, ... } (xem pagination.js).
    const pagination = paginate(page, Number(countRows[0].total));

    // 2) Lấy đúng các dòng của trang này: mới nhất trước (id tự tăng nên id lớn = tạo sau).
    //    LIMIT ? = số dòng mỗi trang (20); OFFSET ? = số dòng bỏ qua ((trang - 1) × 20).
    //    [...params, a, b]: rải các giá trị lọc ra trước, rồi thêm 2 giá trị cho LIMIT và OFFSET (đúng thứ tự dấu ?).
    const [rows] = await pool.query(`${SELECT_REQUEST}${where} ORDER BY tr.id DESC LIMIT ? OFFSET ?`, [
      ...params,
      pagination.pageSize,
      pagination.offset,
    ]);

    // Gắn danh sách nguyên liệu cho các yêu cầu của trang.
    // rows.map((row) => row.id): mảng id các yêu cầu → lấy nguyên liệu của tất cả trong MỘT câu SQL.
    const itemsByRequest = await TransferRequest.itemsFor(rows.map((row) => row.id));
    // Mỗi yêu cầu thêm thuộc tính items (mảng dòng nguyên liệu).
    const rowsWithItems = rows.map((row) => ({ ...row, items: itemsByRequest.get(row.id) || [] }));
    // Trả cả dòng dữ liệu lẫn thông tin phân trang để controller đưa xuống view.
    return { rows: rowsWithItems, pagination };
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
    // JOIN ingredients để lấy mã, tên, đơn vị, mức tối thiểu của nguyên liệu.
    const [rows] = await conn.query(
      `SELECT ti.*, i.code AS ingredient_code, i.name AS ingredient_name, i.unit, i.min_quantity
         FROM transfer_items ti
         JOIN ingredients i ON i.id = ti.ingredient_id
        WHERE ti.request_id IN (?)
        ORDER BY i.name`,
      [requestIds],
    );
    // Gom các dòng theo request_id: chưa có mảng thì tạo mảng rỗng, rồi push dòng vào.
    for (const row of rows) {
      if (!result.has(row.request_id)) {
        result.set(row.request_id, []);
      }
      result.get(row.request_id).push(row);
    }
    return result;
  },

  /** Chi tiết một yêu cầu + kiểm tra người dùng có quyền xem không. */
  // Dùng cho trang chi tiết /transfers/:id và form cập nhật.
  async findForUser(user, id) {
    // ${SELECT_REQUEST}: chèn câu SELECT chung vào template string, nối thêm điều kiện theo id.
    const [rows] = await pool.query(`${SELECT_REQUEST} WHERE tr.id = ?`, [id]);
    if (rows.length === 0) {
      throw notFound('Không tìm thấy yêu cầu điều phối');
    }
    const request = rows[0];
    // Quản lý chi nhánh khác mở yêu cầu không liên quan → 403.
    if (!canViewRequest(user, request)) {
      throw forbidden('Yêu cầu này không thuộc chi nhánh của bạn');
    }
    const itemsByRequest = await TransferRequest.itemsFor([request.id]);
    return { ...request, items: itemsByRequest.get(request.id) || [] };
  },

  /** Phiếu xuất và phiếu nhập sinh ra từ yêu cầu (mỗi loại tối đa 1 phiếu — request_id UNIQUE). */
  // Dùng ở trang chi tiết để hiện liên kết tới phiếu xuất / phiếu nhập.
  async slipsFor(requestId) {
    // Phiếu xuất của yêu cầu (kèm tên kho xuất).
    const [exportRows] = await pool.query(
      `SELECT s.*, w.name AS warehouse_name
         FROM export_slips s JOIN warehouses w ON w.id = s.warehouse_id
        WHERE s.request_id = ?`,
      [requestId],
    );
    // Phiếu nhập của yêu cầu (kèm tên kho nhận).
    const [importRows] = await pool.query(
      `SELECT s.*, w.name AS warehouse_name
         FROM import_slips s JOIN warehouses w ON w.id = s.warehouse_id
        WHERE s.request_id = ?`,
      [requestId],
    );
    // Chưa có phiếu → null.
    return { exportSlip: exportRows[0] || null, importSlip: importRows[0] || null };
  },

  /**
   * UC20 — TẠO YÊU CẦU.
   * Kiểm tra dữ liệu và trạng thái chi nhánh TRƯỚC khi mở transaction (sai thì từ chối ngay, không giữ khóa).
   * Sau đó trong MỘT transaction: tạo yêu cầu "Chờ duyệt" + các dòng nguyên liệu + nhật ký.
   */
  // user: người tạo (req.user); input: { reason, items } từ form.
  async create(user, input) {
    // Chủ chuỗi không có branchId → không được tạo.
    if (!user.branchId) {
      throw forbidden('Chỉ quản lý chi nhánh được tạo yêu cầu điều phối');
    }
    // Kiểm tra form; lỗi thì validateInput ném 400 và hàm dừng tại đây.
    const data = await validateInput(input);

    // 12.8: chi nhánh đã ngừng hoạt động thì không tạo được yêu cầu.
    const warehouse = await Warehouse.findMainByBranch(user.branchId);
    if (!warehouse) {
      throw conflict('Chi nhánh của bạn đang ngừng hoạt động, không thể tạo yêu cầu điều phối');
    }

    // Truyền một hàm async (conn) => {...} cho withTransaction; mọi câu SQL bên trong dùng chung giao dịch.
    return withTransaction(async (conn) => {
      // Sinh mã hiển thị DP-yymmdd-XXXXX rồi thêm yêu cầu; lỡ trùng mã thì tự sinh mã khác (xem codes.js).
      // Cột status mặc định 'PENDING_APPROVAL' và version = 1 (giá trị mặc định của bảng).
      // [TỐI ƯU 2026-12-07] câu INSERT được bọc trong một hàm nhận newCode, để insertWithUniqueCode gọi lại khi trùng.
      // { code, result }: lấy 2 thuộc tính từ kết quả trả về (cú pháp "destructuring").
      const { code, result } = await insertWithUniqueCode('DP', async (newCode) => {
        // [insertResult]: phần tử đầu của mảng mysql2 trả về = thông tin câu INSERT (có insertId).
        const [insertResult] = await conn.query(
          'INSERT INTO transfer_requests (code, requester_branch_id, reason, created_by) VALUES (?, ?, ?, ?)',
          [newCode, user.branchId, data.reason, user.id],
        );
        return insertResult;
      });
      // result.insertId: id tự tăng MySQL vừa cấp cho dòng mới.
      const request = { id: result.insertId, code };

      // Thêm các dòng nguyên liệu.
      await insertItems(conn, request.id, data.items);
      // Ghi nhật ký "Tạo yêu cầu", trạng thái sau = Chờ duyệt.
      await AuditLog.write(conn, {
        request,
        action: 'CREATED',
        user,
        toStatus: STATUS.PENDING_APPROVAL,
        details: { reason: data.reason, items: data.items },
      });
      // Trả { id, code } cho controller để chuyển sang trang chi tiết và hiện thông báo kèm mã.
      return request;
    });
  },

  /**
   * UC22 — CẬP NHẬT YÊU CẦU (chỉ khi "Chờ duyệt"; trạng thái giữ nguyên — BR080).
   * Cách cập nhật danh sách: xóa hết dòng cũ rồi ghi lại dòng mới (đơn giản, không sót).
   */
  // id: mã yêu cầu trên URL; version: phiên bản form gửi lên; input: { reason, items } mới.
  async update(user, id, version, input) {
    // Kiểm tra form trước, ngoài transaction.
    const data = await validateInput(input, { updating: true });

    return withTransaction(async (conn) => {
      // Đọc + khóa dòng yêu cầu.
      const row = await lockRequest(conn, id);
      // Chỉ quản lý của chi nhánh đã tạo yêu cầu được sửa.
      if (!managesBranch(user, row.requester_branch_id)) {
        throw forbidden('Chỉ quản lý chi nhánh tạo yêu cầu được cập nhật');
      }
      assertPending(row); // 11.7
      assertVersion(row, version); // 11.8

      // Lưu nội dung cũ để ghi nhật ký "trước / sau".
      const itemsByRequest = await TransferRequest.itemsFor([row.id], conn);
      const oldItems = itemsByRequest.get(row.id) || [];

      // Cập nhật lý do + tăng version (để form khác đang mở biết dữ liệu đã đổi).
      await conn.query('UPDATE transfer_requests SET reason = ?, version = version + 1 WHERE id = ?', [data.reason, row.id]);
      // Xóa toàn bộ dòng nguyên liệu cũ...
      await conn.query('DELETE FROM transfer_items WHERE request_id = ?', [row.id]);
      // ...rồi thêm lại danh sách mới.
      await insertItems(conn, row.id, data.items);

      // Nhật ký "Cập nhật": trạng thái trước = sau (không đổi), details lưu before / after.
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

      // Lấy danh sách nguyên liệu để lưu vào nhật ký (sau khi xóa sẽ không còn).
      const itemsByRequest = await TransferRequest.itemsFor([row.id], conn);
      const items = itemsByRequest.get(row.id) || [];

      // Nhật ký "Xóa yêu cầu" lưu lý do + nguyên liệu đã xóa.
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
      // Xóa yêu cầu; transfer_items xóa theo tự động (ON DELETE CASCADE).
      await conn.query('DELETE FROM transfer_requests WHERE id = ?', [row.id]);
      // Trả dòng đã xóa để controller lấy mã (row.code) cho thông báo.
      return row;
    });
  },

  /**
   * UC25 bước 5 — DANH SÁCH CHI NHÁNH CÓ THỂ CẤP HÀNG.
   * Với mỗi chi nhánh khác đang hoạt động: tính từng dòng nguyên liệu theo kho chính của chi nhánh đó.
   * Chi nhánh "đáp ứng" khi MỌI nguyên liệu đều đáp ứng (BR084: một chi nhánh cấp toàn bộ danh sách).
   */
  // request: yêu cầu đã có items (từ findForUser). Chỉ đọc, không khóa.
  async eligibleSuppliers(request, conn = pool) {
    // Các chi nhánh đang hoạt động, trừ chính chi nhánh yêu cầu ("<>" = khác).
    const [branches] = await conn.query(
      "SELECT * FROM branches WHERE status = 'ACTIVE' AND id <> ? ORDER BY name",
      [request.requester_branch_id],
    );
    // Mảng mã nguyên liệu của yêu cầu.
    const ingredientIds = request.items.map((item) => item.ingredient_id);

    const suppliers = [];
    for (const branch of branches) {
      const warehouse = await Warehouse.findMainByBranch(branch.id, conn);
      if (!warehouse) {
        continue; // chi nhánh chưa có kho thì không thể cấp hàng
      }
      // Tồn khả dụng của kho chi nhánh này.
      const stock = await availableQuantities(conn, warehouse.id, ingredientIds);
      // Kiểm tra từng dòng nguyên liệu.
      const lines = request.items.map((item) => checkLine(item, stock));
      // every(...): true khi MỌI dòng đều ok.
      const eligible = lines.every((line) => line.ok);

      // Kết quả cho view: thông tin chi nhánh + tên kho + từng dòng + đáp ứng hay không.
      suppliers.push({ ...branch, warehouseName: warehouse.name, lines, eligible });
    }
    return suppliers;
  },

  /**
   * UC25 — DUYỆT: chủ chuỗi chọn CHI NHÁNH cung cấp.
   * Trong MỘT transaction: kiểm tra lại điều kiện (có khóa) → "Đã duyệt" → tạo phiếu xuất "Chờ xuất" (BR087).
   * Tồn kho CHƯA thay đổi; hàng chỉ bị trừ khi chi nhánh cấp xác nhận xuất (UC23).
   */
  // supplierBranchId: chi nhánh cung cấp chủ chuỗi chọn trên form.
  async approve(user, id, version, supplierBranchId) {
    // Kiểm tra quyền lần nữa ở model (route đã chặn bằng ownerOnly) — phòng khi hàm bị gọi từ nơi khác.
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

      // Câu thông báo dùng chung cho các trường hợp chi nhánh không còn đáp ứng.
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
      // lock: true → khóa dòng tồn (FOR UPDATE) và phần đã hứa (FOR SHARE) đến hết giao dịch.
      const stock = await availableQuantities(conn, warehouse.id, ingredientIds, { lock: true });

      // Gom các dòng KHÔNG đáp ứng.
      const shortLines = [];
      for (const item of items) {
        const line = checkLine(item, stock);
        if (!line.ok) {
          shortLines.push(line);
        }
      }
      // Có dòng thiếu → báo lỗi 409 kèm danh sách nguyên liệu thiếu (controller hiện dưới thông báo).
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
      // NOW(): thời điểm hiện tại của MySQL; version + 1 vì dữ liệu đã đổi.
      await conn.query(
        `UPDATE transfer_requests
            SET status = 'APPROVED', supplier_branch_id = ?, supplier_warehouse_id = ?,
                approved_by = ?, approved_at = NOW(), version = version + 1
          WHERE id = ?`,
        [warehouse.branch_id, warehouse.id, user.id, row.id],
      );

      // Tạo phiếu xuất "Chờ xuất" cho chi nhánh cấp.
      // branch_id của phiếu xuất = chi nhánh cấp → quản lý chi nhánh đó mới xác nhận được (canConfirmSlip).
      // [TỐI ƯU 2026-12-07] mã PX-... sinh và INSERT qua insertWithUniqueCode: lỡ trùng mã thì tự sinh lại.
      // Hàm mũi tên không có ngoặc nhọn → tự trả về kết quả conn.query(...).
      // { code: exportSlipCode }: lấy thuộc tính code và ĐẶT TÊN biến là exportSlipCode (dùng cho nhật ký + thông báo bên dưới).
      const { code: exportSlipCode } = await insertWithUniqueCode('PX', (newCode) =>
        conn.query('INSERT INTO export_slips (code, request_id, branch_id, warehouse_id) VALUES (?, ?, ?, ?)', [
          newCode,
          row.id,
          warehouse.branch_id,
          warehouse.id,
        ]),
      );

      // Nhật ký "Duyệt": Chờ duyệt → Đã duyệt.
      await AuditLog.write(conn, {
        request: row,
        action: 'APPROVED',
        user,
        fromStatus: row.status,
        toStatus: STATUS.APPROVED,
        details: { supplierBranchId: warehouse.branch_id, warehouse: warehouse.name, exportSlip: exportSlipCode },
      });
      // Trả về kèm mã phiếu xuất để controller hiện "Đã duyệt..., tạo phiếu xuất PX-...".
      return { ...row, exportSlipCode };
    });
  },

  /** UC25 nhánh 7.1 — TỪ CHỐI: bắt buộc có lý do 5–500 ký tự (BR086). */
  async reject(user, id, version, reason) {
    if (!isOwner(user)) {
      throw forbidden('Chỉ chủ chuỗi được từ chối yêu cầu điều phối');
    }
    // Kiểm tra lý do từ chối trước khi mở giao dịch.
    const cleanReason = checkReason(reason, 'rejectionReason'); // 7.1.3a

    return withTransaction(async (conn) => {
      const row = await lockRequest(conn, id);
      assertPending(row);
      assertVersion(row, version);

      // Chuyển "Từ chối", lưu lý do, người từ chối, thời điểm; tăng version.
      await conn.query(
        `UPDATE transfer_requests
            SET status = 'REJECTED', rejection_reason = ?, rejected_by = ?, rejected_at = NOW(), version = version + 1
          WHERE id = ?`,
        [cleanReason, user.id, row.id],
      );
      // Nhật ký "Từ chối": Chờ duyệt → Từ chối.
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

// Xuất mặc định; inventory.model.js xuất lại với tên TransferRequest.
export default TransferRequest;
