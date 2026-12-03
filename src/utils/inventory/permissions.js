/**
 * PHÂN QUYỀN của module kho: ai được làm gì. Đặt ở MỘT chỗ để controller (chặn) và
 * view (chỉ hiện nút được phép bấm) dùng chung, không bị lệch nhau.
 */

const ROLES = Object.freeze({
  OWNER: 'CHU_CHUOI',
  MANAGER: 'QUAN_LY_CHI_NHANH',
});

const ROLE_LABELS = {
  CHU_CHUOI: 'Chủ chuỗi',
  QUAN_LY_CHI_NHANH: 'Quản lý chi nhánh',
};

function isOwner(user) {
  return Boolean(user) && user.role === ROLES.OWNER;
}

function isManager(user) {
  return Boolean(user) && user.role === ROLES.MANAGER;
}

/** Người dùng là quản lý CỦA ĐÚNG chi nhánh này (BR074). */
function managesBranch(user, branchId) {
  return isManager(user) && String(user.branchId) === String(branchId);
}

/**
 * Ai được XEM một yêu cầu điều phối:
 * - Chủ chuỗi: xem mọi yêu cầu (BR075).
 * - Quản lý: chỉ yêu cầu chi nhánh mình gửi, hoặc chi nhánh mình được chọn cấp hàng.
 */
function canViewRequest(user, request) {
  if (isOwner(user)) {
    return true;
  }
  return managesBranch(user, request.requester_branch_id) || managesBranch(user, request.supplier_branch_id);
}

/**
 * Các nút thao tác người dùng được thấy trên một yêu cầu.
 * Chỉ yêu cầu "Chờ duyệt" mới có thao tác (BR081).
 */
function requestActions(user, request) {
  const actions = [];
  if (request.status !== 'PENDING_APPROVAL') {
    return actions;
  }
  // UC22 / UC21: quản lý chi nhánh yêu cầu được sửa, xóa.
  if (managesBranch(user, request.requester_branch_id)) {
    actions.push('EDIT', 'DELETE');
  }
  // UC25: chỉ chủ chuỗi được duyệt, từ chối (BR075).
  if (isOwner(user)) {
    actions.push('APPROVE', 'REJECT');
  }
  return actions;
}

/**
 * Ai được XÁC NHẬN một phiếu đang chờ:
 * - Phiếu xuất: quản lý chi nhánh CẤP hàng (UC23).
 * - Phiếu nhập: quản lý chi nhánh YÊU CẦU (UC24).
 * Cả hai loại phiếu đều lưu branch_id = chi nhánh phải xác nhận phiếu đó.
 */
function canConfirmSlip(user, slip) {
  return slip.status === 'PENDING' && managesBranch(user, slip.branch_id);
}

export { ROLES, ROLE_LABELS, isOwner, isManager, managesBranch, canViewRequest, requestActions, canConfirmSlip };
