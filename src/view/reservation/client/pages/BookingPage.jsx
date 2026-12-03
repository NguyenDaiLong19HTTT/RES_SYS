import { useRef, useState } from 'react';
import { newKey } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { ErrorBox, Spinner } from '../components/ui.jsx';
import { fmtSlot } from '../utils/format.js';
import BookingFields from '../modules/reservation/BookingFields.jsx';
import { reservationApi } from '../modules/reservation/api.js';
import {
  BOOKING,
  fieldFromServer,
  fromVnParts,
  normalizePhone,
  serviceTypeLabel,
  validateBooking,
} from '../modules/reservation/rules.js';

const STEPS = ['Chọn chi nhánh', 'Thông tin đặt bàn', 'Kiểm tra & gửi'];
const EMPTY = { customerName: '', phone: '', date: '', time: '', partySize: '2', serviceType: 'DINE_IN' };

const acceptsBookings = (b) => b.status === 'ACTIVE' && b.acceptsReservations;

function Stepper({ step }) {
  return (
    <ol className="stepper">
      {STEPS.map((label, i) => (
        <li key={label} className={i < step ? 'done' : i === step ? 'current' : ''}>
          <span className="step-no">{i < step ? '✓' : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

/** UC01 — public booking form: no account, no token. */
export default function BookingPage() {
  const branches = useApi(() => reservationApi.branches(), []);
  const [step, setStep] = useState(0);
  const [branch, setBranch] = useState(null);
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  // One key per reviewed submission: a double click or network retry never creates two bookings.
  const idempotencyKey = useRef(newKey());

  const list = branches.data?.data ?? [];

  function chooseBranch(b) {
    setBranch(b);
    setError(null);
    setStep(1);
  }

  function change(field, value) {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  }

  function review(e) {
    e.preventDefault();
    const found = validateBooking(values);
    setErrors(found);
    if (Object.keys(found).length) {
      setError({ message: 'Nhập sai định dạng, vui lòng nhập lại thông tin.' });
      return;
    }
    setError(null);
    idempotencyKey.current = newKey();
    setStep(2);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const res = await reservationApi.create(
        {
          branchId: branch.id,
          customerName: values.customerName.trim(),
          phone: normalizePhone(values.phone),
          startsAt: fromVnParts(values.date, values.time),
          partySize: Number(values.partySize),
          serviceType: values.serviceType,
        },
        idempotencyKey.current,
      );
      setResult(res.data);
      setStep(3);
    } catch (err) {
      const field = fieldFromServer(err);
      if (field === 'branchId') {
        setStep(0);
        branches.reload();
      } else if (field) {
        setErrors({ [field]: err.message });
        setStep(1);
      }
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setValues(EMPTY);
    setErrors({});
    setError(null);
    setResult(null);
    setBranch(null);
    setStep(0);
  }

  return (
    <div className="public-page customer-booking">
      <main className="public-main">
        <aside className="booking-intro"><a className="booking-back" href="/">← Trở về trang chủ</a><div><p className="site-eyebrow light">HẸN NHAU Ở BẾP VIỆT</p><h2>Giữ một chỗ,<br/>cho những phút<br/><em>sum vầy.</em></h2><p>Một bàn ăn ấm cúng, những món ngon yêu thích<br/>và câu chuyện của riêng bạn.</p></div><div className="booking-promise"><span aria-hidden="true">✦</span><p>Chọn chi nhánh. Hẹn giờ đến.<br/>Phần còn lại, để Bếp Việt chuẩn bị.</p></div></aside>
        <section className="booking-card">
          <p className="booking-card-eyebrow">CHÀO BẠN ĐẾN VỚI BẾP VIỆT</p><h1>Đặt bàn</h1>
          <p className="muted">
            Không cần tài khoản. Nhà hàng giữ bàn {BOOKING.durationMinutes / 60} giờ kể từ giờ đến và sẽ xác nhận qua số
            điện thoại của bạn.
          </p>
          {step < 3 && <Stepper step={step} />}

          {step === 0 && (
            <>
              {branches.loading && <Spinner label="Đang tải danh sách chi nhánh…" />}
              <ErrorBox error={branches.error} onRetry={branches.reload} />
              <ErrorBox error={error} />
              <div className="branch-selection-heading"><h2>Chọn chi nhánh</h2><span>Điểm hẹn của bạn</span></div>
              {!branches.loading && !branches.error && list.length===0 && <p className="muted">Hiện chưa có chi nhánh để đặt bàn. Vui lòng quay lại sau.</p>}
              <div className="branch-cards">
                {list.map((b) => {
                  const open = acceptsBookings(b);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      className={`branch-card ${branch?.id === b.id ? 'selected' : ''}`}
                      disabled={!open}
                      onClick={() => chooseBranch(b)}
                    >
                      <div className="branch-card-name">{b.name}</div>
                      <div className="muted small">{b.address}</div>
                      <div className="muted small">☎ {b.phone}</div>
                      {open ? (
                        <span className="badge badge-green">Nhận đặt bàn</span>
                      ) : (
                        <span className="badge badge-gray">
                          {b.status === 'ACTIVE' ? 'Tạm ngừng nhận đặt bàn' : 'Ngừng hoạt động'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {step === 1 && (
            <form className="form" onSubmit={review} noValidate>
              <div className="chosen-branch">
                <span>
                  Chi nhánh: <b>{branch.name}</b>
                </span>
                <button type="button" className="btn btn-link" onClick={() => setStep(0)}>
                  Đổi chi nhánh
                </button>
              </div>
              <BookingFields values={values} errors={errors} onChange={change} />
              <ErrorBox error={error} />
              <div className="panel-actions">
                <button type="submit" className="btn btn-primary">
                  Tiếp tục
                </button>
              </div>
            </form>
          )}

          {step === 2 && (
            <div className="form">
              <h2>Kiểm tra thông tin đặt bàn</h2>
              <dl className="summary">
                <dt>Chi nhánh</dt>
                <dd>{branch.name}</dd>
                <dt>Họ tên</dt>
                <dd>{values.customerName.trim().replace(/\s+/g, ' ')}</dd>
                <dt>Số điện thoại</dt>
                <dd>{normalizePhone(values.phone)}</dd>
                <dt>Thời gian</dt>
                <dd>{fmtSlot(fromVnParts(values.date, values.time))}</dd>
                <dt>Số khách</dt>
                <dd>{values.partySize}</dd>
                <dt>Hình thức ăn</dt>
                <dd>{serviceTypeLabel(values.serviceType)}</dd>
              </dl>
              <ErrorBox error={error} />
              <div className="panel-actions">
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setStep(1)}>
                  Sửa lại thông tin đặt bàn
                </button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>
                  {busy ? 'Đang gửi…' : 'Gửi đơn đặt bàn'}
                </button>
              </div>
            </div>
          )}

          {step === 3 && result && (
            <div className="booking-done">
              <div className="done-icon">✓</div>
              <h2>Gửi đơn đặt bàn thành công</h2>
              <p>Mã đơn của bạn</p>
              <div className="booking-code">{result.code}</div>
              <p className="muted">
                {branch.name} · {fmtSlot(result.startsAt, result.endsAt)} · {result.partySize} khách
              </p>
              <div className="alert alert-info">
                Đơn đang <b>chờ xác nhận</b>. Nhân viên tiếp nhận sẽ xếp bàn và gửi tin nhắn xác nhận đến số{' '}
                <b>{normalizePhone(values.phone)}</b>. Vui lòng giữ mã đơn khi cần đổi hoặc hủy.
              </div>
              <button type="button" className="btn btn-ghost" onClick={restart}>
                Đặt bàn khác
              </button>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
