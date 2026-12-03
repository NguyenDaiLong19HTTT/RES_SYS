import { useEffect, useState } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Badge, Empty, ErrorBox, PageHeader, ReservationStatus, Spinner } from '../../components/ui.jsx';
import { fmtSlot } from '../../utils/format.js';
import { reservationApi } from './api.js';
import { BOOKING, toVnParts, todayVn } from './rules.js';
import ReservationDetailModal from './ReservationDetailModal.jsx';

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
// Visible window: first possible arrival until the last booking slot ends.
const DAY_START = toMin(BOOKING.firstStart);
const DAY_END = toMin(BOOKING.lastStart) + BOOKING.durationMinutes;
const SPAN = DAY_END - DAY_START;
const HOURS = Array.from({ length: Math.floor(SPAN / 60) + 1 }, (_, i) => DAY_START + i * 60);

const hhmm = (iso) => toVnParts(iso).time;
const pct = (min) => `${Math.min(100, Math.max(0, ((min - DAY_START) / SPAN) * 100))}%`;

// Position of a booking inside the selected local day (clipped to the visible window).
function blockStyle(b, date) {
  const start = toVnParts(b.startsAt);
  const end = toVnParts(b.endsAt);
  const from = start.date < date ? DAY_START : toMin(start.time);
  const to = end.date > date ? DAY_END : toMin(end.time);
  return { left: pct(from), width: `calc(${pct(to)} - ${pct(from)})` };
}

function NowState({ table, isToday }) {
  if (table.status !== 'ACTIVE') return <Badge tone="gray">Ngừng sử dụng</Badge>;
  if (!isToday) {
    return table.bookings.length ? <Badge tone="blue">{table.bookings.length} đơn</Badge> : <Badge tone="green">Trống cả ngày</Badge>;
  }
  if (table.current) {
    return <Badge tone="red">Đang trong giờ đặt · đến {hhmm(table.current.endsAt)}</Badge>;
  }
  if (table.next) return <Badge tone="amber">Trống · đơn kế tiếp {hhmm(table.next.startsAt)}</Badge>;
  return <Badge tone="green">Trống đến hết ngày</Badge>;
}

