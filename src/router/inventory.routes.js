// ============================================================================
// FILE: src/router/inventory.routes.js
// VAI TRÒ: "bảng chỉ đường" của module kho: URL nào → đi qua kiểm tra nào → gọi hàm controller nào.
// AI DÙNG: src/app.js gọi app.use(inventoryRoutes) để gắn router này vào ứng dụng Express.
// Luồng MVC: Trình duyệt → ROUTE (file này) → CONTROLLER → MODEL → CSDL; controller → VIEW (.ejs) → trình duyệt.
// ============================================================================
// Router: tạo một "nhóm route" riêng; urlencoded: middleware đọc dữ liệu form gửi lên (req.body). Cả hai của Express.
import { Router, urlencoded } from 'express';
// Thư viện quản lý PHIÊN LÀM VIỆC (session): lưu dữ liệu riêng của từng người dùng giữa các lần tải trang.
import session from 'express-session';
// Thư viện helmet: tự thêm các header HTTP bảo mật (chống nhúng trang, chặn script lạ...).
import helmet from 'helmet';
// Hàm sinh byte ngẫu nhiên của Node.js, dùng tạo khóa bí mật cho session khi .env không có.
import { randomBytes } from 'node:crypto';
// Nơi lưu session vào bảng inventory_web_sessions của MySQL (file DÙNG CHUNG, kế thừa session.Store).
import InventorySessionStore from '../model/inventory/session-store.model.js';
// Middleware đăng nhập CHUNG của cả hệ thống (không phải code kho): đọc cookie đăng nhập, gắn req.user
// = { id, fullName, role, branchId, branchName }. clearBrowserToken: xóa cookie đăng nhập khi đăng xuất.
import { inventoryLogin, clearBrowserToken } from '../middleware/browser-auth.js';
// Hàm của module đăng nhập chung: thu hồi mã đăng nhập (token) khi đăng xuất.
import { revokeToken } from '../model/auth.model.js';
// asyncHandler: bọc controller để bắt lỗi; errorHandler: trang lỗi; notFoundHandler: trang 404.
import { asyncHandler, errorHandler, notFoundHandler } from '../middleware/inventory/error-handler.js';
// csrf: chống giả mạo form; flash: thông báo hiện một lần sau khi chuyển trang.
import { csrf, flash } from '../middleware/inventory/security.js';
// requireInventoryRole: chỉ chủ chuỗi + quản lý vào module kho; requireRole: tạo middleware kiểm tra vai trò.
import { requireInventoryRole, requireRole } from '../middleware/inventory/auth.js';
// Hằng số tên vai trò (CHU_CHUOI, QUAN_LY_CHI_NHANH).
import { ROLES } from '../utils/inventory/permissions.js';
// Các hàm hiển thị dùng trong view (qty, dateTime, statusTone...).
import viewHelpers from '../utils/inventory/viewHelpers.js';
// Hàm vẽ thanh bên (sidebar) và thanh trên (topbar) chung của cả hệ thống (file của nhóm).
import { renderSidebar, renderTopbar } from '../../public/js/workspace-shell.js';
// "import * as X": lấy TẤT CẢ hàm export của file controller, gom vào một đối tượng X.
// Ví dụ transferController.create là hàm create trong inventory-transfer.controller.js.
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
// Tạo router mới. router.use(...) = thêm middleware chạy cho MỌI request đi vào router;
// router.get/post(...) = thêm route cho đúng phương thức + đường dẫn.
const router = Router();

// 1. Router này chỉ xử lý đường dẫn của module kho; đường dẫn khác chuyển cho router khác.
// Regex: đường dẫn bắt đầu bằng /inventory, /transfers, /stock, /slips hoặc /logout.
const INVENTORY_PATHS = /^\/(inventory|transfers|stock|slips|logout)(\/|$)/;
// Middleware viết dạng hàm mũi tên (req, res, next) => {...}:
//   req  = thông tin yêu cầu (URL, form, người dùng...); res = đối tượng để trả trang về;
//   next = gọi để chuyển sang middleware/route kế tiếp.
router.use((req, res, next) => {
  if (INVENTORY_PATHS.test(req.path)) {
    next();
  } else {
    next('router'); // bỏ qua toàn bộ router này
  }
});

