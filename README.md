# Restaurant MVC

Ứng dụng Node.js / Express / EJS theo cấu trúc MVC hiện tại. Nhân sự, ca làm, món ăn, kho và order tại bàn dùng chung đăng nhập và **một database MySQL `restaurant_mvc`** (hoặc tên cấu hình qua `DB_NAME`).

## Chạy bằng Docker Compose

```sh
docker compose up --build -d
```

Mở **http://localhost:3000/dang-nhap** để đăng nhập chung. Chủ chuỗi vào `/app/mon-an`, quản lý chi nhánh vào trang chủ `/app`, nhân viên phục vụ vào `/orders`, nhân viên tiếp nhận/bếp vào `/hr/?view=shifts`. Compose chờ MySQL sẵn sàng, chạy migration, seed dữ liệu mẫu, sau đó khởi động ứng dụng. Dữ liệu được lưu trong volume `restaurant_data` và được giữ khi container khởi động lại.

Không cần tạo `.env` để chạy demo. Có thể sao chép `.env.example` thành `.env` để tùy chỉnh cổng, tên database, thông tin MySQL và mật khẩu demo. Không để `DB_PASSWORD` trống khi dùng Compose.

### Tài khoản demo

Mật khẩu chung mặc định: **`DemoPassword123!`**. Nếu đặt `SEED_PASSWORD` trước lần khởi động đầu tiên, dùng mật khẩu đó.

| Vai trò | Email | Chi nhánh |
| --- | --- | --- |
| Chủ chuỗi | `owner@example.com` | Toàn chuỗi |
| Quản lý | `manager1@example.com` | Quận 1 |
| Quản lý | `manager2@example.com` | Thủ Đức |
| Quản lý | `manager3@example.com` | Bình Thạnh |
| Nhân viên phục vụ | `employee1@example.com` | Quận 1 |
| Nhân viên tiếp nhận | `employee7@example.com` | Quận 1 |
| Nhân viên bếp | `employee10@example.com` | Quận 1 |

Seed tạo 3 chi nhánh, 60 nhân viên (20 mỗi chi nhánh, gồm 1 người ngừng hoạt động), 64 tài khoản, 18 ca, 90 đăng ký và 3 yêu cầu bổ sung. Nhân viên có email `employee1@example.com` đến `employee60@example.com`; các tài khoản số 20, 40, 60 không hoạt động.

Ngày ca được tính theo tuần hiện tại và tuần tiếp theo **tại lần seed đầu tiên**, theo giờ Việt Nam; database lưu UTC. Có sẵn đăng ký `PENDING`, `APPROVED`, `REJECTED` và phân công trực tiếp. Quy tắc gốc vẫn áp dụng: nhân viên chỉ tự đăng ký từ thứ Sáu đến Chủ nhật cho tuần tới; quản lý duyệt/phân công cho tuần tới và yêu cầu bổ sung cho tuần hiện tại. Ngoài thời gian đăng ký, chức năng tự đăng ký sẽ đóng theo đúng nghiệp vụ.

Seed chạy một lần, đánh dấu trong `data_seeds` và không ghi đè dữ liệu đã thao tác. Đổi `SEED_PASSWORD` sau khi seed không thay mật khẩu tài khoản có sẵn. Đặt `SEED_DEMO=false` để bỏ qua dữ liệu giả lập. Để tạo lại demo với các ngày mới, có thể chạy `docker compose down -v` rồi `docker compose up --build -d`; **lệnh `down -v` xóa toàn bộ dữ liệu trong volume của dự án**.

## Chạy bằng Node.js

Cần Node.js 24 và MySQL 8.4. Tạo một database UTF-8 cùng tài khoản có quyền trên database đó, rồi cấu hình `.env` theo `.env.example` (`DB_HOST=127.0.0.1`, `DB_PORT=3306`). MySQL trong Compose không công khai cổng ra máy chủ; các lệnh dưới đây dùng một MySQL đã truy cập được từ máy chạy Node.

```sh
npm ci
npm run db:migrate
npm run db:seed
npm start
```

Trên PowerShell chặn `npm.ps1`, dùng `npm.cmd` thay `npm`.

## Cấu trúc

