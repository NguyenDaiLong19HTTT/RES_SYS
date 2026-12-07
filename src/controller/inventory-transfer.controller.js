// ============================================================================
// FILE: src/controller/inventory-transfer.controller.js
// VAI TRÒ: CONTROLLER của YÊU CẦU ĐIỀU PHỐI: danh sách, chi tiết, tạo (UC20), cập nhật (UC22),
//   xóa (UC21), duyệt / từ chối (UC25).
// AI GỌI: inventory.routes.js (import * as transferController ... rồi gắn vào từng route).
// Trong sequence diagram, file này là lớp điều khiển Ctr_DieuPhoi.
// Mỗi hàm export nhận (req, res):
//   req.user   : người đang đăng nhập (middleware đăng nhập chung gắn vào)
//   req.params : tham số trên URL (ví dụ req.params.id của /transfers/:id)
//   req.query  : tham số sau dấu ? (ví dụ /transfers?status=APPROVED)
//   req.body   : dữ liệu form gửi lên (POST)
//   res.render(view, dữLiệu) : vẽ trang .ejs; res.redirect(url) : chuyển trình duyệt sang trang khác.
// ============================================================================
// Lấy 3 model qua file gom inventory.model.js.
import { TransferRequest, AuditLog, Ingredient } from '../model/inventory.model.js';
// normalize: đổi lỗi CSDL thành AppError để đọc được status (400/403/404/409).
import { normalize } from '../middleware/inventory/error-handler.js';
// Phân quyền: chủ chuỗi? quản lý? và danh sách nút thao tác được phép trên một yêu cầu.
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
// Object.values(obj): lấy mảng các giá trị của đối tượng. Không có items → dùng {} → mảng rỗng.
// Hàm không export → chỉ dùng nội bộ trong file này.
function formItems(body) {
  return Object.values(body.items || {});
}

// Tạo đường dẫn trang chi tiết của một yêu cầu, ví dụ 12 → '/transfers/12'.
function detailUrl(id) {
  return `/transfers/${id}`;
}

/** Hiển thị form tạo / cập nhật yêu cầu. */
// Dùng chung cho tạo và cập nhật. Tham số thứ 2 là đối tượng tùy chọn:
//   request : yêu cầu đang sửa (null khi tạo mới)
//   values  : dữ liệu điền sẵn vào form { reason, items }
//   errors  : lỗi để hiện dưới ô nhập (mặc định không có)
//   status  : mã HTTP trả về (200 bình thường, 400 khi form có lỗi)
async function renderForm(res, { request = null, values, errors = {}, status = 200 }) {
  // Tiêu đề trang: tạo mới hay cập nhật.
  let title = 'Tạo yêu cầu điều phối';
  if (request) {
    title = `Cập nhật yêu cầu ${request.code}`;
  }
  // Vẽ view src/view/inventory/transfers/form.ejs; mọi thuộc tính trong đối tượng thành biến trong view.
  res.status(status).render('inventory/transfers/form', {
    title,
    // active: mục menu được tô sáng.
    active: 'transfers',
    request,
    values,
    errors,
    // Danh sách nguyên liệu cho ô chọn (UC20 bước 5: "kèm danh sách nguyên liệu để chọn").
    ingredients: await Ingredient.findAll(),
    // Giới hạn độ dài để view đặt maxlength cho ô nhập.
    limits: TransferRequest.LIMITS,
  });
}

/**
 * Xử lý lỗi khi lưu form (tạo, cập nhật, xóa):
 * - Lỗi nhập liệu (400 có danh sách lỗi): hiển thị lại form, giữ nguyên dữ liệu đã nhập.
 * - Lỗi nghiệp vụ khác (403, 404, 409): hiện thông báo và quay về trang chi tiết / danh sách.
 * - Lỗi hệ thống (500): ném tiếp cho errorHandler.
 */
// request: yêu cầu đang thao tác (null khi tạo mới) — quyết định quay về trang nào.
async function handleFormError(error, req, res, request) {
  const appError = normalize(error);

  // Lỗi 400 do validateInput ném ra (có details.errors) → vẽ lại form với lỗi + dữ liệu đã nhập.
  if (appError.status === 400 && appError.details && appError.details.errors) {
    return renderForm(res, {
      request,
      values: { reason: req.body.reason, items: appError.details.rows },
      errors: appError.details.errors,
      status: 400,
    });
  }
  // Lỗi nghiệp vụ khác (dưới 500): lưu thông báo lỗi vào flash rồi chuyển trang.
  if (appError.status && appError.status < 500) {
    req.flash('error', appError.message);
    if (request) {
      return res.redirect(detailUrl(request.id));
    }
    return res.redirect('/transfers');
  }
  // Lỗi hệ thống → ném tiếp; asyncHandler bắt và chuyển cho errorHandler (trang 500).
  throw error;
}

