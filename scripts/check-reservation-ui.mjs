import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const base=process.env.UI_BASE_URL||'http://127.0.0.1:3000';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
await mkdir('.local/ui-review',{recursive:true});
const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
page.on('pageerror',error=>errors.push(error.message));
const shot=name=>page.screenshot({path:`.local/ui-review/reservation-${name}.png`,fullPage:true});
try {
  await page.goto(base+'/dat-ban');await page.locator('.branch-card').first().waitFor();
  assert.equal(await page.locator('.branch-card:disabled').count(),1);await shot('branches');
  await page.locator('.branch-card').filter({hasText:'Quận 1'}).click();
  await page.getByLabel('Họ và tên *',{exact:true}).fill('Nguyễn Văn Kiểm Thử');
  await page.getByLabel(/^Số điện thoại/).fill('0901234567');
  const tomorrow=new Date(Date.now()+86400000);const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(tomorrow);
  await page.getByLabel('Ngày *',{exact:true}).fill(date);await page.getByLabel(/^Giờ đến/).selectOption('18:00');
  await page.getByRole('button',{name:'Tiếp tục',exact:true}).click();await page.getByRole('button',{name:'Gửi đơn đặt bàn',exact:true}).waitFor();await shot('public-review');
  // Do not submit: all review/management checks below are read-only.
  await page.goto(base+'/dang-nhap');await page.getByLabel('Email',{exact:true}).fill('employee7@example.com');await page.getByLabel('Mật khẩu',{exact:true}).fill(process.env.UI_TEST_PASSWORD||'DemoPassword123!');await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();await page.waitForURL('**/payments');
  await page.goto(base+'/app/dat-ban');await page.getByRole('heading',{name:'Quản lý đặt bàn',exact:true}).waitFor();
  await page.getByText('DB-DEMO-0001',{exact:true}).first().waitFor();await shot('staff-list');
  assert.equal(await page.locator('.ws-navigation').getByRole('link',{name:'Lịch làm việc',exact:true}).count(),0);
  assert.equal(await page.locator('.ws-navigation').getByRole('link',{name:'Thực đơn',exact:true}).count(),0);
  await page.getByText('DB-DEMO-0001',{exact:true}).first().click();await page.getByRole('button',{name:'Xác nhận đơn',exact:true}).click();await page.getByRole('heading',{name:'Chọn bàn cho đơn',exact:true}).waitFor();await page.locator('.table-options').waitFor();await shot('confirm-preview');
  await page.goto(base+'/app/dat-ban/lich-ban');await page.getByRole('heading',{name:'Lịch bàn',exact:true}).waitFor();await shot('schedule');
  await page.goto(base+'/app/dat-ban/thong-bao');await page.getByRole('heading',{name:'Hộp thư thông báo',exact:true}).waitFor();await shot('notifications');
  await page.setViewportSize({width:390,height:844});await page.goto(base+'/app/dat-ban');await page.getByRole('heading',{name:'Quản lý đặt bàn',exact:true}).waitFor();await shot('mobile');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Reservation screen must fit mobile');
  assert.deepEqual(errors,[]);console.log('Reservation UI passed: original public form/review, staff list and confirmation preview, schedule, notifications, common reception navigation and mobile. No bookings were submitted or changed.');
} finally {await context.close();await browser.close();}
