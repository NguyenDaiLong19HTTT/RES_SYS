import { useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Empty, ErrorBox, PageHeader, Pagination, ReservationStatus, Spinner, Tabs } from '../../components/ui.jsx';
import { fmtSlot } from '../../utils/format.js';
import { reservationApi } from './api.js';
import { serviceTypeLabel } from './rules.js';
import ReservationDetailModal from './ReservationDetailModal.jsx';

const STATUS_TABS = [
  { value: 'PENDING', label: 'Chờ xác nhận' },
  { value: 'CONFIRMED', label: 'Đã xác nhận' },
  { value: 'CANCEL_PENDING', label: 'Đang hủy' },
  { value: 'CANCELLED', label: 'Đã hủy' },
  { value: '', label: 'Tất cả' },
];

/** UC02/UC03 start by typing the booking code: open it directly, or say it does not exist. */
function CodeLookup({ onFound }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function lookup(e) {
    e.preventDefault();
    const q = code.trim().toUpperCase();
    if (!q) return;
    setBusy(true);
    setError(null);
    try {
      const res = await reservationApi.list({ q, limit: 5 });
      const match = res.data.find((r) => r.code === q) ?? (res.data.length === 1 ? res.data[0] : null);
      if (match) {
        onFound(match.id);
        setCode('');
      } else {
        setError({ code: 'RESERVATION_NOT_FOUND', message: 'Không tìm thấy đơn đặt bàn' });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="code-lookup" onSubmit={lookup}>
      <input
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setError(null);
        }}
        placeholder="Nhập mã đơn, ví dụ DB-DEMO-0001"
        aria-label="Mã đơn đặt bàn"
      />
      <button type="submit" className="btn btn-primary" disabled={busy || !code.trim()}>
        Mở đơn
      </button>
      {error && <div className="code-lookup-error">{error.message}</div>}
    </form>
  );
}

export default function ReservationsPage() {
  const { account, branchName } = useAuth();
  const [status, setStatus] = useState('PENDING');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [date, setDate] = useState('');
  const [upcoming, setUpcoming] = useState(true);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);

  const list = useApi(
    () => reservationApi.list({ status, q: search, date, when: upcoming ? 'upcoming' : '', page, limit: 10 }),
    [status, search, date, upcoming, page],
  );
  const reset = (setter) => (value) => {
    setter(value);
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        title="Quản lý đặt bàn"
        description={`Đơn đặt bàn của ${branchName(account.branchId)}`}
        actions={<CodeLookup onFound={setSelectedId} />}
      />

      <div className="toolbar">
        <Tabs value={status} onChange={reset(setStatus)} options={STATUS_TABS} />
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            reset(setSearch)(q.trim());
          }}
        >
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm mã đơn, tên, SĐT" aria-label="Tìm kiếm" />
          <input type="date" value={date} onChange={(e) => reset(setDate)(e.target.value)} aria-label="Ngày đặt" />
          <label className="check">
            <input type="checkbox" checked={upcoming} onChange={(e) => reset(setUpcoming)(e.target.checked)} />
            Chỉ đơn sắp tới
          </label>
        </form>
      </div>

      <section className="card">
        <ErrorBox error={list.error} onRetry={list.reload} />
        {list.loading && <Spinner />}
        {list.data && list.data.data.length === 0 && (
          <Empty>{status === 'PENDING' ? 'Không có đơn nào đang chờ xác nhận.' : 'Không có đơn đặt bàn nào.'}</Empty>
        )}
        {list.data && list.data.data.length > 0 && (
          <>
            <div className="table-wrap">
              <table className="table table-hover">
                <thead>
                  <tr>
                    <th>Mã đơn</th>
                    <th>Khách hàng</th>
                    <th>Thời gian</th>
                    <th className="num">Số khách</th>
                    <th>Hình thức</th>
                    <th>Bàn</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((r) => (
                    <tr key={r.id} className="clickable" onClick={() => setSelectedId(r.id)}>
                      <td className="nowrap">
                        <code>{r.code}</code>
                        {r.allowedActions.length > 0 && <span className="action-dot" title="Có thao tác cần xử lý" />}
                      </td>
                      <td>
                        <div>{r.customer.fullName}</div>
                        <div className="muted small">{r.customer.phone}</div>
                      </td>
                      <td className="nowrap">{fmtSlot(r.startsAt, r.endsAt)}</td>
                      <td className="num">{r.partySize}</td>
                      <td className="small">{serviceTypeLabel(r.serviceType)}</td>
                      <td>{r.table ? r.table.name : <span className="muted">Chưa gán</span>}</td>
                      <td>
                        <ReservationStatus status={r.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={list.data.meta} onPage={setPage} />
          </>
        )}
      </section>

      {selectedId && (
        <ReservationDetailModal id={selectedId} onClose={() => setSelectedId(null)} onChanged={list.reload} />
      )}
    </div>
  );
}
