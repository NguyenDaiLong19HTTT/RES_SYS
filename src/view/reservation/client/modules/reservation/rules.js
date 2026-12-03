// Mirrors the booking defaults in services/reservation/src/config.js and lib/validate.js.
// The form uses them to catch mistakes early; the API re-checks every rule.
export const BOOKING = {
  durationMinutes: 120,
  firstStart: '09:00',
  lastStart: '21:00',
  minLeadMinutes: 30,
  maxAdvanceDays: 30,
  maxPartySize: 20,
};

export const SERVICE_TYPES = [
  { value: 'DINE_IN', label: 'Ăn tại nhà hàng, gọi món tại bàn' },
  { value: 'PRE_ORDER', label: 'Đặt món trước khi đến' },
];
export const serviceTypeLabel = (value) => SERVICE_TYPES.find((s) => s.value === value)?.label ?? value;

const NAME_RE = /^\p{L}[\p{L}\p{M}\s.'-]*$/u;
const PHONE_RE = /^0[35789]\d{8}$/;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

// "+84 90 123 4567" -> "0901234567"; null when not a Vietnamese mobile number.
export function normalizePhone(text) {
  const raw = String(text ?? '').replace(/[\s.()-]/g, '');
  const local = raw.replace(/^\+?84(?=\d{9}$)/, '0');
  return PHONE_RE.test(local) ? local : null;
}

const pad = (n) => String(n).padStart(2, '0');

// Today's date in Vietnam as YYYY-MM-DD (the browser may be in another time zone).
export function todayVn(offsetDays = 0) {
  return new Date(Date.now() + VN_OFFSET_MS + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

// ISO instant -> { date: 'YYYY-MM-DD', time: 'HH:mm' } in Vietnam time.
export function toVnParts(iso) {
  const local = new Date(new Date(iso).getTime() + VN_OFFSET_MS).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

export const fromVnParts = (date, time) => `${date}T${time}:00+07:00`;

// Selectable start times every 15 minutes inside the opening window.
export function timeOptions() {
  const [fh, fm] = BOOKING.firstStart.split(':').map(Number);
  const [lh, lm] = BOOKING.lastStart.split(':').map(Number);
  const options = [];
  for (let m = fh * 60 + fm; m <= lh * 60 + lm; m += 15) options.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return options;
}

/** Field errors for the booking form; an empty object means the input is valid (BR002/BR003). */
export function validateBooking(values, { requireAll = true } = {}) {
  const errors = {};
  const name = (values.customerName ?? '').trim().replace(/\s+/g, ' ');
  if (requireAll || values.customerName !== undefined) {
    if (!name) errors.customerName = 'Nhập họ tên';
    else if (name.length < 2 || name.length > 100) errors.customerName = 'Họ tên dài từ 2 đến 100 ký tự';
    else if (!NAME_RE.test(name)) errors.customerName = 'Họ tên chỉ gồm chữ cái và khoảng trắng';
  }
  if (!values.phone?.trim()) errors.phone = 'Nhập số điện thoại';
  else if (!normalizePhone(values.phone)) errors.phone = 'Số điện thoại di động 10 số, ví dụ 0901234567';

  const party = Number(values.partySize);
  if (!Number.isInteger(party) || party < 1 || party > BOOKING.maxPartySize) {
    errors.partySize = `Số khách từ 1 đến ${BOOKING.maxPartySize}`;
  }
  if (!values.date) errors.date = 'Chọn ngày';
  if (!values.time) errors.time = 'Chọn giờ';
  if (values.date && values.time) {
    const start = Date.parse(fromVnParts(values.date, values.time));
    if (Number.isNaN(start)) errors.date = 'Ngày giờ không hợp lệ';
    else if (start < Date.now() + BOOKING.minLeadMinutes * 60_000) {
      errors.time = `Giờ đặt phải sau hiện tại ít nhất ${BOOKING.minLeadMinutes} phút`;
    } else if (start > Date.now() + BOOKING.maxAdvanceDays * 86_400_000) {
      errors.date = `Chỉ nhận đặt trước tối đa ${BOOKING.maxAdvanceDays} ngày`;
    } else if (values.time < BOOKING.firstStart || values.time > BOOKING.lastStart) {
      errors.time = `Nhận khách từ ${BOOKING.firstStart} đến ${BOOKING.lastStart}`;
    }
  }
  if (requireAll && !SERVICE_TYPES.some((s) => s.value === values.serviceType)) errors.serviceType = 'Chọn hình thức ăn';
  return errors;
}

// Server errors carry details.field -> show them next to the matching input.
export function fieldFromServer(err) {
  const field = err?.details?.field;
  if (field === 'startsAt') return err.code === 'START_TOO_FAR' ? 'date' : 'time';
  return ['customerName', 'phone', 'partySize', 'serviceType', 'branchId'].includes(field) ? field : null;
}
