// ============================================================================
// FILE: src/utils/inventory/quantity.js
// VAI TRÒ: đọc, kiểm tra, cộng/trừ và hiển thị SỐ LƯỢNG nguyên liệu mà không bị sai số thập phân.
// AI DÙNG: transfer-request.model.js (kiểm tra số lượng nhập, so tồn), stock-balance.model.js (cộng/trừ tồn),
//          export-slip / import-slip model (tính tồn sau xuất/nhập), viewHelpers.js (hiển thị).
// ============================================================================
/**
 * Xử lý SỐ LƯỢNG nguyên liệu.
 *
 * Vấn đề: số thực của máy tính không chính xác (0.1 + 0.2 = 0.30000000000000004).
 * Cách làm: đổi số lượng ra SỐ NGUYÊN đơn vị "phần nghìn" (milli), cộng/trừ trên số nguyên,
 * rồi mới đổi lại thành chuỗi để lưu vào cột DECIMAL của MySQL.
 *
 *   "1.5"  → toMilli → 1500      1500 → fromMilli → "1.5"
 *   "40.00"→ toMilli → 40000     -2500 → fromMilli → "-2.5"
 *
 * CSDL lưu 2 chữ số thập phân (DECIMAL(14,2)); tính bằng phần nghìn vẫn chính xác tuyệt đối.
 */

// Số dương, tối đa 2 chữ số thập phân, dấu thập phân là dấu chấm "." (BR078). "1,5" là không hợp lệ.
// Giải thích biểu thức chính quy (regex):
//   ^ ... $          : khớp TOÀN BỘ chuỗi (không cho thừa ký tự).
//   (0|[1-9]\d{0,9}) : phần nguyên là "0" hoặc số không bắt đầu bằng 0, tối đa 10 chữ số.
//   ([.]\d{1,2})?    : phần thập phân (không bắt buộc): dấu chấm + 1 hoặc 2 chữ số.
const QUANTITY_PATTERN = /^(0|[1-9]\d{0,9})([.]\d{1,2})?$/;
// Tối đa 1.000.000 (tính bằng phần nghìn).
const MAX_QUANTITY_MILLI = 1000000 * 1000;

/** Chuỗi/số lượng → số nguyên phần nghìn. Ví dụ "1.5" → 1500, "-2.5" → -2500. */
// value có thể là chuỗi người nhập, hoặc giá trị cột DECIMAL MySQL trả về (thư viện mysql2 trả DECIMAL dạng chuỗi).
function toMilli(value) {
  // String(...) đổi về chuỗi; trim() bỏ khoảng trắng hai đầu. Dùng "let" vì sẽ gán lại bên dưới.
  let text = String(value).trim();

  // sign: dấu (+1 hoặc -1). Số âm xuất hiện khi tính biến động kho (ví dụ trừ 2.5 → -2.5).
  let sign = 1;
  if (text.startsWith('-')) {
    sign = -1;
    // Bỏ ký tự "-" đầu, xử lý phần còn lại như số dương.
    text = text.slice(1);
  }

  // Tách "12.5" thành ["12", "5"]; "40" thành ["40"].
  const parts = text.split('.');
  // Phần nguyên.
  const wholePart = parts[0];
  // Phần thập phân; nếu không có dấu chấm thì parts[1] là undefined → dùng chuỗi rỗng ''.
  const fractionPart = parts[1] || '';

  // ".5" nghĩa là 500 phần nghìn → thêm số 0 bên PHẢI cho đủ 3 chữ số.
  const whole = Number(wholePart);
  // padEnd(3,'0'): "5" → "500", "25" → "250", "" → "000"; slice(0,3): chỉ lấy 3 chữ số đầu.
  const fraction = Number(fractionPart.padEnd(3, '0').slice(0, 3));

  // Ví dụ "12.5": 12 * 1000 + 500 = 12500.
  return sign * (whole * 1000 + fraction);
}

/** Số nguyên phần nghìn → chuỗi số lượng. Ví dụ 1500 → "1.5", 40000 → "40", 5 → "0.005". */
function fromMilli(milli) {
  // Ghi nhớ dấu âm (nếu có) để ghép lại ở cuối.
  const sign = milli < 0 ? '-' : '';
  // Làm việc với giá trị tuyệt đối cho dễ.
  const absolute = Math.abs(milli);

  // Phần nguyên: chia 1000 rồi làm tròn xuống. 12500 → 12.
  const whole = Math.floor(absolute / 1000);
  // 5 phần nghìn phải viết là ".005" → thêm số 0 bên TRÁI; sau đó bỏ các số 0 thừa ở cuối.
  // absolute % 1000 = phần dư (phần thập phân): 12500 % 1000 = 500 → "500" → bỏ 0 cuối → "5".
  const fraction = String(absolute % 1000).padStart(3, '0').replace(/0+$/, '');

  // Không có phần thập phân → chỉ trả phần nguyên. sign + whole: ghép chuỗi '' + 40 = "40".
  if (fraction === '') {
    return sign + whole;
  }
  return sign + whole + '.' + fraction;
}

/**
 * Kiểm tra số lượng người dùng nhập.
 * Hợp lệ → trả về số phần nghìn; không hợp lệ → trả về null.
 */
function parseQuantity(value) {
  // Ô số lượng không được gửi lên → không hợp lệ.
  if (value === undefined || value === null) {
    return null;
  }
  const text = String(value).trim();
  // Sai định dạng (chữ, dấu phẩy, 3 chữ số thập phân, số âm...) → không hợp lệ.
  if (!QUANTITY_PATTERN.test(text)) {
    return null;
  }
  const milli = toMilli(text);
  // Phải lớn hơn 0 và không vượt quá 1.000.000.
  if (milli <= 0 || milli > MAX_QUANTITY_MILLI) {
    return null;
  }
  return milli;
}

/** Hiển thị cùng quy ước với ô nhập: dấu chấm thập phân, không phân cách hàng nghìn. 1.5 → "1.5"; 1200 → "1200". */
// toLocaleString('en-US') dùng dấu chấm thập phân; maximumFractionDigits: 2 → tối đa 2 chữ số sau dấu chấm;
// useGrouping: false → không chèn dấu phẩy hàng nghìn (1200 chứ không phải 1,200).
function display(value) {
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: 2, useGrouping: false });
}

// Xuất 4 hàm cho các file khác dùng.
export { toMilli, fromMilli, parseQuantity, display };
