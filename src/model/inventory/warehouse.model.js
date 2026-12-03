import { pool } from '../../config/inventory-db.js';

/**
 * Kho nguyên liệu (thiết kế v4):
 * - Mỗi chi nhánh có ĐÚNG MỘT kho chính (UNIQUE warehouses.branch_id, migration 012).
 * - Kho hoạt động hay không là theo TRẠNG THÁI CHI NHÁNH (branches.status); cột warehouses.status không còn dùng.
 *   Module kho chỉ ĐỌC bảng branches, không sửa.
 */
const Warehouse = {
  /**
   * Kho của chi nhánh, CHỈ KHI chi nhánh đang hoạt động.
   * Trả về null nếu chi nhánh đã ngừng hoạt động (hoặc chưa có kho).
   * Dùng cho: tạo yêu cầu (UC20 12.8), chọn chi nhánh cung cấp (UC25), xuất kho (UC23 9.3), nhập kho (UC24 9.2).
   */
  async findMainByBranch(branchId, conn = pool) {
    const [rows] = await conn.query(
      `SELECT w.*
         FROM warehouses w
         JOIN branches b ON b.id = w.branch_id
        WHERE w.branch_id = ? AND b.status = 'ACTIVE'`,
      [branchId],
    );
    return rows[0] || null; // UNIQUE(branch_id) nên có tối đa 1 dòng
  },

  /**
   * Kho của chi nhánh, KHÔNG xét trạng thái chi nhánh.
   * Dùng khi tạo phiếu nhập: phiếu luôn được gắn kho nhận, kể cả khi chi nhánh nhận vừa ngừng hoạt động
   * (việc nhập sẽ bị chặn ở bước xác nhận — UC24 9.2).
   */
  async findByBranchAnyStatus(branchId, conn = pool) {
    const [rows] = await conn.query('SELECT * FROM warehouses WHERE branch_id = ?', [branchId]);
    return rows[0] || null;
  },
};

export default Warehouse;
