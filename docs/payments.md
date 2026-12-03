# Thanh toán tại quầy

Nhân viên phục vụ tiếp tục order tại `/orders`. Nhân viên tiếp nhận đăng nhập vào `/payments`, chỉ xem và thanh toán hóa đơn của chi nhánh mình. Tài khoản demo Quận 1: `employee7@example.com`, mật khẩu `DemoPassword123!` (hoặc mật khẩu seed đã cấu hình).

## Tiền mặt

Chọn bàn → kiểm tra các món và tổng tiền → nhập voucher nếu có → tiến hành thanh toán bằng tiền mặt → nhập tiền khách đưa → tích xác nhận đã nhận đủ tiền → xác nhận thanh toán. Hệ thống tính tiền thừa, tạo phiếu thanh toán và doanh thu sau giảm giá, đánh dấu order đã thanh toán và giải phóng bàn trong cùng transaction. Bấm xác nhận lặp không tạo thêm doanh thu.

Trong lúc thanh toán, hóa đơn được giữ nguyên; phục vụ không thêm món vào order đang thu tiền. Có thể hủy giao dịch tiền mặt chưa xác nhận để mở lại order hoặc đổi phương thức. Hệ thống không tạo order giả hay doanh thu giả khi khởi động Docker.

## Năm voucher demo

Docker bootstrap chạy migration `007-payments.sql` và seed voucher khi `SEED_DEMO=true`. Seed thêm mã còn thiếu, không đặt lại lượt đã dùng/đang giữ khi khởi động lại. Voucher có hiệu lực một năm từ lần tạo, mỗi mã có 1.000 lượt dùng chung hệ thống, mỗi hóa đơn dùng một mã.

| Mã | Ưu đãi | Hóa đơn tối thiểu | Giảm tối đa |
| --- | --- | --- | --- |
| GIAM10 | Giảm 10% | 100.000đ | 50.000đ |
| GIAM15 | Giảm 15% | 300.000đ | 100.000đ |
| GIAM20K | Giảm 20.000đ | 150.000đ | 20.000đ |
| GIAM50K | Giảm 50.000đ | 400.000đ | 50.000đ |
| NHOM100K | Giảm 100.000đ | 800.000đ | 100.000đ |

Máy chủ tính lại giá/voucher, khóa lượt dùng để tránh vượt giới hạn; thất bại/hủy đã xác thực trả lại lượt giữ. Không lấy tổng tiền từ trình duyệt.

## Kích hoạt VNPay sandbox

