const loginParams=new URLSearchParams(location.search);
if(loginParams.get('loggedOut')==='1')sessionStorage.removeItem('accessToken');
const requestedReturn=loginParams.get('returnTo') || '';
const inventoryReturn=/^\/(?:inventory|transfers|stock|slips|orders|payments)(?:\/|\?|$)/.test(requestedReturn)?requestedReturn:null;
document.querySelector('#toggle-password')?.addEventListener('click',event=>{
  const input=document.querySelector('#login-password'),visible=input.type==='password';
  input.type=visible?'text':'password';event.currentTarget.textContent=visible?'Ẩn':'Hiện';
  event.currentTarget.setAttribute('aria-label',visible?'Ẩn mật khẩu':'Hiện mật khẩu');event.currentTarget.setAttribute('aria-pressed',String(visible));
});
// Existing bearer sessions can enter server-rendered inventory forms without another login.
if(inventoryReturn&&sessionStorage.getItem('accessToken')) {
  fetch('/api/v1/auth/browser-session',{method:'POST',headers:{authorization:`Bearer ${sessionStorage.getItem('accessToken')}`}})
    .then(response=>{if(response.ok)location.replace(inventoryReturn);}).catch(()=>{});
}
document.querySelector('#login-form').onsubmit=async event=>{
  event.preventDefault();
  const button=event.submitter;
  const error=document.querySelector('#login-error');
  error.textContent='';button.disabled=true;
  try {
    const response=await fetch('/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))});
    const result=await response.json();
    if(!response.ok) throw new Error(result.error?.message || 'Không thể đăng nhập');
    sessionStorage.setItem('accessToken',result.data.accessToken);
    const profile=await fetch('/api/v1/auth/me',{headers:{authorization:`Bearer ${result.data.accessToken}`}});
    if(!profile.ok) throw new Error('Không thể đọc vai trò tài khoản');
    const account=(await profile.json()).data;
    location.replace(inventoryReturn || (account.role==='CHU_CHUOI'?'/app/mon-an':account.role==='QUAN_LY_CHI_NHANH'?'/app':account.role==='NHAN_VIEN_PHUC_VU'?'/orders':account.role==='NHAN_VIEN_TIEP_NHAN'?'/payments':'/hr/?view=shifts'));
  } catch(problem) {error.textContent=problem.message;button.disabled=false;}
};
