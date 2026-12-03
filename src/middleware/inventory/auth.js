import { ROLES } from '../../utils/inventory/permissions.js';

/**
 * Tạo middleware chỉ cho các VAI TRÒ được liệt kê đi tiếp; vai trò khác nhận trang lỗi 403.
 * Ví dụ: requireRole(ROLES.OWNER) → chỉ chủ chuỗi.
 * (Đây là "hàm tạo ra hàm": requireRole(...) trả về một middleware (req, res, next).)
 */
function requireRole(...allowedRoles) {
  return function checkRole(req, res, next) {
    const role = req.user ? req.user.role : null;
    if (!allowedRoles.includes(role)) {
      return res.status(403).render('inventory/error', {
        title: 'Không có quyền',
        status: 403,
        message: 'Vai trò của bạn không được phép truy cập chức năng này.',
      });
    }
    next();
  };
}

/** Cả module kho chỉ dành cho chủ chuỗi và quản lý chi nhánh (nhân viên khác bị chặn). */
const requireInventoryRole = requireRole(ROLES.OWNER, ROLES.MANAGER);

export { requireRole, requireInventoryRole };
