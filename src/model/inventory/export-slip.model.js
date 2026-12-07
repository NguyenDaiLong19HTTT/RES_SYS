// ============================================================================
// FILE: src/model/inventory/export-slip.model.js
// VAI TRÒ: MODEL PHIẾU XUẤT KHO (UC23): danh sách phiếu, chi tiết phiếu, xác nhận xuất kho.
// AI DÙNG: inventory-slip.controller.js (qua inventory.model.js với tên ExportSlip, khi kind = 'export').
// Trong sequence diagram, file này là lớp thực thể M_PhieuXuat.
// ============================================================================
// pool: đọc dữ liệu; withTransaction: chạy phần xác nhận xuất trong một giao dịch.
import { pool, withTransaction } from '../../config/inventory-db.js';
// Lỗi nghiệp vụ: 403 không quyền, 404 không thấy, 409 sai trạng thái / thiếu hàng.
import { forbidden, notFound, conflict } from '../../utils/inventory/AppError.js';
// Đổi số lượng qua lại số nguyên phần nghìn.
import { toMilli, fromMilli } from '../../utils/inventory/quantity.js';
// Sinh mã phiếu nhập PN-... rồi INSERT khi xuất kho xong; lỡ trùng mã thì tự sinh lại.
// [TỐI ƯU 2026-12-07] trước đây import makeCode và tự INSERT, trùng mã là báo lỗi.
import { insertWithUniqueCode } from '../../utils/inventory/codes.js';
// [TỐI ƯU 2026-12-07] paginate: tính số trang, OFFSET... cho danh sách phiếu có phân trang.
import { paginate } from '../../utils/inventory/pagination.js';
// isOwner: chủ chuỗi xem được mọi phiếu; canConfirmSlip: người này có được bấm "Xác nhận" không.
import { isOwner, canConfirmSlip } from '../../utils/inventory/permissions.js';
// Model khác mà file này PHỤ THUỘC:
// TransferRequest.itemsFor: lấy danh sách nguyên liệu của yêu cầu (phiếu không có bảng chi tiết riêng).
import TransferRequest from './transfer-request.model.js';
// StockBalance: đọc tồn (có khóa) và trừ tồn + ghi sổ biến động.
import StockBalance from './stock-balance.model.js';
// Warehouse: kiểm tra chi nhánh cấp còn hoạt động, tìm kho nhận của chi nhánh yêu cầu.
import Warehouse from './warehouse.model.js';
// AuditLog: ghi nhật ký "Xác nhận xuất kho".
import AuditLog from './audit-log.model.js';

/**
 * PHIẾU XUẤT KHO — UC23.
 * Tạo tự động khi chủ chuỗi duyệt (UC25). Quản lý chi nhánh CẤP hàng xác nhận xuất → trừ kho.
 * export_slips.branch_id = chi nhánh cấp; warehouse_id = kho chính của chi nhánh cấp.
 * Phiếu KHÔNG có bảng chi tiết riêng: nguyên liệu và số lượng lấy đúng từ transfer_items của yêu cầu (BR088).
 */

// Câu SELECT dùng chung: phiếu xuất + tên kho + thông tin yêu cầu + tên 2 chi nhánh + người xác nhận.
// LEFT JOIN accounts: phiếu chưa xác nhận thì confirmed_by = NULL, vẫn phải lấy được phiếu.
const SELECT_EXPORT_SLIP = `
  SELECT s.*,
         w.name    AS warehouse_name,
         tr.code   AS request_code,
         tr.reason AS request_reason,
         tr.status AS request_status,
         tr.requester_branch_id,
         tr.supplier_branch_id,
         rb.name   AS requester_name,
         sb.name   AS supplier_name,
         u.email   AS confirmed_by_name
    FROM export_slips s
    JOIN warehouses w ON w.id = s.warehouse_id
    JOIN transfer_requests tr ON tr.id = s.request_id
    JOIN branches rb ON rb.id = tr.requester_branch_id
    JOIN branches sb ON sb.id = tr.supplier_branch_id
    LEFT JOIN accounts u ON u.id = s.confirmed_by`;