/**
 * GET /transfers — danh sách yêu cầu.
 * Chủ chuỗi mặc định xem "Chờ duyệt" của mọi chi nhánh (UC25 bước 3).
 */
// "export" → hàm được inventory.routes.js gọi. Bước "Hiển thị danh sách yêu cầu điều phối" của UC20/21/22/25.
export async function index(req, res) {
  // Bộ lọc trạng thái trên URL (?status=...).
  let status = req.query.status;
  // Lần đầu mở trang (chưa chọn lọc): chủ chuỗi xem "Chờ duyệt", quản lý xem tất cả ('').
  if (status === undefined) {
    status = isOwner(req.user) ? 'PENDING_APPROVAL' : '';
  }
  // Bộ lọc "phía" (chi nhánh mình gửi / được chọn cấp) chỉ có ý nghĩa với quản lý.
  let side = '';
  if (isManager(req.user)) {
    side = req.query.side || '';
  }

  // Gọi model lấy danh sách theo quyền + bộ lọc + trang (?page=2).
  // [TỐI ƯU 2026-12-07] model trả { rows, pagination }; "rows: requests" = lấy rows và đặt tên biến là requests.
  const { rows: requests, pagination } = await TransferRequest.list(req.user, { status, side, page: req.query.page });
  // Gắn danh sách nút thao tác được phép cho từng yêu cầu (view dùng để hiện nút).
  const requestsWithActions = requests.map((request) => ({ ...request, actions: requestActions(req.user, request) }));

  // Vẽ view src/view/inventory/index.ejs.
  res.render('inventory/index', {
    title: 'Điều phối nguyên liệu',
    active: 'transfers',
    requests: requestsWithActions,
    status,
    side,
    statusLabels: TransferRequest.STATUS_LABELS,
    // [TỐI ƯU 2026-12-07] 3 biến cho thanh phân trang (partials/pagination.ejs):
    pagination, // số trang, trang hiện tại, có trang trước/sau...
    pagePath: '/transfers', // đường dẫn danh sách để tạo link trang
    pageFilters: { status, side }, // giữ bộ lọc đang chọn khi chuyển trang
  });
}

/** GET /transfers/new — form tạo yêu cầu (UC20 bước 5). */
// Form trống: lý do rỗng, sẵn MỘT dòng nguyên liệu trống ([{}]).
export async function newForm(req, res) {
  await renderForm(res, { values: { reason: '', items: [{}] } });
}

/** POST /transfers — gửi duyệt (UC20 bước 11–13). */
export async function create(req, res) {
  try {
    // Gọi model tạo yêu cầu (kiểm tra + lưu + nhật ký). Trả về { id, code }.
    const created = await TransferRequest.create(req.user, { reason: req.body.reason, items: formItems(req.body) });
    // Lưu thông báo thành công; trang kế tiếp sẽ hiện.
    req.flash('success', `Đề xuất điều phối đã được ghi nhận (${created.code})`);
    // Chuyển sang trang chi tiết yêu cầu vừa tạo.
    res.redirect(detailUrl(created.id));
  } catch (error) {
    // Lỗi → hiện lại form (400) hoặc thông báo lỗi.
    await handleFormError(error, req, res, null);
  }
}

/**
 * GET /transfers/:id — chi tiết yêu cầu.
 * Nếu người xem được duyệt (chủ chuỗi, yêu cầu "Chờ duyệt"): tính luôn danh sách chi nhánh có thể cấp (UC25 bước 5).
 */
export async function show(req, res) {
  // Lấy yêu cầu + kiểm tra quyền xem (sai → model ném 403/404).
  const request = await TransferRequest.findForUser(req.user, req.params.id);
  // Các nút được phép: EDIT, DELETE (quản lý), APPROVE, REJECT (chủ chuỗi).
  const actions = requestActions(req.user, request);

  // Nhật ký thao tác để hiện mục "Lịch sử".
  const history = await AuditLog.forRequest(request.id);
  // Phiếu xuất / phiếu nhập đã sinh (nếu có).
  const slips = await TransferRequest.slipsFor(request.id);

  // Chỉ khi được duyệt mới tính danh sách chi nhánh đáp ứng (tốn nhiều câu SQL).
  let suppliers = null;
  if (actions.includes('APPROVE')) {
    suppliers = await TransferRequest.eligibleSuppliers(request);
  }
  // Có ít nhất một chi nhánh đáp ứng không. Không có → view khóa nút Duyệt (UC25 nhánh 5.1).
  const anyEligible = Boolean(suppliers && suppliers.some((supplier) => supplier.eligible));

  // Vẽ view src/view/inventory/transfers/detail.ejs.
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

  // Đổi tên cột CSDL (ingredient_id) sang tên ô form (ingredientId) để điền sẵn form.
  const items = request.items.map((item) => ({
    ingredientId: item.ingredient_id,
    quantity: item.quantity,
    note: item.note,
  }));
  // Vẽ form cập nhật với lý do và danh sách nguyên liệu hiện tại.
  await renderForm(res, { request, values: { reason: request.reason, items } });
}

