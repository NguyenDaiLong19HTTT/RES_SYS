const dateTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export const fmtDateTime = (value) => (value ? dateTime.format(new Date(value)) : '—');

const timeOnly = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
const dateOnly = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

// "18:00–20:00 · T2, 26/10/2026"
export const fmtSlot = (start, end) =>
  start ? `${timeOnly.format(new Date(start))}${end ? `–${timeOnly.format(new Date(end))}` : ''} · ${dateOnly.format(new Date(start))}` : '—';

// Display only; quantities are sent to the API as strings.
export const fmtQty = (value) =>
  value === null || value === undefined ? '—' : Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 3 });

// Mirrors services/inventory/src/lib/validate.js LIMITS.
export const LIMITS = { reasonMin: 5, reasonMax: 500, noteMax: 255, maxQuantity: 1_000_000 };

export const QUANTITY_RE = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
export const isValidQuantity = (text) =>
  QUANTITY_RE.test(text) && Number(text) > 0 && Number(text) <= LIMITS.maxQuantity;

export const ACTION_LABELS = {
  CREATED: 'Tạo yêu cầu',
  UPDATED: 'Cập nhật yêu cầu',
  DELETED: 'Xóa yêu cầu',
  APPROVED: 'Duyệt yêu cầu',
  REJECTED: 'Từ chối yêu cầu',
  EXPORT_CONFIRMED: 'Xác nhận xuất kho',
  IMPORT_CONFIRMED: 'Xác nhận nhập kho',
};

export const ROLE_LABELS = {
  CHU_CHUOI: 'Chủ chuỗi',
  QUAN_LY_CHI_NHANH: 'Quản lý chi nhánh',
  NHAN_VIEN_TIEP_NHAN: 'Nhân viên tiếp nhận',
  NHAN_VIEN_PHUC_VU: 'Nhân viên phục vụ',
};

export const TRANSFER_STATUS = {
  PENDING_APPROVAL: { label: 'Chờ duyệt', tone: 'amber' },
  APPROVED: { label: 'Đã duyệt', tone: 'blue' },
  EXPORTED: { label: 'Đã xuất kho', tone: 'violet' },
  IMPORTED: { label: 'Đã nhập kho', tone: 'green' },
  REJECTED: { label: 'Từ chối', tone: 'red' },
};

// Labels follow the report's wording: "Chờ xuất" / "Đã xuất" for export slips, "Chờ nhập" / "Đã nhập" for import slips.
export const SLIP_STATUS = {
  export: {
    PENDING: { label: 'Chờ xuất', tone: 'amber' },
    CONFIRMED: { label: 'Đã xuất', tone: 'green' },
  },
  import: {
    PENDING: { label: 'Chờ nhập', tone: 'amber' },
    CONFIRMED: { label: 'Đã nhập', tone: 'green' },
  },
};

export const itemsSummary = (items = []) =>
  items.map((i) => `${i.ingredientName} ${fmtQty(i.quantity)} ${i.unit}`).join(', ');

export const RESERVATION_STATUS = {
  PENDING: { label: 'Chờ xác nhận', tone: 'amber' },
  CONFIRMED: { label: 'Đã xác nhận', tone: 'green' },
  CANCEL_PENDING: { label: 'Đang hủy', tone: 'violet' },
  CANCELLED: { label: 'Đã hủy', tone: 'red' },
};

export const RESERVATION_ACTION_LABELS = {
  CREATED: 'Khách gửi đơn đặt bàn',
  CONFIRMED: 'Xác nhận đơn, gán bàn',
  UPDATED: 'Cập nhật đơn',
  CANCEL_REQUESTED: 'Yêu cầu hủy (đang hủy order đi kèm)',
  CANCELLED: 'Hủy đơn',
};
