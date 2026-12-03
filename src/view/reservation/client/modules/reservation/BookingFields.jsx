import { BOOKING, SERVICE_TYPES, timeOptions, todayVn } from './rules.js';

const TIMES = timeOptions();

function Field({ label, error, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {error ? <small className="field-error">{error}</small> : hint && <small className="muted">{hint}</small>}
    </label>
  );
}

/**
 * Inputs shared by the public booking form (UC01) and the reception update form (UC03).
 * `withServiceType` is off for updates: BR014 only allows date/time, party size, name and phone.
 */
export default function BookingFields({ values, errors, onChange, withServiceType = true }) {
  const set = (field) => (e) => onChange(field, e.target.value);
  return (
    <div className="booking-fields">
      <Field label="Họ và tên *" error={errors.customerName}>
        <input
          value={values.customerName}
          onChange={set('customerName')}
          maxLength={100}
          autoComplete="name"
          aria-invalid={Boolean(errors.customerName)}
          placeholder="Nguyễn Văn An"
        />
      </Field>
      <Field label="Số điện thoại *" error={errors.phone} hint="Nhà hàng gửi thông báo xác nhận qua số này">
        <input
          value={values.phone}
          onChange={set('phone')}
          inputMode="tel"
          autoComplete="tel"
          maxLength={16}
          aria-invalid={Boolean(errors.phone)}
          placeholder="0901234567"
        />
      </Field>
      <Field label="Ngày *" error={errors.date}>
        <input
          type="date"
          value={values.date}
          min={todayVn()}
          max={todayVn(BOOKING.maxAdvanceDays)}
          onChange={set('date')}
          aria-invalid={Boolean(errors.date)}
        />
      </Field>
      <Field label="Giờ đến *" error={errors.time} hint={`Giữ bàn ${BOOKING.durationMinutes / 60} giờ kể từ giờ đến`}>
        <select className="select" value={values.time} onChange={set('time')} aria-invalid={Boolean(errors.time)}>
          <option value="">— Chọn giờ —</option>
          {TIMES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Số lượng khách *" error={errors.partySize}>
        <input
          type="number"
          min={1}
          max={BOOKING.maxPartySize}
          step={1}
          value={values.partySize}
          onChange={set('partySize')}
          aria-invalid={Boolean(errors.partySize)}
        />
      </Field>
      {withServiceType && (
        <div className="field span-2">
          <span>Hình thức ăn *</span>
          <div className="choice-row">
            {SERVICE_TYPES.map((s) => (
              <label key={s.value} className={`choice ${values.serviceType === s.value ? 'selected' : ''}`}>
                <input
                  type="radio"
                  name="serviceType"
                  value={s.value}
                  checked={values.serviceType === s.value}
                  onChange={set('serviceType')}
                />
                {s.label}
              </label>
            ))}
          </div>
          {errors.serviceType && <small className="field-error">{errors.serviceType}</small>}
        </div>
      )}
    </div>
  );
}
