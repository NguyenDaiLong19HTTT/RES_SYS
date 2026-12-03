import { useState } from 'react';
import { useApi } from '../../hooks/useApi.js';
import { Badge, Empty, ErrorBox, PageHeader, Pagination, Spinner, Tabs } from '../../components/ui.jsx';
import { fmtDateTime } from '../../utils/format.js';
import { reservationApi } from './api.js';

const EVENT_LABELS = { CREATED: 'Đơn mới', CONFIRMED: 'Xác nhận', UPDATED: 'Cập nhật', CANCELLED: 'Hủy' };
const STATUS = {
  PENDING: { label: 'Chờ gửi', tone: 'amber' },
  SIMULATED: { label: 'Đã ghi nhận (mô phỏng)', tone: 'blue' },
  SENT: { label: 'Đã gửi', tone: 'green' },
  FAILED: { label: 'Gửi lỗi', tone: 'red' },
};

/** Outbox of reservation-service. v1 has no SMS provider, so messages are recorded, not actually sent. */
export default function NotificationsPage() {
  const [channel, setChannel] = useState('');
  const [page, setPage] = useState(1);
  const list = useApi(() => reservationApi.notifications({ channel, page, limit: 15 }), [channel, page]);

  return (
    <div>
      <PageHeader
        title="Hộp thư thông báo"
        description="Tin nhắn gửi khách và thông báo cho nhân viên tiếp nhận của chi nhánh"
        actions={
          <button type="button" className="btn btn-ghost" onClick={list.reload}>
            ↻ Tải lại
          </button>
        }
      />
      <div className="alert alert-info">
        Bản demo chưa kết nối nhà cung cấp SMS. Tin nhắn được ghi lại ở đây để kiểm tra nội dung và trạng thái;{' '}
        <b>không có SMS thật nào được gửi</b>.
      </div>
      <Tabs
        value={channel}
        onChange={(v) => {
          setChannel(v);
          setPage(1);
        }}
        options={[
          { value: '', label: 'Tất cả' },
          { value: 'SMS', label: 'SMS cho khách' },
          { value: 'STAFF', label: 'Thông báo nhân viên' },
        ]}
      />
      <section className="card">
        <ErrorBox error={list.error} onRetry={list.reload} />
        {list.loading && <Spinner />}
        {list.data && list.data.data.length === 0 && <Empty>Chưa có thông báo nào.</Empty>}
        {list.data && list.data.data.length > 0 && (
          <>
            <ul className="inbox">
              {list.data.data.map((n) => (
                <li key={n.id} className="inbox-item">
                  <div className="inbox-head">
                    <span>
                      <Badge tone={n.channel === 'SMS' ? 'violet' : 'gray'}>{n.channel === 'SMS' ? 'SMS' : 'Nhân viên'}</Badge>{' '}
                      <b>{EVENT_LABELS[n.event]}</b> · <code>{n.reservationCode}</code>
                      {n.channel === 'SMS' && <span className="muted"> · đến {n.recipient}</span>}
                    </span>
                    <span className="muted small">{fmtDateTime(n.createdAt)}</span>
                  </div>
                  <div className="inbox-content">{n.content}</div>
                  <Badge tone={STATUS[n.status]?.tone}>{STATUS[n.status]?.label ?? n.status}</Badge>
                </li>
              ))}
            </ul>
            <Pagination meta={list.data.meta} onPage={setPage} />
          </>
        )}
      </section>
    </div>
  );
}
