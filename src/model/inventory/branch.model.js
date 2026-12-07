// ============================================================================
// FILE: src/model/inventory/branch.model.js
// VAI TRÒ: đọc danh sách CHI NHÁNH (bảng branches) cho module kho.
// AI DÙNG: inventory.controller.js (trang Tồn kho: ô chọn chi nhánh của chủ chuỗi).
// ============================================================================
// pool: bể kết nối MySQL (xem src/config/inventory-db.js). Chỉ đọc nên không cần transaction.
import { pool } from '../../config/inventory-db.js';

/**
 * Chi nhánh. Bảng `branches` thuộc module định danh/nhân sự (migration 002) của thành viên khác:
 * module kho CHỈ ĐỌC, không thêm/sửa/xóa chi nhánh.
 */
// Model viết dạng ĐỐI TƯỢNG chứa các hàm (không phải class): gọi Branch.findAllActive().
const Branch = {
  /** Các chi nhánh đang hoạt động (dùng cho ô chọn chi nhánh ở trang Tồn kho của chủ chuỗi). */
  async findAllActive() {
    // pool.query trả về mảng [rows, fields]; "const [rows] = ..." (destructuring) chỉ lấy phần tử đầu = các dòng kết quả.
    // Chỉ lấy chi nhánh ACTIVE, sắp xếp theo tên.
    const [rows] = await pool.query("SELECT * FROM branches WHERE status = 'ACTIVE' ORDER BY name");
    // rows là mảng đối tượng, mỗi đối tượng là một dòng: { id, name, status, ... }.
    return rows;
  },
};

// Xuất mặc định; inventory.model.js xuất lại với tên Branch.
export default Branch;