Phần tích hợp đã có; chưa có mã merchant thì phương thức VNPay bị vô hiệu hóa, tiền mặt vẫn hoạt động. Không gán sẵn bí mật merchant hay giả báo thành công. Tham khảo [tài liệu thanh toán VNPay](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html) và [trang demo/test chính thức](https://sandbox.vnpayment.vn/apis/vnpay-demo/).

1. Đăng ký tài khoản thử nghiệm qua trang sandbox VNPay và nhận `vnp_TmnCode`, `vnp_HashSecret`.
2. Sao chép `.env.example` thành `.env` nếu chưa có. Điền trực tiếp trên máy, không commit hoặc gửi bí mật:

```dotenv
PUBLIC_BASE_URL=https://your-public-test-host.example
VNP_TMN_CODE=YOURCODE
VNP_HASH_SECRET=your-issued-sandbox-secret
VNP_BANK_CODE=VNPAYQR
VNP_RETURN_URL=
```

3. Khai báo IPN URL công khai HTTPS với VNPay: `https://your-public-test-host.example/payments/vnpay/ipn`. Đây là GET server-to-server, không yêu cầu cookie. VNPay không truy cập được `localhost`; dùng HTTPS tunnel hoặc môi trường test công khai. Đảm bảo proxy chuyển đúng đường dẫn vào app cổng 3000. `PUBLIC_BASE_URL` cũng là nơi trình duyệt khách quay về; mặc định Return URL là `<PUBLIC_BASE_URL>/payments/vnpay/return`, có thể đặt riêng bằng `VNP_RETURN_URL`.
4. Chạy `docker compose up --build -d app` để nhận biến môi trường mới. Khi merchant hợp lệ, giao diện cho chọn chuyển khoản.

Nhân viên tạo giao dịch → khách quét QR mở trang VNPay sandbox hoặc mở liên kết → hoàn tất phương thức được VNPay cấp quyền. QR trong app nhà hàng là QR của **liên kết cổng thanh toán**, không phải mã VietQR tự tạo. Với `VNP_BANK_CODE=VNPAYQR`, mã QR thanh toán gốc và khả năng quét bằng ứng dụng thử nghiệm phụ thuộc tài khoản sandbox VNPay cấp. Không sử dụng ứng dụng ngân hàng thật để giả lập. Nếu tài khoản chỉ hỗ trợ thẻ nội địa, đặt `VNP_BANK_CODE=VNBANK` hoặc để trống để chọn phương thức trên cổng.

Theo trang demo chính thức, thẻ NCB thành công dùng số `9704198526191432198`, tên `NGUYEN VAN A`, ngày phát hành `07/15`, OTP `123456`. Đây là dữ liệu thẻ cho cổng sandbox; không phải tài khoản ứng dụng quét QR. Kiểm tra lại thông tin trên trang demo khi VNPay thay đổi dữ liệu thử nghiệm.

## Kết quả, thất bại và đối soát

- Mặc định chỉ IPN xác thực HMAC-SHA512 hoặc truy vấn QueryDR đã xác thực mới cập nhật thanh toán; ngoại lệ thử nghiệm có bật riêng được mô tả ở mục xác nhận Return dự phòng cho sandbox. Kiểm tra merchant, mã tham chiếu, số tiền, trạng thái thành công `00/00` và mã giao dịch. Khi không bật chế độ sandbox dự phòng, Return URL của trình duyệt chỉ hiển thị kết quả, không ghi doanh thu.
- IPN/truy vấn thành công: tạo duy nhất một phiếu và dòng doanh thu cho order, tiêu thụ voucher và giải phóng bàn. Màn hình quầy tự kiểm tra trạng thái và chuyển tới phiếu.
- Trang quay về từ VNPay cũng tự chuyển sang phiếu thanh toán tương ứng khi database xác nhận đã thanh toán; cả trường hợp xác nhận đã có trước khi quay về và xác nhận đến sau qua polling. `PAYMENT_WORKSPACE_URL` đặt địa chỉ giao diện quầy (ví dụ `http://localhost:3000` khi chạy demo tại máy); để trống để dùng cùng origin với trang kết quả. Phiếu vẫn yêu cầu đăng nhập nhân viên tiếp nhận đúng chi nhánh. Nếu dùng một máy khác để quét QR, cần địa chỉ giao diện có thể truy cập từ máy đó.
- VNPay xác nhận thất bại/hủy: không ghi doanh thu, hóa đơn vẫn chưa thanh toán, trả lượt giữ voucher; cho tạo giao dịch mới hoặc chọn tiền mặt.
- Mất mạng, hết thời gian chờ ở máy nhà hàng hoặc chưa rõ kết quả: giữ giao dịch, chưa ghi doanh thu. Bấm **Kiểm tra kết quả từ VNPay** để gọi [QueryDR chính thức](https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr%26refund.html). Hết 15 phút trên cổng không tự coi là thất bại và không cho thu tiền lần hai khi chưa rõ kết quả.
- Không bấm truy vấn liên tục: VNPay có thể trả mã `94` khi truy vấn lặp trong giới hạn 5 phút. Khi đó chờ ít nhất 5 phút trước khi thử lại, giữ nguyên giao dịch và không thanh toán lần nữa. Lỗi API không có chữ ký không được dùng để cập nhật trạng thái tài chính.
- Ứng dụng có tiến trình đối soát tự động mỗi 10 giây. Return URL đã xác thực chỉ đánh dấu cần kiểm tra, không tự ghi nhận tiền; tiến trình nền gọi QueryDR và xác thực phản hồi trước khi cập nhật. Nếu khách đóng trang, giao dịch chờ quá 2 phút cũng được đưa vào kiểm tra. Việc thanh toán chưa hoàn tất hoặc đang bị giới hạn truy vấn có thể cần chờ thêm.
- Nút kiểm tra thủ công và tiến trình nền dùng chung thời điểm truy vấn tiếp theo lưu trong MySQL: mỗi giao dịch cách nhau ít nhất 310 giây, kể cả sau restart hoặc khi chạy nhiều app. Thất bại kết nối/chưa rõ kết quả giữ hóa đơn chưa thanh toán và tự thử lại ở lượt sau. Chỉ kiểm tra giao dịch thuộc merchant đang cấu hình; giao dịch ở trạng thái cần đối soát bất thường vẫn phải được kiểm tra riêng.
- Kết quả bất thường, nghi ngờ gian lận, thành công đến muộn sau giao dịch đã kết thúc: chuyển **Cần đối soát**, có danh sách tại lịch sử. Cần kiểm tra với quản lý/VNPay trước khi thu thêm hoặc hoàn tiền; chưa có thao tác tự hoàn tiền hay cưỡng chế xác nhận trên giao diện.

Lịch sử chỉ liệt kê tối đa 100 phiếu gần nhất trong chi nhánh. Doanh thu tại quầy tính từ sổ doanh thu sau giảm giá theo ngày Việt Nam, tách tiền mặt/VNPay. Phiếu và doanh thu được bảo vệ khỏi UPDATE/DELETE ở database.

## Kiểm thử

```sh
npm test
npm run test:ui
npm run test:payments:ui
docker compose cp scripts/check-payment-mysql.mjs app:/tmp/check-payment-mysql.mjs
docker compose exec -T app node /tmp/check-payment-mysql.mjs
```

`test:ui` đăng nhập thật các vai trò và đọc trang, không thu tiền. `test:payments:ui` dùng view thật với dữ liệu trong bộ nhớ để kiểm tra voucher, tiền nhận/thừa, xác nhận tiền mặt, phiếu, QR và mobile, không gọi VNPay hay ghi nghiệp vụ.

Kiểm thử MySQL chạy fixture trong transaction ngoài và rollback toàn bộ; bao phủ tiền mặt, voucher, khóa order, callback ký hợp lệ/sai chữ ký/sai số tiền, callback lặp, thành công đến muộn, thất bại/không rõ kết quả, Return URL không ghi tiền, lịch đối soát/cooldown và tính bất biến sổ doanh thu. Callback test được ký cục bộ bằng bí mật test, **không thay thế giao dịch đầu-cuối với VNPay**. Đã xác minh truy vấn QueryDR thực tế với merchant sandbox và tiến trình nền cập nhật giao dịch thành công; luồng IPN chủ động từ VNPay vẫn cần kiểm tra sau khi VNPay cấu hình địa chỉ nhận kết quả. Kiểm thử savepoint không mô phỏng nhiều kết nối MySQL chạy đồng thời.

### Chẩn đoán lỗi đối soát

API QueryDR trả mã 99 (Unexpected error) không phải xác nhận thanh toán. Các màn hình hiển thị mã lỗi đã lưu và tiếp tục chờ IPN hoặc truy vấn đã xác thực; không thu tiền lần hai. Nếu dùng Cloudflare Quick Tunnel, khi hostname thay đổi phải đăng ký lại URL /payments/vnpay/ipn với VNPay. Return URL tự đổi theo cấu hình không đồng nghĩa IPN tại VNPay cũng tự đổi. Chỉ gửi merchant code, mã tham chiếu, mã giao dịch, thời gian và mã lỗi cho hỗ trợ; không gửi HashSecret.

### Xác nhận Return dự phòng cho sandbox

VNP_SANDBOX_RETURN_FALLBACK=false mặc định. Chỉ bật true cho mô phỏng bằng endpoint sandbox cố định khi IPN chưa đến và QueryDR lỗi. Khác với luồng IPN được khuyến nghị cho thanh toán thật, chế độ này nhận callback Return thành công đã ký HMAC, kiểm tra merchant, số tiền, tham chiếu, trạng thái 00/00, PayDate và mã giao dịch; dùng cùng transaction khóa đơn, chống trùng và ghi doanh thu. Ghi audit source RETURN_SANDBOX riêng, không giả làm IPN. Callback sai chữ ký/số tiền/merchant, thất bại hoặc khi chế độ tắt không xác nhận đơn. Không phát hành chế độ này cho cổng thanh toán thật. Trình duyệt phải quay về để thực hiện đường dự phòng; worker QueryDR và IPN vẫn hoạt động độc lập. Có thể mở lại URL Return cũ hợp lệ để khôi phục giao dịch sandbox đang chờ; replay không ghi thêm doanh thu.

Sau khi xác nhận thành công, trang Return hiển thị thông báo thành công và đếm ngược 5 giây trước khi chuyển tới phiếu thanh toán. Thời gian chờ này chỉ áp dụng điều hướng giao diện, không trì hoãn việc ghi nhận thanh toán.

### Thử sandbox trên chính máy chạy Docker

Có thể đặt VNP_RETURN_URL=http://localhost:3001/payments/vnpay/return, PAYMENT_WORKSPACE_URL=http://localhost:3001 và bật VNP_SANDBOX_RETURN_FALLBACK=true để trình duyệt thử nghiệm quay về ứng dụng trên máy này. Return URL là điều hướng trình duyệt, không phải IPN server-to-server. Khi thử bằng điện thoại/máy khác, localhost sẽ trỏ về thiết bị đó: cần dùng địa chỉ công khai đang hoạt động. IPN vẫn cần URL HTTPS công khai được đăng ký với VNPay. Nếu giao dịch đã thanh toán nhưng tab quay về hostname tunnel đã chết, thay phần origin bằng http://localhost:3001 và giữ nguyên đường dẫn/query đã ký để xác thực lại; không tạo giao dịch thanh toán thứ hai.
