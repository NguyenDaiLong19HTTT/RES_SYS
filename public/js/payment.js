const cash=document.querySelector('#cash-form');
if(cash) {
  const input=cash.querySelector('#cash-received'),check=cash.querySelector('#cash-confirmed'),button=cash.querySelector('#confirm-cash'),amount=Number(cash.dataset.amount);
  const update=()=>{const received=Number(input.value),valid=/^\d{1,13}$/.test(input.value)&&Number.isSafeInteger(received)&&received>=amount;document.querySelector('#cash-change').textContent=valid?new Intl.NumberFormat('vi-VN').format(received-amount)+' ₫':'—';button.disabled=!valid||!check.checked;};
  input.addEventListener('input',update);check.addEventListener('change',update);
}
document.querySelectorAll('form[method=post]').forEach(form=>form.addEventListener('submit',()=>{const button=form.querySelector('button[type=submit]');if(button)button.disabled=true;}));
const live=document.querySelector('[data-payment-status]');
if(live&&live.dataset.currentStatus==='PENDING') {
  let busy=false;
  const timer=setInterval(async()=>{
    if(busy||document.hidden)return;busy=true;
    try {
      const response=await fetch(live.dataset.paymentStatus,{headers:{accept:'application/json'},cache:'no-store'});
      if(response.redirected||!response.ok){live.textContent='Chưa tải được trạng thái. Vui lòng tải lại trang hoặc kiểm tra kết nối.';return;}
      const {data}=await response.json();
      if(data.receiptUrl){clearInterval(timer);location.replace(data.receiptUrl);return;}
      if(data.status!=='PENDING'){clearInterval(timer);location.reload();return;}
      live.textContent=data.message||'Đang chờ hoàn tất thanh toán. Chưa ghi nhận doanh thu.';
    } catch{live.textContent='Mất kết nối kiểm tra kết quả. Chưa xác nhận thanh toán; vui lòng kiểm tra lại.';}
    finally{busy=false;}
  },4000);
}
