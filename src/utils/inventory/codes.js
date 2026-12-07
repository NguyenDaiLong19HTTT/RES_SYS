// ============================================================================
// FILE: src/utils/inventory/codes.js
// VAI TRÒ: sinh MÃ hiển thị cho yêu cầu điều phối (DP), phiếu xuất (PX), phiếu nhập (PN).
// AI DÙNG: transfer-request.model.js (DP khi tạo yêu cầu, PX khi duyệt), export-slip.model.js (PN khi xuất kho).
// [TỐI ƯU 2026-12-07] thêm insertWithUniqueCode: lỡ trùng mã thì tự sinh mã khác và thử lại.
// ============================================================================
// Thư viện crypto có sẵn trong Node.js (tiền tố "node:" nghĩa là module lõi, không cần cài).
// Dùng để sinh số ngẫu nhiên an toàn (khó đoán hơn Math.random()).
import crypto from 'node:crypto';

/**
 * Sinh mã cho người dùng đọc: TIỀN TỐ - NGÀY (yymmdd) - 5 KÝ TỰ NGẪU NHIÊN.
 *   DP = yêu cầu điều phối, PX = phiếu xuất, PN = phiếu nhập.
 *   Ví dụ: DP-261129-7K2QF
 * Mã này khác khóa chính (id): id để CSDL phân biệt dòng, mã để người dùng tra cứu.
 */
// prefix: tiền tố truyền vào, ví dụ 'DP'.
function makeCode(prefix) {
  // "2026-11-29T..." → "26-11-29" → "261129"
  // new Date().toISOString() → chuỗi giờ UTC "2026-11-29T10:30:00.000Z"
  // .slice(2, 10) → lấy ký tự thứ 2 đến 9: "26-11-29"; .replace(/-/g, '') → bỏ mọi dấu "-".
  const today = new Date().toISOString().slice(2, 10).replace(/-/g, '');

  // 4 byte ngẫu nhiên → đổi sang hệ 36 (0-9, A-Z) → lấy 5 ký tự cuối.
  // randomBytes(4) tạo 4 byte ngẫu nhiên; readUInt32BE(0) đọc 4 byte đó thành 1 số nguyên không âm.
  const randomNumber = crypto.randomBytes(4).readUInt32BE(0);
  // toString(36): đổi số sang hệ cơ số 36 (dùng 0-9 và a-z); toUpperCase: viết hoa;
  // padStart(5, '0'): nếu ngắn hơn 5 ký tự thì thêm '0' bên trái; slice(-5): lấy 5 ký tự cuối.
  const randomText = randomNumber.toString(36).toUpperCase().padStart(5, '0').slice(-5);

  // Ghép bằng template string (dấu backtick): `${biến}` chèn giá trị biến vào chuỗi.
  return `${prefix}-${today}-${randomText}`;
}

// ---------------------------------------------------------------------------------------------
// [TỐI ƯU 2026-12-07] TỰ THỬ LẠI KHI TRÙNG MÃ
// ---------------------------------------------------------------------------------------------
// Số lần thử tối đa. 5 lần liên tiếp đều trùng gần như không thể xảy ra (mỗi lần ~1/60 triệu).
const MAX_CODE_ATTEMPTS = 5;

/**
 * Ghi một dòng có cột `code` UNIQUE, TỰ SINH LẠI MÃ nếu lỡ trùng.
 *
 * Trước đây: trùng mã → MySQL báo lỗi ER_DUP_ENTRY → người dùng thấy "Dữ liệu bị trùng" và phải bấm lại.
 * Bây giờ: trùng mã → sinh mã khác và chạy lại câu INSERT, người dùng không thấy lỗi.
 *
 * Vì sao thử lại được ngay trong transaction?
 *   Khi một câu INSERT vi phạm UNIQUE, InnoDB chỉ hủy CÂU đó, transaction vẫn còn nguyên
 *   (các câu chạy trước vẫn giữ). Nên chỉ cần chạy lại câu INSERT với mã mới.
 *
 *   prefix: tiền tố mã ('DP', 'PX', 'PN').
 *   insert: hàm async NHẬN mã mới, tự chạy câu INSERT của mình, trả về kết quả của câu đó.
 *   Trả về { code, result }: mã đã dùng thành công + kết quả INSERT (ví dụ để lấy insertId).
 */
async function insertWithUniqueCode(prefix, insert) {
  // attempt: lần thử thứ mấy (1, 2, ..., 5).
  for (let attempt = 1; attempt <= MAX_CODE_ATTEMPTS; attempt++) {
    // Mỗi vòng sinh một mã MỚI.
    const code = makeCode(prefix);
    try {
      // Gọi hàm INSERT mà model truyền vào; await chờ MySQL chạy xong.
      const result = await insert(code);
      // Không lỗi → thành công, trả về mã và kết quả, thoát hàm (thoát luôn vòng lặp).
      return { code, result };
    } catch (error) {
      // MySQL báo lỗi trùng có dạng: "Duplicate entry 'DP-261207-ABCDE' for key 'transfer_requests.code'".
      // sqlMessage: câu báo lỗi gốc của MySQL (thư viện mysql2 gắn vào error); không có thì dùng message.
      const message = String(error.sqlMessage || error.message);
      // Chỉ coi là "trùng MÃ" khi: mã lỗi ER_DUP_ENTRY VÀ tên khóa bị trùng kết thúc bằng "code".
      // Regex /for key '[^']*code'/: chữ "for key '", rồi các ký tự không phải dấu nháy, rồi "code'".
      // Trùng cột khác (ví dụ request_id UNIQUE: một yêu cầu chỉ có 1 phiếu) là lỗi THẬT → không thử lại.
      const isDuplicateCode = error.code === 'ER_DUP_ENTRY' && /for key '[^']*code'/.test(message);
      // Còn lượt thử không (lần cuối thì không thử nữa).
      const canRetry = attempt < MAX_CODE_ATTEMPTS;
      if (!isDuplicateCode || !canRetry) {
        // Lỗi khác, hoặc đã hết lượt → ném lỗi lên như bình thường (transaction sẽ rollback, AppError đổi thành câu dễ hiểu).
        throw error;
      }
      // Trùng mã và còn lượt → không làm gì, vòng for chạy tiếp với mã mới.
    }
  }
  // Không bao giờ tới được dòng này (lần cuối đã throw ở trên); viết ra để hàm luôn kết thúc rõ ràng.
  throw new Error('Không sinh được mã duy nhất');
}

// Xuất hàm để model import:
//   import { makeCode } from ...            → chỉ sinh mã
//   import { insertWithUniqueCode } from ... → sinh mã + INSERT + tự thử lại khi trùng (model dùng hàm này)
export { makeCode, insertWithUniqueCode };
