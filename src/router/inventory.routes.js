import { Router, urlencoded } from 'express';
import session from 'express-session';
import helmet from 'helmet';
import { randomBytes } from 'node:crypto';
import InventorySessionStore from '../model/inventory/session-store.model.js';
import { inventoryLogin, clearBrowserToken } from '../middleware/browser-auth.js';
import { revokeToken } from '../model/auth.model.js';
import { asyncHandler, errorHandler, notFoundHandler } from '../middleware/inventory/error-handler.js';
import { csrf, flash } from '../middleware/inventory/security.js';
import { requireInventoryRole, requireRole } from '../middleware/inventory/auth.js';
import { ROLES } from '../utils/inventory/permissions.js';
import viewHelpers from '../utils/inventory/viewHelpers.js';
import { renderSidebar, renderTopbar } from '../../public/js/workspace-shell.js';
import * as stockController from '../controller/inventory.controller.js';
import * as transferController from '../controller/inventory-transfer.controller.js';
import * as slipController from '../controller/inventory-slip.controller.js';

/**
 * ROUTE CỦA MODULE KHO. Mỗi request đi qua lần lượt:
 *   1. Chỉ nhận đường dẫn của module kho
 *   2. Header bảo mật (helmet)
 *   3. Đăng nhập (dùng chung với cả hệ thống) + chỉ chủ chuỗi / quản lý chi nhánh
 *   4. Đọc dữ liệu form, phiên làm việc (session), thông báo (flash), chống CSRF
 *   5. Kiểm tra vai trò của từng chức năng → controller
 *   6. Không khớp route nào → 404; có lỗi → trang lỗi
 */
const router = Router();

// 1. Router này chỉ xử lý đường dẫn của module kho; đường dẫn khác chuyển cho router khác.
const INVENTORY_PATHS = /^\/(inventory|transfers|stock|slips|logout)(\/|$)/;
router.use((req, res, next) => {
  if (INVENTORY_PATHS.test(req.path)) {
    next();
  } else {
    next('router'); // bỏ qua toàn bộ router này
  }
});

// 2. Header bảo mật: chỉ cho chạy script/style của chính hệ thống.
const httpsOnly = process.env.COOKIE_SECURE === 'true';
router.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'upgrade-insecure-requests': httpsOnly ? [] : null,
      },
    },
    strictTransportSecurity: httpsOnly,
  }),
);

// 3. Phải đăng nhập, và phải là chủ chuỗi hoặc quản lý chi nhánh.
router.use(inventoryLogin, requireInventoryRole);

// 4. Đọc form, phiên làm việc, thông báo, chống CSRF.
router.use(urlencoded({ extended: true, limit: '50kb' }));
router.use(
  session({
    name: 'inventory.sid',
    secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
    store: new InventorySessionStore(),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: httpsOnly, maxAge: 8 * 3600000 },
  }),
);
router.use((req, res, next) => {
  // Đổi tài khoản trên cùng trình duyệt → bỏ mã CSRF và thông báo của tài khoản cũ.
  if (req.session.accountId !== req.user.id) {
    delete req.session.csrfToken;
    delete req.session.flash;
    req.session.accountId = req.user.id;
  }
  // Các hàm/biến dùng trong mọi view.
  Object.assign(res.locals, viewHelpers, { currentPath: req.path, renderSidebar, renderTopbar });
  next();
});
router.use(flash, csrf);

// 5. Vai trò từng chức năng.
const ownerOnly = requireRole(ROLES.OWNER); // chủ chuỗi
const managerOnly = requireRole(ROLES.MANAGER); // quản lý chi nhánh

// :id phải là số; không phải số → 404 ngay.
router.param('id', (req, res, next, id) => {
  if (/^\d+$/.test(id)) {
    next();
  } else {
    notFoundHandler(req, res);
  }
});

router.get('/inventory', (req, res) => res.redirect('/transfers'));

// Tồn kho
router.get('/stock', asyncHandler(stockController.index));

// Yêu cầu điều phối
router.get('/transfers', asyncHandler(transferController.index));
router.get('/transfers/new', managerOnly, asyncHandler(transferController.newForm)); // UC20
router.post('/transfers', managerOnly, asyncHandler(transferController.create)); // UC20
router.get('/transfers/:id', asyncHandler(transferController.show));
router.get('/transfers/:id/edit', managerOnly, asyncHandler(transferController.editForm)); // UC22
router.post('/transfers/:id', managerOnly, asyncHandler(transferController.update)); // UC22
router.post('/transfers/:id/delete', managerOnly, asyncHandler(transferController.destroy)); // UC21
router.get('/transfers/:id/approve', ownerOnly, asyncHandler(transferController.approveForm)); // UC25
router.post('/transfers/:id/approve', ownerOnly, asyncHandler(transferController.approve)); // UC25
router.post('/transfers/:id/reject', ownerOnly, asyncHandler(transferController.reject)); // UC25 7.1

// Phiếu xuất (UC23)
router.get('/slips/export', asyncHandler((req, res) => slipController.index(req, res, 'export')));
router.get('/slips/export/:id', asyncHandler((req, res) => slipController.show(req, res, 'export')));
router.post('/slips/export/:id/confirm', managerOnly, asyncHandler((req, res) => slipController.confirm(req, res, 'export')));

// Phiếu nhập (UC24)
router.get('/slips/import', asyncHandler((req, res) => slipController.index(req, res, 'import')));
router.get('/slips/import/:id', asyncHandler((req, res) => slipController.show(req, res, 'import')));
router.post('/slips/import/:id/confirm', managerOnly, asyncHandler((req, res) => slipController.confirm(req, res, 'import')));

// Đăng xuất: thu hồi phiên đăng nhập chung rồi xóa phiên của module kho.
router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    await revokeToken(req.inventoryAccessToken);
    clearBrowserToken(res);
    req.session.destroy((error) => {
      if (error) {
        return res.status(500).end();
      }
      res.redirect('/dang-nhap?loggedOut=1');
    });
  }),
);

// 6. Không khớp route nào → 404; lỗi → trang lỗi.
router.use(notFoundHandler);
router.use(errorHandler);

export default router;