// 2. Header bảo mật: chỉ cho chạy script/style của chính hệ thống.
// httpsOnly = true khi chạy trên host có HTTPS (biến môi trường COOKIE_SECURE=true).
const httpsOnly = process.env.COOKIE_SECURE === 'true';
router.use(
  helmet({
    // Content Security Policy: trình duyệt chỉ được chạy script và CSS từ chính trang web ('self').
    // Nhờ vậy, nếu ai chèn được <script> lạ vào trang thì trình duyệt cũng không chạy.
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        // Có HTTPS → tự nâng mọi liên kết http lên https; không có HTTPS (chạy máy cá nhân) → tắt (null).
        'upgrade-insecure-requests': httpsOnly ? [] : null,
      },
    },
    // Header HSTS (bắt trình duyệt luôn dùng HTTPS) chỉ bật khi có HTTPS.
    strictTransportSecurity: httpsOnly,
  }),
);

// 3. Phải đăng nhập, và phải là chủ chuỗi hoặc quản lý chi nhánh.
// inventoryLogin chưa đăng nhập → chuyển về trang đăng nhập; requireInventoryRole sai vai trò → 403.
router.use(inventoryLogin, requireInventoryRole);

// 4. Đọc form, phiên làm việc, thông báo, chống CSRF.
// urlencoded: đọc dữ liệu form (dạng a=1&b=2) vào req.body.
// extended: true → hiểu tên ô dạng mảng/đối tượng như items[0][ingredientId]; limit: tối đa 50 KB.
router.use(urlencoded({ extended: true, limit: '50kb' }));
router.use(
  session({
    // Tên cookie lưu mã phiên trên trình duyệt.
    name: 'inventory.sid',
    // Khóa bí mật để ký cookie (chống sửa cookie). Không có trong .env → tạo ngẫu nhiên khi khởi động.
    secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
    // Lưu dữ liệu phiên vào MySQL (để không mất khi khởi động lại server).
    store: new InventorySessionStore(),
    // resave: false → không lưu lại phiên nếu không có gì thay đổi.
    resave: false,
    // saveUninitialized: false → không tạo phiên rỗng cho người chưa dùng tới.
    saveUninitialized: false,
    // httpOnly: JavaScript trên trang không đọc được cookie; sameSite 'lax': hạn chế gửi cookie từ trang lạ;
    // secure: chỉ gửi qua HTTPS; maxAge: hết hạn sau 8 giờ (8 * 3.600.000 mili giây).
    cookie: { httpOnly: true, sameSite: 'lax', secure: httpsOnly, maxAge: 8 * 3600000 },
  }),
);
router.use((req, res, next) => {
  // Đổi tài khoản trên cùng trình duyệt → bỏ mã CSRF và thông báo của tài khoản cũ.
  // req.session.accountId: tài khoản lần trước dùng phiên này; req.user.id: tài khoản hiện tại.
  if (req.session.accountId !== req.user.id) {
    delete req.session.csrfToken;
    delete req.session.flash;
    req.session.accountId = req.user.id;
  }
  // Các hàm/biến dùng trong mọi view.
  // res.locals: đối tượng mà MỌI view .ejs đọc được trực tiếp. Object.assign chép các hàm viewHelpers
  // (qty, dateTime, esc...) + đường dẫn hiện tại + 2 hàm vẽ khung trang vào res.locals.
  Object.assign(res.locals, viewHelpers, { currentPath: req.path, renderSidebar, renderTopbar });
  next();
});
// flash chạy trước: đọc thông báo của trang trước ra res.locals.flash; csrf: tạo/kiểm tra mã chống giả mạo.
router.use(flash, csrf);

