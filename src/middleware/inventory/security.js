import crypto from 'node:crypto';

/**
 * Chống CSRF (giả mạo yêu cầu từ trang web khác).
 * - Mỗi phiên làm việc có một mã bí mật (csrfToken), được chèn vào mọi form dưới dạng ô ẩn _csrf.
 * - Khi nhận POST, so mã gửi lên với mã trong phiên; khác nhau → từ chối 403.
 * Trang web lạ không đọc được mã này nên không thể giả mạo form của hệ thống.
 */
function csrf(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;

  if (req.method === 'POST') {
    const sentToken = String((req.body && req.body._csrf) || '');
    const expectedToken = req.session.csrfToken;
    // timingSafeEqual so sánh mất thời gian như nhau dù sai ở ký tự nào → không đoán dần được mã.
    const sameLength = sentToken.length === expectedToken.length;
    const isValid = sameLength && crypto.timingSafeEqual(Buffer.from(sentToken), Buffer.from(expectedToken));
    if (!isValid) {
      return res.status(403).render('inventory/error', {
        title: 'Phiên làm việc hết hạn',
        status: 403,
        message: 'Biểu mẫu đã hết hạn, vui lòng tải lại trang và thử lại.',
      });
    }
  }
  next();
}

/**
 * Thông báo hiện MỘT lần sau khi chuyển trang (ví dụ "Đã duyệt yêu cầu...").
 * Controller gọi req.flash(...) → lưu vào phiên → trang kế tiếp đọc ra rồi xóa.
 */
function flash(req, res, next) {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;

  req.flash = function saveFlash(type, message, extra = {}) {
    req.session.flash = { type, message, ...extra };
  };
  next();
}

export { csrf, flash };
