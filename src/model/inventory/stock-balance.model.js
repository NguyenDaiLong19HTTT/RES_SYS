// ============================================================================
// FILE: src/model/inventory/stock-balance.model.js
// VAI TRÒ: đọc TỒN KHO, khóa dòng tồn khi kiểm tra, CỘNG/TRỪ tồn và ghi SỔ BIẾN ĐỘNG KHO.
// AI DÙNG: inventory.controller.js (trang Tồn kho), transfer-request.model.js (tính tồn khả dụng khi duyệt),
//          export-slip.model.js (UC23 trừ tồn), import-slip.model.js (UC24 cộng tồn).
// ============================================================================
// pool: bể kết nối MySQL dùng chung (cho các hàm chỉ đọc).
import { pool } from '../../config/inventory-db.js';
// toMilli / fromMilli: đổi số lượng sang số nguyên phần nghìn và ngược lại (tránh sai số thập phân).
import { toMilli, fromMilli } from '../../utils/inventory/quantity.js';
// [TỐI ƯU 2026-12-07] paginate: tính số trang, OFFSET... cho sổ biến động kho có phân trang.
import { paginate } from '../../utils/inventory/pagination.js';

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
    // CROSS JOIN ingredients: ghép kho với MỌI nguyên liệu (kể cả nguyên liệu kho chưa từng có).
    // LEFT JOIN stock_balances: lấy số tồn nếu có; không có thì sb.quantity = NULL.
    // COALESCE(sb.quantity, 0): NULL → 0.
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
    // Không có dòng nào = chi nhánh chưa có kho.
    if (rows.length === 0) {
      return null;
    }

    // Mảng các dòng hiển thị trên bảng tồn kho.
    const lines = [];
    for (const row of rows) {
      // Tô màu dòng dưới mức tồn tối thiểu.
      // minimum: mức tồn tối thiểu (phần nghìn) của nguyên liệu.
      const minimum = toMilli(row.min_quantity);
      // isLow = true khi có đặt mức tối thiểu (> 0) và tồn hiện tại thấp hơn mức đó.
      const isLow = minimum > 0 && toMilli(row.quantity) < minimum;
      // { ...row, low: isLow }: chép mọi cột của dòng, thêm thuộc tính low để view tô màu.
      lines.push({ ...row, low: isLow });
    }
    // Thông tin kho lấy từ dòng đầu (mọi dòng cùng một kho).
    return { id: rows[0].warehouse_id, name: rows[0].warehouse_name, lines };
  },

  /**
   * Sổ biến động kho của chi nhánh, CÓ PHÂN TRANG (20 dòng/trang), mới nhất trước, kèm mã phiếu gây ra biến động.
   * [TỐI ƯU 2026-12-07] Trước đây chỉ có recentMovements(): 15 dòng mới nhất, không xem được lịch sử cũ hơn.
   * Trả về { rows, pagination }.
   */
  // branchId: chi nhánh đang xem; page: số trang từ URL (?page=2).
  async movements(branchId, page) {
    // 1) Đếm số dòng biến động của chi nhánh. JOIN warehouses vì stock_movements chỉ lưu warehouse_id,
    //    muốn lọc theo chi nhánh phải đi qua bảng kho (warehouses.branch_id).
    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
         FROM stock_movements m
         JOIN warehouses w ON w.id = m.warehouse_id
        WHERE w.branch_id = ?`,
      [branchId],
    );
    // Tính trang hợp lệ, OFFSET... (xem pagination.js).
    const pagination = paginate(page, Number(countRows[0].total));

    // 2) Lấy các dòng của trang này.
    // Một dòng biến động do phiếu xuất HOẶC phiếu nhập gây ra (source_type cho biết loại).
    // LEFT JOIN cả hai bảng phiếu, rồi COALESCE(es.code, isl.code) lấy mã của bảng nào có.
    // ORDER BY m.id DESC: mới nhất trước; LIMIT ? OFFSET ?: chỉ lấy 20 dòng của trang đang xem.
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
        LIMIT ? OFFSET ?`,
      [branchId, pagination.pageSize, pagination.offset],
    );
    // Trả dữ liệu + thông tin phân trang cho controller.
    return { rows, pagination };
  },

  /**
   * Số lượng đang có (phần nghìn) của các nguyên liệu trong một kho → Map (mã nguyên liệu → số lượng).
   * lock = true: thêm FOR UPDATE để KHÓA các dòng tồn đến hết transaction,
   * người khác muốn đọc-để-sửa cùng dòng phải chờ (chống hai thao tác cùng lúc làm sai tồn).
   */
  // Tham số thứ 4 "{ lock = false } = {}": đối tượng tùy chọn; không truyền thì lock = false.
  async quantities(conn, warehouseId, ingredientIds, { lock = false } = {}) {
    const result = new Map();
    // Không có nguyên liệu nào → Map rỗng.
    if (ingredientIds.length === 0) {
      return result;
    }
    // Nguyên liệu chưa có dòng tồn coi như 0.
    // Number(id): đảm bảo khóa của Map là số (id từ form có thể là chuỗi).
    for (const id of ingredientIds) {
      result.set(Number(id), 0);
    }

    // Câu SQL cơ bản; "let" vì có thể nối thêm FOR UPDATE.
    let sql = 'SELECT ingredient_id, quantity FROM stock_balances WHERE warehouse_id = ? AND ingredient_id IN (?)';
    if (lock) {
      sql += ' FOR UPDATE';
    }
    const [rows] = await conn.query(sql, [warehouseId, ingredientIds]);
    // Ghi đè số 0 bằng số tồn thật (đổi sang phần nghìn).
    for (const row of rows) {
      result.set(row.ingredient_id, toMilli(row.quantity));
    }
    return result;
  },

  /**
   * Cộng (deltaMilli > 0) hoặc trừ (deltaMilli < 0) tồn của MỘT nguyên liệu, rồi ghi sổ biến động.
   * Chạy trong transaction của hàm gọi (xuất kho / nhập kho).
   */
  // Tham số:
  //   conn        : kết nối của transaction đang chạy.
  //   warehouseId : kho bị tác động; ingredientId: nguyên liệu.
  //   deltaMilli  : lượng thay đổi (phần nghìn), âm = trừ, dương = cộng.
  //   sourceType  : 'EXPORT_SLIP' hoặc 'IMPORT_SLIP'; sourceId: id phiếu gây ra thay đổi.
  //   userId      : người xác nhận phiếu.
  async apply(conn, { warehouseId, ingredientId, deltaMilli, sourceType, sourceId, userId }) {
    // Đổi lượng thay đổi về chuỗi số lượng để đưa vào SQL (ví dụ -10000 → "-10").
    const delta = fromMilli(deltaMilli);

    if (deltaMilli < 0) {
      // TRỪ kho: hàm gọi đã khóa dòng tồn và kiểm tra đủ hàng; CHECK quantity >= 0 là chốt chặn cuối.
      // quantity + (-10) = trừ 10.
      await conn.query(
        'UPDATE stock_balances SET quantity = quantity + ? WHERE warehouse_id = ? AND ingredient_id = ?',
        [delta, warehouseId, ingredientId],
      );
    } else {
      // CỘNG kho: chưa có dòng tồn thì tạo mới, đã có thì cộng dồn (dựa vào khóa chính ghép).
      // ON DUPLICATE KEY UPDATE: INSERT bị trùng khóa chính (warehouse_id, ingredient_id) → chuyển thành UPDATE.
      // VALUES(quantity) = giá trị quantity định INSERT (chính là delta).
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
    // Tồn sau khi cộng/trừ.
    const balanceAfter = rows[0].quantity;

    // Ghi một dòng sổ biến động: kho, nguyên liệu, lượng thay đổi, tồn sau, phiếu nguồn, người làm.
    await conn.query(
      `INSERT INTO stock_movements (warehouse_id, ingredient_id, quantity_delta, balance_after, source_type, source_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [warehouseId, ingredientId, delta, balanceAfter, sourceType, sourceId, userId],
    );
  },
};

// Xuất mặc định.
export default StockBalance;
