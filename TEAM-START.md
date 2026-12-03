# Chạy bản code kèm đúng dữ liệu test đã bàn giao

Gói này có bản chụp database tại `database/snapshots/team-demo.sql`. Đây là dữ liệu đã thao tác, gồm tài khoản/nhân viên, kho, đặt bàn, order, voucher, phiếu thanh toán và doanh thu. Thời điểm chụp và số bản ghi từng bảng nằm trong `team-demo.manifest.json`.

## Chạy trên máy của thành viên khác

1. Cài và mở Docker Desktop.
2. Giải nén ZIP, mở terminal trong thư mục `Res_sys_MVC` có `compose.yaml`.
3. Chạy:

```sh
docker compose -p res_team_demo up --build -d
```

4. Mở `http://localhost:3000`.

Không cần copy container hay volume từ máy người gửi, không cần cài Node/MySQL trên máy. Lần khởi tạo database trống, ứng dụng tự phục hồi snapshot và kiểm tra checksum/số bản ghi; những lần sau giữ dữ liệu team đã thao tác.

Nếu máy đã từng chạy project `res_team_demo`, dùng một tên project mới như `res_team_demo_v2` để có volume trống. Ứng dụng **không ghi đè database đã có**. Nếu cổng 3000 bị chiếm, copy `.env.example` thành `.env`, đổi `PORT=3001`, chạy lại và mở `http://localhost:3001`. Đổi tên project không giải phóng cổng đang bị ứng dụng khác dùng.

## Đăng nhập

| Actor | Email demo |
| --- | --- |
| Chủ chuỗi | `owner@example.com` |
| Quản lý Quận 1 / Thủ Đức / Bình Thạnh | `manager1@example.com` / `manager2@example.com` / `manager3@example.com` |
| Phục vụ Quận 1 | `employee1@example.com` |
| Tiếp nhận Quận 1 / Thủ Đức / Bình Thạnh | `employee7@example.com` / `employee27@example.com` / `employee47@example.com` |

Mật khẩu demo ban đầu: `DemoPassword123!`. Snapshot giữ mật khẩu/trạng thái tài khoản đã thay đổi ở máy nguồn, nếu có; `SEED_PASSWORD` không đặt lại mật khẩu của dữ liệu đã nhập. Các phiên đăng nhập cũ không được chuyển sang máy của team, cần đăng nhập lại.

## Những phần giữ nguyên và phần cần cấu hình riêng

- Giữ các bản ghi và ngày giờ đúng thời điểm chụp, không tự dời lịch đặt bàn/ca làm sang ngày mới. Nếu mở bản chụp sau nhiều ngày, một số đơn có thể đã quá giờ xử lý theo đúng quy tắc nghiệp vụ.
- Gói không chứa `.env` hoặc khóa VNPay của người gửi. Lịch sử thanh toán VNPay đã ghi nhận vẫn có trong snapshot; muốn tạo giao dịch VNPay mới phải điền merchant/secret và URL IPN/Return của môi trường team theo `docs/payments.md`. Tiền mặt dùng được ngay.
- Giao dịch VNPay đang chờ kết quả trong bản chụp vẫn giữ trạng thái chờ. Không bật đối soát bằng merchant khác hoặc tự đánh dấu đã trả tiền.
- Không chia sẻ URL tunnel cũ như một URL hoạt động cố định. Tunnel/IPN của máy team phải cấu hình riêng.

## Cập nhật gói gửi team ở máy nguồn

```sh
npm run data:export
npm run team:package
```

Gửi file `.local/handoff/Res_sys_MVC-team.zip`. Export chỉ đọc database đang chạy; package lấy code hiện tại và snapshot vừa xuất, bỏ `.env`, `node_modules`, `.local`, `.git` và các bản lưu nguồn cũ. Dữ liệu test mới phát sinh sau lần export không tự đồng bộ qua các máy.

Muốn chạy dữ liệu seed gốc thay vì snapshot: đặt `BOOTSTRAP_SNAPSHOT_FILE=none` trong `.env` và khởi tạo bằng tên project/volume mới. Không xóa volume đang chứa dữ liệu cần giữ.