```text
src/
  app.js, server.js        # Khởi tạo Express và HTTP server
  config/db.js            # Một pool MySQL dùng DB_NAME
  router/                 # Route auth, staff, schedule
  controller/             # Nhận request, điều phối và trả response
  model/                  # Truy vấn SQL, nghiệp vụ, adapter nội bộ
  middleware/             # Xác thực, phân quyền, kiểm tra và xử lý lỗi
  view/auth/index.ejs     # Đăng nhập chung
  view/staff/index.ejs    # Giao diện nhân sự gốc
public/
  css/hr/                 # CSS gốc
  js/hr.js                # JavaScript giao diện gốc
  js/login.js             # Đăng nhập và lưu accessToken
database/
  migrations/             # Schema nhân sự, ca, chi nhánh, tài khoản, phiên
  seeds/demo.js           # Dữ liệu giả lập theo tuần tại lần chạy đầu
  migrate.js, seed.js      # Lệnh migration / seed độc lập
  bootstrap.js            # Migration + seed khi container khởi động
tests/hr.test.js           # Kiểm thử HTTP và nghiệp vụ với DB giả lập
```

Quản lý món ăn mở tại `/app/mon-an`: chủ chuỗi thêm, xem, sửa, xóa mềm món; các vai trò nhân viên được xem món đang bán. API `/api/v1/dishes` dùng token của đăng nhập chung. Tên món được kiểm tra trùng ngay trên biểu mẫu và kiểm tra lại trong giao dịch khi lưu; giá và thông tin bắt buộc được xác thực phía máy chủ. Món đã xóa vẫn được giữ trong cơ sở dữ liệu để bảo toàn tham chiếu lịch sử. Migration `003-menu.sql` và seed mẫu `demo-menu-v1` chạy độc lập với seed nhân sự, vì vậy volume đã có dữ liệu nhân sự vẫn được bổ sung món mẫu ở lần khởi động tiếp theo. Payment và reservation vẫn là khung trống.

## Kho và điều phối nguyên liệu

Module `inventory-mvc` đã được chuyển vào cấu trúc MVC của dự án, dùng cùng database, bảng `accounts`, bảng `branches` và đăng nhập hiện có. Mở `/inventory` hoặc liên kết **Kho & điều phối** trên trang món ăn/nhân sự. Các URL nghiệp vụ nguồn được giữ: `/transfers`, `/stock`, `/slips/export`, `/slips/import`. `/login` chuyển tới trang đăng nhập chung; khi đăng nhập từ một trang kho, ứng dụng quay lại trang đó.

| Vai trò | Thao tác |
| --- | --- |
| Quản lý chi nhánh yêu cầu | Tạo, sửa, xóa khi chờ duyệt; xác nhận nhập vào kho chi nhánh mình |
| Chủ chuỗi | Xem yêu cầu toàn chuỗi; duyệt và chọn kho đủ toàn bộ nguyên liệu hoặc từ chối với lý do |
| Quản lý chi nhánh cấp | Xem yêu cầu liên quan; xác nhận xuất từ kho đã chọn |

Luồng giữ nguyên: **Chờ duyệt → Đã duyệt → Đã xuất kho → Đã nhập kho**, hoặc **Chờ duyệt → Từ chối**. Duyệt tạo phiếu xuất; xác nhận xuất mới trừ kho và tạo phiếu nhập; xác nhận nhập mới cộng kho nhận. Giữ kiểm tra số lượng dương tối đa ba chữ số thập phân, không trùng nguyên liệu, lý do 5–500 ký tự, version chống ghi đè, giao dịch có khóa dòng và thử lại khi deadlock, nhật ký thao tác, sổ biến động chỉ được thêm, chống xuất/nhập lặp và chặn xuất một phần nếu thiếu hàng.

Tài khoản demo dùng chung: `owner@example.com`, `manager1@example.com` (Quận 1), `manager2@example.com` (Thủ Đức), `manager3@example.com` (Bình Thạnh), mật khẩu mặc định `DemoPassword123!`. Không tạo bảng người dùng hay mật khẩu riêng cho kho. Các ID chi nhánh/tài khoản đã chuyển từ số sang UUID hiện có; ID nguyên liệu, kho, yêu cầu và phiếu vẫn là số như module nguồn.

`004-inventory.sql` thêm schema kho; `005-inventory-triggers.sql` giữ nguyên 11 trigger nguồn. Migration runner hiểu `DELIMITER` để tạo trigger đầy đủ. MySQL cần quyền tạo trigger; Compose đã bật `log_bin_trust_function_creators=1`. Với MySQL tự quản lý có binary logging, cấu hình biến này hoặc cấp quyền phù hợp cho tài khoản migration.

Seed `demo-inventory-v1` giữ 5 nguyên liệu, 4 kho, 18 dòng tồn ban đầu của gói nguồn; chỉ ánh xạ ba chi nhánh sang UUID chung. Seed chạy sau nhân sự và món ăn, không ghi đè tồn kho khi khởi động lại. Có thể thử: quản lý Quận 1 tạo yêu cầu 5 kg bò + 2 kg rau → chủ chuỗi chọn Kho chính Thủ Đức → quản lý Thủ Đức xác nhận xuất → quản lý Quận 1 xác nhận nhập vào Kho chính Quận 1.

