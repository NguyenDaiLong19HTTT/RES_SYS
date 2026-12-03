// Real MySQL checks inside one outer transaction. All fixtures and writes are rolled back.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const moduleAt=path=>import(pathToFileURL(resolve(path)).href);
const {default:db}=await moduleAt('src/config/db.js');
const {default:Order}=await moduleAt('src/model/order.model.js');
const {default:Tables}=await moduleAt('src/model/order-table.model.js');
const {hashPassword}=await moduleAt('src/model/auth.model.js');
const original={execute:db.execute,query:db.query,getConnection:db.getConnection};
const connection=await db.getConnection();
const branchId=randomUUID(),userId=randomUUID(),tableId=randomUUID(),dishId=randomUUID(),drinkId=randomUUID(),deletedId=randomUUID(),expensiveId=randomUUID();
try {
  await connection.beginTransaction();
  await connection.execute('INSERT INTO branches(id,name) VALUES(?,?)',[branchId,'Kiểm thử order, tự rollback']);
  await connection.execute('INSERT INTO accounts(id,branch_id,email,password_hash,role) VALUES(?,?,?,?,?)',[userId,branchId,`test-order-${userId}@example.invalid`,hashPassword(randomUUID()),'NHAN_VIEN_PHUC_VU']);
  await connection.execute('INSERT INTO dining_tables(id,branch_id,name,capacity) VALUES(?,?,?,2)',[tableId,branchId,'Bàn kiểm thử']);
  for(const [id,price,status] of [[dishId,85000,'ACTIVE'],[drinkId,39000,'ACTIVE'],[deletedId,50000,'DELETED'],[expensiveId,999999999999,'ACTIVE']])await connection.execute('INSERT INTO dishes(id,code,name,normalized_name,category,price_vnd,status) VALUES(?,?,?,?,?,?,?)',[id,`DISH-${id}`,`TEST ${id}`,`test ${id}`,'Món chính',price,status]);
  const proxy={
    execute:connection.execute.bind(connection),query:connection.query.bind(connection),
    beginTransaction:()=>connection.query('SAVEPOINT order_operation'),
    commit:()=>connection.query('RELEASE SAVEPOINT order_operation'),
    rollback:()=>connection.query('ROLLBACK TO SAVEPOINT order_operation'),release:()=>{}
  };
  db.execute=proxy.execute;db.query=proxy.query;db.getConnection=async()=>proxy;
  const add=rawItems=>Order.confirmAdditions({tableId,branchId,userId,rawItems});
  const created=await add([{dishId,quantity:1},{dishId,quantity:2},{dishId:drinkId,quantity:1}]);
  assert.ok(created.created);
  let detail=await Order.findDetail(created.orderId,branchId);
  assert.equal(detail.status,'SUBMITTED');assert.equal(detail.paymentStatus,'UNPAID');assert.equal(detail.totalVnd,294000);assert.equal(detail.totalQuantity,4);assert.equal(detail.items.length,2);
  await connection.execute('UPDATE dishes SET price_vnd=99000,name=? WHERE id=?',['Giá và tên mới trong kiểm thử',dishId]);
  const updated=await add([{dishId,quantity:1},{dishId:drinkId,quantity:1}]);
  assert.equal(updated.orderId,created.orderId);assert.equal(updated.created,false);
  detail=await Order.findDetail(created.orderId,branchId);
  assert.equal(detail.totalVnd,418000);assert.equal(detail.totalQuantity,6);assert.equal(detail.items.find(i=>i.dishId===dishId).unitPriceVnd,85000);assert.equal(detail.items.find(i=>i.dishId===dishId).name,`TEST ${dishId}`);
  const expected=JSON.stringify(detail.items);
  for(const rawItems of [[{dishId:deletedId,quantity:1}],[{dishId,quantity:10000}],[{dishId:expensiveId,quantity:1}],[{dishId,quantity:0}]]) {
    await assert.rejects(add(rawItems),error=>error.status===422);
    assert.equal(JSON.stringify((await Order.findDetail(created.orderId,branchId)).items),expected);
  }
  await assert.rejects(Order.confirmAdditions({tableId,branchId:randomUUID(),userId,rawItems:[{dishId,quantity:1}]}),error=>error.status===404);
  assert.equal(await Order.findDetail(created.orderId,randomUUID()),null);
  await assert.rejects(connection.execute("INSERT INTO orders(id,code,branch_id,table_id,created_by) VALUES(?,?,?,?,?)",[randomUUID(),`TEST-${randomUUID().slice(0,30)}`,branchId,tableId,userId]),error=>error.code==='ER_DUP_ENTRY');
  const tables=await Tables.findByBranch(branchId);assert.equal(tables.length,1);assert.equal(Number(tables[0].occupied),1);assert.ok(tables[0].last_order_updated_at);
  const [[count]]=await connection.execute('SELECT COUNT(*) AS total FROM orders WHERE branch_id=?',[branchId]);assert.equal(Number(count.total),1);
  console.log('Real MySQL order checks passed: schema/FKs, unique unpaid order, snapshots, aggregation, totals, branch scope, limits, rollback and table status.');
} finally {
  Object.assign(db,original);await connection.rollback();connection.release();
  const [[count]]=await db.execute('SELECT COUNT(*) AS total FROM branches WHERE id=?',[branchId]);assert.equal(Number(count.total),0,'The test transaction must leave no fixtures behind');
  await db.end();
}
