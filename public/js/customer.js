const header=document.querySelector('.site-header');
const menu=document.querySelector('.site-menu-toggle');
const nav=document.querySelector('#customer-navigation');
const closeMenu=()=>{menu?.setAttribute('aria-expanded','false');menu?.setAttribute('aria-label','Mở menu');nav?.classList.remove('is-open');};
menu?.addEventListener('click',()=>{const open=menu.getAttribute('aria-expanded')!=='true';menu.setAttribute('aria-expanded',String(open));menu.setAttribute('aria-label',open?'Đóng menu':'Mở menu');nav?.classList.toggle('is-open',open);});
nav?.querySelectorAll('a').forEach(link=>link.addEventListener('click',closeMenu));
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeMenu();});
const updateHeader=()=>header?.classList.toggle('is-scrolled',window.scrollY>40);
window.addEventListener('scroll',updateHeader,{passive:true});updateHeader();
document.querySelectorAll('[data-menu-category]').forEach(button=>button.addEventListener('click',()=>{
  document.querySelectorAll('[data-menu-category]').forEach(item=>{const active=item===button;item.classList.toggle('is-active',active);item.setAttribute('aria-pressed',String(active));});
  document.querySelectorAll('[data-dish-category]').forEach(dish=>{dish.hidden=button.dataset.menuCategory!=='all'&&dish.dataset.dishCategory!==button.dataset.menuCategory;});
}));
document.querySelectorAll('[data-customer-dish-image]').forEach(img=>{const fallback=()=>{img.hidden=true;const placeholder=img.parentElement.querySelector('.dish-photo-placeholder');if(placeholder)placeholder.hidden=false;};const loaded=()=>{img.classList.add('is-loaded');const placeholder=img.parentElement.querySelector('.dish-photo-placeholder');if(placeholder)placeholder.hidden=true;};img.addEventListener('error',fallback);img.addEventListener('load',loaded);if(img.complete){if(img.naturalWidth)loaded();else fallback();}});