/** POST /transfers/:id — lưu cập nhật (UC22 bước 10–12). */
export async function update(req, res) {
  // Đọc yêu cầu trước (kiểm tra quyền xem) để có thông tin vẽ lại form nếu lỗi.
  const request = await TransferRequest.findForUser(req.user, req.params.id);
  try {
    // req.body.version: phiên bản ô ẩn trong form (khóa lạc quan).
    await TransferRequest.update(req.user, request.id, req.body.version, {
      reason: req.body.reason,
      items: formItems(req.body),
    });
    req.flash('success', 'Cập nhật yêu cầu điều phối thành công');
    // Về trang chi tiết.
    res.redirect(detailUrl(request.id));
  } catch (error) {
    await handleFormError(error, req, res, request);
  }
}

/** POST /transfers/:id/delete — xóa sau hộp xác nhận (UC21 bước 8–10). */
export async function destroy(req, res) {
  try {
    // Model trả về dòng đã xóa (có code) để hiện trong thông báo.
    const removed = await TransferRequest.remove(req.user, req.params.id, req.body.version);
    req.flash('success', `Đã xóa yêu cầu điều phối ${removed.code}`);
    // Yêu cầu không còn → quay về danh sách.
    res.redirect('/transfers');
  } catch (error) {
    // Lỗi → quay về trang chi tiết của yêu cầu (chỉ cần id).
    await handleFormError(error, req, res, { id: req.params.id });
  }
}

/** GET /transfers/:id/approve — đường dẫn cũ: phần duyệt nằm ngay trên trang chi tiết. */
// "#duyet": cuộn trình duyệt tới phần tử có id="duyet" (khung duyệt) trên trang chi tiết.
export async function approveForm(req, res) {
  const request = await TransferRequest.findForUser(req.user, req.params.id);
  res.redirect(`${detailUrl(request.id)}#duyet`);
}

/** POST /transfers/:id/approve — chủ chuỗi duyệt với chi nhánh đã chọn (UC25 bước 6–8). */
export async function approve(req, res) {
  try {
    // req.body.supplierBranchId: chi nhánh cung cấp được chọn (ô radio trên form duyệt).
    const approved = await TransferRequest.approve(req.user, req.params.id, req.body.version, req.body.supplierBranchId);
    req.flash('success', `Đã duyệt yêu cầu điều phối, tạo phiếu xuất ${approved.exportSlipCode}`);
    res.redirect(detailUrl(req.params.id));
  } catch (error) {
    const appError = normalize(error);
    // Lỗi hệ thống (không có status hoặc >= 500) → ném tiếp cho errorHandler.
    if (!appError.status || appError.status >= 500) {
      throw error;
    }
    // Kèm danh sách nguyên liệu thiếu (nếu có) để hiện ngay dưới thông báo.
    const shortages = appError.details ? appError.details.shortages : undefined;
    req.flash('error', appError.message, { shortages });
    // Quay về khung duyệt trên trang chi tiết.
    res.redirect(`${detailUrl(req.params.id)}#duyet`);
  }
}

/** POST /transfers/:id/reject — chủ chuỗi từ chối kèm lý do (UC25 nhánh 7.1). */
export async function reject(req, res) {
  try {
    // req.body.rejectionReason: ô nhập lý do từ chối.
    await TransferRequest.reject(req.user, req.params.id, req.body.version, req.body.rejectionReason);
    req.flash('success', 'Đã từ chối yêu cầu điều phối');
  } catch (error) {
    const appError = normalize(error);
    if (!appError.status || appError.status >= 500) {
      throw error;
    }
    req.flash('error', appError.message);
  }
  // Thành công hay lỗi nghiệp vụ đều quay về trang chi tiết (thông báo khác nhau).
  res.redirect(detailUrl(req.params.id));
}