/** Day view of every table: which bookings hold it and when (extension beyond UC01–UC04, read-only). */
export default function TableSchedulePage() {
  const { account, branchName } = useAuth();
  const [date, setDate] = useState(todayVn());
  const [selectedId, setSelectedId] = useState(null);
  const [nowMin, setNowMin] = useState(() => toMin(toVnParts(new Date().toISOString()).time));
  const schedule = useApi(() => reservationApi.schedule(account.branchId, { date }), [date]);

  // Keep the "now" marker moving and the table states fresh.
  useEffect(() => {
    const timer = setInterval(() => setNowMin(toMin(toVnParts(new Date().toISOString()).time)), 60_000);
    return () => clearInterval(timer);
  }, []);

  const data = schedule.data?.data;
  const isToday = date === todayVn();
  const tables = data?.tables ?? [];
  const busyNow = tables.filter((t) => t.current).length;

  return (
    <div>
      <PageHeader
        title="Lịch bàn"
        description={`Bàn của ${branchName(account.branchId)} và các đơn đặt đã gán trong ngày`}
        actions={
          <>
            <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Ngày" />
            <button type="button" className="btn btn-ghost" onClick={() => setDate(todayVn())} disabled={isToday}>
              Hôm nay
            </button>
            <button type="button" className="btn btn-ghost" onClick={schedule.reload}>
              ↻
            </button>
          </>
        }
      />

      <ErrorBox error={schedule.error} onRetry={schedule.reload} />
      {schedule.loading && !data && <Spinner />}

      {data && (
        <>
          <div className="stat-grid compact">
            <div className="stat-card stat-blue">
              <div className="stat-value">{tables.filter((t) => t.status === 'ACTIVE').length}</div>
              <div className="stat-label">Bàn đang sử dụng</div>
            </div>
            {isToday && (
              <div className="stat-card stat-amber">
                <div className="stat-value">{busyNow}</div>
                <div className="stat-label">Bàn đang trong giờ đặt</div>
              </div>
            )}
            <div className="stat-card stat-green">
              <div className="stat-value">{tables.reduce((n, t) => n + t.bookings.length, 0)}</div>
              <div className="stat-label">Đơn đã gán bàn trong ngày</div>
            </div>
            <div className="stat-card stat-violet">
              <div className="stat-value">{data.unassigned.length}</div>
              <div className="stat-label">Đơn chờ xếp bàn</div>
            </div>
          </div>

          <section className="card">
            <div className="schedule-legend muted small">
              <span>
                <i className="legend legend-confirmed" /> Đã xác nhận
              </span>
              <span>
                <i className="legend legend-cancelling" /> Đang hủy (vẫn giữ bàn)
              </span>
              {isToday && (
                <span>
                  <i className="legend legend-now" /> Bây giờ
                </span>
              )}
              <span>“Đang trong giờ đặt” tính theo khung giờ của đơn; hệ thống chưa ghi nhận khách đã đến hay đã về.</span>
            </div>
            {tables.length === 0 ? (
              <Empty>Chi nhánh chưa có bàn.</Empty>
            ) : (
              <div className="schedule-scroll">
                <div className="schedule">
                  <div className="schedule-row schedule-head">
                    <div className="schedule-label" />
                    <div className="schedule-track">
                      {HOURS.map((m) => (
                        <span key={m} className="schedule-hour" style={{ left: pct(m) }}>
                          {String(Math.floor(m / 60)).padStart(2, '0')}h
                        </span>
                      ))}
                    </div>
                  </div>
                  {tables.map((t) => (
                    <div key={t.id} className={`schedule-row ${t.status !== 'ACTIVE' ? 'schedule-off' : ''}`}>
                      <div className="schedule-label">
                        <div className="warehouse-name">
                          {t.name} <span className="muted small">· {t.capacity} chỗ</span>
                        </div>
                        {t.location && <div className="muted small">{t.location}</div>}
                        <NowState table={t} isToday={isToday} />
                      </div>
                      <div className="schedule-track">
                        {HOURS.map((m) => (
                          <span key={m} className="schedule-grid" style={{ left: pct(m) }} />
                        ))}
                        {isToday && nowMin >= DAY_START && nowMin <= DAY_END && (
                          <span className="schedule-now" style={{ left: pct(nowMin) }} />
                        )}
                        {t.bookings.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            className={`schedule-block ${b.status === 'CANCEL_PENDING' ? 'cancelling' : ''}`}
                            style={blockStyle(b, date)}
                            title={`${b.code} · ${b.customerName} · ${b.partySize} khách · ${fmtSlot(b.startsAt, b.endsAt)}`}
                            onClick={() => setSelectedId(b.id)}
                          >
                            <b>
                              {hhmm(b.startsAt)}–{hhmm(b.endsAt)}
                            </b>{' '}
                            {b.customerName} · {b.partySize}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="card">
            <h3 className="card-title">Đơn chờ xếp bàn trong ngày</h3>
            {data.unassigned.length === 0 ? (
              <Empty>Không có đơn nào đang chờ xếp bàn.</Empty>
            ) : (
              <ul className="pending-list">
                {data.unassigned.map((b) => (
                  <li key={b.id}>
                    <button type="button" className="pending-item" onClick={() => setSelectedId(b.id)}>
                      <code>{b.code}</code>
                      <span>{fmtSlot(b.startsAt, b.endsAt)}</span>
                      <span>
                        {b.customerName} · {b.partySize} khách
                      </span>
                      <ReservationStatus status={b.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {selectedId && (
        <ReservationDetailModal id={selectedId} onClose={() => setSelectedId(null)} onChanged={schedule.reload} />
      )}
    </div>
  );
}
