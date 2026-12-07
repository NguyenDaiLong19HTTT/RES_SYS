// ============================================================================
// FILE: src/middleware/inventory/security.js
// VAI TRÒ: 2 middleware dùng PHIÊN LÀM VIỆC (req.session):
//   - csrf : chống giả mạo form.
//   - flash: thông báo hiện một lần sau khi chuyển trang.
// AI DÙNG: inventory.routes.js (router.use(flash, csrf)); controller gọi req.flash(...); view đọc flash, csrfToken.
// req.session có được là nhờ middleware express-session chạy TRƯỚC (cấu hình trong inventory.routes.js).
// ============================================================================
// Thư viện crypto của Node.js: sinh mã ngẫu nhiên và so sánh an toàn.
import crypto from 'node:crypto';

/**
 * Chống CSRF (giả mạo yêu cầu từ trang web khác).
 * - Mỗi phiên làm việc có một mã bí mật (csrfToken), được chèn vào mọi form dưới dạng ô ẩn _csrf.
 * - Khi nhận POST, so mã gửi lên với mã trong phiên; khác nhau → từ chối 403.
 * Trang web lạ không đọc được mã này nên không thể giả mạo form của hệ thống.
 */
function csrf(req, res, next) {
  // Phiên chưa có mã → tạo mã mới: 24 byte ngẫu nhiên viết dạng hex (48 ký tự).
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  // Đưa mã ra res.locals để view chèn vào form: <input type="hidden" name="_csrf" value="<%= csrfToken %>">.
  res.locals.csrfToken = req.session.csrfToken;

  // Chỉ kiểm tra khi GỬI form (POST). GET chỉ xem trang, không đổi dữ liệu.
  if (req.method === 'POST') {
    // Mã trình duyệt gửi lên trong ô ẩn _csrf (không có → chuỗi rỗng).
    const sentToken = String((req.body && req.body._csrf) || '');
    // Mã đúng đang lưu trong phiên.
    const expectedToken = req.session.csrfToken;
    // timingSafeEqual so sánh mất thời gian như nhau dù sai ở ký tự nào → không đoán dần được mã.
    // timingSafeEqual bắt buộc 2 chuỗi dài bằng nhau, nên kiểm tra độ dài trước.
    const sameLength = sentToken.length === expectedToken.length;
    const isValid = sameLength && crypto.timingSafeEqual(Buffer.from(sentToken), Buffer.from(expectedToken));
    // Sai mã → từ chối, không cho tới controller.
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
  // Đọc thông báo do trang TRƯỚC để lại (nếu có), đưa ra view qua res.locals.flash.
  res.locals.flash = req.session.flash || null;
  // Xóa khỏi phiên → tải lại trang lần nữa thì thông báo không hiện lại.
  delete req.session.flash;

  // Gắn thêm hàm req.flash để controller gọi: req.flash('success', 'Cập nhật ... thành công').
  //   type   : 'success' hoặc 'error' (quyết định màu thông báo).
  //   message: câu thông báo.
  //   extra  : dữ liệu thêm, ví dụ { shortages } danh sách nguyên liệu thiếu.
  req.flash = function saveFlash(type, message, extra = {}) {
    // "...extra" (spread): chép mọi thuộc tính của extra vào đối tượng mới.
    req.session.flash = { type, message, ...extra };
  };
  next();
}

// Xuất cho inventory.routes.js dùng.
export { csrf, flash };
