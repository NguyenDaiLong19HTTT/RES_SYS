import { pool } from '../../config/inventory-db.js';

/** Danh mục nguyên liệu (cố định; quản lý chi nhánh không thêm/xóa). */
const Ingredient = {
  /** Toàn bộ nguyên liệu, dùng cho ô chọn trên form tạo/cập nhật yêu cầu. */
  async findAll() {
    const [rows] = await pool.query('SELECT * FROM ingredients ORDER BY name');
    return rows;
  },

  /**
   * Tra cứu nhiều nguyên liệu theo mã: trả về Map (mã → nguyên liệu).
   * Dùng khi kiểm tra yêu cầu: mã nào không có trong Map là mã không tồn tại.
   */
  async mapByIds(ids, conn = pool) {
    const result = new Map();
    if (ids.length === 0) {
      return result;
    }
    const [rows] = await conn.query('SELECT * FROM ingredients WHERE id IN (?)', [ids]);
    for (const row of rows) {
      result.set(row.id, row);
    }
    return result;
  },
};

export default Ingredient;
