-- Migration 014 — CHỈ MỤC (INDEX) cho module kho.            [TỐI ƯU 2026-12-07 — file mới]
--
-- Vì sao cần file MỚI thay vì sửa 004-inventory.sql?
--   Bộ chạy migration (database/migrate.js) ghi tên file đã chạy vào bảng schema_migrations và BỎ QUA
--   file đó ở lần khởi động sau. Sửa 004 thì CSDL đang chạy trên host không bao giờ nhận thay đổi → phải thêm file mới.
--   Tên file có chữ "inventory" để biết là phần kho. Đặt số 014 (sau 013-branch-dishes.sql của nhóm) để chạy sau cùng.
--
-- Chỉ mục giống MỤC LỤC của sách: thay vì đọc hết bảng để tìm dòng khớp điều kiện,
-- MySQL nhảy thẳng tới các dòng cần. Đổi lại: mỗi lần INSERT/UPDATE tốn thêm chút công cập nhật mục lục.
--
-- Chỉ mục GHÉP (cột A, cột B): dùng được cho "WHERE A = ?" và "WHERE A = ? AND B = ?" (đọc từ trái sang phải).
-- InnoDB tự gắn khóa chính (id) vào cuối mọi chỉ mục phụ, nên "WHERE ... ORDER BY id DESC LIMIT 20"
-- đọc thẳng theo chỉ mục, không phải sắp xếp lại cả bảng.
--
-- File này CHỈ thêm chỉ mục: không thêm/xóa bảng, không đổi cột → ERD và dữ liệu giữ nguyên.

-- Danh sách yêu cầu của quản lý: "chi nhánh tôi yêu cầu" (+ lọc trạng thái).
--   Phục vụ: WHERE tr.requester_branch_id = ? [AND tr.status = ?]  (transfer-request.model.js, list())
ALTER TABLE transfer_requests ADD INDEX ix_tr_requester_status (requester_branch_id, status);

-- Danh sách yêu cầu của quản lý: "chi nhánh tôi cấp hàng" (+ lọc trạng thái).
--   Phục vụ: WHERE tr.supplier_branch_id = ? [AND tr.status = ?]
ALTER TABLE transfer_requests ADD INDEX ix_tr_supplier_status (supplier_branch_id, status);

-- Tồn khả dụng khi duyệt (UC25): cộng phần "đã hứa cấp" = các yêu cầu APPROVED của từng kho cấp.
--   Phục vụ: WHERE tr.supplier_warehouse_id = ? AND tr.status = 'APPROVED'  (reservedQuantities())
ALTER TABLE transfer_requests ADD INDEX ix_tr_supplier_warehouse_status (supplier_warehouse_id, status);

-- Danh sách phiếu xuất / phiếu nhập của một chi nhánh (+ lọc "Chờ xuất" / "Chờ nhập").
--   Phục vụ: WHERE s.branch_id = ? [AND s.status = ?]  (export-slip.model.js / import-slip.model.js, list())
ALTER TABLE export_slips ADD INDEX ix_export_branch_status (branch_id, status);
ALTER TABLE import_slips ADD INDEX ix_import_branch_status (branch_id, status);
