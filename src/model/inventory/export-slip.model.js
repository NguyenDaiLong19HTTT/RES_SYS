import { pool, withTransaction } from '../../config/inventory-db.js';
import { forbidden, notFound, conflict } from '../../utils/inventory/AppError.js';
import { toMilli, fromMilli } from '../../utils/inventory/quantity.js';
import { makeCode } from '../../utils/inventory/codes.js';
import { isOwner, canConfirmSlip } from '../../utils/inventory/permissions.js';
import TransferRequest from './transfer-request.model.js';
import StockBalance from './stock-balance.model.js';
import Warehouse from './warehouse.model.js';
import AuditLog from './audit-log.model.js';

/**
 * PHIẾU XUẤT KHO — UC23.
 * Tạo tự động khi chủ chuỗi duyệt (UC25). Quản lý chi nhánh CẤP hàng xác nhận xuất → trừ kho.
 * export_slips.branch_id = chi nhánh cấp; warehouse_id = kho chính của chi nhánh cấp.
 * Phiếu KHÔNG có bảng chi tiết riêng: nguyên liệu và số lượng lấy đúng từ transfer_items của yêu cầu (BR088).
 */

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
  STATUS_LABELS: { PENDING: 'Chờ xuất', CONFIRMED: 'Đã xuất' },

  /**
   * Danh sách phiếu xuất (UC23 bước 5): phiếu chờ xuất lên đầu.
   * Quản lý chỉ thấy phiếu của chi nhánh mình (chi nhánh cấp — BR076); chủ chuỗi thấy tất cả.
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

    let sql = SELECT_EXPORT_SLIP;
    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += " ORDER BY s.status = 'PENDING' DESC, s.id DESC";

    const [rows] = await pool.query(sql, params);
    const itemsByRequest = await TransferRequest.itemsFor(rows.map((row) => row.request_id));
    return rows.map((row) => ({ ...row, items: itemsByRequest.get(row.request_id) || [] }));
  },

  /** Chi tiết phiếu (UC23 bước 7): từng nguyên liệu kèm tồn hiện tại → tồn sau khi xuất. */
  async findForUser(user, id) {
    const [rows] = await pool.query(`${SELECT_EXPORT_SLIP} WHERE s.id = ?`, [id]);
    if (rows.length === 0) {
      throw notFound('Không tìm thấy phiếu xuất');
    }
    const slip = rows[0];
    if (!isOwner(user) && String(user.branchId) !== String(slip.branch_id)) {
      throw forbidden('Phiếu xuất không thuộc chi nhánh của bạn');
    }

    const itemsByRequest = await TransferRequest.itemsFor([slip.request_id]);
    const items = itemsByRequest.get(slip.request_id) || [];
    const ingredientIds = items.map((item) => item.ingredient_id);
    const onHand = await StockBalance.quantities(pool, slip.warehouse_id, ingredientIds);

    const lines = [];
    for (const item of items) {
      const current = onHand.get(item.ingredient_id) || 0;
      const after = current - toMilli(item.quantity);
      lines.push({ ...item, current: fromMilli(current), after: fromMilli(after), short: after < 0 });
    }
    const hasShortage = lines.some((line) => line.short);

    return { ...slip, lines, hasShortage, canConfirm: canConfirmSlip(user, slip) };
  },

  /**
   * UC23 — XÁC NHẬN XUẤT KHO. Toàn bộ nằm trong MỘT transaction:
   *   trừ kho từng nguyên liệu → phiếu "Đã xuất" → yêu cầu "Đã xuất kho" → tạo phiếu nhập → nhật ký.
   * Lỗi ở bất kỳ bước nào → rollback, KHÔNG có thay đổi nào được ghi (không xuất một phần).
   */
  async confirm(user, id) {
    return withTransaction(async (conn) => {
      // Khóa phiếu: hai lần bấm cùng lúc thì lần sau phải chờ, rồi thấy phiếu đã xác nhận (9.2).
      const [slipRows] = await conn.query('SELECT * FROM export_slips WHERE id = ? FOR UPDATE', [id]);
      if (slipRows.length === 0) {
        throw notFound('Không tìm thấy phiếu xuất');
      }
      const slip = slipRows[0];

      if (String(user.branchId) !== String(slip.branch_id)) {
        throw forbidden('Chỉ quản lý chi nhánh cấp hàng được xác nhận xuất kho');
      }
      if (slip.status !== 'PENDING') {
        throw conflict('Phiếu xuất đã được xác nhận trước đó'); // 9.2
      }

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
      const onHand = await StockBalance.quantities(conn, slip.warehouse_id, ingredientIds, { lock: true });

      const shortages = [];
      for (const item of items) {
        const have = onHand.get(item.ingredient_id) || 0;
        if (have < toMilli(item.quantity)) {
          shortages.push({ name: item.ingredient_name, required: item.quantity, available: fromMilli(have), unit: item.unit });
        }
      }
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

      await conn.query("UPDATE export_slips SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = NOW() WHERE id = ?", [
        user.id,
        slip.id,
      ]);
      await conn.query("UPDATE transfer_requests SET status = 'EXPORTED', version = version + 1 WHERE id = ?", [request.id]);

      // Tạo phiếu nhập "Chờ nhập" cho chi nhánh yêu cầu, GẮN SẴN kho nhận (BR089).
      const importSlipCode = makeCode('PN');
      await conn.query('INSERT INTO import_slips (code, request_id, branch_id, warehouse_id) VALUES (?, ?, ?, ?)', [
        importSlipCode,
        request.id,
        request.requester_branch_id,
        receivingWarehouse.id,
      ]);

      await AuditLog.write(conn, {
        request,
        action: 'EXPORT_CONFIRMED',
        user,
        fromStatus: 'APPROVED',
        toStatus: 'EXPORTED',
        details: { exportSlip: slip.code, importSlip: importSlipCode },
      });
      return { ...slip, importCode: importSlipCode };
    });
  },
};

export default ExportSlip;
