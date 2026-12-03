import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import db from '../src/config/db.js';
import {orderDatabase} from './helpers/order-db.js';
let server,base,fake;
const original={execute:db.execute,query:db.query,getConnection:db.getConnection};
before(async()=>{server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}`;});
after(async()=>{await new Promise(resolve=>server.close(resolve));Object.assign(db,original);await db.end();});
beforeEach(()=>{fake=orderDatabase();db.execute=async(sql,params)=>sql.startsWith('SELECT id,name,status,address')?[[{id:'11111111-1111-4111-8111-111111111111',name:'Quận 1',status:'ACTIVE',accepts_reservations:1}]]:fake.execute(sql,params);db.query=fake.query;db.getConnection=fake.getConnection;});
async function login(name){const response=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:name+'@example.com',password:'DemoPassword123!'})});assert.equal(response.status,200);return {token:(await response.json()).data.accessToken,cookie:response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')};}
test('booking page and branch selection are public, reservation records require reception authentication',async()=>{
  assert.equal((await fetch(base+'/dat-ban')).status,200);
  const branches=await fetch(base+'/api/v1/branches');assert.equal(branches.status,200);assert.equal((await branches.json()).data[0].acceptsReservations,true);
  assert.equal((await fetch(base+'/api/v1/reservations')).status,401);
  for(const name of ['owner','manager1','employee1']){const {token}=await login(name);assert.equal((await fetch(base+'/api/v1/reservations',{headers:{authorization:`Bearer ${token}`}})).status,403);}
});
test('reception uses the shared browser session and cannot read another branch booking list',async()=>{
  const {token,cookie}=await login('reception');
  const page=await fetch(base+'/app/dat-ban',{headers:{cookie}});assert.equal(page.status,200);assert.match(await page.text(),/reservation-root/);
  const denied=await fetch(base+'/api/v1/reservations?branchId=22222222-2222-4222-8222-222222222222',{headers:{authorization:`Bearer ${token}`}});
  assert.equal(denied.status,403);assert.equal((await denied.json()).error.code,'BRANCH_SCOPE_FORBIDDEN');
  const {cookie:managerCookie}=await login('manager1');assert.equal((await fetch(base+'/app/dat-ban',{headers:{cookie:managerCookie}})).status,403);
});
test('public booking rejects unknown fields and non-JSON before creating any records',async()=>{
  db.getConnection=()=>assert.fail('Invalid public input must not create reservations');
  const response=await fetch(base+'/api/v1/reservations',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({status:'CONFIRMED'})});assert.equal(response.status,400);assert.equal((await response.json()).error.code,'UNKNOWN_FIELD');
  const text=await fetch(base+'/api/v1/reservations',{method:'POST',headers:{'content-type':'text/plain'},body:'invalid'});assert.equal(text.status,415);
});

test('customer homepage is public and renders active menu data with escaped text',async()=>{
 const execute=db.execute;
 db.execute=async(sql,params)=>sql.startsWith('SELECT id,name,category,price_vnd')?[[{id:'dish',name:'Món <script>unsafe</script>',category:'Món chính',price_vnd:85000,description:'Món ăn của nhà hàng',image_url:null}]]:execute(sql,params);
 const response=await fetch(base+'/');assert.equal(response.status,200);const html=await response.text();assert.ok(html.includes('BẾP VIỆT'));assert.ok(html.includes('85.000'));assert.ok(html.includes('&lt;script&gt;unsafe&lt;/script&gt;'));assert.ok(!html.includes('Món <script>'));assert.ok(html.includes('href="/dat-ban"'));
});
