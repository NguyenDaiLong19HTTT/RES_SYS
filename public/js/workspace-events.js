document.addEventListener('click',async event=>{
  if(event.target.closest('[data-nav-group="staff"] > summary')) {
    event.preventDefault();
    location.assign('/hr/?view=employees');
    return;
  }
  const openSidebar=document.querySelector('.ws-sidebar.open');
  if(openSidebar&&!event.target.closest('.ws-sidebar')&&!event.target.closest('[data-sidebar-toggle]')) {
    openSidebar.classList.remove('open');
    document.querySelector('[data-sidebar-toggle]')?.setAttribute('aria-expanded','false');
  }
  if(event.target.closest('[data-sidebar-close]')) {
    document.querySelector('.ws-sidebar')?.classList.remove('open');
    document.querySelector('[data-sidebar-toggle]')?.setAttribute('aria-expanded','false');
  }
  if(event.target.closest('[data-sidebar-toggle]')) {
    const open=document.querySelector('.ws-sidebar')?.classList.toggle('open');
    document.querySelector('[data-sidebar-toggle]')?.setAttribute('aria-expanded',String(Boolean(open)));
  }
  if(event.target.closest('[data-workspace-logout]')) {
    const token=sessionStorage.getItem('accessToken');sessionStorage.removeItem('accessToken');
    try {if(token)await fetch('/api/v1/auth/logout',{method:'POST',headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000)});}catch{}
    location.replace('/dang-nhap?loggedOut=1');
  }
});
document.addEventListener('toggle',event=>{
  const group=event.target;
  if(group.matches?.('[data-nav-group]')&&group.open)document.querySelectorAll('[data-nav-group]').forEach(other=>{if(other!==group)other.open=false;});
},true);
document.addEventListener('keydown',event=>{if(event.key==='Escape'){document.querySelector('.ws-sidebar')?.classList.remove('open');document.querySelector('[data-sidebar-toggle]')?.setAttribute('aria-expanded','false');}});
