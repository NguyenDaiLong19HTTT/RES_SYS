import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { RESERVATION_STATUS, SLIP_STATUS, TRANSFER_STATUS, fmtQty } from '../utils/format.js';

export function Badge({ tone = 'gray', children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function TransferStatus({ status }) {
  const s = TRANSFER_STATUS[status] || { label: status, tone: 'gray' };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function SlipStatus({ kind, status }) {
  const s = SLIP_STATUS[kind]?.[status] || { label: status, tone: 'gray' };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function ReservationStatus({ status }) {
  const s = RESERVATION_STATUS[status] || { label: status, tone: 'gray' };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function Spinner({ label = 'Đang tải…' }) {
  return (
    <div className="spinner-wrap">
      <span className="spinner" aria-hidden="true" />
      {label}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

const ERROR_HINTS = {
  VERSION_CONFLICT: 'Người khác vừa thay đổi dữ liệu này. Hãy tải lại để xem bản mới nhất.',
  ROLE_FORBIDDEN: 'Vai trò hiện tại không có quyền thực hiện thao tác này.',
  BRANCH_SCOPE_FORBIDDEN: 'Dữ liệu này thuộc chi nhánh khác.',
  INSUFFICIENT_STOCK: 'Không có thay đổi nào được ghi vào kho.',
  TABLE_TIME_CONFLICT: 'Danh sách bàn đã được tải lại, hãy chọn bàn khác.',
  ORDER_LOCKED: 'Đơn đặt bàn được giữ nguyên, order không bị hủy.',
  ORDER_SERVICE_UNAVAILABLE: 'Đơn chuyển sang "Đang hủy"; hệ thống sẽ tự hoàn tất khi order-service phản hồi.',
};

export function ErrorBox({ error, onRetry, onReload }) {
  if (!error) return null;
  const shortages = error.details?.shortages;
  const stale = ['VERSION_CONFLICT', 'SLIP_ALREADY_CONFIRMED', 'INVALID_STATE', 'RESERVATION_NOT_EDITABLE', 'RESERVATION_NOT_CANCELLABLE'].includes(
    error.code,
  );
  return (
    <div className="alert alert-error" role="alert">
      <div className="alert-title">{error.message}</div>
      {ERROR_HINTS[error.code] && <div className="alert-hint">{ERROR_HINTS[error.code]}</div>}
      {Array.isArray(shortages) && shortages.length > 0 && (
        <ul className="shortage-list">
          {shortages.map((s) => (
            <li key={s.ingredientId}>
              {s.ingredientName}: cần <b>{fmtQty(s.required)}</b>, còn <b>{fmtQty(s.available)}</b> {s.unit}
            </li>
          ))}
        </ul>
      )}
      <div className="alert-meta">
        {error.code && <code>{error.code}</code>}
        {error.requestId && <span>Mã tra cứu: {error.requestId}</span>}
        {onRetry && (
          <button type="button" className="btn btn-link" onClick={onRetry}>
            Thử lại
          </button>
        )}
        {stale && onReload && (
          <button type="button" className="btn btn-link" onClick={onReload}>
            Tải lại dữ liệu mới nhất
          </button>
        )}
      </div>
    </div>
  );
}

export function Modal({ title, subtitle, onClose, children, footer, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle && <div className="muted">{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>
  );
}

export function Pagination({ meta, onPage }) {
  if (!meta || meta.total <= meta.limit) return null;
  const pages = Math.ceil(meta.total / meta.limit);
  return (
    <div className="pagination">
      <button type="button" className="btn btn-ghost btn-sm" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
        ← Trước
      </button>
      <span>
        Trang {meta.page}/{pages} · {meta.total} bản ghi
      </span>
      <button type="button" className="btn btn-ghost btn-sm" disabled={meta.page >= pages} onClick={() => onPage(meta.page + 1)}>
        Sau →
      </button>
    </div>
  );
}

export function Tabs({ value, onChange, options }) {
  return (
    <div className="tabs" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          className={`tab ${value === o.value ? 'tab-active' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Forbidden({ message = 'Vai trò của bạn không được phép truy cập chức năng này.' }) {
  return (
    <div className="card forbidden">
      <div className="forbidden-code">403</div>
      <h2>Không có quyền truy cập</h2>
      <p className="muted">{message}</p>
      <Link className="btn btn-ghost" to="/app">
        ← Về trang tổng quan
      </Link>
    </div>
  );
}

export function PageHeader({ title, description, actions }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
