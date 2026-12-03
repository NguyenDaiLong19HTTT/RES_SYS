import { ExportSlip, ImportSlip } from '../model/inventory.model.js';
import { normalize } from '../middleware/inventory/error-handler.js';

/**
 * CONTROLLER PHIẾU XUẤT (UC23) và PHIẾU NHẬP (UC24).
 * Hai loại phiếu có màn hình giống nhau nên dùng chung code; tham số `kind` = 'export' hoặc 'import'
 * cho biết đang xử lý loại phiếu nào (route truyền vào).
 */

const MODELS = {
  export: ExportSlip,
  import: ImportSlip,
};

const TEXTS = {
  export: { title: 'Phiếu xuất kho', action: 'Xuất kho', done: 'Đã xuất kho nguyên liệu thành công' },
  import: { title: 'Phiếu nhập kho', action: 'Nhập kho', done: 'Đã nhập kho nguyên liệu thành công' },
};

/** GET /slips/export | /slips/import — danh sách phiếu, mặc định lọc phiếu đang chờ (bước 5). */
export async function index(req, res, kind) {
  let status = req.query.status;
  if (status === undefined) {
    status = 'PENDING';
  }
  const slips = await MODELS[kind].list(req.user, { status });

  res.render('inventory/slips/index', {
    title: TEXTS[kind].title,
    active: kind,
    kind,
    copy: TEXTS[kind],
    slips,
    status,
    statusLabels: MODELS[kind].STATUS_LABELS,
  });
}

/** GET /slips/export/:id | /slips/import/:id — chi tiết phiếu kèm tồn trước/sau (bước 7). */
export async function show(req, res, kind) {
  const slip = await MODELS[kind].findForUser(req.user, req.params.id);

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
  let redirectTo = `/slips/${kind}/${req.params.id}`;
  try {
    await MODELS[kind].confirm(req.user, req.params.id);
    req.flash('success', TEXTS[kind].done);
  } catch (error) {
    const appError = normalize(error);
    if (!appError.status || appError.status >= 500) {
      throw error;
    }
    const shortages = appError.details ? appError.details.shortages : undefined;
    req.flash('error', appError.message, { shortages });
    // Không có quyền / không tồn tại: trang chi tiết cũng không mở được → quay về danh sách.
    if (appError.status === 403 || appError.status === 404) {
      redirectTo = `/slips/${kind}`;
    }
  }
  res.redirect(redirectTo);
}
