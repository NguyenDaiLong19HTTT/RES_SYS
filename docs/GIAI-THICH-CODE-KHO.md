# Giải thích code module Kho — Điều phối nguyên liệu, Xuất kho, Nhập kho (UC20–UC25)

Tài liệu ôn tập: đọc kèm đặc tả UC20–UC25 trong `docs/BaoCaoGiuaKy_Nhom6_markdown/BaoCaoGiuaKy_Nhom6.md`.
Mỗi nhánh của đặc tả (ví dụ "UC25 8.3") đều được ghi lại trong chú thích code để tìm nhanh (Ctrl+F "8.3").

---

## 1. Bản đồ file

| Lớp | File | Vai trò |
|---|---|---|
| Route | `src/router/inventory.routes.js` | URL nào → kiểm tra vai trò → gọi controller nào |
| Controller | `src/controller/inventory-transfer.controller.js` | Yêu cầu điều phối: UC20, UC22, UC21, UC25 |
| | `src/controller/inventory-slip.controller.js` | Phiếu xuất (UC23), phiếu nhập (UC24) |
| | `src/controller/inventory.controller.js` | Trang tồn kho |
| Model | `src/model/inventory/transfer-request.model.js` | **Nghiệp vụ chính**: kiểm tra dữ liệu, tạo/sửa/xóa, duyệt/từ chối, tồn khả dụng, mức tối thiểu |
| | `src/model/inventory/export-slip.model.js` | Xác nhận xuất kho, tạo phiếu nhập |
| | `src/model/inventory/import-slip.model.js` | Xác nhận nhập kho |
| | `src/model/inventory/stock-balance.model.js` | Đọc/cộng/trừ tồn kho, sổ biến động |
| | `src/model/inventory/warehouse.model.js` | Kho của chi nhánh (theo trạng thái chi nhánh) |
| | `audit-log`, `ingredient`, `branch` `.model.js` | Nhật ký, nguyên liệu, chi nhánh |
| Tiện ích | `src/utils/inventory/quantity.js` | Số lượng tính bằng phần nghìn (toMilli/fromMilli) |
| | `src/utils/inventory/permissions.js` | Ai được làm gì |
| | `src/utils/inventory/AppError.js` | Lỗi nghiệp vụ 400/403/404/409 |
| Middleware | `src/middleware/inventory/*.js` | Kiểm tra vai trò, CSRF, thông báo, xử lý lỗi |
| View | `src/view/inventory/**` | Giao diện EJS |
| CSDL | `database/migrations/004`, `005`, `012` | Bảng, trigger, thay đổi v4 |
| Test | `tests/inventory.test.js` (CSDL giả), `scripts/check-inventory-mysql.mjs` (MySQL thật) | |

⚠️ `src/model/inventory/session-store.model.js` nằm trong thư mục kho nhưng **module order và payment cũng dùng** → không sửa.

---

## 2. Một request đi qua những đâu (mô hình MVC)

```
Trình duyệt  ──POST /transfers/5/approve──►  inventory.routes.js
                                              │ 1. đúng đường dẫn kho?
                                              │ 2. đã đăng nhập? là chủ chuỗi/quản lý?
                                              │ 3. CSRF hợp lệ?
                                              │ 4. ownerOnly (chỉ chủ chuỗi)
                                              ▼
                     inventory-transfer.controller.js → approve(req, res)
                                              │ lấy version, supplierBranchId từ form
                                              ▼
                     transfer-request.model.js → TransferRequest.approve(...)
                                              │ withTransaction: khóa, kiểm tra, ghi CSDL
                                              ▼
                                           MySQL (CHECK, UNIQUE, FK, trigger = lớp bảo vệ cuối)
                                              │
              thành công: req.flash('success') + chuyển trang
              lỗi (throw conflict/badRequest): controller catch → req.flash('error') + chuyển trang
```

- **Controller** chỉ nhận/trả HTTP. **Quy tắc nghiệp vụ nằm ở Model.** Nếu thầy hỏi "sao không viết kiểm tra trong controller?" → để mọi đường vào (web, test, script) đều đi qua cùng một bộ quy tắc, và controller gọn.
- **Lỗi** đi theo một đường: model `throw` → controller `catch` → `normalize` → hiện thông báo.

