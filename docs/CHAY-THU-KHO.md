# Quy trình chạy thử phần Kho (UC20–UC25)

Mục tiêu: tự tay bấm qua mọi nhánh quan trọng của đặc tả. Mỗi bước ghi **Kết quả mong đợi**; nếu thấy khác → ghi lại số bước + ảnh chụp.

Đánh dấu `[x]` vào ô khi đã kiểm xong.

---

## 0. Chuẩn bị (5 phút)

- [ ] `docker compose ps` → `db` và `app` đang chạy (`app` báo *unhealthy* là lỗi healthcheck cổng 3000/3070 có sẵn, bỏ qua).
- [ ] Mở **2 trình duyệt riêng** (ví dụ Chrome thường + Chrome ẩn danh, hoặc Chrome + Edge) để đăng nhập 2 tài khoản cùng lúc.
- [ ] Mở phpMyAdmin `http://localhost:8080` (chọn database `restaurant_mvc`) — chỉ dùng ở phần 8.

| Tài khoản | Vai trò | Chi nhánh / kho |
|---|---|---|
| `owner@example.com` | Chủ chuỗi | Toàn chuỗi |
| `manager1@example.com` | Quản lý | Quận 1 — K-Q1 (chi nhánh **xin hàng**) |
| `manager2@example.com` | Quản lý | Thủ Đức — K-TD (chi nhánh **cấp hàng**) |
| `manager3@example.com` | Quản lý | Bình Thạnh — K-BT |

Mật khẩu chung: `DemoPassword123!` — App: `http://localhost:3070`

**Tồn kho lúc soạn tài liệu (29/11)** — trước khi bắt đầu, vào menu *Tồn kho* của từng quản lý để chép lại số thực tế, vì có thể đã khác:

| Nguyên liệu (tối thiểu) | K-Q1 | K-TD | K-BT |
|---|---|---|---|
| Thịt bò thăn (5 kg) | 13 | 50 | 4 |
| Rau xà lách (5 kg) | 26 | 20 | 8 |

> Nếu số của bạn khác, cứ giữ nguyên ý tưởng từng ca và tự tính lại: **còn lại = tồn − đang giữ chỗ − cần**, đáp ứng khi **còn lại ≥ tối thiểu**.

---

## 1. Luồng chính trọn vẹn: UC20 → UC25 → UC23 → UC24

**1.1 — UC20 Tạo yêu cầu** (manager1)
- [ ] *Điều phối* → *Tạo yêu cầu*: Thịt bò **10**, Rau **5**, lý do `Thiếu bò cho cuối tuần` → Gửi.
- Mong đợi: thông báo **"Đề xuất điều phối đã được ghi nhận (mã…)"**, trạng thái **Chờ duyệt**. Ghi lại mã: `YC-A = ……`

**1.2 — UC25 Duyệt** (owner)
- [ ] Mở YC-A. Danh sách chi nhánh cung cấp:
  - Thủ Đức **Đáp ứng** — bò: khả dụng 50, cần 10, còn lại 40 / tối thiểu 5.
  - Bình Thạnh **Không đáp ứng** (bò chỉ 4).
  - **Không có** Quận 1 (không được tự cấp cho mình).
- [ ] Chọn Thủ Đức → Duyệt.
- Mong đợi: **"Đã duyệt yêu cầu điều phối, tạo phiếu xuất PX…"**, trạng thái **Đã duyệt**.
- [ ] Mở *Tồn kho* Thủ Đức: số tồn **chưa đổi** (duyệt chỉ *giữ chỗ*, chưa trừ kho).

**1.3 — UC23 Xuất kho** (manager2)
- [ ] *Phiếu xuất* → mở phiếu của YC-A → Xác nhận xuất kho.
- Mong đợi: **"Đã xuất kho nguyên liệu thành công"**; K-TD bò **40**, rau **15**; yêu cầu → **Đã xuất kho**.

