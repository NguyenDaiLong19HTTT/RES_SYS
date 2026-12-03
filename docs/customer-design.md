# Giao diện khách hàng

Trang chủ công khai: /. Trang đặt bàn: /dat-ban. Thương hiệu Bếp Việt; thanh điều hướng và footer dùng chung trong src/view/customer. Trang chủ đọc các món ACTIVE và chi nhánh ACTIVE từ database chung; không dùng dữ liệu thực đơn sao chép từ website tham khảo. Trang đặt bàn giữ nguyên các handler, API, idempotency và kiểm tra hợp lệ, chỉ thay bố cục/CSS. CSS riêng chỉ tải ở trang khách, không áp dụng giao diện nhân viên.

Tham khảo bố cục: https://haidilaohotpot.vn/vi và https://haidilaohotpot.vn/vi/dat-ban theo yêu cầu. Ảnh banner bàn ăn: https://haidilaohotpot.vn/images/background/bg-hero.webp. Ảnh không gian đặt bàn: https://images.unsplash.com/photo-1517248135467-4c7edcad34c4. Các ảnh được lưu cục bộ trong public/images/customer để không phụ thuộc hotlink khi mở trang. Đây là tài sản tham khảo cho bản thử nghiệm; cần dùng ảnh nhà hàng của dự án khi phát hành. Không sử dụng logo hoặc nhận diện chữ Haidilao.

Nếu sửa component đặt bàn, chạy npm.cmd run build:reservation trước khi build Docker; public/reservation/reservation.js và reservation.css là bản đã bundle dùng khi chạy container.