Các tệp chính:

```text
src/router/inventory.routes.js
src/controller/inventory.controller.js
src/controller/inventory-transfer.controller.js
src/controller/inventory-slip.controller.js
src/model/inventory.model.js          # Điểm xuất model của module
src/model/inventory/                 # Nguyên liệu, kho, điều phối, phiếu, tồn và nhật ký
src/config/inventory-db.js           # Adapter transaction, dùng chung pool config/db.js
src/utils/inventory/                 # Quyền, số lượng, mã phiếu, lỗi và hàm hiển thị
src/middleware/inventory/            # CSRF, flash, quyền, lỗi HTML
src/middleware/browser-auth.js       # Cầu nối đăng nhập chung với form phía máy chủ
src/view/inventory/                  # View và partials nguồn
public/css/inventory.css
public/js/inventory-transfer-form.js
database/seeds/inventory.js
database/seeds/inventory.sql
tests/inventory.test.js
```

Đăng nhập chung vẫn trả bearer token cho API, đồng thời thiết lập cookie HttpOnly để mở form kho. Người dùng đã có bearer token trước khi cập nhật có thể vào kho qua cầu nối `/api/v1/auth/browser-session`. Quyền và trạng thái tài khoản được đọc lại từ phiên đăng nhập chung trên mỗi request kho. CSRF và flash lưu trong bảng `inventory_web_sessions`, không dùng bộ nhớ tiến trình. Đặt `SESSION_SECRET` ổn định; cấu hình mặc định nằm trong `.env.example` và Compose. Chỉ bật `COOKIE_SECURE=true` khi ứng dụng được phục vụ qua HTTPS.

Đã giữ CSS và JavaScript thêm/bỏ dòng nguyên liệu của module nguồn. View chỉ đổi URL tài nguyên, đường dẫn về module và phép so sánh ID chi nhánh; sidebar bổ sung liên kết quay về món ăn/nhân sự. Thư mục nguồn `inventory-mvc` được xóa sau khi đối chiếu; tệp `inventory-mvc.zip` được giữ nguyên.

## Order tại bàn – nhân viên phục vụ

Module `restaurant-order` đã được chuyển sang cấu trúc MVC hiện tại, dùng chung database `restaurant_mvc`, đăng nhập, bảng `accounts`, `branches` và danh mục `dishes`. Nhân viên phục vụ đăng nhập được chuyển đến **`/orders`**. Tài khoản demo: **`employee1@example.com` / `DemoPassword123!`** (Quận 1), `employee21@example.com` (Thủ Đức), `employee41@example.com` (Bình Thạnh). Mật khẩu là `SEED_PASSWORD` tại lần seed đầu tiên nếu đã thay cấu hình.

Giữ nguyên actor của bản nguồn: chỉ `NHAN_VIEN_PHUC_VU` được chọn món và xác nhận order. Quản lý chi nhánh được xem bàn/order của chi nhánh mình ở `/orders`, không có nút thêm/xác nhận và bị chặn khi gọi POST trực tiếp. Chủ chuỗi, nhân viên bếp và tiếp nhận không được mở POS. Adapter ánh xạ vai trò sang `SERVER`/`MANAGER` trong view nguồn; không tạo vai trò hay tài khoản riêng trong database.

Luồng giữ nguyên:

1. Chọn bàn → màn hình thực đơn và chi tiết order; có nút chọn lại bàn.
2. Bấm dấu cộng → hộp xác nhận món/số lượng → thêm vào giỏ tạm. Giảm hoặc bỏ món chờ chỉ ảnh hưởng giỏ trình duyệt.
3. Xác nhận gửi mới ghi database trong transaction. Không lưu bản nháp; order ở trạng thái `SUBMITTED`, `UNPAID`.
4. Mỗi bàn chỉ có một order chưa thanh toán. Thêm món vào order hiện tại; món trùng cộng số lượng, giữ tên/giá snapshot cũ. Món đã xác nhận không được giảm hoặc xóa.
5. Hiển thị tổng số lượng/tổng tiền, tình trạng bàn và lần cập nhật order gần nhất. Thanh toán được thực hiện riêng tại quầy tiếp nhận dưới `/payments`.

