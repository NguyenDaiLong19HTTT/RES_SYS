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
class AppError extends Error {
  constructor(status, message, options = {}) {
    super(message);
    this.status = status;
    this.field = options.field;
    this.details = options.details;
  }
}

function badRequest(message, options) {
  return new AppError(400, message, options);
}

function forbidden(message = 'Bạn không có quyền thực hiện thao tác này', options) {
  return new AppError(403, message, options);
}

function notFound(message = 'Không tìm thấy dữ liệu', options) {
  return new AppError(404, message, options);
}

function conflict(message, options) {
  return new AppError(409, message, options);
}

/**
 * Lớp bảo vệ cuối ở CSDL (trigger, CHECK, UNIQUE) chặn thao tác sai thì MySQL báo lỗi kỹ thuật.
 * Hàm này đổi lỗi đó thành câu thông báo dễ hiểu.
 */
const DB_MESSAGES = {
  INVALID_STATUS_TRANSITION: 'Trạng thái yêu cầu đã thay đổi, không thể thực hiện thao tác này.',
  REQUEST_LOCKED: 'Yêu cầu đã được duyệt hoặc từ chối, không thể chỉnh sửa hay xóa.',
  VERSION_NOT_INCREMENTED: 'Dữ liệu vừa được người khác cập nhật, vui lòng tải lại.',
  SLIP_ALREADY_CONFIRMED: 'Phiếu đã được xác nhận trước đó.',
  APPEND_ONLY: 'Dữ liệu lịch sử không được sửa hoặc xóa.',
};

function fromDbError(error) {
  // SIGNAL SQLSTATE '45000' trong trigger (xem migration 005).
  if (error.sqlState === '45000' && DB_MESSAGES[error.sqlMessage]) {
    return conflict(DB_MESSAGES[error.sqlMessage]);
  }
  if (error.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    return badRequest('Dữ liệu không thỏa ràng buộc nghiệp vụ.');
  }
  if (error.code === 'ER_DUP_ENTRY') {
    return conflict('Dữ liệu bị trùng hoặc thao tác đã được thực hiện.');
  }
  return null;
}

export { AppError, badRequest, forbidden, notFound, conflict, fromDbError };
