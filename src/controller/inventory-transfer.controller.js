import { TransferRequest, AuditLog, Ingredient } from '../model/inventory.model.js';
import { normalize } from '../middleware/inventory/error-handler.js';
import { isOwner, isManager, requestActions } from '../utils/inventory/permissions.js';

/**
 * CONTROLLER YÊU CẦU ĐIỀU PHỐI — UC20, UC22, UC21, UC25.
 * Nhiệm vụ của controller: nhận dữ liệu từ form (req), gọi model, chọn trang hiển thị hoặc chuyển trang.
 * Quy tắc nghiệp vụ nằm trong model (transfer-request.model.js), KHÔNG nằm ở đây.
 */

/**
 * Form gửi lên dạng items[0][ingredientId], items[0][quantity], ...
 * Express đọc thành object { "0": {...}, "1": {...} } → đổi thành mảng.
 */
function formItems(body) {
  return Object.values(body.items || {});
}

function detailUrl(id) {
  return `/transfers/${id}`;
}

/** Hiển thị form tạo / cập nhật yêu cầu. */
async function renderForm(res, { request = null, values, errors = {}, status = 200 }) {
  let title = 'Tạo yêu cầu điều phối';
  if (request) {
    title = `Cập nhật yêu cầu ${request.code}`;
  }
  res.status(status).render('inventory/transfers/form', {
    title,
    active: 'transfers',
    request,
    values,
    errors,
    ingredients: await Ingredient.findAll(),
    limits: TransferRequest.LIMITS,
  });
}

/**
 * Xử lý lỗi khi lưu form (tạo, cập nhật, xóa):
 * - Lỗi nhập liệu (400 có danh sách lỗi): hiển thị lại form, giữ nguyên dữ liệu đã nhập.
 * - Lỗi nghiệp vụ khác (403, 404, 409): hiện thông báo và quay về trang chi tiết / danh sách.
 * - Lỗi hệ thống (500): ném tiếp cho errorHandler.
 */
async function handleFormError(error, req, res, request) {
  const appError = normalize(error);

  if (appError.status === 400 && appError.details && appError.details.errors) {
    return renderForm(res, {
      request,
      values: { reason: req.body.reason, items: appError.details.rows },
      errors: appError.details.errors,
      status: 400,
    });
  }
  if (appError.status && appError.status < 500) {
    req.flash('error', appError.message);
    if (request) {
      return res.redirect(detailUrl(request.id));
    }
    return res.redirect('/transfers');
  }
  throw error;
}

/**
 * GET /transfers — danh sách yêu cầu.
 * Chủ chuỗi mặc định xem "Chờ duyệt" của mọi chi nhánh (UC25 bước 3).
 */
export async function index(req, res) {
  let status = req.query.status;
  if (status === undefined) {
    status = isOwner(req.user) ? 'PENDING_APPROVAL' : '';
  }
  let side = '';
  if (isManager(req.user)) {
    side = req.query.side || '';
  }

  const requests = await TransferRequest.list(req.user, { status, side });
  const requestsWithActions = requests.map((request) => ({ ...request, actions: requestActions(req.user, request) }));

  res.render('inventory/index', {
    title: 'Điều phối nguyên liệu',
    active: 'transfers',
    requests: requestsWithActions,
    status,
    side,
    statusLabels: TransferRequest.STATUS_LABELS,
  });
}

/** GET /transfers/new — form tạo yêu cầu (UC20 bước 5). */
export async function newForm(req, res) {
  await renderForm(res, { values: { reason: '', items: [{}] } });
}

/** POST /transfers — gửi duyệt (UC20 bước 11–13). */
export async function create(req, res) {
  try {
    const created = await TransferRequest.create(req.user, { reason: req.body.reason, items: formItems(req.body) });
    req.flash('success', `Đề xuất điều phối đã được ghi nhận (${created.code})`);
    res.redirect(detailUrl(created.id));
  } catch (error) {
    await handleFormError(error, req, res, null);
  }
}

/**
 * GET /transfers/:id — chi tiết yêu cầu.
 * Nếu người xem được duyệt (chủ chuỗi, yêu cầu "Chờ duyệt"): tính luôn danh sách chi nhánh có thể cấp (UC25 bước 5).
 */
