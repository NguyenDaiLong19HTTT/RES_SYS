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
const QUANTITY_PATTERN = /^(0|[1-9]\d{0,9})([.]\d{1,2})?$/;
// Tối đa 1.000.000 (tính bằng phần nghìn).
const MAX_QUANTITY_MILLI = 1000000 * 1000;

/** Chuỗi/số lượng → số nguyên phần nghìn. Ví dụ "1.5" → 1500, "-2.5" → -2500. */
function toMilli(value) {
  let text = String(value).trim();

  let sign = 1;
  if (text.startsWith('-')) {
    sign = -1;
    text = text.slice(1);
  }

  const parts = text.split('.');
  const wholePart = parts[0];
  const fractionPart = parts[1] || '';

  // ".5" nghĩa là 500 phần nghìn → thêm số 0 bên PHẢI cho đủ 3 chữ số.
  const whole = Number(wholePart);
  const fraction = Number(fractionPart.padEnd(3, '0').slice(0, 3));

  return sign * (whole * 1000 + fraction);
}

/** Số nguyên phần nghìn → chuỗi số lượng. Ví dụ 1500 → "1.5", 40000 → "40", 5 → "0.005". */
function fromMilli(milli) {
  const sign = milli < 0 ? '-' : '';
  const absolute = Math.abs(milli);

  const whole = Math.floor(absolute / 1000);
  // 5 phần nghìn phải viết là ".005" → thêm số 0 bên TRÁI; sau đó bỏ các số 0 thừa ở cuối.
  const fraction = String(absolute % 1000).padStart(3, '0').replace(/0+$/, '');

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
  if (value === undefined || value === null) {
    return null;
  }
  const text = String(value).trim();
  if (!QUANTITY_PATTERN.test(text)) {
    return null;
  }
  const milli = toMilli(text);
  if (milli <= 0 || milli > MAX_QUANTITY_MILLI) {
    return null;
  }
  return milli;
}

/** Hiển thị cùng quy ước với ô nhập: dấu chấm thập phân, không phân cách hàng nghìn. 1.5 → "1.5"; 1200 → "1200". */
function display(value) {
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: 2, useGrouping: false });
}

export { toMilli, fromMilli, parseQuantity, display };