Giữ giới hạn tối đa 100 dòng gửi mỗi lần, 10.000 đơn vị mỗi món, tổng tiền 9.999.999.999 ₫; kiểm tra lại chi nhánh, bàn hoạt động và món đang bán ở máy chủ. Giữ khóa bàn/order và dòng món, unique key một order chưa thanh toán mỗi bàn, CSRF và rollback toàn bộ khi có lỗi. Dữ liệu lưu UTC theo dự án chung, được định dạng về giờ Việt Nam khi hiển thị để giữ cùng giờ nghiệp vụ với bản nguồn.

CSS và JavaScript POS giữ nguyên; các view chỉ đổi vị trí và URL tài nguyên/đăng xuất. Đăng nhập riêng được thay bằng trang đăng nhập chung. Không áp dụng sidebar hay CSS workspace lên POS để bảo toàn bố cục nguồn. Trong các màn hình dùng workspace chung, nhân viên phục vụ có thêm liên kết **Order tại bàn**.

Migration `006-orders.sql` tạo `dining_tables`, `orders`, `order_items`; `created_by` tham chiếu tài khoản chung, `menu_item_id` tham chiếu `dishes`. Không tạo database `restaurant_order`, bảng `staff_accounts` hay `menu_items`. Session form dùng cookie riêng `restaurant-order.sid` và SQL session store hiện có; quyền/trạng thái tài khoản được kiểm tra lại trên mỗi request.

Seed `demo-order-v1` giữ 8 bàn gốc của Quận 1 (Bàn 01–04 có 2 chỗ, Bàn 05–08 có 4 chỗ), bổ sung cùng bộ bàn cho hai chi nhánh demo còn lại. Năm món mẫu nguồn được gộp vào `dishes` theo tên chuẩn hóa; món đã có không bị đổi ID, giá hay trạng thái. Không tạo sẵn order và không ghi đè dữ liệu đã thao tác khi khởi động lại.

```text
src/router/order.routes.js
src/controller/order.controller.js
src/model/order.model.js
src/model/order-table.model.js
src/model/order-menu.model.js
src/middleware/order.js
src/view/order/index.ejs
src/view/order/partials/
src/view/order/error.ejs
public/css/order.css
public/js/order-pos.js
database/migrations/006-orders.sql
database/seeds/order.js
tests/order.test.js
scripts/check-order-mysql.mjs
```

`npm test` kiểm tra HTTP/phân quyền và nghiệp vụ order với MySQL giả lập. `npm run test:ui` kiểm tra POS, hộp thêm món và giỏ tạm trên trình duyệt mà không xác nhận gửi dữ liệu. Kiểm tra model trên MySQL thật bằng `npm run test:orders:mysql` khi đã cấu hình database truy cập được từ máy chạy Node, hoặc chạy trong container:

```sh
docker compose cp scripts/check-order-mysql.mjs app:/tmp/check-order-mysql.mjs
docker compose exec -T app node /tmp/check-order-mysql.mjs
```

Kiểm thử MySQL thật tạo fixture trong một giao dịch ngoài và dùng savepoint cho từng lần xác nhận, kiểm tra schema/khóa ngoại, snapshot, tổng tiền, ràng buộc một order chưa thanh toán và rollback. Cuối bài kiểm thử rollback toàn bộ fixture; không để lại bàn, tài khoản, món hay order kiểm thử. Bài này không kiểm chứng nhiều kết nối MySQL đồng thời. Thư mục nguồn `restaurant-order` được xóa sau khi đối chiếu và kiểm tra.

Kho và điều phối nguyên liệu (UC20–UC25) có kiểm thử model trên MySQL thật: `npm run test:inventory:mysql`, hoặc trong container:

```sh
docker compose cp scripts/check-inventory-mysql.mjs app:/tmp/check-inventory-mysql.mjs
docker compose exec -T app node /tmp/check-inventory-mysql.mjs
```

Bài này tạo chi nhánh, tài khoản, kho và nguyên liệu kiểm thử trong một giao dịch ngoài, mỗi thao tác model là một savepoint. Nội dung kiểm tra: thông báo lỗi nhập liệu, phân quyền, khóa lạc quan theo `version`, kiểm tra lại tồn khả dụng khi duyệt (trừ phần đã hứa cho yêu cầu đã duyệt chưa xuất), xuất/nhập chỉ tác động kho một lần, thiếu hàng thì không trừ phần nào, sổ biến động, nhật ký, phạm vi chi nhánh và các trigger/CHECK của CSDL. Cuối bài rollback toàn bộ, không để lại dữ liệu kiểm thử. Bấm xác nhận đồng thời được kiểm bằng hai lần gọi tuần tự, không mở nhiều kết nối song song.

## Tích hợp và kiểm tra

