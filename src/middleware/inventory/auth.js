// ============================================================================
// FILE: src/middleware/inventory/auth.js
// VAI TRÒ: middleware KIỂM TRA VAI TRÒ trước khi vào controller.
// AI DÙNG: inventory.routes.js (requireInventoryRole cho cả module; requireRole cho từng route).
// Middleware = hàm (req, res, next) chạy GIỮA lúc nhận request và lúc tới controller.
// ============================================================================
// Hằng số vai trò từ permissions.js.
import { ROLES } from '../../utils/inventory/permissions.js';

/**
 * Tạo middleware chỉ cho các VAI TRÒ được liệt kê đi tiếp; vai trò khác nhận trang lỗi 403.
 * Ví dụ: requireRole(ROLES.OWNER) → chỉ chủ chuỗi.
 * (Đây là "hàm tạo ra hàm": requireRole(...) trả về một middleware (req, res, next).)
 */
// "...allowedRoles" (rest parameter): gom mọi tham số truyền vào thành MỘT mảng.
// requireRole('A', 'B') → allowedRoles = ['A', 'B'].
function requireRole(...allowedRoles) {
  // Trả về hàm middleware. Hàm này "nhớ" biến allowedRoles của lần gọi requireRole (closure).
  return function checkRole(req, res, next) {
    // Vai trò của người đang đăng nhập; req.user do middleware đăng nhập chung gắn vào. Không có → null.
    const role = req.user ? req.user.role : null;
    // Vai trò không nằm trong danh sách được phép → dừng ở đây, trả trang lỗi 403 (không gọi next).
    if (!allowedRoles.includes(role)) {
      // render('inventory/error', {...}): vẽ view src/view/inventory/error.ejs với các biến title, status, message.
      return res.status(403).render('inventory/error', {
        title: 'Không có quyền',
        status: 403,
        message: 'Vai trò của bạn không được phép truy cập chức năng này.',
      });
    }
    // Được phép → đi tiếp tới middleware/controller kế tiếp.
    next();
  };
}

/** Cả module kho chỉ dành cho chủ chuỗi và quản lý chi nhánh (nhân viên khác bị chặn). */
// Gọi requireRole MỘT lần lúc khởi động, lưu middleware kết quả vào hằng số để dùng lại.
const requireInventoryRole = requireRole(ROLES.OWNER, ROLES.MANAGER);

// Xuất cho inventory.routes.js dùng.
export { requireRole, requireInventoryRole };
