import { AppError, fromDbError } from '../../utils/inventory/AppError.js';

/**
 * Bọc controller async: nếu controller ném lỗi, chuyển lỗi cho errorHandler bên dưới.
 * (Express 5 đã tự làm việc này; giữ hàm bọc để luồng xử lý lỗi nhìn thấy rõ trong route.)
 */
function asyncHandler(controller) {
  return function handle(req, res, next) {
    Promise.resolve(controller(req, res, next)).catch(next);
  };
}

/** Đưa mọi lỗi về dạng AppError nếu có thể (lỗi từ trigger/CHECK của CSDL → thông báo dễ hiểu). */
function normalize(error) {
  if (error instanceof AppError) {
    return error;
  }
  const converted = fromDbError(error);
  if (converted) {
    return converted;
  }
  return error;
}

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
// eslint-disable-next-line no-unused-vars
function errorHandler(error, req, res, next) {
  const appError = normalize(error);
  if (!(appError instanceof AppError)) {
    console.error(error);
    return res.status(500).render('inventory/error', {
      title: 'Lỗi hệ thống',
      status: 500,
      message: 'Có lỗi xảy ra, vui lòng thử lại sau.',
    });
  }
  res.status(appError.status).render('inventory/error', {
    title: 'Không thực hiện được',
    status: appError.status,
    message: appError.message,
  });
}

export { asyncHandler, normalize, notFoundHandler, errorHandler };
