// ============================================================================
// FILE: public/js/inventory-transfer-form.js
// VAI TRÒ: JavaScript chạy TRÊN TRÌNH DUYỆT (không chạy trên server) cho form tạo / cập nhật yêu cầu.
//   Ứng với vòng lặp "chọn nguyên liệu → nhập số lượng → thêm dòng" và "bỏ dòng" trong sequence UC20/UC22.
// AI DÙNG: view src/view/inventory/transfers/form.ejs nạp file này bằng <script src="/js/inventory-transfer-form.js">.
// Các phần tử HTML mà script tìm theo id/class: #item-rows (vùng chứa các dòng), #row-template (mẫu một dòng),
//   #add-row (nút "Thêm nguyên liệu"), .remove-row (nút bỏ dòng), .qty-input (ô số lượng), #transfer-form (form).
// ============================================================================
// Form yêu cầu điều phối: thêm/bỏ dòng nguyên liệu, báo trùng ngay khi chọn (UC20 8.2, UC22 8.2).
// Máy chủ vẫn kiểm tra lại mọi quy tắc; script chỉ giúp thao tác nhanh hơn.
// (function () { ... })(); là hàm chạy ngay (IIFE): mọi biến bên trong là biến riêng, không lẫn với script khác.
(function () {
  // Vùng chứa các dòng nguyên liệu (mỗi dòng con là một .item-row).
  const rows = document.getElementById('item-rows');
  // Thẻ <template> chứa HTML mẫu của một dòng, trong đó chỉ số dòng ghi là __i__.
  const template = document.getElementById('row-template');
  // Nút "Thêm nguyên liệu".
  const addButton = document.getElementById('add-row');
  // Trang không có form này (thiếu phần tử) → dừng, không làm gì.
  if (!rows || !template || !addButton) return;
  // Chỉ số cho dòng thêm mới tiếp theo (bắt đầu bằng số dòng đang có).
  let next = rows.children.length;

  // Đánh số lại tên ô của mọi dòng theo thứ tự 0, 1, 2... sau khi thêm/bỏ dòng,
  // để server nhận items[0], items[1]... liên tục. Đồng thời cập nhật nhãn cho trình đọc màn hình (aria-label).
  function renumber() {
    // [...rows.children]: đổi danh sách phần tử con thành mảng để dùng forEach.
    [...rows.children].forEach((row, index) => {
      // Mọi ô có thuộc tính name trong dòng: thay "items[bất kỳ]" bằng "items[index]".
      row.querySelectorAll('[name]').forEach((el) => {
        el.name = el.name.replace(/items\[[^\]]+\]/, `items[${index}]`);
      });
      // Số thứ tự hiển thị cho người dùng (bắt đầu từ 1).
      const n = index + 1;
      // ?. (optional chaining): không tìm thấy phần tử thì bỏ qua, không báo lỗi.
      row.querySelector('select')?.setAttribute('aria-label', `Nguyên liệu dòng ${n}`);
      row.querySelector('input[name$="[quantity]"]')?.setAttribute('aria-label', `Số lượng dòng ${n}`);
      row.querySelector('.remove-row')?.setAttribute('aria-label', `Bỏ dòng ${n}`);
    });
  }

  // Báo ngay khi hai dòng chọn cùng một nguyên liệu (server cũng kiểm tra lại — UC20 12.3).
  function checkDuplicates() {
    // seen: các nguyên liệu đã gặp ở các dòng phía trên.
    const seen = new Map();
    [...rows.children].forEach((row) => {
      // Ô chọn nguyên liệu của dòng.
      const select = row.querySelector('select');
      // Dòng chữ báo trùng đang hiện (nếu có).
      let hint = row.querySelector('.dup-hint');
      // Trùng khi dòng có chọn nguyên liệu và nguyên liệu đó đã gặp ở dòng trước.
      const duplicate = select.value && seen.has(select.value);
      if (duplicate && !hint) {
        // Trùng mà chưa có dòng báo → tạo thẻ <small> báo lỗi, gắn vào cuối dòng.
        hint = document.createElement('small');
        hint.className = 'field-error row-error dup-hint';
        hint.textContent = 'Nguyên liệu đã có trong danh sách, hãy sửa số lượng ở dòng đó';
        row.appendChild(hint);
      // Hết trùng mà vẫn còn dòng báo → xóa dòng báo.
      } else if (!duplicate && hint) hint.remove();
      // Ghi nhận nguyên liệu của dòng này.
      if (select.value) seen.set(select.value, true);
    });
  }

  // Bấm "Thêm nguyên liệu" → chèn một dòng mới từ mẫu (UC20 bước 8 "Thêm dòng nguyên liệu").
  addButton.addEventListener('click', () => {
    // Lấy HTML mẫu, thay mọi "__i__" bằng chỉ số mới; next++ tăng chỉ số cho lần sau.
    const html = template.innerHTML.replace(/__i__/g, String(next++));
    // Chèn vào cuối vùng chứa.
    rows.insertAdjacentHTML('beforeend', html);
    renumber();
    // Đưa con trỏ vào ô chọn nguyên liệu của dòng vừa thêm.
    rows.lastElementChild.querySelector('select').focus();
  });

  // Bấm nút "Bỏ dòng" (Alternative 9.1 của UC20, 8.1 của UC22).
  // Gắn MỘT sự kiện cho cả vùng chứa (event delegation) thay vì cho từng nút → dòng thêm sau vẫn hoạt động.
  rows.addEventListener('click', (event) => {
    // closest: tìm phần tử .remove-row gần nhất tính từ chỗ bấm đi lên. Không bấm vào nút bỏ → bỏ qua.
    const button = event.target.closest('.remove-row');
    if (!button) return;
    if (rows.children.length === 1) {
      // Chỉ còn một dòng → không xóa dòng, chỉ làm trống các ô (form luôn có ít nhất một dòng).
      rows.firstElementChild.querySelectorAll('select, input').forEach((el) => (el.value = ''));
    } else {
      // Xóa cả dòng chứa nút vừa bấm.
      button.closest('.item-row').remove();
    }
    renumber();
    checkDuplicates();
  });

  // Đổi lựa chọn nguyên liệu → kiểm tra trùng lại.
  rows.addEventListener('change', (event) => {
    if (event.target.matches('select')) checkDuplicates();
  });

  // Số lượng chỉ nhận chữ số và một dấu thập phân (tối đa 2 chữ số lẻ); bằng 0 báo không hợp lệ ngay (BR077).
  const QUANTITY_MESSAGE = 'Số lượng nguyên liệu không hợp lệ';
  // Lọc chuỗi người gõ: chỉ giữ chữ số và MỘT dấu chấm, sau dấu chấm tối đa 2 chữ số.
  function cleanQuantity(text) {
    // Bỏ mọi ký tự không phải chữ số hoặc dấu chấm.
    const digits = text.replace(/[^\d.]/g, '');
    // Vị trí dấu chấm đầu tiên (-1 nếu không có).
    const sep = digits.search(/[.]/);
    if (sep < 0) return digits;
    // Giữ phần trước + dấu chấm đầu; phần sau bỏ các dấu chấm thừa và chỉ lấy 2 chữ số.
    return digits.slice(0, sep + 1) + digits.slice(sep + 1).replace(/[.]/g, '').slice(0, 2);
  }
  // Kiểm tra một ô số lượng, hiện/ẩn dòng báo lỗi dưới dòng nguyên liệu.
  function checkQuantity(input) {
    // Dòng chứa ô số lượng.
    const row = input.closest('.item-row');
    // Dùng lại thông báo máy chủ đã hiện cho dòng này (nếu có) để không lặp hai lần.
    let hint = [...row.querySelectorAll('.row-error')].find((el) => el.textContent.trim() === QUANTITY_MESSAGE);
    const value = input.value;
    // Sai khi có nhập nhưng không đúng dạng số (tối đa 2 chữ số thập phân) hoặc <= 0.
    const bad = value !== '' && (!/^\d+([.]\d{1,2})?$/.test(value) || Number(value) <= 0);
    // setCustomValidity: đánh dấu ô không hợp lệ cho trình duyệt (chuỗi rỗng = hợp lệ).
    input.setCustomValidity(bad ? QUANTITY_MESSAGE : '');
    if (bad && !hint) {
      // Sai mà chưa có dòng báo → tạo dòng báo.
      hint = document.createElement('small');
      hint.className = 'field-error row-error qty-hint';
      hint.textContent = QUANTITY_MESSAGE;
      row.appendChild(hint);
    // Đúng mà còn dòng báo → xóa.
    } else if (!bad && hint) hint.remove();
    // Dòng còn bất kỳ lỗi nào → thêm class 'invalid' (viền đỏ); không còn → bỏ class.
    row.classList.toggle('invalid', Boolean(row.querySelector('.row-error')));
  }
  // Mỗi lần gõ vào ô số lượng: lọc ký tự sai rồi kiểm tra (UC20 bước 7 "Nhập số lượng").
  rows.addEventListener('input', (event) => {
    const input = event.target;
    if (!input.matches('.qty-input')) return;
    const cleaned = cleanQuantity(input.value);
    // Chỉ gán lại khi có thay đổi (tránh con trỏ nhảy về cuối không cần thiết).
    if (cleaned !== input.value) input.value = cleaned;
    checkQuantity(input);
  });
  // Khi trang vừa mở (form cập nhật hoặc form hiện lại sau lỗi): kiểm tra các ô đã có giá trị.
  rows.querySelectorAll('.qty-input').forEach((input) => input.value && checkQuantity(input));

  // Trước khi gửi form: còn ô số lượng sai → chặn gửi và đưa con trỏ tới ô đó.
  document.getElementById('transfer-form')?.addEventListener('submit', (event) => {
    // find: lấy ô đầu tiên có giá trị nhưng không hợp lệ.
    const bad = [...rows.querySelectorAll('.qty-input')].find((input) => input.value && !input.checkValidity());
    if (bad) {
      // preventDefault: hủy việc gửi form.
      event.preventDefault();
      bad.focus();
    }
  });
})();
