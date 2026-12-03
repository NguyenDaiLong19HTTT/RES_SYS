import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const base=process.env.UI_BASE_URL||'http://127.0.0.1:3000';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
await mkdir('.local/ui-review',{recursive:true});
const errors=[];
async function login(email,viewport={width:1440,height:1000}) {
  const context=await browser.newContext({viewport});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/dang-nhap');
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByLabel('Mật khẩu',{exact:true}).fill(process.env.UI_TEST_PASSWORD||'DemoPassword123!');
  await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();
  await page.waitForURL(url=>!url.pathname.includes('dang-nhap'));
  await page.locator(email==='employee1@example.com'?'.table-workspace':'.ws-sidebar').waitFor();
  return {page,context};
}
const screenshot=(page,name)=>page.screenshot({path:`.local/ui-review/${name}.png`,fullPage:true,animations:'disabled'});
const ownerLabels=['Quản lý món ăn','Yêu cầu điều phối nhân viên','Yêu cầu điều phối nguyên liệu'];
try {
  const loginContext=await browser.newContext({viewport:{width:1440,height:1000}}),loginPage=await loginContext.newPage();
  await loginPage.goto(base+'/dang-nhap');
  assert.equal(await loginPage.getByRole('heading',{name:'Đăng nhập',exact:true}).count(),1);
  assert.equal(await loginPage.locator('body').textContent().then(text=>text.includes('??ng nh?p')),false);
  await screenshot(loginPage,'login');await loginContext.close();

  const owner=await login('owner@example.com');
  assert.match(owner.page.url(),/\/app\/mon-an$/);
  assert.deepEqual(await owner.page.locator('.ws-navigation>a').allTextContents(),ownerLabels);
  await screenshot(owner.page,'owner-menu');
  await owner.page.locator('.ws-navigation').getByRole('link',{name:ownerLabels[1],exact:true}).click();
  await owner.page.getByRole('heading',{name:'Yêu cầu điều phối nhân viên',exact:true}).waitFor();
  assert.deepEqual(await owner.page.locator('.ws-navigation>a').allTextContents(),ownerLabels);
  await screenshot(owner.page,'owner-staff-requests');
  await owner.page.locator('.ws-navigation').getByRole('link',{name:ownerLabels[2],exact:true}).click();
  await owner.page.getByRole('heading',{name:'Điều phối nguyên liệu',exact:true}).waitFor();
  assert.deepEqual(await owner.page.locator('.ws-navigation>a').allTextContents(),ownerLabels);
  await screenshot(owner.page,'owner-materials');
  const ownerStyle=await owner.page.locator('.ws-sidebar').evaluate(el=>({width:getComputedStyle(el).width,color:getComputedStyle(el).backgroundColor,font:getComputedStyle(el).fontFamily,navTop:el.querySelector('.ws-navigation').getBoundingClientRect().top}));

  const manager=await login('manager1@example.com');
  assert.match(manager.page.url(),/\/app$/);
  assert.equal(await manager.page.locator('.ws-module-card').count(),2);
  assert.equal(await manager.page.locator('.ws-nav-group[open]').count(),0);
  await screenshot(manager.page,'manager-home');
  await manager.page.locator('[data-module=staff]').click();
  assert.equal(await manager.page.locator('[data-nav-group=staff]').getAttribute('open'),'');
  assert.equal(await manager.page.locator('#module-detail .ws-shortcuts a').count(),3);
  await manager.page.locator('#module-detail').getByRole('link',{name:'Hồ sơ nhân viên'}).click();
  await manager.page.getByRole('heading',{name:'Quản lý nhân viên',exact:true}).waitFor();
  assert.equal(await manager.page.locator('[data-nav-group=staff]').getAttribute('open'),'');
  await screenshot(manager.page,'manager-employees');
  await manager.page.locator('[data-nav-group=stock]>summary').click();
  await manager.page.locator('[data-nav-group=stock]').getByRole('link',{name:'Tồn kho',exact:true}).click();
  await manager.page.getByRole('heading',{name:'Tồn kho',exact:true}).waitFor();
  assert.equal(await manager.page.locator('[data-nav-group=stock]').getAttribute('open'),'');
  assert.deepEqual(await manager.page.locator('.ws-sidebar').evaluate(el=>({width:getComputedStyle(el).width,color:getComputedStyle(el).backgroundColor,font:getComputedStyle(el).fontFamily,navTop:el.querySelector('.ws-navigation').getBoundingClientRect().top})),ownerStyle);
  await screenshot(manager.page,'manager-stock');
  await manager.page.goto(base+'/orders');
  await manager.page.locator('.table-card').first().click();
  await manager.page.getByText('Chế độ xem',{exact:true}).waitFor();
  assert.equal(await manager.page.locator('[data-add-dish]').count(),0);
  assert.equal(await manager.page.locator('#confirm-form').count(),0);
  await screenshot(manager.page,'manager-order-readonly');

  const employee=await login('employee1@example.com');
  assert.match(employee.page.url(),/\/orders\/?$/);
  await screenshot(employee.page,'employee-order-tables');
  await employee.page.locator('.table-card').first().click();
  await employee.page.getByRole('heading',{name:'Thực đơn',exact:true}).waitFor();
  await screenshot(employee.page,'employee-order-pos');
  const add=employee.page.locator('[data-add-dish]').first();
  await add.click();await employee.page.locator('#quantity').fill('2');
  await employee.page.getByRole('button',{name:'Thêm vào giỏ',exact:true}).click();
  assert.equal(await employee.page.locator('#confirm-order').isEnabled(),true);
  await employee.page.getByRole('button',{name:'Bỏ món chờ',exact:true}).click();
  assert.equal(await employee.page.locator('#confirm-order').isEnabled(),false);
  await employee.page.getByRole('link',{name:'Chọn lại bàn'}).click();
  await employee.page.goto(base+'/hr/?view=shifts');
  await employee.page.locator('.ws-sidebar').waitFor();
  assert.equal(await employee.page.locator('.ws-nav-group').count(),0);
  assert.equal(await employee.page.locator('.ws-navigation').getByRole('link',{name:'Lịch làm việc',exact:true}).count(),1);
  await screenshot(employee.page,'employee-shifts');

  const reception=await login('employee7@example.com');
  assert.match(reception.page.url(),/\/payments\/?$/);
  await reception.page.getByRole('heading',{name:'Thanh toán tại quầy',exact:true}).waitFor();
  await screenshot(reception.page,'reception-payments');
  await reception.page.goto(base+'/payments/history');
  await reception.page.locator('.ws-sidebar').waitFor();
  await reception.page.goto(base+'/payments/revenue');
  await reception.page.locator('.ws-sidebar').waitFor();

  const mobile=await login('owner@example.com',{width:390,height:844});
  await mobile.page.getByRole('button',{name:'Mở hoặc đóng menu'}).click();
  assert.equal(await mobile.page.locator('.ws-sidebar.open').count(),1);
  await screenshot(mobile.page,'mobile-menu');
  await mobile.page.getByRole('button',{name:'Đóng menu',exact:true}).click();
  assert.ok(await mobile.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mobile layout must not overflow horizontally');
  await screenshot(mobile.page,'mobile-owner');
  assert.deepEqual(errors,[],'No browser JavaScript errors');
  console.log('UI checks passed: login/role navigation, owner and manager workspaces, server POS and temporary cart, manager read-only order view, mobile navigation, no JavaScript errors.');
  for(const item of [owner,manager,employee,reception,mobile]) {
    await item.page.evaluate(async()=>{const token=sessionStorage.getItem('accessToken');if(token)await fetch('/api/v1/auth/logout',{method:'POST',headers:{authorization:`Bearer ${token}`}});});
    await item.context.close();
  }
} catch(error) {console.error('Browser errors:',errors);throw error;} finally {await browser.close();}