export async function show(req, res) {
  const request = await TransferRequest.findForUser(req.user, req.params.id);
  const actions = requestActions(req.user, request);

  const history = await AuditLog.forRequest(request.id);
  const slips = await TransferRequest.slipsFor(request.id);

  let suppliers = null;
  if (actions.includes('APPROVE')) {
    suppliers = await TransferRequest.eligibleSuppliers(request);
  }
  const anyEligible = Boolean(suppliers && suppliers.some((supplier) => supplier.eligible));

  res.render('inventory/transfers/detail', {
    title: `Yêu cầu ${request.code}`,
    active: 'transfers',
    request,
    actions,
    suppliers,
    anyEligible,
    history,
    exportSlip: slips.exportSlip,
    importSlip: slips.importSlip,
    statusLabels: TransferRequest.STATUS_LABELS,
    actionLabels: AuditLog.ACTION_LABELS,
  });
}

/** GET /transfers/:id/edit — form cập nhật (UC22 bước 6–7). */
export async function editForm(req, res) {
  const request = await TransferRequest.findForUser(req.user, req.params.id);

  // UC22 6.1: yêu cầu không còn "Chờ duyệt" hoặc không phải của chi nhánh mình.
  if (!requestActions(req.user, request).includes('EDIT')) {
    req.flash('error', 'Chỉ cập nhật được yêu cầu “Chờ duyệt” của chi nhánh bạn');
    return res.redirect(detailUrl(request.id));
  }

  const items = request.items.map((item) => ({
    ingredientId: item.ingredient_id,
    quantity: item.quantity,
    note: item.note,
  }));
  await renderForm(res, { request, values: { reason: request.reason, items } });
}

/** POST /transfers/:id — lưu cập nhật (UC22 bước 10–12). */
export async function update(req, res) {
  const request = await TransferRequest.findForUser(req.user, req.params.id);
  try {
    await TransferRequest.update(req.user, request.id, req.body.version, {
      reason: req.body.reason,
      items: formItems(req.body),
    });
    req.flash('success', 'Cập nhật yêu cầu điều phối thành công');
    res.redirect(detailUrl(request.id));
  } catch (error) {
    await handleFormError(error, req, res, request);
  }
}

/** POST /transfers/:id/delete — xóa sau hộp xác nhận (UC21 bước 8–10). */
export async function destroy(req, res) {
  try {
    const removed = await TransferRequest.remove(req.user, req.params.id, req.body.version);
    req.flash('success', `Đã xóa yêu cầu điều phối ${removed.code}`);
    res.redirect('/transfers');
  } catch (error) {
    await handleFormError(error, req, res, { id: req.params.id });
  }
}

/** GET /transfers/:id/approve — đường dẫn cũ: phần duyệt nằm ngay trên trang chi tiết. */
export async function approveForm(req, res) {
  const request = await TransferRequest.findForUser(req.user, req.params.id);
  res.redirect(`${detailUrl(request.id)}#duyet`);
}

/** POST /transfers/:id/approve — chủ chuỗi duyệt với chi nhánh đã chọn (UC25 bước 6–8). */
export async function approve(req, res) {
  try {
    const approved = await TransferRequest.approve(req.user, req.params.id, req.body.version, req.body.supplierBranchId);
    req.flash('success', `Đã duyệt yêu cầu điều phối, tạo phiếu xuất ${approved.exportSlipCode}`);
    res.redirect(detailUrl(req.params.id));
  } catch (error) {
    const appError = normalize(error);
    if (!appError.status || appError.status >= 500) {
      throw error;
    }
    // Kèm danh sách nguyên liệu thiếu (nếu có) để hiện ngay dưới thông báo.
    const shortages = appError.details ? appError.details.shortages : undefined;
    req.flash('error', appError.message, { shortages });
    res.redirect(`${detailUrl(req.params.id)}#duyet`);
  }
}

/** POST /transfers/:id/reject — chủ chuỗi từ chối kèm lý do (UC25 nhánh 7.1). */
export async function reject(req, res) {
  try {
    await TransferRequest.reject(req.user, req.params.id, req.body.version, req.body.rejectionReason);
    req.flash('success', 'Đã từ chối yêu cầu điều phối');
  } catch (error) {
    const appError = normalize(error);
    if (!appError.status || appError.status >= 500) {
      throw error;
    }
    req.flash('error', appError.message);
  }
  res.redirect(detailUrl(req.params.id));
}