// 5. Vai trò từng chức năng.
// requireRole(...) trả về một middleware; gắn vào route nào thì route đó chỉ cho vai trò đó đi qua.
const ownerOnly = requireRole(ROLES.OWNER); // chủ chuỗi
const managerOnly = requireRole(ROLES.MANAGER); // quản lý chi nhánh

// :id phải là số; không phải số → 404 ngay.
// router.param('id', ...) chạy trước MỌI route có tham số :id (ví dụ /transfers/:id).
router.param('id', (req, res, next, id) => {
  // ^\d+$ = chỉ gồm chữ số.
  if (/^\d+$/.test(id)) {
    next();
  } else {
    notFoundHandler(req, res);
  }
});

// /inventory → chuyển thẳng sang danh sách yêu cầu điều phối.
router.get('/inventory', (req, res) => res.redirect('/transfers'));

// Tồn kho
router.get('/stock', asyncHandler(stockController.index));

// Yêu cầu điều phối
// Cách đọc một dòng route: router.<phương thức>('<đường dẫn>', <kiểm tra vai trò>, asyncHandler(<hàm controller>)).
// GET = mở trang; POST = gửi form (tạo, sửa, xóa, duyệt...).
// Danh sách yêu cầu (UC20/21/22/25 bước "hiển thị danh sách"): ai trong module kho cũng xem được.
router.get('/transfers', asyncHandler(transferController.index));
// Mở form tạo yêu cầu: chỉ quản lý.
router.get('/transfers/new', managerOnly, asyncHandler(transferController.newForm)); // UC20
// Gửi form tạo yêu cầu.
router.post('/transfers', managerOnly, asyncHandler(transferController.create)); // UC20
// Xem chi tiết một yêu cầu (quyền xem được kiểm tra trong model findForUser).
router.get('/transfers/:id', asyncHandler(transferController.show));
// Mở form cập nhật.
router.get('/transfers/:id/edit', managerOnly, asyncHandler(transferController.editForm)); // UC22
// Gửi form cập nhật.
router.post('/transfers/:id', managerOnly, asyncHandler(transferController.update)); // UC22
// Xác nhận xóa.
router.post('/transfers/:id/delete', managerOnly, asyncHandler(transferController.destroy)); // UC21
// Đường dẫn cũ của trang duyệt: chuyển về trang chi tiết (phần duyệt nằm trong trang chi tiết).
router.get('/transfers/:id/approve', ownerOnly, asyncHandler(transferController.approveForm)); // UC25
// Gửi duyệt (kèm chi nhánh cung cấp): chỉ chủ chuỗi.
router.post('/transfers/:id/approve', ownerOnly, asyncHandler(transferController.approve)); // UC25
// Gửi từ chối (kèm lý do): chỉ chủ chuỗi.
router.post('/transfers/:id/reject', ownerOnly, asyncHandler(transferController.reject)); // UC25 7.1

// Phiếu xuất (UC23)
// Phiếu xuất và phiếu nhập dùng CHUNG một controller; tham số thứ 3 'export' / 'import' cho biết loại phiếu.
// Vì cần truyền thêm tham số nên viết hàm mũi tên (req, res) => slipController.index(req, res, 'export').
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
    // Thu hồi token đăng nhập (do inventoryLogin gắn vào req.inventoryAccessToken).
    await revokeToken(req.inventoryAccessToken);
    // Xóa cookie đăng nhập trên trình duyệt.
    clearBrowserToken(res);
    // Xóa phiên của module kho trong CSDL; xong thì chạy hàm callback (error) => {...}.
    req.session.destroy((error) => {
      if (error) {
        return res.status(500).end();
      }
      res.redirect('/dang-nhap?loggedOut=1');
    });
  }),
);

// 6. Không khớp route nào → 404; lỗi → trang lỗi.
// Đặt CUỐI CÙNG: chỉ chạy khi không route nào ở trên khớp, hoặc khi có lỗi được chuyển xuống bằng next(error).
router.use(notFoundHandler);
router.use(errorHandler);

// Xuất router mặc định để app.js import.
export default router;
