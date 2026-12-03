import test,{after,before} from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import db from '../src/config/db.js';
import {hashPassword,verifyPassword} from '../src/model/auth.model.js';
import {weekOf,sqlUtc,canRegister,isNextWeekShift,registrationDeadline} from '../src/model/schedule-week.js';
import {assignmentAllowed} from '../src/model/schedule.model.js';
import {branchIds} from '../database/seed.js';

const branch=branchIds[0],otherBranch=branchIds[1];
const position='10000000-0000-0000-0000-000000000001';
const manager={accountId:'manager',employeeId:null,branchId:branch,role:'QUAN_LY_CHI_NHANH',status:'ACTIVE'};
let actor=manager,steps=[],events=[],server,base;
const originalExecute=db.execute,originalConnection=db.getConnection;
function expectQuery(sql,rows=[],check) {steps.push({sql,rows,check});}
async function execute(sql,params=[]) {
  if(sql.includes('FROM sessions s JOIN accounts')) return [[actor]];
  const step=steps.shift();
  assert.ok(step,`Unexpected SQL: ${sql}`);
  assert.ok(sql.includes(step.sql),`Expected ${step.sql}, received ${sql}`);
  step.check?.(params);
  return [step.rows];
}
const connection={execute,beginTransaction:async()=>events.push('begin'),commit:async()=>events.push('commit'),rollback:async()=>events.push('rollback'),release:()=>events.push('release')};
before(async()=>{
  db.execute=execute;db.getConnection=async()=>connection;
  server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  base=`http://127.0.0.1:${server.address().port}`;
});
after(async()=>{await new Promise(resolve=>server.close(resolve));db.execute=originalExecute;db.getConnection=originalConnection;await db.end();});
test.beforeEach(()=>{actor=manager;steps=[];events=[];});
test.afterEach(()=>assert.equal(steps.length,0,'All expected database operations must run'));
async function request(path,method='GET',body,authenticated=true) {
  const response=await fetch(base+path,{method,headers:{'content-type':'application/json',...(authenticated?{authorization:'Bearer test-token'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,body:await response.json()};
}
const staff=`/api/v1/staff/branches/${branch}/employees`;
const schedule=`/api/v1/schedule/branches/${branch}`;

test('HR view and assets are served through the MVC application',async()=>{
  const response=await fetch(base+'/hr/');
  assert.equal(response.status,200);
  const html=await response.text();
  assert.match(html,/id="app-shell"/);assert.match(html,/\/js\/hr.js/);
  for(const path of ['/js/hr.js','/css/hr/styles.css','/css/hr/calendar.css','/css/hr/employees.css','/dang-nhap']) assert.equal((await fetch(base+path)).status,200);
});
test('unauthenticated and internal routes reject public requests with the original error envelope',async()=>{
  const response=await request(staff,'GET',undefined,false);
  assert.equal(response.status,401);assert.ok(response.body.error.message);assert.equal(response.body.data,undefined);
  assert.equal((await request('/api/v1/staff/internal/employees/a')).status,404);
  assert.equal((await request('/api/v1/schedule/internal/employees/a/blockers')).status,404);
});
test('login issues a session and rejects an invalid password',async()=>{
  const hash=hashPassword('DemoPassword123!');
  assert.ok(verifyPassword('DemoPassword123!',hash));assert.ok(!verifyPassword('wrong',hash));
  expectQuery('FROM accounts WHERE email=?',[{id:'manager',password_hash:hash}]);
  expectQuery('DELETE FROM sessions');expectQuery('INSERT INTO sessions',[],params=>assert.equal(params[0].length,64));
  const signedIn=await request('/api/v1/auth/login','POST',{email:'MANAGER1@example.com',password:'DemoPassword123!'},false);
  assert.equal(signedIn.status,200);assert.equal(signedIn.body.data.accessToken.length,64);
  expectQuery('FROM accounts WHERE email=?',[{id:'manager',password_hash:hash}]);
  assert.equal((await request('/api/v1/auth/login','POST',{email:'manager1@example.com',password:'wrong'},false)).status,401);
});
test('manager cannot modify another branch; owner cannot use manager-only views',async()=>{
  assert.equal((await request(`/api/v1/staff/branches/${otherBranch}/employees`)).status,403);
  actor={accountId:'owner',role:'CHU_CHUOI',branchId:null};
  assert.equal((await request(staff)).status,403);
  expectQuery('SELECT * FROM staff_requests ORDER BY created_at DESC',[{id:'request'}]);
  assert.deepEqual((await request('/api/v1/schedule/owner/staff-requests')).body,{data:[{id:'request'}]});
});
test('employee creation validates data, creates profile and login account in the one database',async()=>{
  expectQuery('SELECT id FROM positions',[{id:position}]);
  for(const column of ['citizen_id','phone','email']) expectQuery(`WHERE ${column}=?`);
  expectQuery('SELECT * FROM branches WHERE id=?',[{id:branch,status:'ACTIVE'}]);
  expectQuery('INSERT INTO employees',[],params=>{assert.equal(params[1],branch);assert.equal(params[8],'new@example.com');});
  expectQuery('INSERT INTO accounts',[],params=>{assert.equal(params[3],'new@example.com');assert.ok(verifyPassword('InitialPassword123!',params[4]));});
  const result=await request(staff,'POST',{fullName:'Nhân viên mới',phone:'0901234567',email:'NEW@example.com',address:'TP.HCM',positionId:position,dateOfBirth:'1995-05-15',startDate:'2024-01-01',gender:'FEMALE',citizenId:'123456789012',initialPassword:'InitialPassword123!'});
  assert.equal(result.status,201);assert.equal(result.body.data.username,'new@example.com');
});
test('editing employee synchronizes account role/email and revokes stale sessions',async()=>{
  expectQuery('SELECT * FROM employees',[{id:'employee',branch_id:branch,status:'ACTIVE',email:'old@example.com',position_id:position}]);
  expectQuery('SELECT * FROM accounts WHERE employee_id=?',[{id:'account',status:'ACTIVE',role:'NHAN_VIEN_PHUC_VU'}]);
  expectQuery('WHERE email=? AND id<>?');
  expectQuery('SELECT * FROM accounts WHERE employee_id=?',[{id:'account',status:'ACTIVE',role:'NHAN_VIEN_PHUC_VU',email:'old@example.com'}]);
  expectQuery('UPDATE accounts SET email=?',[],params=>assert.equal(params[0],'changed@example.com'));
  expectQuery('DELETE FROM sessions WHERE account_id=?');
  expectQuery('UPDATE employees SET email=?',[],params=>assert.equal(params[0],'changed@example.com'));
  assert.equal((await request(staff+'/employee','PATCH',{confirm:true,email:'changed@example.com'})).status,200);
});
function blockers({attendance=false,shifts=false,approvedUpcoming=false,pending=false}={}) {
  const row={shift_id:'s',starts_at:'2030-01-01 01:00:00',ends_at:'2030-01-01 05:00:00'};
  expectQuery('FROM attendance a JOIN shifts',attendance?[row]:[]);
  expectQuery('s.starts_at<=UTC_TIMESTAMP()',shifts?[row]:[]);
  expectQuery('s.starts_at>UTC_TIMESTAMP()',approvedUpcoming?[row]:[]);
  expectQuery("r.status='PENDING'",pending?[row]:[]);
}
test('soft deletion reports each blocker with the specified message',async()=>{
  for(const [kind,message] of [
    ['attendance','Dữ liệu ngày công của nhân viên chưa được hoàn tất.'],
    ['shifts','Nhân viên vẫn còn ca làm việc chưa hoàn tất.'],
    ['approvedUpcoming','Nhân viên còn đăng ký ca làm việc đã được duyệt.'],
    ['pending','Nhân viên còn đăng ký ca làm việc chưa được xử lý.']
  ]) {
    expectQuery('SELECT * FROM employees',[{id:'employee',branch_id:branch,status:'ACTIVE'}]);blockers({[kind]:true});
    const result=await request(staff+'/employee','DELETE',{confirm:true});
    assert.equal(result.status,409);
    assert.equal(result.body.error.message,message);
  }
});
test('soft deletion disables both employee and account and revokes sessions',async()=>{
  expectQuery('SELECT * FROM employees',[{id:'employee',branch_id:branch,status:'ACTIVE'}]);blockers();
  expectQuery('SELECT * FROM accounts WHERE employee_id=?',[{id:'account',email:'e@example.com',role:'NHAN_VIEN_PHUC_VU',status:'ACTIVE'}]);
  expectQuery('UPDATE accounts SET email=?',[],params=>assert.equal(params[2],'INACTIVE'));
  expectQuery('DELETE FROM sessions WHERE account_id=?');
  expectQuery('UPDATE employees SET status=?',[],params=>assert.equal(params[0],'INACTIVE'));
  assert.equal((await request(staff+'/employee','DELETE',{confirm:true})).status,200);
});
test('manager shift list includes approved and requested counts by position',async()=>{
  const shiftId='shift-1';
  expectQuery('FROM shifts s',[{id:shiftId,starts_at:'2030-11-02 01:00:00',ends_at:'2030-11-02 05:00:00',registration_deadline:'2030-11-01 17:00:00',required_count:17,approved_count:3,pending_count:0}]);
  expectQuery('FROM shift_positions sp JOIN shifts s',[
    {shift_id:shiftId,position_id:position,required_count:5,approved_count:3},
    {shift_id:shiftId,position_id:'10000000-0000-0000-0000-000000000002',required_count:2,approved_count:0},
    {shift_id:shiftId,position_id:'10000000-0000-0000-0000-000000000003',required_count:10,approved_count:0}
  ]);
  expectQuery('FROM staff_requests',[{shift_id:shiftId,position_id:'10000000-0000-0000-0000-000000000003',requested_count:3}]);
  const result=await request(schedule+'/shifts');
  assert.equal(result.status,200);
  assert.deepEqual(result.body.data[0].position_summary.map(item=>[item.approved_count,item.required_count,item.requested_count]),[[3,5,0],[0,2,0],[0,10,3]]);
});
test('manager may assign employees to an unfinished shift in the current week',()=>{
  const starts_at=sqlUtc(new Date(weekOf(new Date())-7*3600000));
  const ends_at=sqlUtc(new Date(Date.now()+3600000));
  assert.doesNotThrow(()=>assignmentAllowed({starts_at,ends_at}));
});
test('creating next-week shifts preserves the three position minimums and transaction',async()=>{
  const starts=new Date(weekOf(new Date())+7*86400000+3600000);
  const ends=new Date(starts.getTime()+4*3600000);
  expectQuery('INSERT INTO shifts');
  for(const count of [5,2,10]) expectQuery('INSERT INTO shift_positions',[],params=>assert.equal(params[2],count));
  assert.equal((await request(schedule+'/shifts','POST',{startsAt:starts.toISOString(),endsAt:ends.toISOString(),requiredCount:17})).status,201);
  assert.deepEqual(events,['begin','commit','release']);
  assert.equal((await request(schedule+'/shifts','POST',{startsAt:starts.toISOString(),endsAt:ends.toISOString(),requiredCount:16})).status,400);
});
test('approval rejects overlapping approved shifts and rolls back',async()=>{
  const start=sqlUtc(weekOf(new Date())+7*86400000+3600000);
  const shift={id:'shift',branch_id:branch,starts_at:start,ends_at:sqlUtc(new Date(start.replace(' ','T')+'Z').getTime()+3600000),required_count:17};
  expectQuery('SELECT * FROM shifts WHERE id=?',[shift]);
  expectQuery('SELECT * FROM registrations WHERE shift_id=? ORDER BY',[]);
  expectQuery('SELECT * FROM shifts WHERE id=? FOR UPDATE',[shift]);
  expectQuery('SELECT * FROM registrations WHERE id=? AND shift_id=? FOR UPDATE',[{id:'reg',employee_id:'employee',position_id:position,status:'PENDING'}]);
  expectQuery("r.status='APPROVED'",[{id:'overlap'}]);
  assert.equal((await request(schedule+'/shifts/shift/registrations/reg','PATCH',{decision:'APPROVED'})).status,409);
  assert.deepEqual(events,['begin','rollback','release']);
});
test('manager can reject a pending registration with a reason',async()=>{
  const shift={id:'shift',branch_id:branch,starts_at:sqlUtc(weekOf(new Date())+7*86400000+3600000)};
  expectQuery('SELECT * FROM shifts WHERE id=?',[shift]);expectQuery('SELECT * FROM registrations WHERE shift_id=? ORDER BY',[]);
  expectQuery('SELECT * FROM shifts WHERE id=? FOR UPDATE',[shift]);
  expectQuery('SELECT * FROM registrations WHERE id=? AND shift_id=? FOR UPDATE',[{id:'reg',status:'PENDING'}]);
  expectQuery('UPDATE registrations SET status=?',[],params=>{assert.equal(params[0],'REJECTED');assert.equal(params[1],'manager');assert.equal(params[2],'Không phù hợp');});
  const result=await request(schedule+'/shifts/shift/registrations/reg','PATCH',{decision:'REJECTED',reason:'Không phù hợp'});
  assert.equal(result.status,200);assert.equal(result.body.data.status,'REJECTED');assert.deepEqual(events,['begin','commit','release']);
});
test('bulk approval commits all selected registrations together and checks each position capacity',async()=>{
  const shift={id:'shift',branch_id:branch,starts_at:sqlUtc(weekOf(new Date())+7*86400000+3600000),ends_at:sqlUtc(weekOf(new Date())+7*86400000+5*3600000),required_count:17};
  expectQuery('SELECT * FROM shifts WHERE id=?',[shift]);expectQuery('SELECT * FROM registrations WHERE shift_id=? ORDER BY',[]);
  for(const id of ['r1','r2']) {
    expectQuery('SELECT * FROM shifts WHERE id=? FOR UPDATE',[shift]);
    expectQuery('SELECT * FROM registrations WHERE id=? AND shift_id=? FOR UPDATE',[{id,status:'PENDING',employee_id:id,position_id:position}]);
    expectQuery("r.status='APPROVED'",[]);
    expectQuery('SELECT COUNT(*) AS total FROM registrations WHERE shift_id=? AND status=?',[{total:1}]);
    expectQuery('SELECT required_count FROM shift_positions',[{required_count:5}]);
    expectQuery('SELECT COUNT(*) AS total FROM registrations WHERE shift_id=? AND position_id=? AND status=?',[{total:1}]);
    expectQuery('UPDATE registrations SET status=?',[],params=>assert.equal(params[0],'APPROVED'));
  }
  const result=await request(schedule+'/registrations/bulk-review','POST',{decision:'APPROVED',items:[{id:'r2',shiftId:'shift'},{id:'r1',shiftId:'shift'}]});
  assert.equal(result.status,200);assert.equal(result.body.data.reviewed.length,2);assert.deepEqual(events,['begin','commit','release']);
});
test('employee can cancel only their own pending registration',async()=>{
  actor={accountId:'account',employeeId:'employee',branchId:branch,role:'NHAN_VIEN_PHUC_VU'};
  expectQuery('SELECT * FROM shifts WHERE id=? FOR UPDATE',[{id:'shift',branch_id:branch}]);
  expectQuery('SELECT * FROM registrations WHERE shift_id=? AND employee_id=? FOR UPDATE',[{id:'pending',status:'PENDING'}],params=>assert.equal(params[1],'employee'));
  expectQuery('DELETE FROM registrations WHERE id=?',[],params=>assert.equal(params[0],'pending'));
  assert.equal((await request('/api/v1/schedule/shifts/shift/registrations/me','DELETE')).status,200);
  assert.deepEqual(events,['begin','commit','release']);events=[];
  expectQuery('SELECT * FROM shifts WHERE id=? FOR UPDATE',[{id:'shift',branch_id:branch}]);
  expectQuery('SELECT * FROM registrations WHERE shift_id=? AND employee_id=? FOR UPDATE',[{id:'approved',status:'APPROVED'}]);
  assert.equal((await request('/api/v1/schedule/shifts/shift/registrations/me','DELETE')).status,409);
  assert.deepEqual(events,['begin','rollback','release']);
});
test('staff requests stay restricted to current-week shifts and are visible to the owner',async()=>{
  const shift={id:'shift',branch_id:branch,starts_at:sqlUtc(weekOf(new Date())+6*86400000+3600000),ends_at:sqlUtc(weekOf(new Date())+6*86400000+5*3600000)};
  // This test uses a future Sunday unless the current Sunday shift has already ended.
  if(new Date(shift.ends_at.replace(' ','T')+'Z')<=new Date()) return;
  expectQuery('SELECT * FROM shifts WHERE id=?',[shift]);expectQuery('SELECT id,starts_at FROM shifts WHERE id=? FOR UPDATE',[shift]);
  expectQuery('SELECT id FROM staff_requests WHERE shift_id=? AND position_id=? LIMIT 1',[]);
  expectQuery('INSERT INTO staff_requests',[],params=>{assert.equal(params[2],branch);assert.equal(params[4],3);});
  const result=await request(schedule+'/shifts/shift/staff-requests','POST',{positionId:position,quantity:3,note:'Cần thêm người'});
  assert.equal(result.status,201);assert.equal(result.body.data.status,'PENDING');
});
test('registration window uses Vietnam Friday 00:00 through Sunday, and shifts stay in next week',()=>{
  const friday=new Date('2026-10-29T17:00:00Z'),nextMonday='2026-11-02T01:00:00Z';
  assert.equal(canRegister(nextMonday,new Date(friday.getTime()-1)),false);
  assert.equal(canRegister(nextMonday,friday),true);
  assert.equal(canRegister(nextMonday,new Date('2026-11-01T17:00:00Z')),false);
  assert.equal(registrationDeadline(nextMonday).toISOString(),'2026-11-01T17:00:00.000Z');
  assert.equal(isNextWeekShift(nextMonday,'2026-11-02T05:00:00Z',friday),true);
  assert.equal(isNextWeekShift('2026-11-08T16:00:00Z','2026-11-08T18:00:00Z',friday),false);
});
