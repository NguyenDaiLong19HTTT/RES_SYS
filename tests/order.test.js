import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import app from '../src/app.js';
import db from '../src/config/db.js';
import {confirmAdditions,findDetail} from '../src/model/order.model.js';
import {orderDatabase} from './helpers/order-db.js';
import {branchIds} from './helpers/inventory-db.js';
import {seedOrders} from '../database/seeds/order.js';
const original={execute:db.execute,query:db.query,getConnection:db.getConnection};
let server,base,fake;
before(async()=>{server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}`;});
after(async()=>{await new Promise(resolve=>server.close(resolve));Object.assign(db,original);await db.end();});
beforeEach(()=>{fake=orderDatabase();db.execute=fake.execute;db.query=fake.query;db.getConnection=fake.getConnection;});
class Browser {
  cookies=new Map();
  async request(path,body,headers={}) {
    const response=await fetch(base+path,{redirect:'manual',method:body?'POST':'GET',headers:{cookie:[...this.cookies].map(([k,v])=>`${k}=${v}`).join('; '),...(body?{'content-type':'application/x-www-form-urlencoded'}:{}),...headers},body:body?new URLSearchParams(body):undefined});
    for(const value of response.headers.getSetCookie()){const pair=value.split(';')[0],at=pair.indexOf('=');this.cookies.set(pair.slice(0,at),pair.slice(at+1));}
    return {status:response.status,location:response.headers.get('location'),text:await response.text()};
  }
  async login(name='employee1') {
    const response=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:name+'@example.com',password:'DemoPassword123!'})});assert.equal(response.status,200);
    for(const value of response.headers.getSetCookie()){const pair=value.split(';')[0],at=pair.indexOf('=');this.cookies.set(pair.slice(0,at),pair.slice(at+1));}return this;
  }
  async csrf(path='/orders'){const response=await this.request(path);assert.equal(response.status,200,response.text);const token=/name="_csrf" value="([^"]+)"/.exec(response.text)?.[1];assert.ok(token);return token;}
  async confirm(items,table='table-1'){return this.request(`/orders/tables/${table}/confirm`,{_csrf:await this.csrf(),items:JSON.stringify(items)});}
}
const addition=items=>confirmAdditions({tableId:'table-1',branchId:branchIds[0],userId:'employee1',rawItems:items});

test('shared sign-in opens original table and POS views; browsing never creates a draft',async()=>{
  const anonymous=await new Browser().request('/orders');assert.equal(anonymous.status,302);assert.match(anonymous.location,/returnTo=%2Forders/);
  const browser=await new Browser().login();const tables=await browser.request('/orders');assert.match(tables.text,/Chọn bàn/);assert.match(tables.text,/Bàn 01/);
  const pos=await browser.request('/orders/tables/table-1');assert.equal(pos.status,200);assert.match(pos.text,/Xác nhận &amp; gửi đơn|Xác nhận & gửi đơn/);assert.match(pos.text,/data-add-dish/);assert.doesNotMatch(pos.text,/Món đã xóa/);assert.equal(fake.state.orders.length,0);
  assert.equal((await browser.request('/orders/tables/other-table')).status,404);
});
test('only a serving employee can confirm; managers remain read-only, other roles have no order access',async()=>{
  const manager=await new Browser().login('manager1');const page=await manager.request('/orders/tables/table-1');assert.equal(page.status,200);assert.match(page.text,/Chế độ xem/);assert.doesNotMatch(page.text,/data-add-dish/);
  assert.equal((await manager.confirm([{dishId:'dish-1',quantity:1}])).status,403);
  for(const actor of ['owner','chef','reception'])assert.equal((await (await new Browser().login(actor)).request('/orders')).status,403);
  const other=await new Browser().login('server2');assert.equal((await other.confirm([{dishId:'dish-1',quantity:1}])).status,404);
  assert.equal(fake.state.orders.length,0);
});
test('CSRF, malformed cart and invalid quantities cannot save an order',async()=>{
  const browser=await new Browser().login();assert.equal((await browser.request('/orders/tables/table-1/confirm',{items:'[]'})).status,403);
  assert.equal((await browser.request('/orders/tables/table-1/confirm',{_csrf:await browser.csrf(),items:'not-json'})).status,422);
  for(const items of [[],[{dishId:'dish-1',quantity:0}],[{dishId:'dish-1',quantity:-1}],[{dishId:'dish-1',quantity:1.5}],[{dishId:'dish-1',quantity:10001}],[{dishId:'dish-1',quantity:6000},{dishId:'dish-1',quantity:5000}]])assert.equal((await browser.confirm(items)).status,422);
  assert.equal(fake.state.orders.length,0);assert.equal(fake.state.orderItems.length,0);
});
test('confirm aggregates duplicate dishes, snapshots prices, and calculates detail totals',async()=>{
  const browser=await new Browser().login();
  const response=await browser.confirm([{dishId:'dish-1',quantity:1},{dishId:'dish-1',quantity:2},{dishId:'dish-2',quantity:1}]);assert.equal(response.status,302);assert.equal(response.location,'/orders/tables/table-1');
  assert.equal(fake.state.orders.length,1);assert.equal(fake.state.orders[0].createdBy,'employee1');assert.equal(fake.state.orders[0].status,'SUBMITTED');assert.equal(fake.state.orders[0].paymentStatus,'UNPAID');assert.equal(fake.state.orders[0].totalVnd,'294000');assert.equal(fake.state.orderItems.length,2);
  const detail=await findDetail(fake.state.orders[0].id,branchIds[0]);assert.equal(detail.totalQuantity,4);assert.equal(detail.totalVnd,294000);assert.equal(detail.items[0].lineTotalVnd,255000);
  const saved=await browser.request(response.location);assert.match(saved.text,/Order đã được xác nhận/);assert.match(saved.text,/08:0/,'UTC storage renders once in Vietnam timezone');
});
test('menu availability and price are selected from the dining table branch',async()=>{
  await assert.rejects(confirmAdditions({tableId:'other-table',branchId:branchIds[1],userId:'server2',rawItems:[{dishId:'dish-2',quantity:1}]}),error=>error.status===422);
  assert.equal(fake.state.orders.length,0,'a dish disabled at the table branch cannot be ordered there');
  const result=await confirmAdditions({tableId:'other-table',branchId:branchIds[1],userId:'server2',rawItems:[{dishId:'dish-1',quantity:1}]});
  assert.equal(fake.state.orders[0].branchId,branchIds[1]);
  assert.equal(fake.state.orderItems[0].unitPriceVnd,'120000','the branch price, not the chain default, is snapshotted');
  assert.equal(fake.state.orders[0].totalVnd,'120000');
  assert.equal(result.created,true);
});
test('additions reuse the unpaid order and original snapshot even when menu price and name change',async()=>{
  await addition([{dishId:'dish-1',quantity:2}]);const originalId=fake.state.orders[0].id;
  fake.state.dishes[0].unitPriceVnd='99000';fake.state.dishes[0].name='Tên món mới';
  const result=await addition([{dishId:'dish-1',quantity:1},{dishId:'dish-2',quantity:2}]);assert.equal(result.created,false);assert.equal(result.orderId,originalId);assert.equal(fake.state.orders.length,1);
  assert.equal(fake.state.orderItems[0].quantity,3);assert.equal(fake.state.orderItems[0].unitPriceVnd,'85000');assert.equal(fake.state.orderItems[0].name,'Phở bò đặc biệt');assert.equal(fake.state.orders[0].totalVnd,'333000');
});
test('deleted dishes, inactive tables, per-dish limits and total limits roll back the whole addition',async()=>{
  await addition([{dishId:'dish-1',quantity:10000}]);const before=structuredClone(fake.state.orderItems);
  await assert.rejects(addition([{dishId:'dish-2',quantity:1},{dishId:'dish-1',quantity:1}]),error=>error.status===422);assert.deepEqual(fake.state.orderItems,before);
  await assert.rejects(addition([{dishId:'deleted-dish',quantity:1}]),error=>error.status===422);assert.deepEqual(fake.state.orderItems,before);
  fake.state.dishes[1].unitPriceVnd='999999999999';await assert.rejects(addition([{dishId:'dish-2',quantity:1}]),error=>error.status===422);assert.deepEqual(fake.state.orderItems,before);
  fake.state.tables[0].status='INACTIVE';await assert.rejects(addition([{dishId:'dish-2',quantity:1}]),error=>error.status===404);assert.deepEqual(fake.state.orderItems,before);
});
test('table locking keeps concurrent additions in one unpaid order and last update drives table status',async()=>{
  const results=await Promise.all([addition([{dishId:'dish-1',quantity:1}]),addition([{dishId:'dish-1',quantity:2}])]);assert.equal(new Set(results.map(r=>r.orderId)).size,1);assert.equal(fake.state.orders.length,1);assert.equal(fake.state.orderItems[0].quantity,3);assert.deepEqual(fake.state.lockedTables,['table-1','table-1']);
  const browser=await new Browser().login();const page=await browser.request('/orders');assert.match(page.text,/Đang phục vụ/);assert.match(page.text,/08:02/);
});
test('order logout revokes the common session and disabled accounts cannot reuse order cookies',async()=>{
  const browser=await new Browser().login();const logout=await browser.request('/orders/logout',{_csrf:await browser.csrf()});assert.equal(logout.location,'/dang-nhap?loggedOut=1');assert.equal((await browser.request('/orders')).status,302);
  const disabled=await new Browser().login();fake.state.accounts.find(a=>a.id==='employee1').status='INACTIVE';assert.equal((await disabled.request('/orders')).status,302);
});
test('seed reuses shared dish identities without repricing or reactivating them, then skips repeat boots',async()=>{
  const previous=process.env.SEED_DEMO;process.env.SEED_DEMO='true';let marker=false;const writes=[];
  db.query=async()=>[[]];db.execute=async()=>[marker?[{name:'demo-order-v1'}]:[]];
  db.getConnection=async()=>({beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},execute:async(sql,params)=>{
    if(sql.startsWith('SELECT id FROM branches'))return [[{id:params[0]}]];
    if(sql.startsWith('SELECT id FROM dishes'))return [['gỏi cuốn tôm thịt','trà đào cam sả','phở bò đặc biệt'].includes(params[0])?[{id:'existing-dish'}]:[]];
    writes.push({sql,params});if(sql.startsWith('INSERT INTO data_seeds'))marker=true;return [[]];
  }});
  try {await seedOrders();assert.equal(writes.filter(w=>w.sql.startsWith('INSERT IGNORE INTO dining_tables')).length,24);assert.equal(writes.filter(w=>w.sql.startsWith('INSERT INTO dishes')).length,2);assert.ok(writes.every(w=>!w.sql.startsWith('UPDATE dishes')));const count=writes.length;await seedOrders();assert.equal(writes.length,count);}finally{if(previous===undefined)delete process.env.SEED_DEMO;else process.env.SEED_DEMO=previous;}
});
test('schema retains the one-unpaid-order key and references only common identities and menu',async()=>{
  const schema=await readFile(new URL('../database/migrations/006-orders.sql',import.meta.url),'utf8');assert.match(schema,/UNIQUE KEY uq_orders_one_unpaid_order_per_table/);assert.match(schema,/GENERATED ALWAYS AS/);assert.match(schema,/REFERENCES accounts\(id\)/);assert.match(schema,/REFERENCES dishes\(id\)/);assert.doesNotMatch(schema,/CREATE TABLE IF NOT EXISTS (staff_accounts|menu_items|branches)\b/);
});


test('POS cards and quantity dialog use the shared menu image URL with a missing-image fallback',async()=>{
  fake.state.dishes[0].imageUrl='https://images.example.test/pho.jpg?size=large&v=2';
  const execute=db.execute;
  db.execute=async(sql,params)=>{
    if(sql.includes("FROM dishes d LEFT JOIN branch_dishes"))assert.match(sql,/image_url AS imageUrl/);
    return execute(sql,params);
  };
  const browser=await new Browser().login();
  const response=await browser.request('/orders/tables/table-1');assert.equal(response.status,200);
  assert.match(response.text,/src="https:\/\/images\.example\.test\/pho\.jpg\?size=large&amp;v=2"/);
  assert.match(response.text,/data-image="https:\/\/images\.example\.test\/pho\.jpg\?size=large&amp;v=2"/);
  assert.match(response.text,/dish-image-fallback" hidden/);
  assert.match(response.text,/data-image=""/);
});