---

## 3. Từng use case: nhánh đặc tả → code → thông báo

### UC20 — Tạo yêu cầu (`TransferRequest.create`, `validateInput`)

| Nhánh | Kiểm tra ở | Thông báo |
|---|---|---|
| 12.1 danh sách rỗng | `validateInput` | Chưa có nguyên liệu nào trong danh sách |
| 12.2 chưa chọn nguyên liệu | `validateInput` | Chọn nguyên liệu |
| 12.3 trùng nguyên liệu | `validateInput` (Set `seenIngredientIds`) | Nguyên liệu đã có trong danh sách, hãy sửa số lượng ở dòng đó |
| 12.4 số lượng sai | `parseQuantity` | Số lượng nguyên liệu không hợp lệ |
| 12.5 ghi chú > 255 | `validateInput` | Ghi chú tối đa 255 ký tự |
| 12.6 > 50 dòng | `validateInput` | Tối đa 50 nguyên liệu trong một yêu cầu |
| 12.7 lý do 5–500 | `checkReason` | Lý do dài từ 5 đến 500 ký tự |
| 12.8 chi nhánh ngừng hoạt động | `Warehouse.findMainByBranch` = null | Chi nhánh của bạn đang ngừng hoạt động, không thể tạo yêu cầu điều phối |

`validateInput` **gom tất cả lỗi** rồi mới báo → form hiện lỗi đúng từng dòng cùng lúc, giữ lại dữ liệu đã nhập.
Kiểm tra chạy **trước** transaction: sai thì từ chối ngay, không tốn kết nối/khóa.

### UC22 — Cập nhật (`TransferRequest.update`)
- 6.1: controller `editForm` chặn nếu không có quyền EDIT.
- 11.1–11.6: giống UC20 (dùng chung `validateInput`, có `updating: true` để đổi câu thông báo danh sách rỗng).
- 11.7: `assertPending` — yêu cầu đã duyệt/từ chối trong lúc sửa.
- 11.8: `assertVersion` — người khác sửa trước (khóa lạc quan).
- Cập nhật danh sách = **xóa hết dòng cũ rồi ghi lại** (đơn giản, không sót). Nhật ký lưu nội dung trước/sau.

### UC21 — Xóa (`TransferRequest.remove`)
- 8.1 hủy hộp xác nhận: làm ở giao diện (`<details>`), không gửi request.
- 9.1 `assertPending`, 9.2 `assertVersion`.
- Ghi nhật ký **trước** khi xóa; dòng nguyên liệu tự xóa theo nhờ `ON DELETE CASCADE` (BR082).

### UC25 — Duyệt / từ chối (`eligibleSuppliers`, `approve`, `reject`)
- Bước 5 `eligibleSuppliers`: với mỗi chi nhánh khác **đang hoạt động** → kho chính → `checkLine` từng nguyên liệu.
- 5.1 không chi nhánh nào đáp ứng → view khóa nút Duyệt, hiện "Không có chi nhánh đáp ứng đủ yêu cầu…".
- 8.1 chưa chọn → "Chọn chi nhánh cung cấp". 8.2 tự chọn mình → "Không thể chọn chính chi nhánh yêu cầu…".
- 8.3 không còn đáp ứng (tồn đổi / vừa hứa cho yêu cầu khác / chi nhánh vừa đóng) → kiểm tra **lại** trong transaction **có khóa**.
- 8.4 đã được xử lý / bị cập nhật → `assertPending` / `assertVersion`.
- 7.1 từ chối: `reject`, lý do qua `checkReason` (7.1.3a).
- Duyệt **không trừ kho**, chỉ tạo phiếu xuất "Chờ xuất".

