import { pool } from '../../config/inventory-db.js';

/**
 * NHẬT KÝ THAO TÁC của yêu cầu điều phối: ai làm gì, lúc nào, trạng thái đổi từ đâu sang đâu.
 * - Ghi TRONG CÙNG transaction với thay đổi: thay đổi thành công thì chắc chắn có nhật ký,
 *   thay đổi bị hủy (rollback) thì nhật ký cũng bị hủy.
 * - Không được sửa/xóa (trigger APPEND_ONLY ở migration 005).
 * - Cột request_id KHÔNG có khóa ngoại: yêu cầu bị xóa (UC21) thì nhật ký vẫn còn để tra lại.
 */

const ACTION_LABELS = {
  CREATED: 'Tạo yêu cầu',
  UPDATED: 'Cập nhật yêu cầu',
  DELETED: 'Xóa yêu cầu',
  APPROVED: 'Duyệt yêu cầu',
  REJECTED: 'Từ chối yêu cầu',
  EXPORT_CONFIRMED: 'Xác nhận xuất kho',
  IMPORT_CONFIRMED: 'Xác nhận nhập kho',
};

const AuditLog = {
  ACTION_LABELS,

  /** Ghi một dòng nhật ký. `conn` là kết nối của transaction đang chạy. */
  async write(conn, { request, action, user, fromStatus = null, toStatus = null, details = null }) {
    let detailsJson = null;
    if (details) {
      detailsJson = JSON.stringify(details);
    }
    await conn.query(
      `INSERT INTO audit_logs (request_id, request_code, action, actor_id, actor_role, actor_branch_id, from_status, to_status, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [request.id, request.code, action, user.id, user.role, user.branchId || null, fromStatus, toStatus, detailsJson],
    );
  },

  /** Nhật ký của một yêu cầu, cũ trước mới sau (hiện trên trang chi tiết). */
  async forRequest(requestId) {
    const [rows] = await pool.query(
      `SELECT a.*, u.email AS actor_name, b.name AS actor_branch_name
         FROM audit_logs a
         JOIN accounts u ON u.id = a.actor_id
         LEFT JOIN branches b ON b.id = a.actor_branch_id
        WHERE a.request_id = ?
        ORDER BY a.id`,
      [requestId],
    );
    return rows;
  },
};

export default AuditLog;
