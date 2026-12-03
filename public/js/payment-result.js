const message=document.querySelector('[data-public-status]');
let redirectScheduled=false;
function showSuccess(receiptUrl) {
  if(redirectScheduled||!receiptUrl)return;
  redirectScheduled=true;
  let remaining=10;
  const update=()=>{message.textContent='Thanh toán thành công! Tự động chuyển về thanh toán tại bàn sau '+remaining+' giây.';};
  update();
  const countdown=setInterval(()=>{remaining=Math.max(0,remaining-1);update();},1000);
  setTimeout(()=>{clearInterval(countdown);location.replace('/payments');},10000);
}
if(message?.dataset.currentStatus==='PAID')showSuccess(message.dataset.receiptUrl);
if(message&&message.dataset.currentStatus==='PENDING') {
  let ticks=0;
  const timer=setInterval(async()=>{
    if(document.hidden)return;
    if(++ticks>150){clearInterval(timer);message.textContent='Hệ thống vẫn đang kiểm tra kết quả với VNPay. Vui lòng tải lại trang hoặc liên hệ nhân viên tiếp nhận; không thanh toán lần nữa.';return;}
    try {
      const response=await fetch(message.dataset.publicStatus,{cache:'no-store'});if(!response.ok)return;
      const {data}=await response.json();
      if(data.status==='PAID'&&data.receiptUrl){clearInterval(timer);showSuccess(data.receiptUrl);}
      else if(data.status==='PENDING'&&data.status_message){message.textContent=data.status_message;}
      else if(data.status!=='PENDING'&&data.status!=='PAID'){clearInterval(timer);message.textContent=data.status_message||'Thanh toán chưa được ghi nhận thành công. Vui lòng liên hệ nhân viên tiếp nhận.';}
    } catch{}
  },4000);
}
