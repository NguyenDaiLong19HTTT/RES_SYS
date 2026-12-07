// ============================================================================
// FILE: src/controller/inventory-slip.controller.js
// VAI TRÒ: CONTROLLER của PHIẾU XUẤT (UC23) và PHIẾU NHẬP (UC24): danh sách, chi tiết, xác nhận.
// AI GỌI: inventory.routes.js, truyền thêm tham số kind = 'export' hoặc 'import'.
// Trong sequence diagram, file này là lớp điều khiển Ctr_PhieuKho.
// ============================================================================
// Hai model phiếu, lấy qua file gom inventory.model.js.
import { ExportSlip, ImportSlip } from '../model/inventory.model.js';
// normalize: đổi lỗi CSDL thành AppError để đọc status.
import { normalize } from '../middleware/inventory/error-handler.js';

/**
 * CONTROLLER PHIẾU XUẤT (UC23) và PHIẾU NHẬP (UC24).
 * Hai loại phiếu có màn hình giống nhau nên dùng chung code; tham số `kind` = 'export' hoặc 'import'
 * cho biết đang xử lý loại phiếu nào (route truyền vào).
 */

// Bảng chọn model theo loại phiếu: MODELS['export'] = ExportSlip, MODELS['import'] = ImportSlip.
// Hai model có cùng tên hàm (list, findForUser, confirm) nên controller gọi chung được.
const MODELS = {
  export: ExportSlip,
  import: ImportSlip,
};

// Chữ hiển thị theo loại phiếu: tiêu đề trang, tên nút, câu thông báo thành công.
const TEXTS = {
  export: { title: 'Phiếu xuất kho', action: 'Xuất kho', done: 'Đã xuất kho nguyên liệu thành công' },
  import: { title: 'Phiếu nhập kho', action: 'Nhập kho', done: 'Đã nhập kho nguyên liệu thành công' },
};

/** GET /slips/export | /slips/import — danh sách phiếu, mặc định lọc phiếu đang chờ (bước 5). */
export async function index(req, res, kind) {
  // Bộ lọc trạng thái trên URL; lần đầu mở → 'PENDING' (chờ xuất / chờ nhập).
  let status = req.query.status;
  if (status === undefined) {
    status = 'PENDING';
  }
  // Gọi đúng model theo loại phiếu, kèm số trang từ URL (?page=2).
  // [TỐI ƯU 2026-12-07] model trả { rows, pagination }; "rows: slips" = lấy rows, đặt tên biến là slips.
  const { rows: slips, pagination } = await MODELS[kind].list(req.user, { status, page: req.query.page });

  // Vẽ view src/view/inventory/slips/index.ejs (dùng chung cho 2 loại phiếu).
  // Danh sách rỗng → view hiện "Không có phiếu ..." (UC23/UC24 nhánh 5.1).
  res.render('inventory/slips/index', {
    title: TEXTS[kind].title,
    active: kind,
    kind,
    copy: TEXTS[kind],
    slips,
    status,
    statusLabels: MODELS[kind].STATUS_LABELS,
    // [TỐI ƯU 2026-12-07] 3 biến cho thanh phân trang (partials/pagination.ejs):
    pagination, // số trang, trang hiện tại...
    pagePath: `/slips/${kind}`, // /slips/export hoặc /slips/import
    pageFilters: { status }, // giữ bộ lọc trạng thái khi chuyển trang
  });
}

/** GET /slips/export/:id | /slips/import/:id — chi tiết phiếu kèm tồn trước/sau (bước 7). */
export async function show(req, res, kind) {
  // Model kiểm tra quyền xem và tính tồn hiện tại / tồn sau cho từng dòng.
  const slip = await MODELS[kind].findForUser(req.user, req.params.id);

  // Vẽ view src/view/inventory/slips/detail.ejs.
  res.render('inventory/slips/detail', {
    title: `${TEXTS[kind].title} ${slip.code}`,
    active: kind,
    kind,
    copy: TEXTS[kind],
    slip,
    statusLabels: MODELS[kind].STATUS_LABELS,
  });
}

/** POST /slips/export/:id/confirm | /slips/import/:id/confirm — xác nhận xuất / nhập (bước 8–11). */
export async function confirm(req, res, kind) {
  // Mặc định quay về trang chi tiết phiếu sau khi xử lý.
  let redirectTo = `/slips/${kind}/${req.params.id}`;
  try {
    // Gọi ExportSlip.confirm (trừ kho, tạo phiếu nhập) hoặc ImportSlip.confirm (cộng kho).
    await MODELS[kind].confirm(req.user, req.params.id);
    req.flash('success', TEXTS[kind].done);
  } catch (error) {
    const appError = normalize(error);
    // Lỗi hệ thống → ném tiếp cho errorHandler.
    if (!appError.status || appError.status >= 500) {
      throw error;
    }
    // Danh sách nguyên liệu thiếu (chỉ có khi xuất kho thiếu hàng).
    const shortages = appError.details ? appError.details.shortages : undefined;
    req.flash('error', appError.message, { shortages });
    // Không có quyền / không tồn tại: trang chi tiết cũng không mở được → quay về danh sách.
    if (appError.status === 403 || appError.status === 404) {
      redirectTo = `/slips/${kind}`;
    }
  }
  res.redirect(redirectTo);
}
