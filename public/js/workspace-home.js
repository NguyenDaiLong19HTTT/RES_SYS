import {renderSidebar,renderTopbar,escapeHtml,roleHome,icon,staffLinks,stockLinks} from './workspace-shell.js';
const root=document.querySelector('#workspace-home');
async function start() {
  const token=sessionStorage.getItem('accessToken');
  if(!token){location.replace('/dang-nhap');return;}
  try {
    const response=await fetch('/api/v1/auth/me',{headers:{authorization:`Bearer ${token}`}});
    if(!response.ok){location.replace('/dang-nhap');return;}
    const account=(await response.json()).data;
    if(account.role!=='QUAN_LY_CHI_NHANH'){location.replace(roleHome(account.role));return;}
    root.innerHTML=renderSidebar(account,'home')+`<div class="main-column">${renderTopbar(account,'Trang chủ')}<main class="ws-content"><section class="ws-welcome"><p class="eyebrow">KHÔNG GIAN QUẢN LÝ</p><h1>Vận hành chi nhánh, trong tầm tay.</h1><p>Chào mừng trở lại. Chọn một nhóm chức năng để bắt đầu công việc tại ${escapeHtml(account.branchName||'chi nhánh của bạn')}.</p></section><div class="ws-module-grid"><button class="ws-module-card" data-module="staff" aria-expanded="false" aria-controls="module-detail"><span class="ws-module-icon">${icon('staff')}</span><strong>Quản lý nhân viên</strong><p>Quản lý hồ sơ đội ngũ, sắp xếp ca làm và gửi yêu cầu điều phối nhân viên.</p><span class="ws-card-action">Mở chức năng <span aria-hidden="true">→</span></span></button><button class="ws-module-card" data-module="stock" aria-expanded="false" aria-controls="module-detail"><span class="ws-module-icon">${icon('stock')}</span><strong>Quản lý kho</strong><p>Theo dõi tồn kho, điều phối nguyên liệu và xử lý các phiếu xuất, nhập kho.</p><span class="ws-card-action">Mở chức năng <span aria-hidden="true">→</span></span></button></div><section id="module-detail" class="ws-module-detail" hidden aria-live="polite"></section><p class="ws-home-note">Các chức năng được hiển thị theo vai trò và chi nhánh của bạn.</p></main></div>`;
    document.querySelectorAll('[data-module]').forEach(button=>button.onclick=()=>{
      const selected=button.dataset.module,links=selected==='staff'?staffLinks:stockLinks;
      if(selected==='staff'){location.assign(staffLinks[0][2]);return;}
      document.querySelectorAll('[data-module]').forEach(item=>item.setAttribute('aria-expanded',String(item===button)));
      document.querySelectorAll('[data-nav-group]').forEach(group=>{group.open=group.dataset.navGroup===selected;});
      const detail=document.querySelector('#module-detail');detail.hidden=false;
      detail.innerHTML=`<h2>${selected==='staff'?'Quản lý nhân viên':'Quản lý kho'}</h2><div class="ws-shortcuts">${links.map(([,name,url])=>`<a href="${url}">${name}<span aria-hidden="true">→</span></a>`).join('')}</div>`;
    });
  } catch {root.innerHTML='<main class="ws-content"><h1>Chưa thể kết nối hệ thống</h1><p>Vui lòng tải lại trang để thử lại.</p></main>';}
}
start();