### UC23 — Xuất kho (`ExportSlip.confirm`)
Thứ tự kiểm tra: khóa phiếu → quyền → **9.2** phiếu đã xác nhận → yêu cầu còn "Đã duyệt" → **9.3** chi nhánh cấp đã đóng → **9.1** đủ hàng (khóa dòng tồn) → trừ kho + sổ biến động → phiếu "Đã xuất", yêu cầu "Đã xuất kho" → **tạo phiếu nhập gắn sẵn kho nhận** → nhật ký.
Tất cả trong **một transaction**: thiếu 1 món → rollback, **không xuất phần nào**.

### UC24 — Nhập kho (`ImportSlip.confirm`)
Khóa phiếu → quyền → **9.1** phiếu đã xác nhận → yêu cầu "Đã xuất kho" → **9.2** chi nhánh nhận đã đóng → cộng kho vào kho đã gắn trên phiếu → phiếu "Đã nhập", yêu cầu "Đã nhập kho" → nhật ký.

---

## 4. Các cơ chế cốt lõi (thầy hay hỏi)

| Cơ chế | Ở đâu | Để làm gì | Câu trả lời ngắn |
|---|---|---|---|
| **Transaction** | `withTransaction` (`src/config/inventory-db.js`) | Nhiều bước ghi CSDL thành MỘT khối | Tất cả thành công hoặc tất cả bị hủy (rollback). Lỗi deadlock thì tự thử lại tối đa 2 lần |
| **Khóa dòng `FOR UPDATE`** | `lockRequest`, `SELECT ... export_slips ... FOR UPDATE`, `StockBalance.quantities({lock:true})` | Hai thao tác cùng lúc trên cùng dữ liệu | Người sau phải chờ người trước xong, rồi đọc thấy dữ liệu mới → không trừ kho 2 lần |
| **Khóa lạc quan `version`** | `assertVersion` | Người A mở trang, người B sửa trước, A bấm lưu | Form gửi version cũ ≠ version hiện tại → từ chối, bắt tải lại. Không khóa trước vì người dùng web có thể đóng tab bất cứ lúc nào |
| **Tồn khả dụng** | `availableQuantities` | Duyệt chưa trừ kho → tránh hứa cấp vượt số hàng | Khả dụng = tồn thực − tổng đã hứa (yêu cầu "Đã duyệt" chưa xuất) |
| **Mức tồn tối thiểu** | `checkLine` | Không lấy cạn kho chi nhánh cấp | Đáp ứng ⇔ khả dụng − số xin ≥ `ingredients.min_quantity` |
| **Phần nghìn** | `quantity.js` | Số thực bị sai số | Đổi sang số nguyên rồi tính; DB lưu `DECIMAL(14,2)` |
| **Trigger** | migration `005` | Lớp bảo vệ cuối, kể cả khi sửa thẳng bằng SQL | Chặn nhảy trạng thái sai, sửa yêu cầu đã khóa, sửa phiếu đã xác nhận, sửa/xóa lịch sử |
| **Sổ biến động** | `stock_movements` | Truy vết mọi lần cộng/trừ | UNIQUE(nguồn, mã phiếu, nguyên liệu) → một phiếu chỉ tác động kho một lần |
| **CSRF** | `security.js` | Chống trang web lạ giả mạo form | Mã bí mật trong phiên, so khớp mỗi lần POST |
| **Phân quyền 2 lớp** | `requireRole` (route) + kiểm tra chi nhánh trong model | Không tin giao diện | Ẩn nút chỉ để tiện; server luôn kiểm tra lại |

---

## 5. Quan hệ các bảng

