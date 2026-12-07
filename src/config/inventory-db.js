// ============================================================================
// FILE: src/config/inventory-db.js
// VAI TRÒ: "cửa" để module KHO dùng cơ sở dữ liệu MySQL.
//   - Không tự tạo kết nối mới: dùng lại pool chung của cả ứng dụng (src/config/db.js).
//   - Cung cấp thêm hàm withTransaction() để chạy nhiều câu SQL trong MỘT giao dịch.
// AI DÙNG FILE NÀY: các model trong src/model/inventory/*.js
//   (import { pool, withTransaction } from '../../config/inventory-db.js').
// ============================================================================

// Lấy "pool" (bể kết nối) mặc định từ db.js.
// db.js tạo pool bằng mysql.createPool(...) của thư viện mysql2/promise (đọc host, user... từ file .env).
// Pool giữ sẵn tối đa 10 kết nối, ai cần thì mượn, dùng xong trả lại → nhanh hơn mở kết nối mới mỗi lần.
import pool from './db.js';
// Xuất lại pool để model kho import từ file này (không cần biết db.js ở đâu).
// Dùng pool.query(sql, thamSo) cho các câu SELECT đơn lẻ, không cần giao dịch.
export {pool};
// Tập (Set) các mã lỗi MySQL ĐƯỢC PHÉP THỬ LẠI:
//   ER_LOCK_DEADLOCK      : 2 giao dịch khóa chéo nhau, MySQL hủy 1 bên.
//   ER_LOCK_WAIT_TIMEOUT  : chờ khóa dòng quá lâu.
// Hai lỗi này do "đụng nhau" tạm thời, chạy lại thường sẽ thành công. Lỗi khác thì không thử lại.
const retryable=new Set(['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT']);
// The original inventory transaction/retry contract, using the application's one pool.
// ----------------------------------------------------------------------------
// withTransaction(work, retries)
//   work    : một HÀM do model truyền vào, nhận "connection" và chạy các câu SQL bằng connection đó.
//   retries : số lần thử lại tối đa khi gặp lỗi trong tập retryable (mặc định 2 → chạy tối đa 3 lần).
// Ý nghĩa: hoặc TẤT CẢ câu SQL trong work cùng được lưu (commit), hoặc KHÔNG câu nào được lưu (rollback).
// Ví dụ: xuất kho = trừ tồn + cập nhật phiếu + tạo phiếu nhập. Lỗi giữa chừng → không câu nào được lưu.
// Hàm có "async" nên trả về Promise; nơi gọi phải "await withTransaction(...)".
// ----------------------------------------------------------------------------
export async function withTransaction(work,retries=2) {
  // Vòng lặp không có điều kiện dừng (;;): chỉ thoát bằng "return" (thành công) hoặc "throw" (lỗi).
  // attempt = lần chạy thứ mấy (0, 1, 2...).
  for(let attempt=0;;attempt++) {
    // Mượn MỘT kết nối riêng từ pool. Giao dịch phải chạy trên cùng một kết nối từ đầu tới cuối.
    const connection=await pool.getConnection();
    try {
      // BEGIN: bắt đầu giao dịch. Từ đây mọi thay đổi chỉ là "tạm", chưa ai khác thấy.
      await connection.beginTransaction();
      // Chạy phần việc của model, truyền connection vào để model dùng connection.query(...).
      // result là giá trị model trả về (ví dụ mã phiếu vừa tạo).
      const result=await work(connection);
      // COMMIT: lưu vĩnh viễn mọi thay đổi trong giao dịch.
      await connection.commit();
      // Trả kết quả cho nơi gọi; khối finally bên dưới vẫn chạy để trả kết nối.
      return result;
    } catch(error) {
      // Có lỗi ở bất kỳ câu SQL / kiểm tra nào → ROLLBACK: hủy mọi thay đổi tạm.
      // .catch(()=>{}) : nếu chính lệnh rollback lỗi (mất kết nối) thì bỏ qua, để giữ lỗi gốc.
      await connection.rollback().catch(()=>{});
      // Lỗi tạm thời (deadlock / chờ khóa quá lâu) và còn lượt thử → "continue" = chạy lại vòng for.
      if(retryable.has(error.code)&&attempt<retries)continue;
      // Lỗi khác (ví dụ lỗi nghiệp vụ AppError "Phiếu đã được xác nhận") → ném tiếp cho model/controller xử lý.
      throw error;
    // finally luôn chạy (thành công hay lỗi): trả kết nối về pool, nếu quên thì pool sẽ cạn kết nối.
    } finally {connection.release();}
  }
}
