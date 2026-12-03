import { pool } from '../../config/inventory-db.js';
import { toMilli, fromMilli } from '../../utils/inventory/quantity.js';

/**
 * TỒN KHO.
 * - Bảng stock_balances: mỗi dòng = "kho X đang có bao nhiêu nguyên liệu Y".
 *   Khóa chính ghép (warehouse_id, ingredient_id) → mỗi cặp kho–nguyên liệu chỉ có MỘT con số tồn.
 *   CHECK (quantity >= 0) → không bao giờ âm kho.
 * - Bảng stock_movements: SỔ BIẾN ĐỘNG, mỗi lần cộng/trừ kho ghi một dòng (không sửa/xóa được).
 *   UNIQUE (source_type, source_id, ingredient_id) → một phiếu chỉ tác động kho MỘT lần.
 */
const StockBalance = {
  /**
   * Tồn kho của chi nhánh (trang Tồn kho): kho chính + đủ mọi nguyên liệu.
   * Nguyên liệu chưa có dòng tồn thì hiện 0 (nhờ LEFT JOIN + COALESCE).
   * Trả về { id, name, lines } hoặc null nếu chi nhánh chưa có kho.
   */
  async findByBranch(branchId) {
    const [rows] = await pool.query(
      `SELECT w.id AS warehouse_id, w.name AS warehouse_name,
              i.id AS ingredient_id, i.code, i.name, i.unit, i.min_quantity,
              COALESCE(sb.quantity, 0) AS quantity, sb.updated_at
         FROM warehouses w
         CROSS JOIN ingredients i
         LEFT JOIN stock_balances sb ON sb.warehouse_id = w.id AND sb.ingredient_id = i.id
        WHERE w.branch_id = ?
        ORDER BY i.name`,
      [branchId],
    );
    if (rows.length === 0) {
      return null;
    }

    const lines = [];
    for (const row of rows) {
      // Tô màu dòng dưới mức tồn tối thiểu.
      const minimum = toMilli(row.min_quantity);
      const isLow = minimum > 0 && toMilli(row.quantity) < minimum;
      lines.push({ ...row, low: isLow });
    }
    return { id: rows[0].warehouse_id, name: rows[0].warehouse_name, lines };
  },

  /** 15 biến động kho gần nhất của chi nhánh, kèm mã phiếu gây ra biến động. */
  async recentMovements(branchId, limit = 15) {
    const [rows] = await pool.query(
      `SELECT m.*, w.name AS warehouse_name, i.name AS ingredient_name, i.unit,
              COALESCE(es.code, isl.code) AS source_code
         FROM stock_movements m
         JOIN warehouses w ON w.id = m.warehouse_id
         JOIN ingredients i ON i.id = m.ingredient_id
         LEFT JOIN export_slips es ON m.source_type = 'EXPORT_SLIP' AND es.id = m.source_id
         LEFT JOIN import_slips isl ON m.source_type = 'IMPORT_SLIP' AND isl.id = m.source_id
        WHERE w.branch_id = ?
        ORDER BY m.id DESC
        LIMIT ?`,
      [branchId, limit],
    );
    return rows;
  },

  /**
   * Số lượng đang có (phần nghìn) của các nguyên liệu trong một kho → Map (mã nguyên liệu → số lượng).
   * lock = true: thêm FOR UPDATE để KHÓA các dòng tồn đến hết transaction,
   * người khác muốn đọc-để-sửa cùng dòng phải chờ (chống hai thao tác cùng lúc làm sai tồn).
   */
  async quantities(conn, warehouseId, ingredientIds, { lock = false } = {}) {
    const result = new Map();
    if (ingredientIds.length === 0) {
      return result;
    }
    // Nguyên liệu chưa có dòng tồn coi như 0.
    for (const id of ingredientIds) {
      result.set(Number(id), 0);
    }

    let sql = 'SELECT ingredient_id, quantity FROM stock_balances WHERE warehouse_id = ? AND ingredient_id IN (?)';
    if (lock) {
      sql += ' FOR UPDATE';
    }
    const [rows] = await conn.query(sql, [warehouseId, ingredientIds]);
    for (const row of rows) {
      result.set(row.ingredient_id, toMilli(row.quantity));
    }
    return result;
  },

  /**
   * Cộng (deltaMilli > 0) hoặc trừ (deltaMilli < 0) tồn của MỘT nguyên liệu, rồi ghi sổ biến động.
   * Chạy trong transaction của hàm gọi (xuất kho / nhập kho).
   */
  async apply(conn, { warehouseId, ingredientId, deltaMilli, sourceType, sourceId, userId }) {
    const delta = fromMilli(deltaMilli);

    if (deltaMilli < 0) {
      // TRỪ kho: hàm gọi đã khóa dòng tồn và kiểm tra đủ hàng; CHECK quantity >= 0 là chốt chặn cuối.
      await conn.query(
        'UPDATE stock_balances SET quantity = quantity + ? WHERE warehouse_id = ? AND ingredient_id = ?',
        [delta, warehouseId, ingredientId],
      );
    } else {
      // CỘNG kho: chưa có dòng tồn thì tạo mới, đã có thì cộng dồn (dựa vào khóa chính ghép).
      await conn.query(
        `INSERT INTO stock_balances (warehouse_id, ingredient_id, quantity) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)`,
        [warehouseId, ingredientId, delta],
      );
    }

    // Đọc lại tồn sau thay đổi để ghi vào sổ biến động.
    const [rows] = await conn.query(
      'SELECT quantity FROM stock_balances WHERE warehouse_id = ? AND ingredient_id = ?',
      [warehouseId, ingredientId],
    );
    const balanceAfter = rows[0].quantity;

    await conn.query(
      `INSERT INTO stock_movements (warehouse_id, ingredient_id, quantity_delta, balance_after, source_type, source_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [warehouseId, ingredientId, delta, balanceAfter, sourceType, sourceId, userId],
    );
  },
};

export default StockBalance;
