// ============================================================================
// FILE: src/model/inventory/audit-log.model.js
// VAI TRÒ: ghi và đọc NHẬT KÝ THAO TÁC của yêu cầu điều phối (bảng audit_logs).
// AI DÙNG: transfer-request.model.js (tạo, sửa, xóa, duyệt, từ chối), export-slip.model.js (xuất kho),
//          import-slip.model.js (nhập kho) gọi write(); inventory-transfer.controller.js gọi forRequest()
//          để hiện mục "Lịch sử" trên trang chi tiết.
// ============================================================================
// pool: bể kết nối MySQL dùng chung (cho hàm đọc forRequest).
import { pool } from '../../config/inventory-db.js';

/**
 * NHẬT KÝ THAO TÁC của yêu cầu điều phối: ai làm gì, lúc nào, trạng thái đổi từ đâu sang đâu.
 * - Ghi TRONG CÙNG transaction với thay đổi: thay đổi thành công thì chắc chắn có nhật ký,
 *   thay đổi bị hủy (rollback) thì nhật ký cũng bị hủy.
 * - Không được sửa/xóa (trigger APPEND_ONLY ở migration 005).
 * - Cột request_id KHÔNG có khóa ngoại: yêu cầu bị xóa (UC21) thì nhật ký vẫn còn để tra lại.
 */

// Mã thao tác (lưu ở cột action) → tên tiếng Việt để hiện trên giao diện.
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
  // Viết tắt của ACTION_LABELS: ACTION_LABELS → để view dùng AuditLog.ACTION_LABELS.
  ACTION_LABELS,

  /** Ghi một dòng nhật ký. `conn` là kết nối của transaction đang chạy. */
  // Tham số thứ 2 là MỘT đối tượng, tách ngay ra các biến (destructuring):
  //   request   : dòng yêu cầu ({ id, code, ... })
  //   action    : mã thao tác ('CREATED', 'APPROVED', ...)
  //   user      : người thao tác (req.user)
  //   fromStatus, toStatus : trạng thái trước / sau (mặc định null nếu không đổi trạng thái)
  //   details   : dữ liệu thêm (ví dụ nội dung trước/sau khi sửa), mặc định null
  async write(conn, { request, action, user, fromStatus = null, toStatus = null, details = null }) {
    // Cột details kiểu JSON: đổi đối tượng JavaScript thành chuỗi JSON trước khi lưu.
    let detailsJson = null;
    if (details) {
      detailsJson = JSON.stringify(details);
    }
    // Thêm một dòng nhật ký; 9 dấu "?" lần lượt nhận 9 giá trị trong mảng tham số.
    // user.branchId || null: chủ chuỗi không thuộc chi nhánh nào → lưu null.
    await conn.query(
      `INSERT INTO audit_logs (request_id, request_code, action, actor_id, actor_role, actor_branch_id, from_status, to_status, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [request.id, request.code, action, user.id, user.role, user.branchId || null, fromStatus, toStatus, detailsJson],
    );
  },

  /** Nhật ký của một yêu cầu, cũ trước mới sau (hiện trên trang chi tiết). */
  async forRequest(requestId) {
    // JOIN accounts để lấy email người thao tác (actor_name);
    // LEFT JOIN branches vì chủ chuỗi không có chi nhánh (actor_branch_id = null) vẫn phải hiện dòng nhật ký.
    // ORDER BY a.id: id tăng dần = thứ tự thời gian ghi.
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

// Xuất mặc định.
export default AuditLog;
