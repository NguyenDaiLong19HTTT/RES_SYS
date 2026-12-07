// ============================================================================
// FILE: src/model/inventory/import-slip.model.js
// VAI TRÒ: MODEL PHIẾU NHẬP KHO (UC24): danh sách phiếu, chi tiết phiếu, xác nhận nhập kho.
// AI DÙNG: inventory-slip.controller.js (qua inventory.model.js với tên ImportSlip, khi kind = 'import').
// Trong sequence diagram, file này là lớp thực thể M_PhieuNhap.
// Cấu trúc giống hệt export-slip.model.js, khác ở chỗ: CỘNG tồn thay vì trừ, và không tạo phiếu mới.
// ============================================================================
// pool: đọc dữ liệu; withTransaction: phần xác nhận nhập chạy trong một giao dịch.
import { pool, withTransaction } from '../../config/inventory-db.js';
// Lỗi nghiệp vụ: 403, 404, 409.
import { forbidden, notFound, conflict } from '../../utils/inventory/AppError.js';
// Đổi số lượng qua lại số nguyên phần nghìn.
import { toMilli, fromMilli } from '../../utils/inventory/quantity.js';
// Phân quyền xem / xác nhận phiếu.
import { isOwner, canConfirmSlip } from '../../utils/inventory/permissions.js';
// [TỐI ƯU 2026-12-07] paginate: tính số trang, OFFSET... cho danh sách phiếu có phân trang.
import { paginate } from '../../utils/inventory/pagination.js';
// Model khác mà file này PHỤ THUỘC:
// TransferRequest.itemsFor: danh sách nguyên liệu của yêu cầu.
import TransferRequest from './transfer-request.model.js';
// StockBalance: đọc tồn, khóa tồn, cộng tồn + ghi sổ biến động.
import StockBalance from './stock-balance.model.js';
// Warehouse: kiểm tra chi nhánh yêu cầu còn hoạt động.
import Warehouse from './warehouse.model.js';
// AuditLog: ghi nhật ký "Xác nhận nhập kho".
import AuditLog from './audit-log.model.js';

/**
 * PHIẾU NHẬP KHO — UC24.
 * Tạo tự động khi chi nhánh cấp xác nhận xuất (UC23), đã GẮN SẴN kho nhận (v4: mỗi chi nhánh một kho).
 * Quản lý chi nhánh YÊU CẦU xác nhận nhập → cộng kho → yêu cầu hoàn tất "Đã nhập kho".
 * import_slips.branch_id = chi nhánh yêu cầu; warehouse_id = kho chính của chi nhánh yêu cầu (NOT NULL).
 */