**1.4 — UC24 Nhập kho** (manager1)
- [ ] *Phiếu nhập* → mở phiếu (đã tự sinh khi xuất). Thấy **Kho nhận: Kho chính Quận 1**, không có ô chọn kho.
- [ ] Xác nhận nhập kho → **"Đã nhập kho nguyên liệu thành công"**; K-Q1 bò **23**, rau **31**; yêu cầu → **Đã nhập kho**.
- [ ] Mở chi tiết YC-A: phần lịch sử có đủ các bước tạo → duyệt → xuất → nhập (bảng `audit_logs`).

---

## 2. UC20 — Kiểm tra dữ liệu nhập (manager1)

Mỗi ca bấm Gửi, yêu cầu **không được tạo**. (Một số ca trình duyệt chặn trước khi gửi — vẫn tính là đạt.)

| # | Nhập | Mong đợi |
|---|---|---|
| - [ ] 2.1 | Lý do `abc` | "Lý do dài từ 5 đến 500 ký tự" |
| - [ ] 2.2 | Có số lượng nhưng không chọn nguyên liệu | "Chọn nguyên liệu" |
| - [ ] 2.3 | Hai dòng cùng Thịt bò | "Nguyên liệu đã có trong danh sách, hãy sửa số lượng ở dòng đó" |
| - [ ] 2.4 | Số lượng `0`, `-2`, `abc`, `1.234` (3 số lẻ) | "Số lượng nguyên liệu không hợp lệ" |
| - [ ] 2.5 | Để trống mọi dòng | "Chưa có nguyên liệu nào trong danh sách" |
| - [ ] 2.6 | Số lượng `1,5` (dấu phẩy) | "Số lượng nguyên liệu không hợp lệ" — chỉ nhận dấu chấm, ví dụ `1.5` |

---

## 3. UC22 — Cập nhật yêu cầu

- [ ] 3.1 manager1 tạo **YC-B**: bò 2, lý do `Kiểm tra cập nhật`.
- [ ] 3.2 Sửa bò thành 3 → "Cập nhật yêu cầu điều phối thành công".
- [ ] 3.3 Sửa, xóa hết dòng nguyên liệu → "Yêu cầu phải có ít nhất một nguyên liệu. Nếu không cần nữa, hãy xóa yêu cầu".
- [ ] 3.4 manager3 dán URL chi tiết YC-B → "Yêu cầu này không thuộc chi nhánh của bạn".
- [ ] 3.5 YC-A (đã nhập kho): không còn nút Sửa/Xóa.

## 4. UC21 — Xóa yêu cầu

- [ ] 4.1 manager1 xóa YC-B → "Đã xóa yêu cầu điều phối …", biến khỏi danh sách.

## 5. UC25 — Từ chối (nhánh 7.1)

- [ ] 5.1 manager1 tạo **YC-C**: rau 1, lý do `Kiểm tra từ chối`.
- [ ] 5.2 owner từ chối với lý do `ab` → "Lý do dài từ 5 đến 500 ký tự", vẫn Chờ duyệt.
- [ ] 5.3 owner từ chối với lý do `Kho Quận 1 còn đủ rau` → "Đã từ chối yêu cầu điều phối", trạng thái **Từ chối**.
- [ ] 5.4 manager1 mở YC-C: thấy lý do từ chối, không có nút Sửa/Xóa.

---

## 6. Tồn tối thiểu và giữ chỗ (câu thầy hay hỏi nhất)

Sau phần 1, K-TD bò = **40**, tối thiểu 5 → được cấp tối đa **35**.

- [ ] 6.1 manager1 tạo **YC-D** bò **35** và **YC-E** bò **36**.
- [ ] 6.2 owner mở YC-E: Thủ Đức **Không đáp ứng** (còn lại 4 / tối thiểu 5).
- [ ] 6.3 owner mở YC-D: Thủ Đức **Đáp ứng** (còn lại 5 / tối thiểu 5 — đúng biên, bằng vẫn được). Duyệt YC-D cho Thủ Đức.
- [ ] 6.4 **Giữ chỗ:** manager1 tạo **YC-F** bò **1**. owner mở YC-F: Thủ Đức **Không đáp ứng** dù tồn thật vẫn 40, vì 35 đã giữ chỗ cho YC-D → khả dụng 5, còn lại 4 < 5.
- [ ] 6.5 owner từ chối YC-E và YC-F (lý do `Kiểm tra tồn tối thiểu`).
- [ ] 6.6 manager2 xuất YC-D, manager1 nhập YC-D → K-TD bò còn 5, K-Q1 tăng 35.

