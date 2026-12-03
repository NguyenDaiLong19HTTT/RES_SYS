# Tích hợp đặt bàn vào dự án MVC

Module đặt bàn được chuyển từ `restaurant-app-mvc/restaurant-app-mvc/restaurant-app` vào ứng dụng Express hiện tại. Phần kho/điều phối trong gói nguồn trùng chức năng đã tích hợp; không thay thế module kho đang sử dụng.

## Đường dẫn và actor

| Đường dẫn | Người dùng | Chức năng |
| --- | --- | --- |
| `/dat-ban` | Khách, không cần tài khoản | Chọn chi nhánh → nhập thông tin → kiểm tra/sửa lại → gửi và nhận mã đơn |
| `/app/dat-ban` | Nhân viên tiếp nhận | Lọc/tìm/mở mã đơn; xác nhận và gán bàn; sửa với màn hình so sánh; hủy và ghi lý do |
| `/app/dat-ban/lich-ban` | Nhân viên tiếp nhận | Lịch đặt từng bàn theo ngày và đơn chưa gán bàn |
| `/app/dat-ban/thong-bao` | Nhân viên tiếp nhận | Hộp thư thông báo cho khách/chi nhánh, lọc SMS/STAFF |

Dùng tài khoản và mật khẩu chung. Quận 1: `employee7@example.com`, Thủ Đức: `employee27@example.com`, Bình Thạnh: `employee47@example.com`; mật khẩu demo `DemoPassword123!` trừ khi đã đổi cấu hình seed. Chủ chuỗi, quản lý, phục vụ và bếp không có quyền xử lý đặt bàn. Nhân viên tiếp nhận chỉ thao tác chi nhánh của tài khoản; không tin `branchId` tự gửi từ trình duyệt.

Menu tiếp nhận có thêm quản lý đặt bàn, lịch bàn, hộp thư và trang đặt bàn công khai; các mục thanh toán giữ nguyên. Không thêm lại “Lịch làm việc” hoặc “Thực đơn”.

## Cấu trúc triển khai

```text
src/router/reservation.routes.js              API gốc /api/v1
src/router/reservation-pages.routes.js        trang công khai và giao diện tiếp nhận
src/controller/reservation.controller.js
src/model/reservation.model.js                facade của model đặt bàn
src/model/reservation/                        nghiệp vụ và repository gốc
src/config/reservation*.js                    quy tắc và adapter pool MySQL chung
src/middleware/reservation/                   phân quyền, request-id, rate limit, lỗi
src/utils/reservation/                        validation, thời gian, idempotency, adapter
src/view/reservation/index.ejs                shell EJS chung + React mount
src/view/reservation/client/                  các form/dialog/trang React gốc
src/service/reservation-worker.js             outbox giả lập và thử lại việc hủy
public/reservation/                           JavaScript/CSS đã build
database/migrations/009-reservations.sql
database/migrations/010-reservation-guards.sql
database/seeds/reservation.js
database/seeds/reservation.sql
```

Giữ nguyên các component đặt bàn, form kiểm tra, hộp chọn bàn, màn hình so sánh cũ/mới, hộp hủy, lịch bàn và thông báo của nguồn. Chỉ thay lớp xác thực, shell điều hướng và adapter truy cập dữ liệu để dùng hệ thống chung. React được bundle sẵn vào `public/reservation`, ứng dụng chạy bằng Express cổng 3000; không cần Vite/nginx/service riêng.

Sau khi sửa JSX/CSS nguồn, chạy `npm run build:reservation` trước khi rebuild Docker. API giữ nguyên payload, lỗi, ETag/If-Match, Idempotency-Key và allowedActions; xem [OpenAPI nguồn](reservation-openapi.yaml). Không công khai endpoint nội bộ của gói microservice.

## Nghiệp vụ và database