// Câu SELECT dùng chung: phiếu nhập + kho nhận + thông tin yêu cầu + 2 chi nhánh + kho cấp + người xác nhận.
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
  // Trạng thái phiếu nhập → chữ hiển thị.
  STATUS_LABELS: { PENDING: 'Chờ nhập', CONFIRMED: 'Đã nhập' },

  /**
   * Danh sách phiếu nhập (UC24 bước 5): phiếu chờ nhập lên đầu, CÓ PHÂN TRANG (20 phiếu/trang).
   * Quản lý chỉ thấy phiếu của chi nhánh mình (chi nhánh yêu cầu — BR076); chủ chuỗi thấy tất cả.
   * [TỐI ƯU 2026-12-07] Trước đây lấy HẾT phiếu. Bây giờ COUNT(*) + LIMIT/OFFSET, trả về { rows, pagination }.
   */
  // status: 'PENDING' | 'CONFIRMED' | '' (tất cả); page: số trang từ URL (?page=2).
  async list(user, { status, page } = {}) {
    // Gom điều kiện WHERE và tham số.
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

    // Phần WHERE dùng chung cho câu đếm và câu lấy dữ liệu.
    let where = '';
    if (conditions.length > 0) {
      where = ' WHERE ' + conditions.join(' AND ');
    }

    // 1) Đếm số phiếu khớp bộ lọc → tính số trang.
    const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM import_slips s${where}`, params);
    const pagination = paginate(page, Number(countRows[0].total));

    // 2) Lấy phiếu của trang này: phiếu chờ nhập lên đầu, rồi mới nhất trước; LIMIT/OFFSET chỉ lấy 20 phiếu.
    const [rows] = await pool.query(
      `${SELECT_IMPORT_SLIP}${where} ORDER BY s.status = 'PENDING' DESC, s.id DESC LIMIT ? OFFSET ?`,
      [...params, pagination.pageSize, pagination.offset],
    );
    // Gắn danh sách nguyên liệu cho từng phiếu (một câu SQL cho cả trang).
    const itemsByRequest = await TransferRequest.itemsFor(rows.map((row) => row.request_id));
    const rowsWithItems = rows.map((row) => ({ ...row, items: itemsByRequest.get(row.request_id) || [] }));
    // Trả dữ liệu + thông tin phân trang cho controller.
    return { rows: rowsWithItems, pagination };
  },

  /** Chi tiết phiếu (UC24 bước 7): từng nguyên liệu kèm tồn hiện tại → tồn sau khi nhập vào kho nhận. */
  async findForUser(user, id) {
    const [rows] = await pool.query(`${SELECT_IMPORT_SLIP} WHERE s.id = ?`, [id]);
    if (rows.length === 0) {
      throw notFound('Không tìm thấy phiếu nhập');
    }
    const slip = rows[0];
    // Không phải chủ chuỗi và không phải chi nhánh nhận → 403.
    if (!isOwner(user) && String(user.branchId) !== String(slip.branch_id)) {
      throw forbidden('Phiếu nhập không thuộc chi nhánh của bạn');
    }

    const itemsByRequest = await TransferRequest.itemsFor([slip.request_id]);
    const items = itemsByRequest.get(slip.request_id) || [];
    const ingredientIds = items.map((item) => item.ingredient_id);
    // Tồn hiện tại của kho nhận (chỉ đọc).
    const onHand = await StockBalance.quantities(pool, slip.warehouse_id, ingredientIds);

    // Tồn hiện tại và tồn sau khi nhập (CỘNG) cho từng dòng.
    const lines = [];
    for (const item of items) {
      const current = onHand.get(item.ingredient_id) || 0;
      const after = current + toMilli(item.quantity);
      lines.push({ ...item, current: fromMilli(current), after: fromMilli(after) });
    }

    // canConfirm: có hiện nút "Xác nhận nhập kho" hay không.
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

      // Chỉ quản lý chi nhánh yêu cầu (slip.branch_id) được xác nhận nhập.
      if (String(user.branchId) !== String(slip.branch_id)) {
        throw forbidden('Chỉ quản lý chi nhánh yêu cầu được xác nhận nhập kho');
      }
      if (slip.status !== 'PENDING') {
        throw conflict('Phiếu nhập đã được xác nhận trước đó'); // 9.1
      }

      // Đọc + khóa yêu cầu gốc; phải đang "Đã xuất kho".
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
      // Gọi chỉ để KHÓA dòng tồn (bỏ qua kết quả trả về).
      await StockBalance.quantities(conn, slip.warehouse_id, ingredientIds, { lock: true }); // khóa các dòng tồn

      // deltaMilli dương → StockBalance.apply hiểu là CỘNG.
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

      // Phiếu nhập → "Đã nhập", ghi người xác nhận và thời điểm.
      await conn.query("UPDATE import_slips SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = NOW() WHERE id = ?", [
        user.id,
        slip.id,
      ]);
      // Yêu cầu → "Đã nhập kho" (hoàn tất điều phối).
      await conn.query("UPDATE transfer_requests SET status = 'IMPORTED', version = version + 1 WHERE id = ?", [request.id]);

      // Nhật ký "Xác nhận nhập kho": Đã xuất kho → Đã nhập kho.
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

// Xuất mặc định; inventory.model.js xuất lại với tên ImportSlip.
export default ImportSlip;
