import {renderSidebar,renderTopbar} from './workspace-shell.js';
const $ = selector => document.querySelector(selector);
if (new URLSearchParams(location.search).get('embedded') === '1') document.body.classList.add('embedded');
const state = {token:sessionStorage.getItem('accessToken'),role:null,branchId:null,view:'employees',calendarPeriod:'current',periodChosen:false,employeePositionFilter:'ALL',employees:[],positions:[],shifts:[],requests:[],registrations:{}};
const branchName = id => ({'11111111-1111-4111-8111-111111111111':'Quận 1','22222222-2222-4222-8222-222222222222':'Thủ Đức','33333333-3333-4333-8333-333333333333':'Bình Thạnh'})[id] || id || 'Toàn chuỗi';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const short = value => value ? String(value).slice(0,8).toUpperCase() : '—';
const initials = value => String(value || 'NV').split(/\s+/).slice(-2).map(part=>part[0]).join('').toUpperCase();
const dateText = value => value ? new Intl.DateTimeFormat('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(String(value).length===10?`${value}T00:00:00Z`:String(value).replace(' ','T')+'Z')) : '—';
const timeText = value => value ? new Intl.DateTimeFormat('vi-VN',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(String(value).replace(' ','T')+'Z')) : '—';
const fullDate = value => value ? `${dateText(value)} · ${timeText(value)}` : '—';
const localParts = date => Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(date).filter(part=>['year','month','day','hour'].includes(part.type)).map(part=>[part.type,part.value]));
const shiftDate = value => {const parts=localParts(new Date(value.replace(' ','T')+'Z'));return `${parts.year}-${parts.month}-${parts.day}`;};
const shiftHour = value => Number(localParts(new Date(value.replace(' ','T')+'Z')).hour);
function calendarDays(period) {
  const parts=localParts(new Date());
  const today=new Date(Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day)));
  const monday=today.getTime()-((today.getUTCDay()+6)%7)*86400000+({previous:-7,current:0,registration:7}[period]||0)*86400000;
  return Array.from({length:7},(_,index)=>new Date(monday+index*86400000).toISOString().slice(0,10));
}
const statusLabel = {ACTIVE:'Đang làm việc',INACTIVE:'Ngừng hoạt động',PENDING:'Chờ xử lý',APPROVED:'Đã duyệt',REJECTED:'Từ chối'};
const statusClass = {ACTIVE:'active',INACTIVE:'inactive',PENDING:'pending',APPROVED:'approved',REJECTED:'rejected'};
const fixedPositions=[['10000000-0000-0000-0000-000000000001','Phục vụ'],['10000000-0000-0000-0000-000000000002','Tiếp nhận'],['10000000-0000-0000-0000-000000000003','Bếp']];
const positionMinimums={'10000000-0000-0000-0000-000000000001':5,'10000000-0000-0000-0000-000000000002':2,'10000000-0000-0000-0000-000000000003':10};
const registrationOpen = shift => {
  const days=calendarDays('current');
  const now=Date.now();
  return now>=new Date(`${days[4]}T00:00:00+07:00`).getTime() && now<new Date(`${days[6]}T00:00:00+07:00`).getTime()+86400000 && calendarDays('registration').includes(shiftDate(shift.starts_at));
};
const badge = status => `<span class="badge ${statusClass[status] || 'pending'}">${statusLabel[status] || escapeHtml(status)}</span>`;
const positionName = id => state.positions.find(p=>p.id===id)?.name || short(id);
const branchBase = () => `/branches/${encodeURIComponent(state.branchId)}`;
let toastTimer;
let navigationId=0;
let disconnected=false;
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));

