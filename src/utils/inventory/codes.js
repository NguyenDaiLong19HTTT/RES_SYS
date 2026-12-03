import crypto from 'node:crypto';

/**
 * Sinh mã cho người dùng đọc: TIỀN TỐ - NGÀY (yymmdd) - 5 KÝ TỰ NGẪU NHIÊN.
 *   DP = yêu cầu điều phối, PX = phiếu xuất, PN = phiếu nhập.
 *   Ví dụ: DP-261129-7K2QF
 * Mã này khác khóa chính (id): id để CSDL phân biệt dòng, mã để người dùng tra cứu.
 */
function makeCode(prefix) {
  // "2026-11-29T..." → "26-11-29" → "261129"
  const today = new Date().toISOString().slice(2, 10).replace(/-/g, '');

  // 4 byte ngẫu nhiên → đổi sang hệ 36 (0-9, A-Z) → lấy 5 ký tự cuối.
  const randomNumber = crypto.randomBytes(4).readUInt32BE(0);
  const randomText = randomNumber.toString(36).toUpperCase().padStart(5, '0').slice(-5);

  return `${prefix}-${today}-${randomText}`;
}

export { makeCode };