> Giải thích cho thầy: tồn khả dụng = tồn thực − số đã duyệt nhưng chưa xuất. Không trừ phần giữ chỗ thì hai yêu cầu có thể cùng được duyệt trên một lượng hàng.

---

## 7. Thao tác đồng thời (2 trình duyệt hoặc 2 tab)

- [ ] 7.1 **version** — manager1 tạo **YC-G** bò 1. owner mở YC-G (để yên). manager1 sửa YC-G thành bò 2. owner bấm Duyệt ở trang cũ → "Dữ liệu đã được người khác cập nhật, vui lòng tải lại".
- [ ] 7.2 **Sửa khi đã duyệt** — manager1 mở form sửa YC-G (để yên). owner tải lại, duyệt YC-G cho **Bình Thạnh nếu đáp ứng, không thì Thủ Đức**. manager1 bấm Lưu → "Không thể thực hiện khi yêu cầu đang ở trạng thái “Đã duyệt”".
- [ ] 7.3 **Bấm xuất 2 lần (UC23 9.2)** — quản lý kho cấp mở phiếu xuất YC-G ở **2 tab**, xác nhận tab 1 rồi tab 2 → tab 2: "Phiếu xuất đã được xác nhận trước đó"; kho chỉ bị trừ **1 lần**.
- [ ] 7.4 **Bấm nhập 2 lần (UC24 9.1)** — tương tự với phiếu nhập → "Phiếu nhập đã được xác nhận trước đó"; kho chỉ cộng 1 lần.

---

## 8. Chi nhánh ngừng hoạt động (cần phpMyAdmin)

⚠️ Bảng `branches` là của phần quản lý chi nhánh — chỉ đổi tạm để thử, **làm xong phải trả về ACTIVE**. Đăng nhập tài khoản trước rồi mới đổi trạng thái.

ID: Quận 1 `11111111-1111-4111-8111-111111111111`, Thủ Đức `22222222-2222-4222-8222-222222222222`.

- [ ] 8.1 **UC20 12.8** — chạy `UPDATE branches SET status='INACTIVE' WHERE id='11111111-1111-4111-8111-111111111111';` → manager1 tạo yêu cầu → "Chi nhánh của bạn đang ngừng hoạt động, không thể tạo yêu cầu điều phối". Trả lại `ACTIVE`.
- [ ] 8.2 **UC25 bước 5** — manager1 tạo **YC-H** bò 1. Cho Thủ Đức `INACTIVE` → owner mở YC-H: **không thấy** Thủ Đức trong danh sách. Trả Thủ Đức `ACTIVE`, duyệt YC-H cho Thủ Đức.
- [ ] 8.3 **UC23 9.3** — cho Thủ Đức `INACTIVE` → manager2 xác nhận xuất YC-H → "Chi nhánh cung cấp đang ngừng hoạt động, chưa thể xuất kho". Trả `ACTIVE`, xuất lại → thành công.
- [ ] 8.4 **UC24 9.2** — cho Quận 1 `INACTIVE` → manager1 xác nhận nhập YC-H → "Chi nhánh đang ngừng hoạt động, chưa thể nhập kho". Trả `ACTIVE`, nhập lại → thành công.
- [ ] 8.5 Kiểm tra cuối: `SELECT name, status FROM branches;` → cả 3 đều **ACTIVE**.

---

## 9. Phân quyền

- [ ] 9.1 owner: không có nút *Tạo yêu cầu*; không xác nhận được phiếu xuất/nhập.
- [ ] 9.2 manager1 mở `/transfers/<id>/approve` → bị chặn (chỉ chủ chuỗi).
- [ ] 9.3 manager3 dán URL một phiếu xuất của Thủ Đức → "Phiếu xuất không thuộc chi nhánh của bạn".
- [ ] 9.4 manager1 dán URL phiếu xuất của YC-A → không xác nhận được (chỉ quản lý chi nhánh cấp hàng).

---

## Ghi lỗi gặp phải

| Bước | Thấy gì | Mong đợi |
|---|---|---|
| | | |