| Quan hệ | Cài đặt | Vì sao |
|---|---|---|
| Chi nhánh 1–1 Kho (v4) | `warehouses.branch_id` FK + **UNIQUE** | Mỗi chi nhánh đúng một kho chính |
| Kho n–n Nguyên liệu | `stock_balances`, **PK ghép** (warehouse_id, ingredient_id), CHECK ≥ 0 | Mỗi cặp kho–nguyên liệu chỉ một con số tồn; không âm kho |
| Yêu cầu → Chi nhánh | `requester_branch_id` NOT NULL; `supplier_branch_id`, `supplier_warehouse_id` NULL được | Lúc tạo chưa biết ai cấp; CHECK bắt buộc có khi đã duyệt |
| Yêu cầu 1–n Dòng nguyên liệu | `transfer_items`, FK **ON DELETE CASCADE**, UNIQUE(request_id, ingredient_id) | Xóa yêu cầu xóa luôn dòng (BR082); mỗi nguyên liệu một dòng (BR078) |
| Yêu cầu 1–1 Phiếu xuất / Phiếu nhập | `request_id UNIQUE` | Mỗi yêu cầu đúng một phiếu mỗi loại. Phiếu **không có bảng chi tiết riêng** → lấy `transfer_items` (phiếu phải đúng yêu cầu — BR088/BR090) |
| Phiếu nhập → Kho | `import_slips.warehouse_id` **NOT NULL** (v4) | Kho nhận gắn sẵn khi tạo phiếu |
| Sổ biến động | `source_type` + `source_id`, **không FK** | Trỏ tới 2 bảng (phiếu xuất/nhập) nên không dùng FK được; UNIQUE thay thế |
| Nhật ký | `audit_logs.request_id` **không FK** + lưu `request_code` | Yêu cầu bị xóa vẫn tra được nhật ký |
| Chi nhánh, tài khoản dùng UUID `CHAR(36)` | module định danh (migration 002) | Bảng kho dùng INT tự tăng; khi trỏ sang chi nhánh dùng đúng kiểu CHAR(36) |

---

## 6. Những gì đã đổi so với bản cũ (v4)

1. **Migration 012**: gộp Kho lạnh Thủ Đức vào Kho chính; UNIQUE kho theo chi nhánh; phiếu nhập bắt buộc có kho; số lượng 2 chữ số thập phân.
2. **Duyệt chọn CHI NHÁNH** (không chọn kho) + **chặn theo mức tồn tối thiểu**.
3. **Phiếu nhập gắn sẵn kho nhận** khi xuất kho; nhập kho không còn ô chọn kho.
4. **Trạng thái kho theo chi nhánh**: chặn tạo yêu cầu, xuất, nhập khi chi nhánh ngừng hoạt động.
5. Sửa lỗi 500 "Unknown column 'NaN'" (form thiếu kho) — nay không còn nhận mã kho từ form nữa.
6. `toMilli` xử lý đúng số âm.
7. Viết lại toàn bộ code cho dễ đọc, chú thích tiếng Việt theo nhánh đặc tả. **Chức năng không đổi ngoài các mục trên.**

---

## 7. Tình huống thực tế nằm ngoài phạm vi (nói rõ với thầy)

| Tình huống | Hệ thống hiện tại | Vì sao chưa làm |
|---|---|---|
| Chỉ xuất/nhập đầu ca, cuối ca | Không kiểm tra giờ | Phụ thuộc module ca làm việc của thành viên khác |
| Chi nhánh cấp đóng cửa sau khi được duyệt | Chặn xuất; yêu cầu đứng ở "Đã duyệt" | Cần "hủy duyệt/chọn lại" — trái BR083 (không quay lại trạng thái trước) |
| Chi nhánh nhận đóng cửa khi hàng đã xuất | Chặn nhập; hàng coi như đang trên đường | Cần quy trình trả hàng (use case mới) |
| Hàng nhận thiếu/hỏng so với phiếu | Nhập đúng số trên phiếu (BR090) | Cần kiểm đếm, biên bản chênh lệch |
| Mức tối thiểu riêng từng chi nhánh | Một mức chung cho mỗi nguyên liệu | Đơn giản hóa; hướng phát triển |
| Hạn dùng, lô, FIFO, nhà cung cấp ngoài | Không có | Ngoài UC20–UC25 |

---

## 8. Chạy kiểm thử

```
node --test --test-concurrency=1 tests/inventory.test.js      # 16 test, CSDL giả, không cần MySQL
npm test                                                       # toàn bộ project
docker compose exec -T app node --input-type=module - < scripts/check-inventory-mysql.mjs   # MySQL thật
```

Ghi chú cho nhóm: `compose.yaml` (file chung) có healthcheck gọi cổng 3000 trong khi app chạy cổng 3070 → Docker báo "unhealthy" dù app chạy bình thường.
