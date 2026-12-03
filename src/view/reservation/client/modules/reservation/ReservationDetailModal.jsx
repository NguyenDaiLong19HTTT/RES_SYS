import { useRef, useState } from 'react';
import { newKey } from '../../api/client.js';
import { hasAction } from '../../auth/permissions.js';
import { useApi } from '../../hooks/useApi.js';
import { useToast } from '../../components/Toast.jsx';
import { ErrorBox, Modal, ReservationStatus, Spinner } from '../../components/ui.jsx';
import { RESERVATION_ACTION_LABELS, ROLE_LABELS, fmtDateTime, fmtSlot } from '../../utils/format.js';
import BookingFields from './BookingFields.jsx';
import { reservationApi } from './api.js';
import { fromVnParts, normalizePhone, serviceTypeLabel, toVnParts, validateBooking } from './rules.js';

const ACTOR_LABELS = { ...ROLE_LABELS, KHACH_HANG: 'Khách hàng (form đặt bàn)', SYSTEM: 'Hệ thống' };

function History({ entries = [] }) {
  if (!entries.length) return null;
  return (
    <div>
      <h3 className="section-title">Nhật ký thao tác</h3>
      <ul className="history">
        {entries.map((h, i) => (
          <li key={i}>
            <span className="history-time">{fmtDateTime(h.createdAt)}</span>
            <span>
              <b>{RESERVATION_ACTION_LABELS[h.action] ?? h.action}</b> · {ACTOR_LABELS[h.actorRole] ?? h.actorRole}
              {h.details?.tableCode && <> · bàn {h.details.tableCode}</>}
              {h.details?.tableChange && (
                <>
                  {' '}
                  · đổi bàn {h.details.tableChange.from.code} → {h.details.tableChange.to.code}
                </>
              )}
              {h.details?.reason && <div className="muted small">Lý do: {h.details.reason}</div>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** UC04 steps 5–10: suitable tables for the slot; the server re-checks under a lock on confirm. */
function ConfirmPanel({ r, onDone, onCancel, onStale }) {
  const availability = useApi(
    () => reservationApi.availability(r.branchId, { startsAt: r.startsAt, partySize: r.partySize }),
    [r.id],
  );
  const [tableId, setTableId] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());

  const tables = availability.data?.data.tables ?? [];
  const anyFree = tables.some((t) => t.available);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await reservationApi.confirm(r.id, tableId, r.version, key.current);
      onDone('Xác nhận đặt bàn thành công');
    } catch (err) {
      setError(err);
      if (err.code === 'TABLE_TIME_CONFLICT') {
        // UC04 8.1: someone took the table meanwhile; pick another one.
        setTableId(null);
        key.current = newKey();
        availability.reload();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="approve-panel">
      <h3>Chọn bàn cho đơn</h3>
      <p className="muted">
        Bàn có ít nhất {r.partySize} chỗ, trống trong khung {fmtSlot(r.startsAt, r.endsAt)}. Hệ thống kiểm tra lại bàn
        còn trống tại thời điểm xác nhận.
      </p>
      {availability.loading && <Spinner label="Đang kiểm tra tình trạng bàn…" />}
      <ErrorBox error={availability.error} onRetry={availability.reload} />
      {availability.data && !anyFree && (
        <div className="alert alert-warn">Không có bàn đáp ứng. Đơn vẫn giữ trạng thái chờ xác nhận.</div>
      )}
      <div className="table-options">
        {tables.map((t) => (
          <label key={t.id} className={`warehouse-option ${tableId === t.id ? 'selected' : ''} ${t.available ? '' : 'disabled'}`}>
            <input
              type="radio"
              name="table"
              disabled={!t.available}
              checked={tableId === t.id}
              onChange={() => setTableId(t.id)}
            />
            <div className="warehouse-body">
              <div className="warehouse-name">
                {t.name} <span className="muted small">· {t.capacity} chỗ</span>
              </div>
              {t.location && <div className="muted small">{t.location}</div>}
              {t.available ? (
                <div className="small table-free">Còn trống</div>
              ) : (
                t.conflicts.map((c) => (
                  <div key={c.reservationCode} className="small text-danger">
                    Đã có đơn {c.reservationCode} · {fmtSlot(c.startsAt, c.endsAt)}
                  </div>
                ))
              )}
            </div>
          </label>
        ))}
      </div>
      <ErrorBox error={error} onReload={onStale} />
      <div className="panel-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Quay lại
        </button>
        <button type="button" className="btn btn-primary" disabled={!tableId || busy} onClick={confirm}>
          {busy ? 'Đang xác nhận…' : 'Xác nhận & gán bàn'}
        </button>
      </div>
    </div>
  );
}

const formFrom = (r) => {
  const { date, time } = toVnParts(r.startsAt);
  return { customerName: r.customer.fullName, phone: r.customer.phone, date, time, partySize: String(r.partySize) };
};

/** UC03: edit -> review old vs new (and what happens to the table) -> save. */
function EditPanel({ r, onDone, onCancel, onStale }) {
  const [values, setValues] = useState(() => formFrom(r));
  const [errors, setErrors] = useState({});
  const [review, setReview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const original = formFrom(r);
  function change(field, value) {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  }

  function diff() {
    const body = {};
    const name = values.customerName.trim().replace(/\s+/g, ' ');
    if (name !== original.customerName) body.customerName = name;
    const phone = normalizePhone(values.phone);
    if (phone !== original.phone) body.phone = phone;
    if (values.date !== original.date || values.time !== original.time) body.startsAt = fromVnParts(values.date, values.time);
    if (Number(values.partySize) !== r.partySize) body.partySize = Number(values.partySize);
    return body;
  }

  async function next(e) {
    e.preventDefault();
    const found = validateBooking(values, { requireAll: false });
    // An unchanged start time in the past is the booking's own; only a new time must satisfy the rules.
    if (values.date === original.date && values.time === original.time) {
      delete found.date;
      delete found.time;
    }
    setErrors(found);
    if (Object.keys(found).length) {
      setError({ message: 'Thông tin nhập vào không hợp lệ' });
      return;
    }
    const body = diff();
    if (!Object.keys(body).length) {
      setError({ message: 'Thông tin không có thay đổi nào so với đơn hiện tại' });
      return;
    }
    setError(null);
    let table = null;
    // UC03 step 9: when time or party size changes, check the assigned table again.
    if (r.status === 'CONFIRMED' && (body.startsAt || body.partySize)) {
      setBusy(true);
      try {
        const res = await reservationApi.availability(r.branchId, {
          startsAt: body.startsAt ?? r.startsAt,
          partySize: body.partySize ?? r.partySize,
          excludeReservationId: r.id,
        });
        const tables = res.data.tables;
        const current = tables.find((t) => t.id === r.table?.id && t.available);
        const other = tables.find((t) => t.available);
        table = current ? { keep: current } : other ? { move: other } : { none: true };
      } catch (err) {
        setError(err);
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    setReview({ body, table });
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await reservationApi.update(r.id, review.body, r.version);
      const moved = res.meta?.tableChange;
      onDone(moved ? `Cập nhật thành công, đơn chuyển sang ${moved.to.name}` : 'Cập nhật thành công');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (review) {
    const rows = [
      ['Họ tên', original.customerName, review.body.customerName],
      ['Số điện thoại', original.phone, review.body.phone],
      ['Thời gian', fmtSlot(r.startsAt), review.body.startsAt && fmtSlot(review.body.startsAt)],
      ['Số khách', r.partySize, review.body.partySize],
    ];
    return (
      <div className="approve-panel">
        <h3>Xác nhận thông tin thay đổi</h3>
        <table className="table compact">
          <thead>
            <tr>
              <th>Thông tin</th>
              <th>Hiện tại</th>
              <th>Sau cập nhật</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, before, after]) => (
              <tr key={label} className={after !== undefined ? 'row-changed' : ''}>
                <td>{label}</td>
                <td>{before}</td>
                <td>{after !== undefined ? <b>{after}</b> : <span className="muted">Không đổi</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {review.table?.keep && <div className="alert alert-info">Bàn đã gán vẫn phù hợp: giữ {review.table.keep.name}.</div>}
        {review.table?.move && (
          <div className="alert alert-warn">
            {r.table.name} không còn phù hợp. Hệ thống sẽ chuyển đơn sang <b>{review.table.move.name}</b> (
            {review.table.move.capacity} chỗ).
          </div>
        )}
        {review.table?.none && (
          <div className="alert alert-error">Không còn bàn phù hợp với thông tin mới; không thể lưu thay đổi này.</div>
        )}
        <ErrorBox error={error} onReload={onStale} />
        <div className="panel-actions">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setReview(null)}>
            Sửa lại
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || review.table?.none} onClick={save}>
            {busy ? 'Đang lưu…' : 'Xác nhận cập nhật'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="approve-panel" onSubmit={next} noValidate>
      <h3>Cập nhật đơn đặt bàn</h3>
      <p className="muted">Chỉ đổi được ngày giờ, số khách, họ tên và số điện thoại.</p>
      <BookingFields values={values} errors={errors} onChange={change} withServiceType={false} />
      <ErrorBox error={error} onReload={onStale} />
      <div className="panel-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Quay lại
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Đang kiểm tra bàn…' : 'Lưu'}
        </button>
      </div>
    </form>
  );
}

/** UC02 steps 7–11: reason + confirmation; orders still DRAFT are cancelled with the booking. */
function CancelPanel({ r, retry, onDone, onCancel, onStale }) {
  const [reason, setReason] = useState(retry ? r.cancelReason : '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const length = reason.trim().length;

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      const res = await reservationApi.cancel(r.id, reason.trim(), r.version);
      onDone(res.data.status === 'CANCELLED' ? 'Hủy đơn thành công' : 'Đơn đang được hủy');
    } catch (err) {
      setError(err);
      if (err.code === 'ORDER_SERVICE_UNAVAILABLE') onStale();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="approve-panel">
      <h3>{retry ? `Hoàn tất hủy đơn ${r.code}` : `Hủy đơn ${r.code}?`}</h3>
      <p className="muted">
        {r.customer.fullName} · {fmtSlot(r.startsAt, r.endsAt)} · {r.partySize} khách
        {r.table && ` · ${r.table.name}`}. Bàn được giải phóng và order đi kèm chưa xử lý bị hủy theo. Khách nhận tin
        nhắn thông báo hủy.
      </p>
      <label className="field">
        <span>Lý do hủy * (ít nhất 5 ký tự)</span>
        <textarea rows={2} maxLength={500} value={reason} disabled={retry} onChange={(e) => setReason(e.target.value)} />
      </label>
      <ErrorBox error={error} onReload={onStale} />
      <div className="panel-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Quay lại
        </button>
        <button type="button" className="btn btn-danger" disabled={busy || length < 5} onClick={cancel}>
          {busy ? 'Đang hủy…' : 'Xác nhận hủy'}
        </button>
      </div>
    </div>
  );
}

export default function ReservationDetailModal({ id, onClose, onChanged }) {
  const toast = useToast();
  const detail = useApi(() => reservationApi.get(id), [id]);
  const [mode, setMode] = useState('view');
  const r = detail.data?.data;

  const reload = () => {
    setMode('view');
    detail.reload();
  };
  const done = (message) => {
    toast('success', message);
    reload();
    onChanged();
  };
  const panelProps = { r, onDone: done, onCancel: () => setMode('view'), onStale: reload };

  return (
    <Modal
      wide
      title={r ? `Đơn đặt bàn ${r.code}` : 'Đơn đặt bàn'}
      subtitle={r && <ReservationStatus status={r.status} />}
      onClose={onClose}
      footer={
        r &&
        mode === 'view' && (
          <>
            {hasAction(r, 'CANCEL') && (
              <button type="button" className="btn btn-danger-ghost" onClick={() => setMode('cancel')}>
                Hủy đơn đặt bàn
              </button>
            )}
            {hasAction(r, 'RETRY_CANCEL') && (
              <button type="button" className="btn btn-danger-ghost" onClick={() => setMode('retry')}>
                Thử hủy lại
              </button>
            )}
            {hasAction(r, 'EDIT') && (
              <button type="button" className="btn btn-ghost" onClick={() => setMode('edit')}>
                Cập nhật
              </button>
            )}
            {hasAction(r, 'CONFIRM') && (
              <button type="button" className="btn btn-primary" onClick={() => setMode('confirm')}>
                Xác nhận đơn
              </button>
            )}
          </>
        )
      }
    >
      {detail.loading && <Spinner />}
      <ErrorBox error={detail.error} onRetry={detail.reload} />
      {r && (
        <div className="detail">
          <div className="detail-grid">
            <div>
              <div className="label">Khách hàng</div>
              {r.customer.fullName}
            </div>
            <div>
              <div className="label">Số điện thoại</div>
              <a href={`tel:${r.customer.phone}`}>{r.customer.phone}</a>
            </div>
            <div>
              <div className="label">Thời gian</div>
              {fmtSlot(r.startsAt, r.endsAt)}
            </div>
            <div>
              <div className="label">Số khách</div>
              {r.partySize}
            </div>
            <div>
              <div className="label">Hình thức ăn</div>
              {serviceTypeLabel(r.serviceType)}
            </div>
            <div>
              <div className="label">Bàn</div>
              {r.table ? `${r.table.name} (${r.table.capacity} chỗ)` : <span className="muted">Chưa gán bàn</span>}
            </div>
            <div>
              <div className="label">Gửi lúc</div>
              {fmtDateTime(r.createdAt)}
            </div>
            {r.confirmedAt && (
              <div>
                <div className="label">Xác nhận lúc</div>
                {fmtDateTime(r.confirmedAt)}
              </div>
            )}
            {r.cancelReason && (
              <div className="span-2">
                <div className="label">Lý do hủy</div>
                {r.cancelReason}
              </div>
            )}
          </div>

          {r.status === 'CANCEL_PENDING' && mode === 'view' && (
            <div className="alert alert-warn">
              Đơn đang chờ hủy order đi kèm. Hệ thống tự thử lại định kỳ; bạn cũng có thể bấm “Thử hủy lại”.
            </div>
          )}
          {mode === 'view' && r.allowedActions.length === 0 && ['PENDING', 'CONFIRMED'].includes(r.status) && (
            <div className="alert alert-info">Đã đến giờ phục vụ nên đơn không còn được sửa hoặc hủy.</div>
          )}

          {mode === 'confirm' && <ConfirmPanel {...panelProps} />}
          {mode === 'edit' && <EditPanel {...panelProps} />}
          {mode === 'cancel' && <CancelPanel {...panelProps} />}
          {mode === 'retry' && <CancelPanel {...panelProps} retry />}

          <History entries={r.history} />
        </div>
      )}
    </Modal>
  );
}
