import { api } from '../../api/client.js';

export const reservationApi = {
  // Public (no token): customer booking form.
  branches: () => api('/branches'),
  create: (body, idempotencyKey) => api('/reservations', { method: 'POST', body, idempotencyKey }),

  // Reception staff.
  list: (query) => api('/reservations', { query }),
  get: (id) => api(`/reservations/${id}`),
  schedule: (branchId, query) => api(`/branches/${branchId}/tables/schedule`, { query }),
  availability: (branchId, query) => api(`/branches/${branchId}/tables/availability`, { query }),
  confirm: (id, tableId, version, idempotencyKey) =>
    api(`/reservations/${id}/confirm`, { method: 'POST', body: { tableId }, ifMatch: version, idempotencyKey }),
  update: (id, body, version) => api(`/reservations/${id}`, { method: 'PATCH', body, ifMatch: version }),
  cancel: (id, reason, version) => api(`/reservations/${id}/cancel`, { method: 'POST', body: { reason }, ifMatch: version }),
  notifications: (query) => api('/reservations/notifications', { query }),
};