- Một đơn một bàn, giữ 120 phút. Giờ đến 09:00–21:00 Việt Nam, đặt trước ít nhất 30 phút, tối đa 30 ngày, 1–20 khách và không quá sức chứa bàn lớn nhất. Hình thức ăn `DINE_IN`/`PRE_ORDER` giữ nguyên.
- Trạng thái `PENDING → CONFIRMED → CANCEL_PENDING → CANCELLED`, hoặc hủy trực tiếp từ PENDING. Sửa/xác nhận/hủy chỉ trước giờ phục vụ; cập nhật phải đúng version.
- Giữ bàn hiện tại nếu còn phù hợp; nếu cần đổi, chọn bàn trống đủ chỗ nhỏ nhất. Kiểm tra lại dưới khóa dòng và trigger, khung thời gian `[bắt đầu, kết thúc)` không chồng nhau.
- Hủy đơn đã xác nhận: hủy các order DRAFT rồi giải phóng lịch bàn. Order SUBMITTED đã gửi chế biến chặn hủy, giữ nguyên đơn. CANCEL_PENDING giữ bàn và được worker thử lại. Trong database chung, kiểm tra order lần nữa sau khi khóa đơn để tránh đua với phục vụ gửi món.
- Order tại bàn trong đúng giờ đặt được nối với reservation hiện tại; nếu có DRAFT đặt trước thì lần phục vụ xác nhận dùng lại order đó và giữ giá snapshot. POS không tạo thêm bước thao tác hoặc tự lưu giỏ nháp. Giao dịch hủy đang chờ không được tạo order mới.
- Ghi audit và outbox trong cùng transaction; worker chỉ đánh dấu `SIMULATED`, không gửi SMS thật. Nhật ký và đơn đã hủy không được xóa/sửa trái quy tắc.
- Dùng một database và pool hiện tại. `reservations` liên kết `branches`, `dining_tables`; bảng mới có tiền tố `reservation_` để tránh đè lên dữ liệu kho. `orders` có liên kết reservation và thêm trạng thái DRAFT cho luồng đặt món trước; thanh toán vẫn chỉ nhận order SUBMITTED.
- Adapter đổi DATETIME UTC thành Date riêng cho module để giữ hợp đồng JSON ISO của nguồn; không đổi cấu hình ngày giờ của các module khác. Giao dịch đặt bàn dùng READ COMMITTED để kiểm tra lịch mới nhất sau khi chờ khóa bàn, có retry deadlock.
- Migration lưu các bước đã hoàn thành để tiếp tục khi bị ngắt; không xóa hoặc tạo lại database hiện có.

## Seed

`SEED_DEMO=true` thêm sáu đơn `DB-DEMO-0001` đến `0006`, khách hàng, audit, thông báo và hai order minh họa DRAFT/SUBMITTED. Ngày demo là ngày mai/ngày kia tính theo Việt Nam ở lần seed đầu tiên. Marker `demo-reservation-v1` ngăn ghi đè dữ liệu và không đặt lại đơn đã xử lý khi restart.

Chi nhánh/tài khoản dùng ID hiện tại. Bàn nguồn được ánh xạ sang bàn thật tương ứng sức chứa: Quận 1 T01/T02/T03 → Bàn 01/05/06; T04/VIP1 bổ sung Bàn 09 (6 chỗ)/Phòng VIP 1 (10 chỗ). Thủ Đức T01/T02 → Bàn 01/05, thêm Bàn 09 (8 chỗ). Bình Thạnh dùng Bàn 05/06. Không đổi tên, sức chứa hoặc dữ liệu của các bàn đã tồn tại. Bình Thạnh tạm ngừng nhận đặt bàn như dữ liệu nguồn; chức năng kho/nhân sự/thanh toán vẫn hoạt động.

## Kiểm thử

```sh
npm test
npm run build:reservation
npm run test:reservations:ui
docker compose cp scripts/check-reservation-mysql.mjs app:/tmp/check-reservation-mysql.mjs
docker compose exec -T app node /tmp/check-reservation-mysql.mjs
```

Unit/HTTP gồm kiểm thử chính sách/validation gốc, xác thực chung, phân quyền actor và giới hạn chi nhánh. Kiểm thử MySQL dùng transaction ngoài/savepoint, rollback toàn bộ fixture, bao phủ tạo đơn/lặp key, trùng lịch, đổi bàn, version, hủy DRAFT, chặn SUBMITTED, trigger, thông báo và liên kết POS. Kiểm thử trình duyệt chỉ xem/nhập đến bước kiểm tra, không gửi hoặc thay đổi đơn demo.

Đã kiểm tra bootstrap từ database rỗng trên MySQL tạm độc lập. `scripts/check-reservation-concurrency.mjs` chỉ chạy khi DB_HOST là `res-mvc-reservation-check`: hai kết nối xác nhận hai đơn cùng bàn/giờ, đúng một thành công và một xung đột. Container database kiểm thử được xóa sau khi kiểm tra; database thật không bị reset.

Bản gốc được lưu trong `.local/archive/restaurant-app-mvc-source.zip` trước khi xóa thư mục nguồn. Manifest trong `reservation-source-manifest.json` ghi đường dẫn và SHA-256 của các view gốc được giữ nguyên.
