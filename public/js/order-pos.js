(() => {
  const savedData = document.getElementById('saved-items');
  const savedItems = savedData ? JSON.parse(savedData.textContent || '[]') : [];
  const cart = new Map();
  const bill = document.getElementById('bill-lines');
  const confirmButton = document.getElementById('confirm-order');
  const payload = document.getElementById('cart-payload');
  const money = (value) => new Intl.NumberFormat('vi-VN').format(Number(value || 0)) + ' ₫';
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

  function renderCart() {
    const rows = savedItems
      .filter((item) => !cart.has(item.dishId))
      .map((item) => ({ ...item, pending: 0, saved: item.quantity }));
    for (const item of cart.values()) {
      const saved = savedItems.find((existing) => existing.dishId === item.dishId);
      rows.push({
        ...item,
        unitPriceVnd: Number(saved?.unitPriceVnd ?? item.unitPriceVnd),
        quantity: Number(item.quantity) + Number(saved?.quantity || 0),
        pending: Number(item.quantity),
        saved: Number(saved?.quantity || 0),
      });
    }

    if (!rows.length) {
      bill.innerHTML = '<p class="empty-bill">Chọn món từ thực đơn để bắt đầu order.</p>';
    } else {
      bill.innerHTML = '<div class="bill-columns"><span>Món ăn</span><span>SL</span><span>Đơn giá</span><span>Thành tiền</span></div>' + rows.map((item) => {
        const pendingTools = item.pending ? `<small class="pending-label">${item.saved ? `${item.saved} đã lưu + ` : ''}${item.pending} chờ xác nhận</small><span class="pending-actions"><button type="button" data-decrease="${escapeHtml(item.dishId)}" aria-label="Giảm một ${escapeHtml(item.name)}">−</button><button type="button" data-remove="${escapeHtml(item.dishId)}">Bỏ món chờ</button></span>` : '';
        return `<div class="bill-row"><div class="bill-item-name"><strong>${escapeHtml(item.name)}</strong>${pendingTools}</div><span class="bill-qty">${item.quantity}</span><span>${money(item.unitPriceVnd)}</span><strong>${money(item.quantity * item.unitPriceVnd)}</strong></div>`;
      }).join('');
    }

    const quantity = rows.reduce((sum, item) => sum + Number(item.quantity), 0);
    const total = rows.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPriceVnd), 0);
    document.getElementById('total-quantity').textContent = `${quantity} món`;
    document.getElementById('total-amount').textContent = money(total);
    if (confirmButton) {
      confirmButton.disabled = cart.size === 0;
      confirmButton.textContent = savedItems.length ? 'Xác nhận thêm món' : 'Xác nhận & gửi đơn';
    }
    if (payload) payload.value = JSON.stringify([...cart.values()].map(({ dishId, quantity: count }) => ({ dishId, quantity: count })));
  }

  // Use the shared menu image; handle failures even before script startup.
  document.querySelectorAll('[data-dish-image]').forEach(img => {
    const fallback = img.nextElementSibling;
    const failed = () => { img.hidden = true; if (fallback) fallback.hidden = false; };
    img.addEventListener('error', failed);
    if (img.complete && img.naturalWidth === 0) failed();
  });
  function showDialogImage(dish) {
    const container = document.getElementById('dialog-icon');
    container.replaceChildren();
    if (!dish.imageUrl) { container.textContent = dish.icon || '🍲'; return; }
    const img = document.createElement('img');
    img.className = 'order-dish-image'; img.alt = dish.name;
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => { if (container.contains(img)) container.textContent = dish.icon || '🍲'; });
    container.append(img); img.src = dish.imageUrl;
  }

  const dialog = document.getElementById('add-dialog');
  const quantityInput = document.getElementById('quantity');
  let chosenDish = null;

  document.querySelectorAll('[data-add-dish]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      chosenDish = {
        dishId: button.dataset.id,
        name: button.dataset.name,
        icon: button.dataset.icon,
        imageUrl: button.dataset.image,
        unitPriceVnd: Number(button.dataset.price),
      };
      showDialogImage(chosenDish);
      document.getElementById('dialog-name').textContent = chosenDish.name;
      document.getElementById('dialog-price').textContent = `Đơn giá: ${money(chosenDish.unitPriceVnd)}`;
      quantityInput.value = '1';
      updateDialogTotal();
      dialog.showModal();
    });
  });

  function updateDialogTotal() {
    const quantity = Number(quantityInput.value);
    const valid = Number.isInteger(quantity) && quantity >= 1 && quantity <= 10000;
    document.getElementById('add-to-cart').disabled = !valid;
    document.getElementById('dialog-total').textContent = valid && chosenDish ? money(quantity * chosenDish.unitPriceVnd) : '—';
  }

  quantityInput?.addEventListener('input', updateDialogTotal);
  document.getElementById('quantity-minus')?.addEventListener('click', () => {
    quantityInput.value = String(Math.max(1, Number(quantityInput.value || 1) - 1));
    updateDialogTotal();
  });
  document.getElementById('quantity-plus')?.addEventListener('click', () => {
    quantityInput.value = String(Math.min(10000, Number(quantityInput.value || 0) + 1));
    updateDialogTotal();
  });
  document.getElementById('add-to-cart')?.addEventListener('click', (event) => {
    event.preventDefault();
    if (!chosenDish) return;
    const count = Number(quantityInput.value);
    if (!Number.isInteger(count) || count < 1 || count > 10000) return updateDialogTotal();
    const saved = savedItems.find((item) => item.dishId === chosenDish.dishId);
    const current = cart.get(chosenDish.dishId) || { ...chosenDish, quantity: 0 };
    if (current.quantity + count + Number(saved?.quantity || 0) > 10000) {
      document.getElementById('dialog-total').textContent = 'Đã đạt số lượng tối đa';
      return;
    }
    current.quantity += count;
    cart.set(chosenDish.dishId, current);
    dialog.close();
    renderCart();
  });

  bill.addEventListener('click', (event) => {
    const decrease = event.target.closest('[data-decrease]');
    if (decrease) {
      const item = cart.get(decrease.dataset.decrease);
      if (!item) return;
      if (item.quantity <= 1) cart.delete(item.dishId);
      else item.quantity -= 1;
      renderCart();
      return;
    }
    const remove = event.target.closest('[data-remove]');
    if (remove) {
      cart.delete(remove.dataset.remove);
      renderCart();
    }
  });

  document.getElementById('confirm-form')?.addEventListener('submit', (event) => {
    if (cart.size === 0) {
      event.preventDefault();
      return;
    }
    payload.value = JSON.stringify([...cart.values()].map(({ dishId, quantity }) => ({ dishId, quantity })));
    confirmButton.disabled = true;
    confirmButton.textContent = 'Đang lưu order…';
  });

  document.getElementById('back-to-tables')?.addEventListener('click', (event) => {
    if (cart.size && !window.confirm('Giỏ tạm còn món chưa xác nhận. Bạn có muốn bỏ món chờ và chọn lại bàn không?')) event.preventDefault();
  });

  const cards = [...document.querySelectorAll('.dish-card')];
  let category = 'all';
  const search = document.getElementById('menu-search');
  function filterMenu() {
    const query = (search?.value || '').trim().toLocaleLowerCase('vi');
    cards.forEach((card) => {
      const matchesCategory = category === 'all' || card.dataset.category === category;
      card.hidden = !matchesCategory || !card.dataset.name.includes(query);
    });
  }
  // Only category controls are filter buttons. Dish cards also carry
  // `data-category` for filtering; listening to them made clicks on a dish's
  // add button unexpectedly switch the active category through bubbling.
  document.querySelectorAll('#categories [data-category]').forEach((button) => {
    button.addEventListener('click', () => {
      category = button.dataset.category === 'all' ? 'all' : button.dataset.category;
      document.querySelectorAll('#categories [data-category]').forEach((candidate) => candidate.classList.toggle('selected', candidate === button));
      filterMenu();
    });
  });
  search?.addEventListener('input', filterMenu);
  renderCart();
})();
