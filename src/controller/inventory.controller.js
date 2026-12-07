// ============================================================================
// FILE: src/controller/inventory.controller.js
// VAI TRÒ: CONTROLLER trang TỒN KHO (GET /stock): xem tồn hiện tại + sổ biến động (có phân trang) của một chi nhánh.
// AI GỌI: inventory.routes.js (router.get('/stock', asyncHandler(stockController.index))).
// ============================================================================
// Branch: đọc chi nhánh; StockBalance: đọc tồn và sổ biến động. Lấy qua file gom inventory.model.js.
import { Branch, StockBalance } from '../model/inventory.model.js';
// isOwner: chủ chuỗi được chọn xem chi nhánh khác.
import { isOwner } from '../utils/inventory/permissions.js';

/**
 * Trang TỒN KHO (GET /stock).
 * - Chủ chuỗi: chọn xem chi nhánh bất kỳ (mặc định chi nhánh đầu tiên).
 * - Quản lý: luôn xem chi nhánh của mình (bỏ qua branchId trên URL nếu có).
 */
export async function index(req, res) {
  // Danh sách chi nhánh đang hoạt động (cho ô chọn của chủ chuỗi).
  const branches = await Branch.findAllActive();

  // Mặc định: chi nhánh của người đăng nhập (quản lý).
  let branchId = req.user.branchId;
  // Chủ chuỗi: lấy chi nhánh chọn trên URL (?branchId=...), không có thì lấy chi nhánh đầu danh sách.
  if (isOwner(req.user)) {
    branchId = req.query.branchId || (branches[0] ? branches[0].id : null);
  }
  // Tìm chi nhánh trong danh sách đang hoạt động (id là chuỗi UUID). Không thấy → null.
  // Nhờ bước này, branchId lạ trên URL không hiển thị được dữ liệu.
  const branch = branches.find((item) => item.id === String(branchId)) || null;

  // Dữ liệu mặc định khi không có chi nhánh hợp lệ.
  let warehouse = null;
  let movements = [];
  // [TỐI ƯU 2026-12-07] thông tin phân trang của sổ biến động; null = không có chi nhánh → view không vẽ thanh trang.
  let pagination = null;
  if (branch) {
    // Kho + từng nguyên liệu với số tồn (tô màu dòng dưới mức tối thiểu).
    warehouse = await StockBalance.findByBranch(branch.id);
    // [TỐI ƯU 2026-12-07] Sổ biến động có phân trang (?page=2), 20 dòng/trang (trước đây chỉ 15 dòng mới nhất).
    const movementPage = await StockBalance.movements(branch.id, req.query.page);
    movements = movementPage.rows;
    pagination = movementPage.pagination;
  }

  // [TỐI ƯU 2026-12-07] Bộ lọc giữ lại khi chuyển trang: chủ chuỗi đang xem chi nhánh nào thì giữ ?branchId=...
  // (quản lý luôn xem chi nhánh mình nên không cần).
  const pageFilters = {};
  if (isOwner(req.user) && branch) {
    pageFilters.branchId = branch.id;
  }

  // Vẽ view src/view/inventory/stock/index.ejs.
  res.render('inventory/stock/index', {
    title: 'Tồn kho',
    active: 'stock',
    branches,
    branch,
    warehouse,
    movements,
    // [TỐI ƯU 2026-12-07] 3 biến cho thanh phân trang (partials/pagination.ejs).
    pagination,
    pagePath: '/stock',
    pageFilters,
  });
}
