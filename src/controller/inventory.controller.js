import { Branch, StockBalance } from '../model/inventory.model.js';
import { isOwner } from '../utils/inventory/permissions.js';

/**
 * Trang TỒN KHO (GET /stock).
 * - Chủ chuỗi: chọn xem chi nhánh bất kỳ (mặc định chi nhánh đầu tiên).
 * - Quản lý: luôn xem chi nhánh của mình (bỏ qua branchId trên URL nếu có).
 */
export async function index(req, res) {
  const branches = await Branch.findAllActive();

  let branchId = req.user.branchId;
  if (isOwner(req.user)) {
    branchId = req.query.branchId || (branches[0] ? branches[0].id : null);
  }
  const branch = branches.find((item) => item.id === String(branchId)) || null;

  let warehouse = null;
  let movements = [];
  if (branch) {
    warehouse = await StockBalance.findByBranch(branch.id);
    movements = await StockBalance.recentMovements(branch.id);
  }

  res.render('inventory/stock/index', {
    title: 'Tồn kho',
    active: 'stock',
    branches,
    branch,
    warehouse,
    movements,
  });
}
