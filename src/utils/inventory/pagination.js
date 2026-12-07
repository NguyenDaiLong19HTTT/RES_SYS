// ============================================================================
// FILE: src/utils/inventory/pagination.js            [TỐI ƯU 2026-12-07 — file mới]
// VAI TRÒ: PHÂN TRANG dùng chung cho mọi danh sách của module kho
//   (yêu cầu điều phối, phiếu xuất, phiếu nhập, sổ biến động kho).
// AI DÙNG: các model (transfer-request, export-slip, import-slip, stock-balance) gọi paginate();
//          viewHelpers.js đưa pageUrl() xuống view; partials/pagination.ejs vẽ thanh chuyển trang.
//
// Cách làm: mỗi lần mở một trang danh sách, model chạy 2 câu SQL
//   1. SELECT COUNT(*) ...            → tổng số dòng, để biết có bao nhiêu trang
//   2. SELECT ... LIMIT ? OFFSET ?    → chỉ lấy đúng các dòng của trang đang xem
// Nhờ vậy dù có 100.000 yêu cầu, mỗi lần mở trang cũng chỉ đọc 20 dòng.
//
// Ví dụ: 45 dòng, mỗi trang 20 → 3 trang; trang 3 có OFFSET 40, hiện dòng 41–45.
// ============================================================================

// Số dòng mỗi trang. const: hằng số, không gán lại được.
const PAGE_SIZE = 20;

/**
 * Đọc số trang từ URL (?page=2). Giá trị sai (chữ, số âm, 0, số lẻ) → trang 1.
 */
// value: req.query.page, luôn là chuỗi (ví dụ "2") hoặc undefined khi URL không có ?page=.
function readPage(value) {
  // Number("2") = 2; Number("abc") = NaN; Number(undefined) = NaN; Number("1.5") = 1.5.
  const page = Number(value);
  // Number.isInteger: chỉ đúng với số nguyên (NaN, 1.5 đều sai). page < 1: chặn 0 và số âm.
  if (!Number.isInteger(page) || page < 1) {
    return 1;
  }
  return page;
}

/**
 * Tính các con số của phân trang từ trang người dùng xin và tổng số dòng.
 * Trang xin vượt quá trang cuối (ví dụ ?page=999) → đưa về trang cuối.
 */
// requestedPage: trang người dùng xin (chuỗi từ URL); total: tổng số dòng (từ COUNT(*));
// pageSize = PAGE_SIZE: tham số mặc định, không truyền thì dùng 20.
function paginate(requestedPage, total, pageSize = PAGE_SIZE) {
  // Math.ceil: làm tròn LÊN. 45 / 20 = 2.25 → 3 trang. "let" vì có thể sửa ở dưới.
  let totalPages = Math.ceil(total / pageSize);
  if (totalPages < 1) {
    totalPages = 1; // danh sách rỗng (total = 0) vẫn coi là có 1 trang (trống)
  }

  // Trang hợp lệ (>= 1) rồi chặn trên: không vượt quá trang cuối.
  let page = readPage(requestedPage);
  if (page > totalPages) {
    page = totalPages;
  }

  // OFFSET = số dòng phải BỎ QUA = số dòng của các trang trước. Trang 1 → 0, trang 3 → 40.
  const offset = (page - 1) * pageSize;
  // from / to: số thứ tự dòng đầu và dòng cuối của trang, để hiện "Hiển thị 41–45 / 45".
  let from = 0;
  let to = 0;
  if (total > 0) {
    from = offset + 1;
    // Math.min: trang cuối có thể không đủ 20 dòng → lấy số nhỏ hơn giữa (offset + 20) và tổng.
    to = Math.min(offset + pageSize, total);
  }

  // Trả một đối tượng; model dùng pageSize + offset cho câu SQL, view dùng các thuộc tính còn lại.
  return {
    page, // trang đang xem (đã sửa cho hợp lệ)
    pageSize, // số dòng mỗi trang → "LIMIT pageSize"
    total, // tổng số dòng
    totalPages, // tổng số trang
    offset, // số dòng bỏ qua → "OFFSET offset"
    from, // "Hiển thị từ dòng ... "
    to, // "... đến dòng ..."
    hasPrevious: page > 1, // có trang trước không (để bật/tắt nút "‹ Trước")
    hasNext: page < totalPages, // có trang sau không (để bật/tắt nút "Sau ›")
  };
}

/**
 * Tạo đường dẫn tới một trang, GIỮ NGUYÊN các bộ lọc đang chọn.
 * Ví dụ: pageUrl('/transfers', { status: 'APPROVED', side: '' }, 3) → '/transfers?status=APPROVED&side=&page=3'
 */
// path: đường dẫn danh sách; filters: đối tượng bộ lọc đang chọn; page: số trang muốn tới.
function pageUrl(path, filters, page) {
  // URLSearchParams: lớp có sẵn của Node/trình duyệt, tự mã hóa ký tự đặc biệt trong URL (dấu cách, &, ...).
  const params = new URLSearchParams();
  // Object.entries({ a: 1 }) → [['a', 1]]; "filters || {}": không truyền bộ lọc thì dùng đối tượng rỗng.
  for (const [key, value] of Object.entries(filters || {})) {
    // Bỏ qua bộ lọc không có giá trị (undefined / null); chuỗi rỗng '' vẫn giữ (nghĩa là "tất cả").
    if (value !== undefined && value !== null) {
      params.set(key, String(value));
    }
  }
  // Thêm số trang cuối cùng.
  params.set('page', String(page));
  // params.toString() → "status=APPROVED&side=&page=3".
  return `${path}?${params.toString()}`;
}

// Xuất các hàm cho model, viewHelpers và test dùng.
export { PAGE_SIZE, readPage, paginate, pageUrl };
