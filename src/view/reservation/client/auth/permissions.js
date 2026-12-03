// UI-side permission helpers. They only decide what to SHOW; the API re-checks every request.
// Per-record actions come from the server (`allowedActions`) so buttons match the backend policy exactly.

export const INVENTORY_ROLES = ['CHU_CHUOI', 'QUAN_LY_CHI_NHANH'];

export const RESERVATION_ROLES = ['NHAN_VIEN_TIEP_NHAN'];

export const canUseInventory = (account) => INVENTORY_ROLES.includes(account?.role);

export const canCreateTransfer = (account) => account?.role === 'QUAN_LY_CHI_NHANH';

export const hasAction = (resource, action) => Boolean(resource?.allowedActions?.includes(action));