function toast(message,error=false) {
  const el = $('#toast'); el.textContent = message; el.classList.toggle('error',error); el.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.add('hidden'),4500);
}
async function api(service,path,method='GET',body) {
  const retries=method==='GET'||path==='/auth/login'?2:0;
  for(let attempt=0;attempt<=retries;attempt++) {
    let response;
    try { response=await fetch(`/api/v1/${service}${path}`,{method,headers:{'content-type':'application/json',...(state.token?{authorization:`Bearer ${state.token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)}); }
    catch {
      if(attempt<retries){await pause(500*(attempt+1));continue;}
      throw new Error('Gateway chưa sẵn sàng. Vui lòng thử lại trong giây lát.');
    }
    const result = await response.json().catch(()=>({}));
    if(response.status===503 && attempt<retries){await pause(500*(attempt+1));continue;}
    if (!response.ok) {
      if (response.status===401 && state.token && !path.includes('/auth/login')) logout();
      throw new Error(result.error?.message || result.error || `Yêu cầu thất bại (${response.status})`);
    }
    return result.data;
  }
}
async function checkConnection() {
  let ready=false;
  try { ready=(await fetch('/api/v1/auth/me',{cache:'no-store',headers:{authorization:`Bearer ${state.token}`}})).ok; } catch {}
  $('#service-status').classList.toggle('hidden',ready);
  if(ready && disconnected && state.token) navigate(state.view);
  disconnected=!ready;
}
function showApp() {
  $('#app-shell').classList.remove('hidden');
  const titles={overview:'Tổng quan nhân viên',employees:'Hồ sơ nhân viên',shifts:'Ca làm việc',requests:state.role==='OWNER'?'Yêu cầu điều phối nhân viên':'Yêu cầu điều phối nhân viên'};
  $('.sidebar').outerHTML=renderSidebar(state.profile,state.view);
  $('.topbar').outerHTML=renderTopbar(state.profile,titles[state.view]||'Nhân sự');
}
async function logout() { const token=state.token;state.token=null;sessionStorage.removeItem('accessToken');try {if(token)await fetch('/api/v1/auth/logout',{method:'POST',headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000)});}catch{}finally{(document.body.classList.contains('embedded') ? window.top : window).location.replace('/dang-nhap?loggedOut=1');} }
async function loadData() {
  if (state.role==='MANAGER') {
    const results=await Promise.allSettled([
      api('staff','/positions'),api('staff',`${branchBase()}/employees`),api('schedule',`${branchBase()}/shifts`),api('schedule',`${branchBase()}/staff-requests`)
    ]);
    for(const [index,key] of ['positions','employees','shifts','requests'].entries()) if(results[index].status==='fulfilled') state[key]=results[index].value;
    state.positions.sort((a,b)=>fixedPositions.findIndex(position=>position[0]===a.id)-fixedPositions.findIndex(position=>position[0]===b.id));
    if(results.every(result=>result.status==='rejected')) throw results[0].reason;
    if(results.some(result=>result.status==='rejected')) toast('Một phần dữ liệu chưa tải được. Hệ thống sẽ thử lại.',true);
  } else if (state.role==='EMPLOYEE') {
    state.shifts=await api('schedule',`${branchBase()}/shifts`);
  } else if (state.role==='OWNER') {
    const results=await Promise.allSettled([api('staff','/positions'),api('schedule','/owner/staff-requests')]);
    if(results[0].status==='fulfilled') state.positions=results[0].value;
    if(results[1].status==='fulfilled') state.requests=results[1].value;
    if(results.every(result=>result.status==='rejected')) throw results[0].reason;
    if(results.some(result=>result.status==='rejected')) toast('Một phần dữ liệu chưa tải được. Hệ thống sẽ thử lại.',true);
  }
}
async function navigate(view,refresh=true) {
  const currentNavigation=++navigationId;
  state.view=view;
  const pageUrl=new URL(location.href);pageUrl.searchParams.set('view',view);history.replaceState(null,'',pageUrl);
  showApp();
  if(!$('#content').innerHTML.trim()) $('#content').innerHTML='<div class="panel empty">Đang tải dữ liệu…</div>';
  $('#content').setAttribute('aria-busy','true');
  $('.sidebar').classList.remove('open');
  try { if (refresh) await loadData(); if(currentNavigation===navigationId) render(); }
  catch(error) {
    if(currentNavigation!==navigationId)return;
    if($('#content').querySelector('.page-heading')) toast(error.message,true);
    else { $('#content').innerHTML=`<div class="panel empty"><span class="empty-icon">!</span>${escapeHtml(error.message)}<br><br><button class="button soft" id="retry">Thử lại</button></div>`; $('#retry').onclick=()=>navigate(view); }
  } finally {if(currentNavigation===navigationId)$('#content').removeAttribute('aria-busy');}
}
function heading(label,title,description,action='') {return `<div class="page-heading"><div><p class="eyebrow">${label}</p><h1>${title}</h1><p>${description}</p></div>${action?`<div class="heading-actions">${action}</div>`:''}</div>`;}
function stat(label,value,detail,icon) {return `<div class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><strong>${value}</strong><small>${detail}</small></div>`;}
function render() {
  if (state.view==='overview') return renderOverview();
  if (state.view==='employees') return renderEmployees();
  if (state.view==='shifts') return renderShifts();
  if (state.view==='requests') return renderRequests();
}
function renderOverview() {
  const active=state.employees.filter(e=>e.status==='ACTIVE').length;
  const upcoming=state.shifts.filter(s=>new Date(s.ends_at.replace(' ','T')+'Z')>new Date()).length;
  const pending=state.requests.filter(r=>r.status==='PENDING').length;
  $('#content').innerHTML=heading('TRUNG TÂM ĐIỀU HÀNH','Tổng quan nhân sự',`Theo dõi đội ngũ và nhu cầu ca làm tại ${branchName(state.branchId)}.`)+
    `<section class="stats-grid">${stat('Nhân viên đang làm',active,'Hồ sơ đang hoạt động','♙')}${stat('Tổng hồ sơ',state.employees.length,'Bao gồm đã ngừng hoạt động','▤')}${stat('Ca chưa kết thúc',upcoming,'Theo lịch chi nhánh','▦')}${stat('Yêu cầu chờ xử lý',pending,'Đã gửi đến chủ chuỗi','↗')}</section>`+
    `<div class="hero-panel"><div><p class="eyebrow light">QUẢN LÝ ĐỘI NGŨ</p><h2>Một đội ngũ tốt bắt đầu từ thông tin rõ ràng.</h2><p>Thêm nhân viên, theo dõi ca làm và xử lý đăng ký trong vài thao tác.</p></div><button class="button" id="hero-add">+ Thêm nhân viên</button></div>`+
    `<div class="section-split"><section class="panel"><div class="panel-head"><div><h2>Nhân viên mới</h2><p>Những hồ sơ được thêm gần đây</p></div><button class="action-link" id="see-employees">Xem tất cả →</button></div><div class="quick-list">${state.employees.slice(0,4).map(e=>`<div class="quick-item"><div class="person-cell"><span class="person-avatar">${escapeHtml(initials(e.full_name))}</span><strong>${escapeHtml(e.full_name)}</strong></div>${badge(e.status)}</div>`).join('') || '<div class="empty">Chưa có nhân viên</div>'}</div></section><section class="panel"><div class="panel-head"><div><h2>Ca sắp tới</h2><p>Lịch làm việc của chi nhánh</p></div></div><div class="quick-list">${state.shifts.filter(s=>new Date(s.ends_at.replace(' ','T')+'Z')>new Date()).slice(0,4).map(s=>`<div class="quick-item"><strong>${dateText(s.starts_at)}</strong><span class="mini-date">${timeText(s.starts_at)}–${timeText(s.ends_at)}</span></div>`).join('') || '<div class="empty">Chưa có ca sắp tới</div>'}</div></section></div>`;
  $('#hero-add').onclick=()=>openEmployeeForm(); $('#see-employees').onclick=()=>navigate('employees',false);
}
function renderEmployees() {
  $('#content').innerHTML=heading('ĐỘI NGŨ CHI NHÁNH','Quản lý nhân viên',`Hồ sơ nhân sự của ${branchName(state.branchId)}.`,`<button class="button primary" id="add-employee">+ Thêm nhân viên</button>`)+
    `<section class="panel"><div class="panel-head"><div><h2>Danh sách nhân viên <span class="muted">(${state.employees.length})</span></h2><p>Thông tin được lưu theo chi nhánh và vị trí việc làm.</p></div><div class="toolbar"><input id="employee-search" type="search" placeholder="Tìm tên, email, số điện thoại…" aria-label="Tìm nhân viên"><select id="employee-filter" aria-label="Lọc trạng thái"><option value="ALL">Tất cả trạng thái</option><option value="ACTIVE" selected>Đang làm việc</option><option value="INACTIVE">Ngừng hoạt động</option></select></div></div><div class="employee-categories" role="group" aria-label="Phân loại nhân viên"><span class="employee-categories-label">Vị trí:</span>${[['ALL','Tất cả'],...state.positions.map(p=>[p.id,p.name])].map(([id,name])=>`<button type="button" class="employee-category ${state.employeePositionFilter===id?'active':''}" data-position-filter="${escapeHtml(id)}" aria-pressed="${state.employeePositionFilter===id}">${escapeHtml(name)} <span>${id==='ALL'?state.employees.length:state.employees.filter(e=>e.position_id===id).length}</span></button>`).join('')}</div><div class="table-wrap"><table class="data-table"><thead><tr><th>Nhân viên</th><th>Vị trí</th><th>Số điện thoại</th><th>Ngày bắt đầu</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody id="employees-body"></tbody></table></div></section>`;
  $('#add-employee').onclick=()=>openEmployeeForm();
  $('#employee-search').oninput=renderEmployeeRows; $('#employee-filter').onchange=renderEmployeeRows;
  document.querySelectorAll('[data-position-filter]').forEach(button=>button.onclick=()=>{
    state.employeePositionFilter=button.dataset.positionFilter;
    document.querySelectorAll('[data-position-filter]').forEach(item=>{const active=item===button;item.classList.toggle('active',active);item.setAttribute('aria-pressed',String(active));});
    renderEmployeeRows();
  });
  renderEmployeeRows();
}
function renderEmployeeRows() {
  const search=$('#employee-search').value.trim().toLocaleLowerCase('vi');
  const filter=$('#employee-filter').value;
  const employees=state.employees.filter(e=>(filter==='ALL'||e.status===filter)&&(state.employeePositionFilter==='ALL'||e.position_id===state.employeePositionFilter)&&[e.full_name,e.email,e.phone].some(value=>String(value).toLocaleLowerCase('vi').includes(search))).sort((a,b)=>Number(b.status==='ACTIVE')-Number(a.status==='ACTIVE'));
  $('#employees-body').innerHTML=employees.map(e=>`<tr><td><div class="person-cell"><span class="person-avatar">${escapeHtml(initials(e.full_name))}</span><div><strong>${escapeHtml(e.full_name)}</strong><br><span class="muted">${escapeHtml(e.email)}</span></div></div></td><td>${escapeHtml(e.position_name || positionName(e.position_id))}</td><td>${escapeHtml(e.phone)}</td><td>${dateText(e.start_date)}</td><td>${badge(e.status)}</td><td><div class="employee-actions"><button class="action-link" data-detail="${e.id}">Chi tiết</button>${e.status==='ACTIVE'?`<button class="action-link" data-edit="${e.id}">Chỉnh sửa</button>`:''}</div></td></tr>`).join('') || '<tr><td colspan="6" class="empty"><span class="empty-icon">♙</span>Không tìm thấy nhân viên</td></tr>';
  $('#employees-body').querySelectorAll('[data-detail]').forEach(b=>b.onclick=()=>openEmployeeDetail(b.dataset.detail));
  $('#employees-body').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openEmployeeForm(b.dataset.edit));
}
function modal(eyebrow,title,content) {
  $('#modal-eyebrow').textContent=eyebrow; $('#modal-title').textContent=title; $('#modal-body').innerHTML=content;
  $('#modal-close').classList.remove('hidden');
  $('#modal').classList.remove('hidden'); $('#modal-close').focus();
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-body').innerHTML=''; }
function field(name,label,type='text',value='',required=true,extra='') {return `<label>${label}<input name="${name}" type="${type}" value="${escapeHtml(value)}" ${required?'required':''} ${extra}></label>`;}
function select(name,label,options,value='') {return `<label>${label}<select name="${name}" required>${options.map(([id,text])=>`<option value="${escapeHtml(id)}" ${id===value?'selected':''}>${escapeHtml(text)}</option>`).join('')}</select></label>`;}
function employeeFields(e) {
  const today=localParts(new Date());
  return `<div class="form-grid">${field('fullName','Họ và tên','text',e?.full_name,true, 'maxlength="150"')}${field('dateOfBirth','Ngày sinh','date',e?.date_of_birth?String(e.date_of_birth).slice(0,10):'')}${!e?select('gender','Giới tính',[['MALE','Nam'],['FEMALE','Nữ'],['OTHER','Khác']]):''}${!e?field('citizenId','Số CCCD','text','',true,'inputmode="numeric" pattern="[0-9]{12}" maxlength="12"'):''}${field('phone','Số điện thoại','tel',e?.phone,true,'pattern="0[0-9]{9,10}"')}${field('email','Email','email',e?.email)}${field('address','Địa chỉ','text',e?.address)}${select('positionId','Vị trí việc làm',state.positions.map(p=>[p.id,p.name]),e?.position_id)}${!e?field('startDate','Ngày bắt đầu làm việc','date',`${today.year}-${today.month}-${today.day}`):''}</div>`;
}
async function openEmployeeForm(id) {
  if(id) modal('HỒ SƠ NHÂN VIÊN','Đang tải biểu mẫu…','<div class="empty">Đang tải thông tin nhân viên…</div>');
  let e=null;
  try {
    if(id) e=await api('staff',`${branchBase()}/employees/${id}`);
    state.positions=await api('staff','/positions');
    state.positions.sort((a,b)=>fixedPositions.findIndex(position=>position[0]===a.id)-fixedPositions.findIndex(position=>position[0]===b.id));
  } catch(error) {toast(error.message,true);return;}
  modal(e?'UC16 · CẬP NHẬT THÔNG TIN':'UC15 · THÊM NHÂN VIÊN',e?'Cập nhật nhân viên':'Thêm nhân viên',`<form id="employee-form">${employeeFields(e)}${e?'<div class="notice">Những thay đổi sẽ được lưu sau khi bạn xác nhận.</div>':''}<div class="modal-actions"><button class="button neutral" type="button" id="cancel-modal">Hủy</button><button class="button primary" type="submit">${e?'Lưu thay đổi':'Thêm nhân viên'}</button></div></form>`);
  $('#cancel-modal').onclick=closeModal;
  const form=$('#employee-form');
  const parts=localParts(new Date());
  const today=`${parts.year}-${parts.month}-${parts.day}`;
  const adultDate=new Date(Date.UTC(Number(parts.year)-18,Number(parts.month)-1,Number(parts.day))).toISOString().slice(0,10);
  const birthday=form.elements.dateOfBirth;
  birthday.min=`${Number(parts.year)-100}-01-01`;
  birthday.max=adultDate;
  function localError(input,message) {
    input.setCustomValidity(message);
    let note=input.parentElement.querySelector('.field-error');
    if(!note){note=document.createElement('small');note.className='field-error';input.parentElement.append(note);}
    note.textContent=message;
  }
  async function checkField(input) {
    const name=input.name,value=input.value.trim();
    localError(input,'');
    if(!value){localError(input,'Trường này không được để trống');return false;}
    if(name==='dateOfBirth') {
      const [year,month,day]=today.split('-').map(Number);
      const adult=new Date(year-18,month-1,day);
      const born=new Date(`${value}T00:00:00`);
      if(!Number.isFinite(born.getTime())||Number(value.slice(0,4))<year-100){localError(input,'Năm sinh không hợp lý (tối đa 100 tuổi)');return false;}
      if(born>adult){localError(input,'Nhân viên chưa đủ 18 tuổi;');return false;}
    }
    if(!input.checkValidity()){localError(input,name==='citizenId'?'CCCD phải gồm 12 chữ số':name==='phone'?'Số điện thoại không hợp lệ':'Email không hợp lệ');return false;}
    try {
      if(['citizenId','phone','email','dateOfBirth'].includes(name)) await api('staff',`${branchBase()}/employees/validate/field?field=${encodeURIComponent(name)}&value=${encodeURIComponent(value)}&excludeId=${encodeURIComponent(e?.id||'')}`);
      return true;
    } catch(error){localError(input,error.message);return false;}
  }
  form.querySelectorAll('input[name="dateOfBirth"],input[name="citizenId"],input[name="phone"],input[name="email"]').forEach(input=>{
    input.addEventListener('blur',()=>{void checkField(input);});
    input.addEventListener('input',()=>localError(input,''));
  });
  $('#employee-form').onsubmit=async event=>{
    event.preventDefault(); const button=event.submitter;
    const checks=await Promise.all([...form.querySelectorAll('input[name="dateOfBirth"],input[name="citizenId"],input[name="phone"],input[name="email"]')].map(checkField));
    if(checks.includes(false))return;
    button.disabled=true;
    const data=Object.fromEntries(new FormData(form));
    try {
      if(e) {
        const changes={confirm:true};
        for(const [field,column] of Object.entries({fullName:'full_name',dateOfBirth:'date_of_birth',phone:'phone',email:'email',address:'address',positionId:'position_id'})) if(data[field]!==String(e[column]).slice(0,field==='dateOfBirth'?10:undefined)) changes[field]=data[field];
        if(Object.keys(changes).length===1) { toast('Chưa có thay đổi nào.'); button.disabled=false; return; }
        modal('UC16 · CẬP NHẬT THÔNG TIN','Xác nhận cập nhật',`<p class="notice">Thông tin của <strong>${escapeHtml(e.full_name)}</strong> sẽ được cập nhật.</p><label class="checkline"><input id="update-confirm" type="checkbox"> Tôi xác nhận cập nhật thông tin nhân viên này</label><div class="modal-actions"><button class="button neutral" id="cancel-update">Hủy</button><button class="button primary" id="confirm-update" disabled>Cập nhật</button></div>`);
        $('#cancel-update').onclick=()=>{modal('UC16 · CẬP NHẬT THÔNG TIN','Cập nhật nhân viên','');$('#modal-body').append(form);button.disabled=false;};
        $('#update-confirm').onchange=event=>$('#confirm-update').disabled=!event.target.checked;
        $('#confirm-update').onclick=async()=>{const confirmButton=$('#confirm-update');confirmButton.disabled=true;try{await api('staff',`${branchBase()}/employees/${e.id}`,'PATCH',changes);closeModal();toast('Cập nhật nhân viên thành công');await navigate('employees');}catch(error){toast(error.message,true);confirmButton.disabled=false;}};
      } else {
        // getRandomValues is available on HTTP LAN origins where randomUUID is not.
        const bytes=new Uint8Array(24);
        crypto.getRandomValues(bytes);
        data.initialPassword=Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('')+'!';
        const result=await api('staff',`${branchBase()}/employees`,'POST',data);
        await navigate('employees');
        modal('TẠO TÀI KHOẢN THÀNH CÔNG','Thông tin đăng nhập',`<p class="notice">Mật khẩu tạm thời chỉ được hiển thị một lần. Hãy chuyển cho nhân viên qua kênh an toàn.</p><div class="credentials"><strong>Email đăng nhập</strong><code>${escapeHtml(result.username)}</code><strong>Mật khẩu tạm thời</strong><code>${escapeHtml(data.initialPassword)}</code></div><div class="modal-actions"><button class="button primary" id="done-credentials">Đã lưu thông tin</button></div>`);
        $('#done-credentials').onclick=closeModal; toast('Thêm nhân viên thành công');
      }
    } catch(error) {toast(error.message,true);button.disabled=false;}
  };
}
function openEmployeeDetail(id) {
  const e=state.employees.find(item=>item.id===id); if(!e)return;
  const rows=[['Họ tên',e.full_name],['Ngày sinh',dateText(e.date_of_birth)],['Giới tính',{MALE:'Nam',FEMALE:'Nữ',OTHER:'Khác'}[e.gender]],['CCCD',e.citizen_id],['Số điện thoại',e.phone],['Email',e.email],['Địa chỉ',e.address],['Vị trí',e.position_name || positionName(e.position_id)],['Ngày bắt đầu',dateText(e.start_date)]];
  modal('HỒ SƠ NHÂN VIÊN',e.full_name,`${rows.map(([label,value])=>`<div class="detail-pair"><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`).join('')}<div class="modal-actions"><button class="button neutral" id="detail-close">Đóng</button>${e.status==='ACTIVE'?'<button class="button soft" id="detail-edit">Chỉnh sửa</button><button class="button danger" id="detail-delete">Xóa</button>':''}</div>`);
  $('#detail-close').onclick=closeModal; if(e.status==='ACTIVE'){$('#detail-edit').onclick=()=>openEmployeeForm(e.id);$('#detail-delete').onclick=()=>openDelete(e.id);}
}
function openDelete(id) {
  const e=state.employees.find(item=>item.id===id); if(!e)return;
  modal('UC17 · NGỪNG HOẠT ĐỘNG','Xóa nhân viên',`<p class="notice danger-note">Tài khoản của <strong>${escapeHtml(e.full_name)}</strong> sẽ ngừng hoạt động. Hồ sơ và dữ liệu liên quan vẫn được giữ lại.</p><label class="checkline"><input id="delete-confirm" type="checkbox"> Tôi xác nhận ngừng hoạt động tài khoản này</label><div class="modal-actions"><button class="button neutral" id="cancel-modal">Hủy</button><button class="button danger" id="confirm-delete" disabled>Ngừng hoạt động</button></div>`);
  $('#cancel-modal').onclick=closeModal; $('#delete-confirm').onchange=event=>$('#confirm-delete').disabled=!event.target.checked;
  $('#confirm-delete').onclick=async()=>{const button=$('#confirm-delete');button.disabled=true;try{await api('staff',`${branchBase()}/employees/${id}`,'DELETE',{confirm:true});closeModal();toast('Đã ngừng hoạt động tài khoản');await navigate('employees');}catch(error){toast(error.message,true);button.disabled=false;}};
}
function renderShifts() {
  if (!state.periodChosen && !state.shifts.some(shift=>calendarDays('current').includes(shiftDate(shift.starts_at))) && state.shifts.some(shift=>calendarDays('registration').includes(shiftDate(shift.starts_at)))) state.calendarPeriod='registration';
  const manager=state.role==='MANAGER';
  const pendingShifts=manager?state.shifts.filter(shift=>Number(shift.pending_count)>0):[];
  const pendingTotal=pendingShifts.reduce((total,shift)=>total+Number(shift.pending_count),0);
  const days=calendarDays(state.calendarPeriod);
  const periods=[['previous','Tuần trước'],['current','Tuần hiện tại'],['registration','Lịch đăng ký']];
  const slots=[['morning','Sáng','08:00 – 12:00',8],['noon','Trưa','12:00 – 16:00',12],['evening','Tối','16:00 – 22:00',16]];
  const currentParts=localParts(new Date());
  const today=`${currentParts.year}-${currentParts.month}-${currentParts.day}`;
  const weekShifts=state.shifts.filter(shift=>days.includes(shiftDate(shift.starts_at)));
  const head=`<div class="calendar-corner">Ca làm</div>${days.map((day,index)=>`<div class="calendar-day ${day===today?'today':''}"><span>${['Thứ 2','Thứ 3','Thứ 4','Thứ 5','Thứ 6','Thứ 7','Chủ nhật'][index]}</span><strong>${dateText(day)}</strong></div>`).join('')}`;
  const cells=slots.map(([slot,label,time,hour])=>`<div class="calendar-slot-label ${slot}"><strong>${label}</strong><span>${time}</span></div>${days.map(day=>{
    const shifts=weekShifts.filter(shift=>{const start=shiftHour(shift.starts_at);return shiftDate(shift.starts_at)===day&&(start<12?8:start<16?12:16)===hour;});
    return `<div class="calendar-cell">${shifts.map(shift=>{
      const ended=new Date(shift.ends_at.replace(' ','T')+'Z')<=new Date();
      const caption=manager ? (Number(shift.pending_count)>0?`${shift.pending_count} đăng ký cần duyệt`:registrationOpen(shift)?'Đang nhận đăng ký':'') : (shift.my_status?statusLabel[shift.my_status]:ended?'Ca đã kết thúc':registrationOpen(shift)?'Có thể đăng ký':'Chưa đến kỳ đăng ký');
      const positions=manager?fixedPositions.slice().reverse().map(([id,name])=>{
        const summary=shift.position_summary?.find(item=>item.position_id===id);
        return summary?`<span class="calendar-position"><span>${escapeHtml(name)}</span><b>${summary.approved_count}/${summary.required_count}</b>${summary.requested_count?`<em>Yêu cầu điều phối: ${summary.requested_count}</em>`:''}</span>`:'';
      }).join(''):'';
      return `<button class="calendar-shift ${slot}" data-shift="${shift.id}" type="button">${manager?'':`<strong>${label} · ${timeText(shift.starts_at)}–${timeText(shift.ends_at)}</strong>`}${positions?`<span class="calendar-positions">${positions}</span>`:''}${caption?`<small>${escapeHtml(caption)}</small>`:''}</button>`;
    }).join('')||'<span class="calendar-empty">Chưa có ca</span>'}</div>`;
  }).join('')}`).join('');
  $('#content').innerHTML=heading(manager?'UC19 · XỬ LÝ ĐĂNG KÝ':'ĐĂNG KÝ CA LÀM VIỆC',manager?'Ca làm việc':'Đăng ký ca làm',manager?`Lịch và đăng ký của ${branchName(state.branchId)}.`:`Đăng ký ca tuần tới tại ${branchName(state.branchId)} từ 00:00 thứ Sáu đến hết Chủ nhật.`,manager?'<button class="button soft" id="list-registrations">Xem danh sách đăng ký</button>':'')+
    (pendingTotal?`<section class="panel"><div class="panel-head"><div><h2>${pendingTotal} đăng ký chờ duyệt</h2><p>Chọn ca làm để duyệt hoặc từ chối đăng ký.</p></div></div></section>`:'')+
    `<section class="panel calendar-panel"><div class="panel-head"><div><h2>${{previous:'Lịch tuần trước',current:'Lịch tuần hiện tại',registration:'Lịch đăng ký tuần tới'}[state.calendarPeriod]}</h2><p>${dateText(days[0])} – ${dateText(days[6])} · Giờ Việt Nam (UTC+7)</p></div><span class="calendar-total">${weekShifts.length} ca</span></div><div class="calendar-tabs" role="tablist" aria-label="Chọn tuần">${periods.map(([id,label])=>`<button role="tab" aria-selected="${state.calendarPeriod===id}" class="calendar-tab ${state.calendarPeriod===id?'active':''}" data-period="${id}" type="button">${label}</button>`).join('')}</div><div class="calendar-scroll"><div class="calendar-grid">${head}${cells}</div></div><div class="calendar-legend"><span><i class="legend-dot morning"></i>Sáng: 08:00–12:00</span><span><i class="legend-dot noon"></i>Trưa: 12:00–16:00</span><span><i class="legend-dot evening"></i>Tối: 16:00–22:00</span></div></section>`;
  if(manager)$('#list-registrations').onclick=openRegistrationList;
  $('#content').querySelectorAll('[data-period]').forEach(button=>button.onclick=()=>{state.periodChosen=true;state.calendarPeriod=button.dataset.period;renderShifts();});
  $('#content').querySelectorAll('[data-shift]').forEach(b=>b.onclick=()=>manager?openRegistrations(b.dataset.shift):openRegistration(b.dataset.shift));
}
async function openRegistrationList() {
  modal('QUẢN LÝ ĐĂNG KÝ','Danh sách đăng ký','<div class="empty">Đang tải…</div>');
  let rows;
  try {rows=await api('schedule',`${branchBase()}/registrations`);} catch(error){toast(error.message,true);closeModal();return;}
  const selected=new Set();
  const filters={week:'registration',shift:'ALL',position:'ALL',status:'PENDING',search:''};
  const weeks=[['previous','Tuần trước'],['current','Tuần hiện tại'],['registration','Tuần đăng ký'],['all','Tất cả']];
  const shifts=[...new Map(rows.map(row=>[row.shift_id,row])).values()];
  const option=(value,label,current)=>`<option value="${escapeHtml(value)}" ${value===current?'selected':''}>${escapeHtml(label)}</option>`;
  function visible() {return rows.filter(row=>(filters.week==='all'||calendarDays(filters.week).includes(shiftDate(row.starts_at)))&&(filters.shift==='ALL'||row.shift_id===filters.shift)&&(filters.position==='ALL'||row.position_id===filters.position)&&(filters.status==='ALL'||row.status===filters.status)&&row.employee_name.toLocaleLowerCase('vi').includes(filters.search.toLocaleLowerCase('vi')));}
  function renderList() {
    const displayed=visible();
    const pending=displayed.filter(row=>row.status==='PENDING'&&calendarDays('registration').includes(shiftDate(row.starts_at)));
    const body=$('#modal-body');
    body.innerHTML=`<div class="toolbar registration-filters"><select id="registration-week" aria-label="Lọc theo tuần">${weeks.map(([value,label])=>option(value,label,filters.week)).join('')}</select><select id="registration-shift" aria-label="Lọc theo ca">${option('ALL','Tất cả ca',filters.shift)}${shifts.map(row=>option(row.shift_id,`${dateText(row.starts_at)} · ${timeText(row.starts_at)}–${timeText(row.ends_at)}`,filters.shift)).join('')}</select><select id="registration-position" aria-label="Lọc theo vị trí">${option('ALL','Tất cả vị trí',filters.position)}${fixedPositions.map(([id,name])=>option(id,name,filters.position)).join('')}</select><select id="registration-status" aria-label="Lọc theo trạng thái">${[['PENDING','Chờ xử lý'],['APPROVED','Đã duyệt'],['REJECTED','Từ chối'],['ALL','Tất cả trạng thái']].map(([value,label])=>option(value,label,filters.status)).join('')}</select><input id="registration-search" type="search" placeholder="Tìm nhân viên…" aria-label="Tìm theo tên nhân viên" value="${escapeHtml(filters.search)}"></div><label class="checkline"><input id="select-filtered" type="checkbox" ${pending.length&&pending.every(row=>selected.has(row.id))?'checked':''} ${pending.length?'':'disabled'}> Chọn tất cả đăng ký chờ trong kết quả lọc (${pending.length})</label><div class="registration-list">${displayed.map(row=>`<div class="position-member"><label class="checkline"><input type="checkbox" data-registration="${escapeHtml(row.id)}" ${selected.has(row.id)?'checked':''} ${row.status==='PENDING'&&calendarDays('registration').includes(shiftDate(row.starts_at))?'':'disabled'}><span><strong>${escapeHtml(row.employee_name)}</strong><small>${escapeHtml(positionName(row.position_id))} · ${dateText(row.starts_at)} ${timeText(row.starts_at)}–${timeText(row.ends_at)}</small>${row.rejection_reason?`<small>Lý do: ${escapeHtml(row.rejection_reason)}</small>`:''}</span></label><div class="position-member-actions">${badge(row.status)}${(row.status==='PENDING'||row.status==='APPROVED'&&row.source==='EMPLOYEE')&&new Date(row.starts_at.replace(' ','T')+'Z')>new Date()?`<button class="action-link danger-link" data-cancel-registration="${escapeHtml(row.id)}">Hủy ca</button>`:''}</div></div>`).join('')||'<p class="muted">Không có đăng ký phù hợp bộ lọc.</p>'}</div><div class="modal-actions"><span class="selected-count">Đã chọn ${selected.size}</span><button class="button neutral" id="close-registration-list">Đóng</button><button class="button soft" id="bulk-approve" ${selected.size?'':'disabled'}>Duyệt đã chọn</button><button class="button danger" id="bulk-reject" ${selected.size?'':'disabled'}>Từ chối đã chọn</button></div>`;
    for(const key of ['week','shift','position','status'])body.querySelector(`#registration-${key}`).onchange=event=>{filters[key]=event.target.value;selected.clear();renderList();};
    body.querySelector('#registration-search').oninput=event=>{const cursor=event.target.selectionStart;filters.search=event.target.value;selected.clear();renderList();const search=body.querySelector('#registration-search');search.focus();search.setSelectionRange(cursor,cursor);};
    body.querySelector('#select-filtered').onchange=event=>{for(const row of pending)event.target.checked?selected.add(row.id):selected.delete(row.id);renderList();};
    body.querySelectorAll('[data-registration]').forEach(input=>input.onchange=()=>{input.checked?selected.add(input.dataset.registration):selected.delete(input.dataset.registration);renderList();});
    body.querySelectorAll('[data-cancel-registration]').forEach(button=>button.onclick=async()=>{
      const row=rows.find(item=>item.id===button.dataset.cancelRegistration);
      if(!row||!window.confirm(`Hủy ca của ${row.employee_name}?`))return;
      button.disabled=true;
      try {
        await api('schedule',`${branchBase()}/shifts/${row.shift_id}/registrations/${row.id}`,'DELETE');
        rows=await api('schedule',`${branchBase()}/registrations`);
        state.shifts=await api('schedule',`${branchBase()}/shifts`);
        renderShifts();renderList();toast('Đã hủy đăng ký ca');
      }catch(error){toast(error.message,true);button.disabled=false;}
    });
    body.querySelector('#close-registration-list').onclick=closeModal;
    body.querySelector('#bulk-approve').onclick=()=>reviewSelected('APPROVED');
    body.querySelector('#bulk-reject').onclick=()=>reviewSelected('REJECTED');
  }
  async function reviewSelected(decision) {
    const items=rows.filter(row=>selected.has(row.id)&&row.status==='PENDING'&&calendarDays('registration').includes(shiftDate(row.starts_at))).map(row=>({id:row.id,shiftId:row.shift_id}));
    if(!items.length)return;
    if(items.length>100){toast('Mỗi lần xử lý tối đa 100 đăng ký',true);return;}
    let reason;
    if(decision==='REJECTED') {
      reason=window.prompt(`Nhập lý do từ chối ${items.length} đăng ký đã chọn:`);
      if(reason===null)return;
      reason=reason.trim();
      if(!reason||reason.length>500){toast('Lý do từ chối phải có từ 1 đến 500 ký tự',true);return;}
    } else if(!window.confirm(`Duyệt ${items.length} đăng ký đã chọn?`))return;
    const buttons=$('#modal-body').querySelectorAll('#bulk-approve,#bulk-reject');buttons.forEach(button=>button.disabled=true);
    try {
      await api('schedule',`${branchBase()}/registrations/bulk-review`,'POST',{decision,items,...(reason?{reason}:{})});
      rows=await api('schedule',`${branchBase()}/registrations`);
      state.shifts=await api('schedule',`${branchBase()}/shifts`);
      selected.clear();renderShifts();renderList();toast(`Đã ${decision==='APPROVED'?'duyệt':'từ chối'} ${items.length} đăng ký`);
    } catch(error){toast(error.message,true);buttons.forEach(button=>button.disabled=false);}
  }
  renderList();
}
async function openRegistrations(shiftId,activeTab='registrations') {
  const shift=state.shifts.find(item=>item.id===shiftId);if(!shift)return;
  modal('CA LÀM VIỆC','Chi tiết ca làm','<div class="empty">Đang tải…</div>');
  try {
    const detail=await api('schedule',`${branchBase()}/shifts/${shiftId}/detail`);
    const staffing=await api('schedule',`${branchBase()}/shifts/${shiftId}/staffing`);
    const ended=new Date(shift.ends_at.replace(' ','T')+'Z')<=new Date();
    const canRequest=new Date(shift.starts_at.replace(' ','T')+'Z')>new Date()&&calendarDays('current').includes(shiftDate(shift.starts_at));
    const assignable=!ended&&[...calendarDays('current'),...calendarDays('registration')].includes(shiftDate(shift.starts_at));
    const cancelable=!ended&&[...calendarDays('current'),...calendarDays('registration')].includes(shiftDate(shift.starts_at));
    const groups=staffing?staffing.positions.map(position=>{
      const registrations=[...position.registrations].sort((a,b)=>({APPROVED:0,PENDING:1,REJECTED:2}[a.status]-{APPROVED:0,PENDING:1,REJECTED:2}[b.status]));
      return `<section class="position-group"><div class="position-head"><div><h3>${escapeHtml(position.name)}</h3><p>Cố định ${position.requiredCount} người · Đã duyệt ${position.approvedCount} · Chờ ${position.pendingCount}</p></div><span class="position-count">${position.approvedCount}/${position.requiredCount}</span></div><div class="position-members">${registrations.map(registration=>`<div class="position-member"><div class="person-cell"><span class="person-avatar">${escapeHtml(initials(registration.employee_name))}</span><div><strong>${escapeHtml(registration.employee_name)}</strong><small>${registration.source==='MANAGER'?'Gán trực tiếp':'Đăng ký'} ${fullDate(registration.registered_at)}</small>${registration.rejection_reason?`<small>Lý do từ chối: ${escapeHtml(registration.rejection_reason)}</small>`:''}</div></div><div class="position-member-actions">${badge(registration.status)}${(registration.status==='APPROVED'||registration.status==='PENDING')&&registration.source==='EMPLOYEE'&&new Date(shift.starts_at.replace(' ','T')+'Z')>new Date()?`<button class="action-link danger-link" data-cancel-approved="${registration.id}">Hủy ca</button>`:''}${registration.status==='PENDING'&&calendarDays('registration').includes(shiftDate(shift.starts_at))?`<button class="action-link" data-approve="${registration.id}">Duyệt</button><button class="action-link danger-link" data-reject="${registration.id}">Từ chối</button>`:''}${registration.source==='MANAGER'&&cancelable?`<button class="action-link danger-link" data-unassign="${registration.id}">Bỏ gán</button>`:''}</div></div>`).join('')||'<p class="position-empty">Chưa có nhân viên đăng ký vị trí này.</p>'}</div></section>`;
    }).join(''):'';
    const requestRows=detail.requests.map(request=>`<div class="shift-request-row"><span>${escapeHtml(positionName(request.position_id))}</span><strong>${request.quantity} người · ${escapeHtml(statusLabel[request.status]||request.status)}</strong><button class="action-link" type="button" data-shift-request-detail="${escapeHtml(request.id)}">Chi tiết</button></div>`).join('');
    const knownIds=new Set([...detail.assignedEmployees.map(item=>item.employeeId),...detail.unavailableEmployeeIds,...(staffing?staffing.positions.flatMap(position=>position.registrations.map(item=>item.employee_id)):[])]);
    const assignmentControls=assignable?`<p class="muted">Chọn nhiều nhân viên rồi gán vào ca cùng lúc.</p><div class="assignment-list">${detail.positions.map(position=>{
      const remaining=position.required_count-position.approved_count;
      const candidates=state.employees.filter(employee=>employee.status==='ACTIVE'&&employee.position_id===position.position_id&&!knownIds.has(employee.id));
      return `<div class="assignment-item"><div><strong>${escapeHtml(positionName(position.position_id))}</strong><small>Còn cần ${remaining} người</small></div>${remaining>0?`<div class="assignment-choices">${candidates.map(employee=>`<label class="checkline"><input type="checkbox" data-assign-employee="${escapeHtml(employee.id)}" data-position="${escapeHtml(position.position_id)}"><span>${escapeHtml(employee.full_name)}</span></label>`).join('')||'<small>Không có nhân viên phù hợp.</small>'}</div>`:''}</div>`;
    }).join('')}</div><div class="modal-actions"><button class="button soft" id="assign-selected" type="button" disabled>Gán nhân viên đã chọn</button></div>`:'';
    const statusText=detail.status==='COMPLETE'?'Đã đủ nhân viên':detail.status==='SHORTAGE'?`Còn thiếu ${detail.shortage} nhân viên`:detail.status==='REGISTRATION_OPEN'?'Đang nhận đăng ký':'Chờ kỳ đăng ký';
    const pendingCount=staffing.positions.reduce((total,position)=>total+position.pendingCount,0);
    $('#modal-body').innerHTML=`<div class="shift-detail">
      <div class="shift-detail-summary"><div class="shift-detail-main"><span class="shift-detail-label">${escapeHtml(branchName(state.branchId))}</span><strong>${fullDate(shift.starts_at)} – ${timeText(shift.ends_at)}</strong><small>Hạn đăng ký: ${fullDate(shift.registration_deadline)}</small></div><span class="shift-detail-status ${detail.status==='SHORTAGE'?'warning':''}">${statusText}</span></div>
      <div class="shift-detail-tabs" role="tablist" aria-label="Nội dung chi tiết ca"><button type="button" role="tab" data-detail-tab="registrations">Đăng ký ${pendingCount?`(${pendingCount})`:''}</button><button type="button" role="tab" data-detail-tab="assignments">Gán nhân viên</button><button type="button" role="tab" data-detail-tab="requests">Yêu cầu bổ sung</button></div>
      <section class="shift-detail-pane" data-detail-pane="registrations" role="tabpanel"><div class="shift-position-summary">${detail.positions.map(position=>`<span>${escapeHtml(positionName(position.position_id))} <strong>${position.approved_count}/${position.required_count}</strong></span>`).join('')}</div><div class="position-groups">${groups}</div></section>
      <section class="shift-detail-pane" data-detail-pane="assignments" role="tabpanel">${assignmentControls||'<p class="muted">Không thể gán thêm nhân viên cho ca này.</p>'}</section>
      <section class="shift-detail-pane" data-detail-pane="requests" role="tabpanel"><div class="shift-section-head"><h3>Yêu cầu bổ sung</h3>${canRequest?'<button class="button soft" id="staff-request">+ Gửi yêu cầu</button>':''}</div>${requestRows||'<p class="muted">Chưa có yêu cầu bổ sung cho ca này.</p>'}</section>
      <div class="modal-actions"><button class="button neutral" id="done-registrations">Đóng</button></div></div>`;
    const setDetailTab=tab=>{
      $('#modal-body').querySelectorAll('[data-detail-tab]').forEach(button=>{const selected=button.dataset.detailTab===tab;button.classList.toggle('active',selected);button.setAttribute('aria-selected',String(selected));});
      $('#modal-body').querySelectorAll('[data-detail-pane]').forEach(pane=>pane.hidden=pane.dataset.detailPane!==tab);
    };
    $('#modal-body').querySelectorAll('[data-detail-tab]').forEach(button=>button.onclick=()=>setDetailTab(button.dataset.detailTab));
    setDetailTab(activeTab);
    $('#done-registrations').onclick=closeModal;
    $('#modal-body').querySelectorAll('[data-shift-request-detail]').forEach(button=>button.onclick=()=>{
      const request=detail.requests.find(item=>item.id===button.dataset.shiftRequestDetail);
      if(request)openShiftRequestDetail(shiftId,request);
    });
    if(canRequest)$('#staff-request').onclick=()=>openRequestForm(shiftId);
    const assignmentChecks=[...$('#modal-body').querySelectorAll('[data-assign-employee]')];
    const assignButton=$('#assign-selected');
    if(assignButton){
      assignmentChecks.forEach(input=>input.onchange=()=>{
        const position=detail.positions.find(item=>item.position_id===input.dataset.position);
        const remaining=position.required_count-position.approved_count;
        if(input.checked&&assignmentChecks.filter(item=>item.checked&&item.dataset.position===input.dataset.position).length>remaining){input.checked=false;toast(`Vị trí ${positionName(input.dataset.position)} chỉ còn ${remaining} chỗ`,true);}
        const count=assignmentChecks.filter(item=>item.checked).length;
        assignButton.disabled=!count;assignButton.textContent=count?`Gán ${count} nhân viên đã chọn`:'Gán nhân viên đã chọn';
      });
      assignButton.onclick=async()=>{
        const employeeIds=assignmentChecks.filter(input=>input.checked).map(input=>input.dataset.assignEmployee);
        if(!employeeIds.length)return;
        assignButton.disabled=true;
        try {
          await api('schedule',`${branchBase()}/shifts/${shiftId}/assignments/bulk`,'POST',{employeeIds});
          state.shifts=await api('schedule',`${branchBase()}/shifts`);
          renderShifts();await openRegistrations(shiftId,'assignments');toast(`Đã gán ${employeeIds.length} nhân viên vào ca`);
        }catch(error){toast(error.message,true);assignButton.disabled=false;}
      };
    }
    $('#modal-body').querySelectorAll('[data-unassign]').forEach(button=>button.onclick=async()=>{
      if(!window.confirm('Bỏ gán nhân viên khỏi ca này?'))return;
      button.disabled=true;
      try {
        await api('schedule',`${branchBase()}/shifts/${shiftId}/assignments/${button.dataset.unassign}`,'DELETE');
        state.shifts=await api('schedule',`${branchBase()}/shifts`);
        renderShifts();await openRegistrations(shiftId);toast('Đã bỏ gán nhân viên');
      } catch(error) {toast(error.message,true);button.disabled=false;}
    });
    $('#modal-body').querySelectorAll('[data-cancel-approved]').forEach(button=>button.onclick=async()=>{
      if(!window.confirm('Hủy đăng ký đã duyệt này?'))return;
      button.disabled=true;
      try {
        await api('schedule',`${branchBase()}/shifts/${shiftId}/registrations/${button.dataset.cancelApproved}`,'DELETE');
        state.shifts=await api('schedule',`${branchBase()}/shifts`);
        renderShifts();await openRegistrations(shiftId);toast('Đã hủy đăng ký ca');
      }catch(error){toast(error.message,true);button.disabled=false;}
    });
    $('#modal-body').querySelectorAll('[data-approve],[data-reject]').forEach(button=>button.onclick=async()=>{
      const decision=button.dataset.approve?'APPROVED':'REJECTED';
      const id=button.dataset.approve||button.dataset.reject;
      let reason;
      if(decision==='REJECTED') {
        reason=window.prompt('Nhập lý do từ chối đăng ký:');
        if(reason===null)return;
        reason=reason.trim();
        if(!reason || reason.length>500){toast('Lý do từ chối phải có từ 1 đến 500 ký tự',true);return;}
      } else if(!window.confirm('Duyệt đăng ký ca này?'))return;
      button.disabled=true;
      try {
        await api('schedule',`${branchBase()}/shifts/${shiftId}/registrations/${id}`,'PATCH',{decision,...(reason?{reason}:{})});
        toast(decision==='APPROVED'?'Đã duyệt đăng ký':'Đã từ chối đăng ký');
        state.shifts=await api('schedule',`${branchBase()}/shifts`);
        renderShifts();await openRegistrations(shiftId);
      } catch(error) {toast(error.message,true);button.disabled=false;}
    });
  } catch(error) {toast(error.message,true);closeModal();}
}
function openShiftRequestDetail(shiftId,request) {
  modal('YÊU CẦU BỔ SUNG',`Yêu cầu #${short(request.id)}`,`<div class="detail-pair"><span>Vị trí</span><strong>${escapeHtml(positionName(request.position_id))}</strong></div><div class="detail-pair"><span>Số lượng</span><strong>${request.quantity} người</strong></div><div class="detail-pair"><span>Trạng thái</span><strong>${escapeHtml(statusLabel[request.status]||request.status)}</strong></div><div class="detail-pair"><span>Ngày gửi</span><strong>${fullDate(request.created_at)}</strong></div><div class="detail-pair"><span>Ghi chú</span><strong>${escapeHtml(request.note||'Không có')}</strong></div><div class="modal-actions"><button class="button neutral" id="back-to-shift" type="button">Quay lại ca</button><button class="button primary" id="close-request-detail" type="button">Đóng</button></div>`);
  $('#back-to-shift').onclick=()=>openRegistrations(shiftId,'requests');
  $('#close-request-detail').onclick=closeModal;
}
function openRegistration(shiftId) {
  const shift=state.shifts.find(s=>s.id===shiftId);if(!shift)return;
  const canRegister=!shift.my_status&&registrationOpen(shift)&&new Date(shift.ends_at.replace(' ','T')+'Z')>new Date();
  const canCancel=shift.my_status==='PENDING'&&new Date(shift.starts_at.replace(' ','T')+'Z')>new Date();
  modal('THÔNG TIN CA LÀM',`Ca ${dateText(shift.starts_at)} · ${timeText(shift.starts_at)}–${timeText(shift.ends_at)}`,`<div class="detail-pair"><span>Thời gian</span><strong>${fullDate(shift.starts_at)} – ${timeText(shift.ends_at)}</strong></div><div class="detail-pair"><span>Nhân sự</span><strong>Cần ${shift.required_count} · Đã duyệt ${shift.approved_count||0}</strong></div><div class="detail-pair"><span>Hạn đăng ký</span><strong>${fullDate(shift.registration_deadline)}</strong></div><div class="detail-pair"><span>Đăng ký của bạn</span><strong>${shift.my_status?statusLabel[shift.my_status]:'Chưa đăng ký'}</strong></div>${shift.my_rejection_reason?`<div class="detail-pair"><span>Lý do từ chối</span><strong>${escapeHtml(shift.my_rejection_reason)}</strong></div>`:''}${shift.my_status==='REJECTED'?'<p class="notice warning">Đăng ký của bạn đã bị từ chối. Bạn không thể đăng ký lại ca này.</p>':shift.my_status==='APPROVED'?'<p class="notice">Ca đã được duyệt. Bạn không thể hủy hoặc đăng ký lại.</p>':canRegister||canCancel?'':'<p class="notice warning">Ca này hiện không nhận đăng ký mới.</p>'}<div class="modal-actions"><button class="button neutral" id="cancel-modal">Đóng</button>${canRegister?'<button class="button primary" id="confirm-registration">Đăng ký ca</button>':''}${canCancel?'<button class="button danger" id="cancel-registration">Hủy đăng ký</button>':''}</div>`);
  $('#cancel-modal').onclick=closeModal;
  if(canCancel)$('#cancel-registration').onclick=async()=>{if(!window.confirm('Hủy đăng ký ca đang chờ duyệt?'))return;const button=$('#cancel-registration');button.disabled=true;try{await api('schedule',`/shifts/${shiftId}/registrations/me`,'DELETE');state.shifts=await api('schedule',`${branchBase()}/shifts`);closeModal();renderShifts();toast('Đã hủy đăng ký ca');}catch(error){toast(error.message,true);button.disabled=false;}};
  if(canRegister)$('#confirm-registration').onclick=async()=>{const button=$('#confirm-registration');button.disabled=true;try{await api('schedule',`/shifts/${shiftId}/registrations`,'POST',{});shift.my_status='PENDING';shift.pending_count=Number(shift.pending_count||0)+1;closeModal();renderShifts();toast('Đăng ký ca thành công, đang chờ duyệt');}catch(error){toast(error.message,true);button.disabled=false;}};
}
function renderRequests() {
  const owner=state.role==='OWNER';
  $('#content').innerHTML=heading('ĐIỀU PHỐI NHÂN SỰ',owner?'Yêu cầu điều phối nhân viên':'Yêu cầu nhân sự',owner?'Yêu cầu bổ sung từ các chi nhánh trong chuỗi.':`Chọn một ca trong lịch ${branchName(state.branchId)}, xem chi tiết ca rồi gửi yêu cầu bổ sung.`)+
    `<section class="stats-grid">${stat('Tổng yêu cầu',state.requests.length,'Đã ghi nhận','▤')}${stat('Chờ xử lý',state.requests.filter(r=>r.status==='PENDING').length,'Đang chờ chủ chuỗi','◷')}${stat('Đã duyệt',state.requests.filter(r=>r.status==='APPROVED').length,'Đã được xử lý','✓')}${stat('Từ chối',state.requests.filter(r=>r.status==='REJECTED').length,'Không được chấp thuận','×')}</section>`+
    `<section class="panel"><div class="panel-head"><div><h2>Danh sách yêu cầu</h2><p>${owner?'Tổng hợp yêu cầu từ toàn chuỗi':'Các yêu cầu của chi nhánh'}</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Mã yêu cầu</th><th>Chi nhánh</th><th>Ca làm</th><th>Vị trí</th><th>Số lượng</th><th>Ngày gửi</th><th>Trạng thái</th><th></th></tr></thead><tbody>${state.requests.map(r=>`<tr><td><strong>#${escapeHtml(short(r.id))}</strong></td><td>${escapeHtml(branchName(r.branch_id))}</td><td>${escapeHtml(short(r.shift_id))}</td><td>${escapeHtml(positionName(r.position_id))}</td><td>${r.quantity}</td><td>${fullDate(r.created_at)}</td><td>${badge(r.status)}</td><td><button class="action-link" data-request-detail="${r.id}">Chi tiết</button></td></tr>`).join('')||'<tr><td colspan="8" class="empty"><span class="empty-icon">↗</span>Chưa có yêu cầu bổ sung</td></tr>'}</tbody></table></div></section>`;
  $('#content').querySelectorAll('[data-request-detail]').forEach(button=>button.onclick=()=>openRequestDetail(button.dataset.requestDetail));
}
function openRequestDetail(id) {
  const r=state.requests.find(item=>item.id===id);if(!r)return;
  modal('CHI TIẾT YÊU CẦU',`Yêu cầu #${short(r.id)}`,`<div class="detail-pair"><span>Chi nhánh</span><strong>${escapeHtml(branchName(r.branch_id))}</strong></div><div class="detail-pair"><span>Mã ca</span><strong>${escapeHtml(r.shift_id)}</strong></div><div class="detail-pair"><span>Vị trí</span><strong>${escapeHtml(positionName(r.position_id))}</strong></div><div class="detail-pair"><span>Số lượng</span><strong>${r.quantity}</strong></div><div class="detail-pair"><span>Ghi chú</span><strong>${escapeHtml(r.note || 'Không có')}</strong></div><div class="detail-pair"><span>Trạng thái</span><strong>${statusLabel[r.status] || r.status}</strong></div><div class="modal-actions"><button class="button neutral" id="detail-close">Đóng</button></div>`);$('#detail-close').onclick=closeModal;
}
function openRequestForm(shiftId) {
  const shift=state.shifts.find(item=>item.id===shiftId);
  if(!shift || new Date(shift.starts_at.replace(' ','T')+'Z')<=new Date() || !calendarDays('current').includes(shiftDate(shift.starts_at))){toast('Chỉ gửi yêu cầu bổ sung cho ca chưa bắt đầu thuộc tuần hiện tại.',true);return;}
  const requested=new Set(state.requests.filter(item=>item.shift_id===shiftId).map(item=>item.position_id));
  modal('ĐIỀU PHỐI NHÂN SỰ','Gửi yêu cầu nhân sự',`<form id="request-form" novalidate><div class="form-grid"><div class="full notice">${escapeHtml(branchName(state.branchId))} · Ca ${dateText(shift.starts_at)} · ${timeText(shift.starts_at)}–${timeText(shift.ends_at)} · Tối đa 5 người mỗi vị trí.</div>${fixedPositions.map(([id,name])=>requested.has(id)?`<label>${escapeHtml(name)}<input type="number" value="0" disabled><small>Vị trí này đã được yêu cầu bổ sung cho ca.</small></label>`:field(`quantity_${id}`,`Số ${name} cần bổ sung`,'number',0,true,'min="0" max="5" step="1"')).join('')}<label class="full">Ghi chú<textarea name="note" maxlength="2000" placeholder="Mô tả lý do hoặc yêu cầu thêm…"></textarea></label></div><div class="modal-actions"><button class="button neutral" id="cancel-modal" type="button">Hủy</button><button class="button primary" type="submit" ${requested.size===fixedPositions.length?'disabled':''}>Gửi yêu cầu</button></div></form>`);
  $('#cancel-modal').onclick=closeModal;
  const form=$('#request-form');
  const quantityInputs=[...form.querySelectorAll('input[name^="quantity_"]')];
  function checkQuantity(input) {
    const valid=!input.validity.badInput&&/^(?:0|[1-5])$/.test(input.value.trim());
    const message=valid?'':'Nhập số nguyên từ 0 đến 5.';
    input.setCustomValidity(message);
    let note=input.parentElement.querySelector('.field-error');
    if(!note){note=document.createElement('small');note.className='field-error';input.parentElement.append(note);}
    note.textContent=message;
    return valid;
  }
  quantityInputs.forEach(input=>{input.addEventListener('blur',()=>checkQuantity(input));input.addEventListener('input',()=>{input.setCustomValidity('');const note=input.parentElement.querySelector('.field-error');if(note)note.textContent='';});});
  form.onsubmit=async event=>{event.preventDefault();if(quantityInputs.map(checkQuantity).includes(false))return;const button=event.submitter;button.disabled=true;const data=Object.fromEntries(new FormData(form));data.positionQuantities=fixedPositions.filter(([id])=>!requested.has(id)).map(([id])=>({positionId:id,quantity:Number(data[`quantity_${id}`])}));for(const [id] of fixedPositions)delete data[`quantity_${id}`];try{if(!data.positionQuantities.some(item=>item.quantity>0))throw new Error('Cần nhập số lượng lớn hơn 0 cho ít nhất một vị trí.');await api('schedule',`${branchBase()}/shifts/${shiftId}/staff-requests`,'POST',data);closeModal();toast('Gửi yêu cầu bổ sung nhân viên thành công');await navigate('shifts');await openRegistrations(shiftId,'requests');}catch(error){toast(error.message,true);button.disabled=false;}};
}

$('#modal-close').onclick=closeModal;
$('#modal').onclick=event=>{if(event.target.id==='modal')closeModal();};
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeModal();});
$('#retry-connection').onclick=checkConnection;
checkConnection();
setInterval(checkConnection,12000);
async function startHr() {
  if (!state.token) {logout();return;}
  try {
    const response=await fetch('/api/v1/auth/me',{headers:{authorization:`Bearer ${state.token}`}});
    if (!response.ok) throw new Error('Phiên đăng nhập không hợp lệ');
    const account=(await response.json()).data;
    state.role=account.role==='QUAN_LY_CHI_NHANH'?'MANAGER':account.role==='CHU_CHUOI'?'OWNER':'EMPLOYEE';
    state.branchId=account.branchId;
    state.profile={...account,branchName:account.branchName||branchName(account.branchId)};
    const requested=new URLSearchParams(location.search).get('view');
    state.view=state.role==='MANAGER'?(requested==='shifts'?'shifts':requested==='requests'?'requests':'employees'):state.role==='OWNER'?'requests':'shifts';
    showApp();await navigate(state.view);
  } catch {logout();}
}
startHr();