const ExportSlip = {
  // Trạng thái phiếu (cột export_slips.status) → chữ hiển thị.
  STATUS_LABELS: { PENDING: 'Chờ xuất', CONFIRMED: 'Đã xuất' },

  /**
   * Danh sách phiếu xuất (UC23 bước 5): phiếu chờ xuất lên đầu, CÓ PHÂN TRANG (20 phiếu/trang).
   * Quản lý chỉ thấy phiếu của chi nhánh mình (chi nhánh cấp — BR076); chủ chuỗi thấy tất cả.
   * [TỐI ƯU 2026-12-07] Trước đây lấy HẾT phiếu (không giới hạn). Bây giờ: COUNT(*) để biết số trang,
   * rồi LIMIT/OFFSET chỉ lấy phiếu của trang đang xem. Trả về { rows, pagination }.
   */
  // status: 'PENDING' | 'CONFIRMED' | '' (tất cả) — controller mặc định 'PENDING'.
  // page: số trang từ URL (?page=2).
  async list(user, { status, page } = {}) {
    // Gom điều kiện WHERE và tham số tương ứng.
    const conditions = [];
    const params = [];
    if (!isOwner(user)) {
      conditions.push('s.branch_id = ?');
      params.push(user.branchId);
    }
    // Chỉ nhận đúng 2 giá trị hợp lệ; giá trị khác (hoặc '') → không lọc.
    if (status === 'PENDING' || status === 'CONFIRMED') {
      conditions.push('s.status = ?');
      params.push(status);
    }

    // Phần WHERE dùng chung cho câu đếm và câu lấy dữ liệu.
    let where = '';
    if (conditions.length > 0) {
      where = ' WHERE ' + conditions.join(' AND ');
    }

    // 1) Đếm số phiếu khớp bộ lọc (chỉ cần bảng export_slips, không cần JOIN) → tính số trang.
    const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM export_slips s${where}`, params);
    const pagination = paginate(page, Number(countRows[0].total));

    // 2) Lấy phiếu của trang này.
    // s.status = 'PENDING' cho kết quả 1 (đúng) / 0 (sai); DESC → phiếu chờ xuất lên trước, rồi mới nhất trước.
    // LIMIT ? OFFSET ?: chỉ lấy 20 phiếu, bỏ qua các phiếu của những trang trước.
    const [rows] = await pool.query(
      `${SELECT_EXPORT_SLIP}${where} ORDER BY s.status = 'PENDING' DESC, s.id DESC LIMIT ? OFFSET ?`,
      [...params, pagination.pageSize, pagination.offset],
    );
    // Lấy nguyên liệu của mọi yêu cầu liên quan trong một câu SQL, gắn vào từng phiếu.
    const itemsByRequest = await TransferRequest.itemsFor(rows.map((row) => row.request_id));
    const rowsWithItems = rows.map((row) => ({ ...row, items: itemsByRequest.get(row.request_id) || [] }));
    // Trả dữ liệu + thông tin phân trang cho controller.
    return { rows: rowsWithItems, pagination };
  },

  /** Chi tiết phiếu (UC23 bước 7): từng nguyên liệu kèm tồn hiện tại → tồn sau khi xuất. */
  async findForUser(user, id) {
    const [rows] = await pool.query(`${SELECT_EXPORT_SLIP} WHERE s.id = ?`, [id]);
    if (rows.length === 0) {
      throw notFound('Không tìm thấy phiếu xuất');
    }
    const slip = rows[0];
    // Quản lý chi nhánh khác (không phải chi nhánh cấp) → 403.
    if (!isOwner(user) && String(user.branchId) !== String(slip.branch_id)) {
      throw forbidden('Phiếu xuất không thuộc chi nhánh của bạn');
    }

    // Danh sách nguyên liệu của yêu cầu.
    const itemsByRequest = await TransferRequest.itemsFor([slip.request_id]);
    const items = itemsByRequest.get(slip.request_id) || [];
    const ingredientIds = items.map((item) => item.ingredient_id);
    // Tồn hiện tại của kho xuất (chỉ đọc, không khóa → truyền pool thay cho connection).
    const onHand = await StockBalance.quantities(pool, slip.warehouse_id, ingredientIds);

    // Tính "tồn hiện tại" và "tồn sau khi xuất" cho từng dòng để view hiển thị.
    const lines = [];
    for (const item of items) {
      const current = onHand.get(item.ingredient_id) || 0;
      const after = current - toMilli(item.quantity);
      // short: tồn sau khi xuất âm → thiếu hàng (view tô đỏ).
      lines.push({ ...item, current: fromMilli(current), after: fromMilli(after), short: after < 0 });
    }
    // some(...): true nếu có ÍT NHẤT một dòng thiếu.
    const hasShortage = lines.some((line) => line.short);

    // canConfirm: view dùng để quyết định có hiện nút "Xác nhận xuất kho" hay không.
    return { ...slip, lines, hasShortage, canConfirm: canConfirmSlip(user, slip) };
  },

  /**
   * UC23 — XÁC NHẬN XUẤT KHO. Toàn bộ nằm trong MỘT transaction:
   *   trừ kho từng nguyên liệu → phiếu "Đã xuất" → yêu cầu "Đã xuất kho" → tạo phiếu nhập → nhật ký.
   * Lỗi ở bất kỳ bước nào → rollback, KHÔNG có thay đổi nào được ghi (không xuất một phần).
   */
  // id: mã phiếu xuất trên URL.
  async confirm(user, id) {
    return withTransaction(async (conn) => {
      // Khóa phiếu: hai lần bấm cùng lúc thì lần sau phải chờ, rồi thấy phiếu đã xác nhận (9.2).
      const [slipRows] = await conn.query('SELECT * FROM export_slips WHERE id = ? FOR UPDATE', [id]);
      if (slipRows.length === 0) {
        throw notFound('Không tìm thấy phiếu xuất');
      }
      const slip = slipRows[0];

      // Chỉ quản lý của chi nhánh cấp (slip.branch_id) được xác nhận.
      if (String(user.branchId) !== String(slip.branch_id)) {
        throw forbidden('Chỉ quản lý chi nhánh cấp hàng được xác nhận xuất kho');
      }
      // Phiếu đã "Đã xuất" → không cho xác nhận lần hai.
      if (slip.status !== 'PENDING') {
        throw conflict('Phiếu xuất đã được xác nhận trước đó'); // 9.2
      }

      // Đọc + khóa yêu cầu gốc; yêu cầu phải đang "Đã duyệt".
      const [requestRows] = await conn.query('SELECT * FROM transfer_requests WHERE id = ? FOR UPDATE', [slip.request_id]);
      const request = requestRows[0];
      if (request.status !== 'APPROVED') {
        throw conflict('Yêu cầu điều phối không còn ở trạng thái “Đã duyệt”');
      }

      // 9.3: chi nhánh cấp đã ngừng hoạt động sau khi được duyệt.
      const supplierWarehouse = await Warehouse.findMainByBranch(slip.branch_id, conn);
      if (!supplierWarehouse) {
        throw conflict('Chi nhánh cung cấp đang ngừng hoạt động, chưa thể xuất kho');
      }

      // 9.1: kiểm tra kho còn đủ TOÀN BỘ nguyên liệu (khóa dòng tồn trong lúc kiểm tra và trừ).
      const itemsByRequest = await TransferRequest.itemsFor([request.id], conn);
      const items = itemsByRequest.get(request.id) || [];
      const ingredientIds = items.map((item) => item.ingredient_id);
      // lock: true → SELECT ... FOR UPDATE các dòng tồn của kho xuất.
      const onHand = await StockBalance.quantities(conn, slip.warehouse_id, ingredientIds, { lock: true });

      // Gom nguyên liệu không đủ (tồn < số lượng cần xuất).
      const shortages = [];
      for (const item of items) {
        const have = onHand.get(item.ingredient_id) || 0;
        if (have < toMilli(item.quantity)) {
          shortages.push({ name: item.ingredient_name, required: item.quantity, available: fromMilli(have), unit: item.unit });
        }
      }
      // Thiếu dù chỉ một nguyên liệu → dừng, rollback, không xuất một phần.
      if (shortages.length > 0) {
        throw conflict('Kho không đủ nguyên liệu để xuất. Chưa có thay đổi nào được ghi vào kho.', { details: { shortages } });
      }

      // Kho nhận của chi nhánh yêu cầu, để gắn vào phiếu nhập (v4). Lấy không xét trạng thái:
      // chi nhánh nhận vừa đóng thì vẫn có phiếu, việc nhập bị chặn ở UC24 9.2.
      const receivingWarehouse = await Warehouse.findByBranchAnyStatus(request.requester_branch_id, conn);
      if (!receivingWarehouse) {
        throw conflict('Chi nhánh yêu cầu chưa có kho để nhận nguyên liệu');
      }

      // Trừ kho từng nguyên liệu + ghi sổ biến động (BR088).
      // deltaMilli âm (-toMilli(...)) → StockBalance.apply hiểu là TRỪ.
      for (const item of items) {
        await StockBalance.apply(conn, {
          warehouseId: slip.warehouse_id,
          ingredientId: item.ingredient_id,
          deltaMilli: -toMilli(item.quantity),
          sourceType: 'EXPORT_SLIP',
          sourceId: slip.id,
          userId: user.id,
        });
      }

      // Phiếu xuất → "Đã xuất", ghi người xác nhận và thời điểm.
      await conn.query("UPDATE export_slips SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = NOW() WHERE id = ?", [
        user.id,
        slip.id,
      ]);
      // Yêu cầu → "Đã xuất kho", tăng version.
      await conn.query("UPDATE transfer_requests SET status = 'EXPORTED', version = version + 1 WHERE id = ?", [request.id]);

      // Tạo phiếu nhập "Chờ nhập" cho chi nhánh yêu cầu, GẮN SẴN kho nhận (BR089).
      // branch_id của phiếu nhập = chi nhánh yêu cầu → quản lý chi nhánh đó xác nhận nhập (UC24).
      // [TỐI ƯU 2026-12-07] mã PN-... sinh và INSERT qua insertWithUniqueCode: lỡ trùng mã thì tự sinh lại.
      // { code: importSlipCode }: lấy thuộc tính code, đặt tên biến importSlipCode (dùng cho nhật ký và thông báo).
      const { code: importSlipCode } = await insertWithUniqueCode('PN', (newCode) =>
        conn.query('INSERT INTO import_slips (code, request_id, branch_id, warehouse_id) VALUES (?, ?, ?, ?)', [
          newCode,
          request.id,
          request.requester_branch_id,
          receivingWarehouse.id,
        ]),
      );

      // Nhật ký "Xác nhận xuất kho": Đã duyệt → Đã xuất kho.
      await AuditLog.write(conn, {
        request,
        action: 'EXPORT_CONFIRMED',
        user,
        fromStatus: 'APPROVED',
        toStatus: 'EXPORTED',
        details: { exportSlip: slip.code, importSlip: importSlipCode },
      });
      // Trả phiếu xuất + mã phiếu nhập vừa tạo.
      return { ...slip, importCode: importSlipCode };
    });
  },
};

// Xuất mặc định; inventory.model.js xuất lại với tên ExportSlip.
export default ExportSlip;
