// ============================================================================
// FILE: src/utils/inventory/viewHelpers.js
// VAI TRÒ: các hàm nhỏ để VIEW (.ejs) hiển thị: số lượng, ngày giờ, tên vai trò, màu trạng thái.
// AI DÙNG: inventory.routes.js gắn đối tượng này vào res.locals (biến dùng chung cho mọi view)
//          → trong view gọi h.qty(...), h.dateTime(...).
// ============================================================================
// Lấy hàm display (hiển thị số lượng) từ quantity.js cùng thư mục.
import { display } from './quantity.js';
// Lấy bảng tên vai trò tiếng Việt từ permissions.js.
import { ROLE_LABELS } from './permissions.js';
// [TỐI ƯU 2026-12-07] pageUrl: tạo link tới một trang mà vẫn giữ bộ lọc (dùng trong partials/pagination.ejs).
import { pageUrl } from './pagination.js';

/** Các hàm dùng trong view EJS của module kho (gắn vào res.locals ở inventory.routes.js). */

// Múi giờ Việt Nam: CSDL lưu giờ UTC, khi hiển thị phải đổi sang giờ Việt Nam (UTC+7).
const TIME_ZONE = 'Asia/Ho_Chi_Minh';

// Bảng thay ký tự đặc biệt của HTML thành dạng an toàn (ví dụ "<" thành "&lt;").
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// Mã trạng thái → tên "tông màu" (class CSS) của nhãn trạng thái trên giao diện.
const STATUS_TONES = {
  // Chờ duyệt (yêu cầu) / chờ xuất, chờ nhập (phiếu): màu cam cảnh báo.
  PENDING_APPROVAL: 'warn',
  PENDING: 'warn',
  // Đã duyệt: xanh dương.
  APPROVED: 'info',
  // Đã xuất kho: tím.
  EXPORTED: 'violet',
  // Đã nhập kho / phiếu đã xác nhận: xanh lá.
  IMPORTED: 'ok',
  CONFIRMED: 'ok',
  // Từ chối: đỏ.
  REJECTED: 'bad',
};

/** Chống chèn mã HTML khi view tự ghép chuỗi (với <%- %>). <%= %> của EJS đã tự làm việc này. */
// value ?? '' : nếu value là null/undefined thì dùng chuỗi rỗng.
// replace(/[&<>"']/g, ...) : tìm MỌI ký tự đặc biệt, thay bằng giá trị tương ứng trong HTML_ESCAPES.
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

// 'CHU_CHUOI' → 'Chủ chuỗi'. Không có trong bảng thì trả nguyên mã vai trò.
function roleLabel(role) {
  return ROLE_LABELS[role] || role;
}

/** Ngày giờ theo giờ Việt Nam, ví dụ "29/11/2026 17:30". CSDL lưu giờ UTC. */
function dateTime(value) {
  // Không có giá trị (ví dụ phiếu chưa xác nhận nên confirmed_at = null) → hiện dấu gạch.
  if (!value) {
    return '—';
  }
  let date = value;
  // MySQL trả "2026-11-29 10:30:00" (giờ UTC, không có múi giờ) → thêm "Z" để JS hiểu là UTC.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} /.test(value)) {
    // "2026-11-29 10:30:00" → "2026-11-29T10:30:00Z" (chữ Z = giờ UTC).
    date = value.replace(' ', 'T') + 'Z';
  }
  // Đổi sang chuỗi kiểu Việt Nam (ngày/tháng/năm giờ:phút) theo múi giờ Asia/Ho_Chi_Minh.
  return new Date(date).toLocaleString('vi-VN', {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Màu của nhãn trạng thái. */
// Trạng thái lạ → 'muted' (màu xám).
function statusTone(status) {
  return STATUS_TONES[status] || 'muted';
}

// Xuất MẶC ĐỊNH một đối tượng gom các hàm. Trong view: h.esc, h.qty, h.roleLabel, h.dateTime, h.statusTone.
// qty: display nghĩa là tên trong view là "qty" nhưng chạy hàm display của quantity.js.
export default {
  esc,
  qty: display,
  roleLabel,
  dateTime,
  statusTone,
  // [TỐI ƯU 2026-12-07] đường dẫn tới một trang, giữ bộ lọc (dùng ở partials/pagination.ejs).
  pageUrl,
};
