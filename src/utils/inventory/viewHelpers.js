import { display } from './quantity.js';
import { ROLE_LABELS } from './permissions.js';

/** Các hàm dùng trong view EJS của module kho (gắn vào res.locals ở inventory.routes.js). */

const TIME_ZONE = 'Asia/Ho_Chi_Minh';

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const STATUS_TONES = {
  PENDING_APPROVAL: 'warn',
  PENDING: 'warn',
  APPROVED: 'info',
  EXPORTED: 'violet',
  IMPORTED: 'ok',
  CONFIRMED: 'ok',
  REJECTED: 'bad',
};

/** Chống chèn mã HTML khi view tự ghép chuỗi (với <%- %>). <%= %> của EJS đã tự làm việc này. */
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

function roleLabel(role) {
  return ROLE_LABELS[role] || role;
}

/** Ngày giờ theo giờ Việt Nam, ví dụ "29/11/2026 17:30". CSDL lưu giờ UTC. */
function dateTime(value) {
  if (!value) {
    return '—';
  }
  let date = value;
  // MySQL trả "2026-11-29 10:30:00" (giờ UTC, không có múi giờ) → thêm "Z" để JS hiểu là UTC.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} /.test(value)) {
    date = value.replace(' ', 'T') + 'Z';
  }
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
function statusTone(status) {
  return STATUS_TONES[status] || 'muted';
}

export default {
  esc,
  qty: display,
  roleLabel,
  dateTime,
  statusTone,
};