Giao diện đăng nhập, món ăn, nhân sự và kho dùng cùng logo, màu sắc, kiểu chữ, sidebar và header. `public/js/workspace-shell.js` tạo menu theo vai trò cho cả JavaScript phía trình duyệt và view EJS phía máy chủ; `public/css/workspace.css` thống nhất bố cục và responsive. Chủ chuỗi có ba mục trực tiếp: **Quản lý món ăn**, **Yêu cầu điều phối nhân viên**, **Yêu cầu điều phối nguyên liệu**. Quản lý có trang chủ với hai nhóm **Quản lý nhân viên** và **Quản lý kho**; bấm nhóm để mở các chức năng con. Nhân viên vẫn có màn hình ca làm; nhân viên phục vụ được mở thêm POS. Menu trên điện thoại có nút mở/đóng và hỗ trợ phím Escape.

Kiểm tra giao diện trên ứng dụng đang chạy bằng `npm run test:ui`. Lệnh dùng Chrome headless độc lập để kiểm tra đăng nhập ba vai trò, menu và nhóm thu gọn, chuyển module, đồng bộ giao diện, responsive và lỗi JavaScript; ảnh kiểm tra nằm ở `.local/ui-review/`. Mặc định dùng Chrome tại `C:/Program Files/Google/Chrome/Application/chrome.exe` và ứng dụng `http://127.0.0.1:3000`; có thể cấu hình `CHROME_PATH`, `UI_BASE_URL`, `UI_TEST_PASSWORD`. Kiểm thử này chỉ mở trang và thao tác điều hướng, không sửa dữ liệu nghiệp vụ.

Giữ toàn bộ 29 endpoint staff/schedule của gói nguồn dưới `/api/v1/staff` và `/api/v1/schedule`. Thành công trả `{data: ...}`; lỗi trả `{error: {message: ...}}`. Các endpoint `/internal/*` không công khai: ứng dụng gọi adapter trực tiếp trong `model/integration.model.js`, dùng cùng pool database. Đăng nhập chung dùng `/api/v1/auth/login`, `/api/v1/auth/me`, `/api/v1/auth/logout`; mật khẩu lưu bằng scrypt, access token ngẫu nhiên được lưu dạng hash, hết hạn sau 8 giờ và bị thu hồi khi thay đổi/ngừng tài khoản.

Giao diện và logic nhân sự được chuyển từ gói nguồn; CSS, quy tắc tuần và UUID vị trí giữ nguyên. Khi tích hợp kho, giao diện nhân sự/món ăn được bổ sung liên kết điều hướng và đồng bộ đăng xuất để thu hồi cả phiên dùng cho kho. Dữ liệu gốc của gói nhân sự là schema và 3 vị trí Phục vụ/Tiếp nhận/Bếp, đã chuyển vào migration; gói không chứa bản dump nhân viên thực tế.

```sh
npm test
docker compose logs -f app
```

`npm test` chỉ chạy các tệp trong `tests/`, qua Express thật với lớp MySQL giả lập. Ngoài nhân sự/ca làm và seed, bộ kiểm thử kho bao phủ đăng nhập chung/cookie/CSRF, kiểm tra form, phân quyền UUID, version, nhật ký, chọn kho đủ hàng, duyệt → xuất → nhập, xác nhận lặp, thiếu hàng, từ chối, lọc tồn theo chi nhánh và phân tách đầy đủ trigger. Bộ kiểm thử này không thay cho kiểm thử MySQL/Docker thực tế, đặc biệt là hành vi khóa đồng thời và thực thi trigger.

## Thanh toán tại quầy

Chức năng thanh toán tiền mặt và VNPay sandbox dành cho nhân viên tiếp nhận nằm tại /payments, dùng chung database, xác thực và giao diện hệ thống. Xem [hướng dẫn thanh toán, 5 voucher demo và cấu hình VNPay](docs/payments.md).


## Đặt bàn — nhân viên tiếp nhận

Module đặt bàn đã được tích hợp vào MVC và database chung. Khách đặt tại /dat-ban; nhân viên tiếp nhận xử lý tại /app/dat-ban, xem lịch bàn và hộp thư thông báo. Xem [cấu trúc, nghiệp vụ, seed và kiểm thử đặt bàn](docs/reservations.md). Các form/dialog React của nguồn được giữ nguyên và build sẵn bằng npm run build:reservation.


## Gửi code và dữ liệu test cho team

Xem [hướng dẫn chạy bản bàn giao](TEAM-START.md). Khi database mới còn trống và có snapshot trong database/snapshots, Docker tự phục hồi dữ liệu đã thao tác; database đã có dữ liệu được giữ nguyên. Để tạo bản gửi mới, chạy npm run data:export rồi npm run team:package.

