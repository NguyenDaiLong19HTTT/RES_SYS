// ============================================================================
// FILE: src/model/inventory/ingredient.model.js
// VAI TRÒ: đọc DANH MỤC NGUYÊN LIỆU (bảng ingredients: id, code, name, unit, min_quantity...).
// AI DÙNG: inventory-transfer.controller.js (danh sách nguyên liệu trên form UC20/UC22),
//          transfer-request.model.js (kiểm tra mã nguyên liệu gửi lên có tồn tại không).
// ============================================================================
// pool: bể kết nối MySQL dùng chung.
import { pool } from '../../config/inventory-db.js';

/** Danh mục nguyên liệu (cố định; quản lý chi nhánh không thêm/xóa). */
const Ingredient = {
  /** Toàn bộ nguyên liệu, dùng cho ô chọn trên form tạo/cập nhật yêu cầu. */
  async findAll() {
    // Lấy mọi nguyên liệu, sắp theo tên để ô chọn dễ tìm.
    const [rows] = await pool.query('SELECT * FROM ingredients ORDER BY name');
    return rows;
  },

  /**
   * Tra cứu nhiều nguyên liệu theo mã: trả về Map (mã → nguyên liệu).
   * Dùng khi kiểm tra yêu cầu: mã nào không có trong Map là mã không tồn tại.
   */
  // ids: mảng mã nguyên liệu, ví dụ [1, 4, 7].
  // conn = pool: tham số mặc định. Gọi trong transaction thì truyền connection của transaction; không thì dùng pool.
  async mapByIds(ids, conn = pool) {
    // Map: cấu trúc "khóa → giá trị", tra cứu nhanh bằng result.get(id) / result.has(id).
    const result = new Map();
    // Không có mã nào → trả Map rỗng, khỏi chạy SQL (IN () rỗng là câu SQL sai).
    if (ids.length === 0) {
      return result;
    }
    // "IN (?)" với tham số là MẢNG: thư viện mysql2 tự đổi [1,4,7] thành IN (1, 4, 7) và chống SQL injection.
    const [rows] = await conn.query('SELECT * FROM ingredients WHERE id IN (?)', [ids]);
    // Duyệt từng dòng, đưa vào Map với khóa là id.
    for (const row of rows) {
      result.set(row.id, row);
    }
    return result;
  },
};

// Xuất mặc định để inventory.model.js và transfer-request.model.js dùng.
export default Ingredient;
