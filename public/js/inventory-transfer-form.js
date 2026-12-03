// Form yêu cầu điều phối: thêm/bỏ dòng nguyên liệu, báo trùng ngay khi chọn (UC20 8.2, UC22 8.2).
// Máy chủ vẫn kiểm tra lại mọi quy tắc; script chỉ giúp thao tác nhanh hơn.
(function () {
  const rows = document.getElementById('item-rows');
  const template = document.getElementById('row-template');
  const addButton = document.getElementById('add-row');
  if (!rows || !template || !addButton) return;
  let next = rows.children.length;

  function renumber() {
    [...rows.children].forEach((row, index) => {
      row.querySelectorAll('[name]').forEach((el) => {
        el.name = el.name.replace(/items\[[^\]]+\]/, `items[${index}]`);
      });
      const n = index + 1;
      row.querySelector('select')?.setAttribute('aria-label', `Nguyên liệu dòng ${n}`);
      row.querySelector('input[name$="[quantity]"]')?.setAttribute('aria-label', `Số lượng dòng ${n}`);
      row.querySelector('.remove-row')?.setAttribute('aria-label', `Bỏ dòng ${n}`);
    });
  }

  function checkDuplicates() {
    const seen = new Map();
    [...rows.children].forEach((row) => {
      const select = row.querySelector('select');
      let hint = row.querySelector('.dup-hint');
      const duplicate = select.value && seen.has(select.value);
      if (duplicate && !hint) {
        hint = document.createElement('small');
        hint.className = 'field-error row-error dup-hint';
        hint.textContent = 'Nguyên liệu đã có trong danh sách, hãy sửa số lượng ở dòng đó';
        row.appendChild(hint);
      } else if (!duplicate && hint) hint.remove();
      if (select.value) seen.set(select.value, true);
    });
  }

  addButton.addEventListener('click', () => {
    const html = template.innerHTML.replace(/__i__/g, String(next++));
    rows.insertAdjacentHTML('beforeend', html);
    renumber();
    rows.lastElementChild.querySelector('select').focus();
  });

  rows.addEventListener('click', (event) => {
    const button = event.target.closest('.remove-row');
    if (!button) return;
    if (rows.children.length === 1) {
      rows.firstElementChild.querySelectorAll('select, input').forEach((el) => (el.value = ''));
    } else {
      button.closest('.item-row').remove();
    }
    renumber();
    checkDuplicates();
  });

  rows.addEventListener('change', (event) => {
    if (event.target.matches('select')) checkDuplicates();
  });

  // Số lượng chỉ nhận chữ số và một dấu thập phân (tối đa 2 chữ số lẻ); bằng 0 báo không hợp lệ ngay (BR077).
  const QUANTITY_MESSAGE = 'Số lượng nguyên liệu không hợp lệ';
  function cleanQuantity(text) {
    const digits = text.replace(/[^\d.]/g, '');
    const sep = digits.search(/[.]/);
    if (sep < 0) return digits;
    return digits.slice(0, sep + 1) + digits.slice(sep + 1).replace(/[.]/g, '').slice(0, 2);
  }
  function checkQuantity(input) {
    const row = input.closest('.item-row');
    // Dùng lại thông báo máy chủ đã hiện cho dòng này (nếu có) để không lặp hai lần.
    let hint = [...row.querySelectorAll('.row-error')].find((el) => el.textContent.trim() === QUANTITY_MESSAGE);
    const value = input.value;
    const bad = value !== '' && (!/^\d+([.]\d{1,2})?$/.test(value) || Number(value) <= 0);
    input.setCustomValidity(bad ? QUANTITY_MESSAGE : '');
    if (bad && !hint) {
      hint = document.createElement('small');
      hint.className = 'field-error row-error qty-hint';
      hint.textContent = QUANTITY_MESSAGE;
      row.appendChild(hint);
    } else if (!bad && hint) hint.remove();
    row.classList.toggle('invalid', Boolean(row.querySelector('.row-error')));
  }
  rows.addEventListener('input', (event) => {
    const input = event.target;
    if (!input.matches('.qty-input')) return;
    const cleaned = cleanQuantity(input.value);
    if (cleaned !== input.value) input.value = cleaned;
    checkQuantity(input);
  });
  rows.querySelectorAll('.qty-input').forEach((input) => input.value && checkQuantity(input));

  document.getElementById('transfer-form')?.addEventListener('submit', (event) => {
    const bad = [...rows.querySelectorAll('.qty-input')].find((input) => input.value && !input.checkValidity());
    if (bad) {
      event.preventDefault();
      bad.focus();
    }
  });
})();
