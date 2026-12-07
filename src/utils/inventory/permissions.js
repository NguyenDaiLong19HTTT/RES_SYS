// ============================================================================
// FILE: src/utils/inventory/permissions.js
// VAI TRÒ: toàn bộ quy tắc PHÂN QUYỀN của module kho (ai được xem / sửa / duyệt / xác nhận).
// AI DÙNG:
//   - Controller: chặn thao tác không được phép.
//   - Model: kiểm tra lại quyền trước khi ghi CSDL.
//   - View (.ejs): chỉ hiện nút người dùng được bấm (qua biến "actions").
// Đối tượng "user" ở mọi hàm là req.user, do middleware đăng nhập của nhóm gắn vào,
// có các thuộc tính: id, role ('CHU_CHUOI' | 'QUAN_LY_CHI_NHANH' | ...), branchId (chi nhánh đang quản lý).
// ============================================================================
/**
 * PHÂN QUYỀN của module kho: ai được làm gì. Đặt ở MỘT chỗ để controller (chặn) và
 * view (chỉ hiện nút được phép bấm) dùng chung, không bị lệch nhau.
 */

// Hằng số tên vai trò, đúng với giá trị cột role trong bảng accounts.
// Object.freeze: "đóng băng" đối tượng, không ai sửa được ROLES.OWNER lúc chạy.
const ROLES = Object.freeze({
  OWNER: 'CHU_CHUOI',
  MANAGER: 'QUAN_LY_CHI_NHANH',
});

// Tên vai trò bằng tiếng Việt để hiện trên giao diện (dùng trong viewHelpers.roleLabel).
const ROLE_LABELS = {
  CHU_CHUOI: 'Chủ chuỗi',
  QUAN_LY_CHI_NHANH: 'Quản lý chi nhánh',
};

// Người dùng có phải CHỦ CHUỖI không.
// Boolean(user): nếu user là null/undefined (chưa đăng nhập) → false, tránh lỗi đọc user.role.
function isOwner(user) {
  return Boolean(user) && user.role === ROLES.OWNER;
}

// Người dùng có phải QUẢN LÝ CHI NHÁNH không.
function isManager(user) {
  return Boolean(user) && user.role === ROLES.MANAGER;
}

/** Người dùng là quản lý CỦA ĐÚNG chi nhánh này (BR074). */
// Mã chi nhánh là chuỗi UUID (cột branches.id kiểu CHAR(36)). String(...) ở hai bên đổi cả hai về chuỗi rồi so,
// để không bị sai khi một bên là null/undefined hoặc khác kiểu.
function managesBranch(user, branchId) {
  return isManager(user) && String(user.branchId) === String(branchId);
}

/**
 * Ai được XEM một yêu cầu điều phối:
 * - Chủ chuỗi: xem mọi yêu cầu (BR075).
 * - Quản lý: chỉ yêu cầu chi nhánh mình gửi, hoặc chi nhánh mình được chọn cấp hàng.
 */
// request: một dòng của bảng transfer_requests (có requester_branch_id, supplier_branch_id).
function canViewRequest(user, request) {
  if (isOwner(user)) {
    return true;
  }
  // supplier_branch_id có thể null (chưa duyệt) → managesBranch trả false, không sao.
  return managesBranch(user, request.requester_branch_id) || managesBranch(user, request.supplier_branch_id);
}

/**
 * Các nút thao tác người dùng được thấy trên một yêu cầu.
 * Chỉ yêu cầu "Chờ duyệt" mới có thao tác (BR081).
 */
// Trả về mảng tên thao tác, ví dụ ['EDIT', 'DELETE'] hoặc ['APPROVE', 'REJECT'] hoặc [].
// Controller truyền mảng này sang view; view dùng actions.includes('EDIT') để quyết định có vẽ nút hay không.
function requestActions(user, request) {
  // Mảng rỗng, sẽ thêm dần các thao tác được phép.
  const actions = [];
  // Yêu cầu không còn "Chờ duyệt" (đã duyệt, từ chối, đã xuất...) → không còn thao tác nào.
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
// slip: một dòng của bảng export_slips hoặc import_slips. 'PENDING' = đang chờ xuất / chờ nhập.
function canConfirmSlip(user, slip) {
  return slip.status === 'PENDING' && managesBranch(user, slip.branch_id);
}

// Xuất các hàm/hằng để file khác import.
export { ROLES, ROLE_LABELS, isOwner, isManager, managesBranch, canViewRequest, requestActions, canConfirmSlip };
