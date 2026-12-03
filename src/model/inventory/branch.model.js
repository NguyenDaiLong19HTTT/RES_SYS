import { pool } from '../../config/inventory-db.js';

/**
 * Chi nhánh. Bảng `branches` thuộc module định danh/nhân sự (migration 002) của thành viên khác:
 * module kho CHỈ ĐỌC, không thêm/sửa/xóa chi nhánh.
 */
const Branch = {
  /** Các chi nhánh đang hoạt động (dùng cho ô chọn chi nhánh ở trang Tồn kho của chủ chuỗi). */
  async findAllActive() {
    const [rows] = await pool.query("SELECT * FROM branches WHERE status = 'ACTIVE' ORDER BY name");
    return rows;
  },
};

export default Branch;
