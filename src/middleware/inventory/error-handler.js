// ============================================================================
// FILE: src/middleware/inventory/error-handler.js
// VAI TRÒ: xử lý LỖI tập trung cho module kho (trang 404 và trang lỗi chung).
// AI DÙNG: inventory.routes.js (bọc controller bằng asyncHandler, gắn notFoundHandler + errorHandler cuối router);
//          controller dùng normalize() để đổi lỗi CSDL thành AppError trước khi hiện thông báo.
// ============================================================================
// AppError: lớp lỗi nghiệp vụ; fromDbError: đổi lỗi kỹ thuật của MySQL thành AppError.
import { AppError, fromDbError } from '../../utils/inventory/AppError.js';

/**
 * Bọc controller async: nếu controller ném lỗi, chuyển lỗi cho errorHandler bên dưới.
 * (Express 5 đã tự làm việc này; giữ hàm bọc để luồng xử lý lỗi nhìn thấy rõ trong route.)
 */
// controller: hàm controller (thường là async). Trả về một hàm mới có cùng dạng (req, res, next).
function asyncHandler(controller) {
  return function handle(req, res, next) {
    // Promise.resolve(...) đảm bảo luôn có Promise (dù controller có async hay không);
    // .catch(next): nếu Promise lỗi → gọi next(lỗi) → Express chuyển tới errorHandler.
    Promise.resolve(controller(req, res, next)).catch(next);
  };
}

/** Đưa mọi lỗi về dạng AppError nếu có thể (lỗi từ trigger/CHECK của CSDL → thông báo dễ hiểu). */
function normalize(error) {
  // instanceof: kiểm tra error có được tạo từ lớp AppError không. Đã là AppError → giữ nguyên.
  if (error instanceof AppError) {
    return error;
  }
  // Thử đổi lỗi MySQL quen thuộc (trigger, CHECK, trùng khóa) thành AppError.
  const converted = fromDbError(error);
  if (converted) {
    return converted;
  }
  // Không đổi được → trả lỗi gốc (sẽ thành lỗi 500).
  return error;
}

// Trang 404: không có route nào khớp đường dẫn, hoặc :id không phải số.
function notFoundHandler(req, res) {
  res.status(404).render('inventory/error', {
    title: 'Không tìm thấy trang',
    status: 404,
    message: 'Đường dẫn không tồn tại.',
  });
}

/**
 * Xử lý lỗi cuối cùng của module kho.
 * - Lỗi nghiệp vụ (AppError): hiện đúng mã và câu thông báo.
 * - Lỗi lạ (lỗi lập trình, mất kết nối CSDL): ghi log, hiện 500 chung chung (không lộ chi tiết kỹ thuật).
 * Express nhận biết hàm xử lý lỗi nhờ ĐỦ 4 tham số, nên phải giữ tham số next dù không dùng.
 */
// Dòng eslint-disable bên dưới: báo công cụ kiểm tra code bỏ qua cảnh báo "biến next không dùng".
// eslint-disable-next-line no-unused-vars
function errorHandler(error, req, res, next) {
  const appError = normalize(error);
  // Không phải lỗi nghiệp vụ → lỗi hệ thống.
  if (!(appError instanceof AppError)) {
    // In chi tiết lỗi ra màn hình console của server để lập trình viên sửa.
    console.error(error);
    return res.status(500).render('inventory/error', {
      title: 'Lỗi hệ thống',
      status: 500,
      message: 'Có lỗi xảy ra, vui lòng thử lại sau.',
    });
  }
  // Lỗi nghiệp vụ → dùng đúng mã (400/403/404/409) và câu thông báo của lỗi.
  res.status(appError.status).render('inventory/error', {
    title: 'Không thực hiện được',
    status: appError.status,
    message: appError.message,
  });
}

// Xuất cho routes và controller dùng.
export { asyncHandler, normalize, notFoundHandler, errorHandler };
