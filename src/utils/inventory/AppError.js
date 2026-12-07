// ============================================================================
// FILE: src/utils/inventory/AppError.js
// VAI TRÒ: định nghĩa "lỗi nghiệp vụ" dùng chung cho cả module kho.
// AI DÙNG: model (throw lỗi), controller + middleware/inventory/error-handler.js (bắt lỗi, hiện thông báo).
// ============================================================================
/**
 * LỖI NGHIỆP VỤ: lỗi có mã HTTP và câu thông báo cho người dùng.
 *   400 badRequest : người dùng nhập sai dữ liệu
 *   403 forbidden  : không có quyền
 *   404 notFound   : không tìm thấy
 *   409 conflict   : dữ liệu đúng nhưng TRẠNG THÁI hệ thống không cho phép (đã duyệt, hết hàng, ...)
 *
 * Model "ném" (throw) lỗi này; controller "bắt" (catch), hiện thông báo rồi chuyển trang.
 *   field   : ô nhập bị lỗi trên form
 *   details : dữ liệu thêm, ví dụ danh sách nguyên liệu thiếu
 */
// class AppError KẾ THỪA (extends) lớp Error có sẵn của JavaScript.
// Nhờ kế thừa: AppError có sẵn thuộc tính message, stack (vết lỗi), và dùng được với throw / try...catch.
// Ta chỉ thêm 3 thuộc tính riêng: status, field, details.
class AppError extends Error {
  // constructor chạy khi viết "new AppError(...)".
  //   status  : mã HTTP (400, 403, 404, 409)
  //   message : câu thông báo cho người dùng
  //   options : đối tượng tùy chọn { field, details }; "= {}" là giá trị mặc định khi không truyền.
  constructor(status, message, options = {}) {
    // super(message) = gọi constructor của lớp cha Error để gán this.message.
    // Bắt buộc gọi super trước khi dùng "this" trong lớp con.
    super(message);
    // Lưu mã HTTP để controller/error-handler biết trả res.status(...) bao nhiêu.
    this.status = status;
    // Tên ô nhập bị lỗi (ví dụ 'reason', 'items'), để form hiện lỗi đúng chỗ. Có thể undefined.
    this.field = options.field;
    // Dữ liệu kèm theo (ví dụ { shortages: [...] } danh sách nguyên liệu thiếu). Có thể undefined.
    this.details = options.details;
  }
}

// 4 hàm "nhà máy" (factory) bên dưới chỉ là cách viết tắt cho new AppError(mã, ...)
// để code ở model dễ đọc: throw badRequest('...') thay vì throw new AppError(400, '...').

// 400: dữ liệu người dùng nhập sai (thiếu lý do, số lượng sai...).
function badRequest(message, options) {
  return new AppError(400, message, options);
}

// 403: không có quyền. Có câu thông báo mặc định nếu không truyền message.
function forbidden(message = 'Bạn không có quyền thực hiện thao tác này', options) {
  return new AppError(403, message, options);
}

// 404: không tìm thấy (sai id trên URL, yêu cầu đã bị xóa...).
function notFound(message = 'Không tìm thấy dữ liệu', options) {
  return new AppError(404, message, options);
}

// 409: xung đột trạng thái (yêu cầu đã duyệt, phiếu đã xác nhận, người khác vừa sửa, hết hàng...).
function conflict(message, options) {
  return new AppError(409, message, options);
}

/**
 * Lớp bảo vệ cuối ở CSDL (trigger, CHECK, UNIQUE) chặn thao tác sai thì MySQL báo lỗi kỹ thuật.
 * Hàm này đổi lỗi đó thành câu thông báo dễ hiểu.
 */
// Bảng tra: mã lỗi do TRIGGER trong CSDL tự đặt (SIGNAL ... MESSAGE_TEXT = 'REQUEST_LOCKED')
// → câu tiếng Việt hiện cho người dùng.
const DB_MESSAGES = {
  // Trigger chặn đổi trạng thái sai thứ tự (ví dụ từ "Từ chối" sang "Đã duyệt").
  INVALID_STATUS_TRANSITION: 'Trạng thái yêu cầu đã thay đổi, không thể thực hiện thao tác này.',
  // Trigger chặn sửa/xóa yêu cầu đã duyệt hoặc từ chối.
  REQUEST_LOCKED: 'Yêu cầu đã được duyệt hoặc từ chối, không thể chỉnh sửa hay xóa.',
  // Trigger chặn cập nhật mà không tăng số phiên bản (version).
  VERSION_NOT_INCREMENTED: 'Dữ liệu vừa được người khác cập nhật, vui lòng tải lại.',
  // Trigger chặn xác nhận một phiếu đã xác nhận rồi.
  SLIP_ALREADY_CONFIRMED: 'Phiếu đã được xác nhận trước đó.',
  // Trigger chặn sửa/xóa bảng lịch sử (sổ biến động kho, nhật ký) — chỉ được thêm.
  APPEND_ONLY: 'Dữ liệu lịch sử không được sửa hoặc xóa.',
};

// Nhận một lỗi bất kỳ từ thư viện mysql2, trả về AppError tương ứng, hoặc null nếu không nhận ra.
function fromDbError(error) {
  // SIGNAL SQLSTATE '45000' trong trigger (xem migration 005).
  // sqlState '45000' = lỗi do người viết trigger tự phát ra; sqlMessage = mã như 'REQUEST_LOCKED'.
  if (error.sqlState === '45000' && DB_MESSAGES[error.sqlMessage]) {
    return conflict(DB_MESSAGES[error.sqlMessage]);
  }
  // Vi phạm ràng buộc CHECK của bảng (ví dụ số lượng <= 0) → coi là dữ liệu sai (400).
  if (error.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    return badRequest('Dữ liệu không thỏa ràng buộc nghiệp vụ.');
  }
  // Trùng khóa UNIQUE (ví dụ trùng mã phiếu, hoặc 1 yêu cầu có 2 phiếu xuất) → 409.
  if (error.code === 'ER_DUP_ENTRY') {
    return conflict('Dữ liệu bị trùng hoặc thao tác đã được thực hiện.');
  }
  // Không phải lỗi nghiệp vụ quen thuộc → để error-handler coi là lỗi hệ thống 500.
  return null;
}

// Xuất (export) để file khác import: import { badRequest, conflict } from '../../utils/inventory/AppError.js'.
export { AppError, badRequest, forbidden, notFound, conflict, fromDbError };
