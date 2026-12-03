// Financial writes are tested with real MySQL, inside an outer transaction that is always rolled back.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const moduleAt=path=>import(pathToFileURL(resolve(path)).href);
const {default:db}=await moduleAt('src/config/db.js');
const payments=await moduleAt('src/model/payment.model.js');
const {default:Order}=await moduleAt('src/model/order.model.js');
const {default:Tables}=await moduleAt('src/model/order-table.model.js');
const {hashPassword}=await moduleAt('src/model/auth.model.js');
const vnpay=await moduleAt('src/config/vnpay.js');
const original={execute:db.execute,query:db.query,getConnection:db.getConnection};
const savedEnv={tmn:process.env.VNP_TMN_CODE,secret:process.env.VNP_HASH_SECRET,fallback:process.env.VNP_SANDBOX_RETURN_FALLBACK};
const originalFetch=globalThis.fetch;
process.env.VNP_SANDBOX_RETURN_FALLBACK='false';
process.env.VNP_TMN_CODE='TEST0001';process.env.VNP_HASH_SECRET='only-for-rollback-tests-not-a-real-merchant-secret';
const connection=await db.getConnection(),branchId=randomUUID(),cashierId=randomUUID(),serverId=randomUUID(),tableId=randomUUID(),dishId=randomUUID(),voucher='TEST'+randomUUID().slice(0,8).toUpperCase();
const actor={id:cashierId,branchId,role:'NHAN_VIEN_TIEP_NHAN'};
const sql=connection.execute.bind(connection);
const callback=(attempt,{code='00',status='00',number='10000001',amount=String(BigInt(attempt.amount_vnd)*100n)}={})=>{
  const data={vnp_TmnCode:'TEST0001',vnp_TxnRef:attempt.reference,vnp_Amount:amount,vnp_ResponseCode:code,vnp_TransactionStatus:status,vnp_TransactionNo:number,vnp_BankCode:'NCB',vnp_PayDate:vnpay.gatewayTime()};data.vnp_SecureHash=vnpay.hmac(vnpay.canonical(data),process.env.VNP_HASH_SECRET);return data;
};
const queryData=(attempt,status)=>{
  const data={vnp_ResponseId:randomUUID().replaceAll('-',''),vnp_Command:'querydr',vnp_ResponseCode:'00',vnp_Message:'Success',vnp_TmnCode:'TEST0001',vnp_TxnRef:attempt.reference,vnp_Amount:String(BigInt(attempt.amount_vnd)*100n),vnp_BankCode:'NCB',vnp_PayDate:'',vnp_TransactionNo:'0',vnp_TransactionType:'01',vnp_TransactionStatus:status,vnp_OrderInfo:'Test'};
  const fields=['vnp_ResponseId','vnp_Command','vnp_ResponseCode','vnp_Message','vnp_TmnCode','vnp_TxnRef','vnp_Amount','vnp_BankCode','vnp_PayDate','vnp_TransactionNo','vnp_TransactionType','vnp_TransactionStatus','vnp_OrderInfo','vnp_PromotionCode','vnp_PromotionAmount'];
  data.vnp_SecureHash=vnpay.hmac(fields.map(k=>data[k]||'').join('|'),process.env.VNP_HASH_SECRET);return data;
};
try {
  await connection.beginTransaction();
  await sql('INSERT INTO branches(id,name) VALUES(?,?)',[branchId,'Kiểm thử thanh toán – tự rollback']);
  for(const [id,role] of [[cashierId,'NHAN_VIEN_TIEP_NHAN'],[serverId,'NHAN_VIEN_PHUC_VU']])await sql('INSERT INTO accounts(id,branch_id,email,password_hash,role) VALUES(?,?,?,?,?)',[id,branchId,`payment-test-${id}@example.invalid`,hashPassword(randomUUID()),role]);
  await sql('INSERT INTO dining_tables(id,branch_id,name,capacity) VALUES(?,?,?,2)',[tableId,branchId,'Bàn thanh toán kiểm thử']);
  await sql('INSERT INTO dishes(id,code,name,normalized_name,category,price_vnd) VALUES(?,?,?,?,?,200000)',[dishId,`DISH-${dishId}`,`TEST ${dishId}`,`test ${dishId}`,'Món chính']);
  await sql("INSERT INTO payment_vouchers(code,name,kind,value_vnd,min_subtotal,max_discount,valid_from,valid_until) VALUES(?,?,'PERCENT',10,100000,50000,DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 DAY),DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 DAY))",[voucher,'Voucher kiểm thử rollback']);
  const proxy={execute:sql,query:connection.query.bind(connection),beginTransaction:()=>connection.query('SAVEPOINT payment_operation'),commit:()=>connection.query('RELEASE SAVEPOINT payment_operation'),rollback:()=>connection.query('ROLLBACK TO SAVEPOINT payment_operation'),release:()=>{}};
  db.execute=sql;db.query=proxy.query;db.getConnection=async()=>proxy;
  const newOrder=()=>Order.confirmAdditions({tableId,branchId,userId:serverId,rawItems:[{dishId,quantity:1}]});
  const start=async(orderId,method,code=voucher,requestKey=randomUUID())=>{const order=await Order.findDetail(orderId,branchId);return payments.startPayment(actor,{orderId,expectedVersion:order.version,code,method,requestKey,ip:'127.0.0.1'});};
  const first=await newOrder(),requestKey=randomUUID(),cash=await start(first.orderId,'CASH',voucher,requestKey);
  assert.equal(Number(cash.discount_vnd),20000);assert.equal(Number(cash.amount_vnd),180000);
  assert.equal((await start(first.orderId,'CASH',voucher,requestKey)).id,cash.id);
  await assert.rejects(start(first.orderId,'CASH'),error=>error.status===409);
  await assert.rejects(Order.confirmAdditions({tableId,branchId,userId:serverId,rawItems:[{dishId,quantity:1}]}),error=>error.status===409);
  await assert.rejects(payments.confirmCash(actor,cash.id,{received:179999,confirmed:true}),error=>error.status===422);
  await assert.rejects(payments.confirmCash(actor,cash.id,{received:200000,confirmed:false}),error=>error.status===422);
  await assert.rejects(payments.confirmCash({...actor,branchId:randomUUID()},cash.id,{received:200000,confirmed:true}),error=>error.status===404);
  const receipt=await payments.confirmCash(actor,cash.id,{received:200000,confirmed:true});
  assert.equal(Number(receipt.amount_vnd),180000);assert.equal(Number(receipt.change_vnd),20000);
  assert.equal((await payments.confirmCash(actor,cash.id,{received:200000,confirmed:true})).id,receipt.id);
  assert.equal((await Order.findDetail(first.orderId,branchId)).paymentStatus,'PAID');assert.equal(Number((await Tables.findByBranch(branchId))[0].occupied),0);
  const [[v1]]=await sql('SELECT used_count,reserved_count FROM payment_vouchers WHERE code=?',[voucher]);assert.equal(Number(v1.used_count),1);assert.equal(Number(v1.reserved_count),0);

  const second=await newOrder(),cancelledCash=await start(second.orderId,'CASH');await payments.cancelCash(actor,cancelledCash.id);
  await Order.confirmAdditions({tableId,branchId,userId:serverId,rawItems:[{dishId,quantity:1}]});
  const failedBank=await start(second.orderId,'VNPAY');
  assert.equal((await payments.processGateway({...callback(failedBank),vnp_SecureHash:'bad'})).RspCode,'97');
  assert.equal((await payments.processGateway(callback(failedBank,{amount:'1'}))).RspCode,'04');
  const returned=await payments.returnedResult(callback(failedBank));assert.equal(returned.status,'PENDING');assert.equal((await Order.findDetail(second.orderId,branchId)).paymentStatus,'UNPAID');
  assert.equal((await payments.processGateway(callback(failedBank,{code:'24',status:'02',number:'0'}))).RspCode,'00');
  assert.equal((await payments.getAttempt(actor,failedBank.id)).status,'CANCELLED');
  const bank=await start(second.orderId,'VNPAY');assert.notEqual(bank.reference,failedBank.reference);
  assert.equal((await payments.processGateway(callback(bank))).RspCode,'00');
  assert.equal((await payments.processGateway(callback(bank))).RspCode,'02');
  assert.equal((await Order.findDetail(second.orderId,branchId)).paymentStatus,'PAID');
  assert.equal((await payments.processGateway(callback(failedBank,{number:'10000002'}))).RspCode,'02');assert.equal((await payments.getAttempt(actor,failedBank.id)).status,'REVIEW');
  const [[totals]]=await sql('SELECT COUNT(*) AS count,SUM(amount_vnd) AS total FROM revenue_entries WHERE branch_id=?',[branchId]);assert.equal(Number(totals.count),2);assert.equal(Number(totals.total),540000);
  await assert.rejects(sql('UPDATE revenue_entries SET amount_vnd=1 WHERE branch_id=?',[branchId]),error=>error.sqlState==='45000');
  await assert.rejects(sql('UPDATE payment_receipts SET amount_vnd=1 WHERE branch_id=?',[branchId]),error=>error.sqlState==='45000');

  const third=await newOrder(),unknown=await start(third.orderId,'VNPAY','');
  await sql('UPDATE payment_attempts SET expires_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 HOUR) WHERE id=?',[unknown.id]);
  assert.equal((await payments.processGateway(queryData(unknown,'01'),'QUERY')).RspCode,'00');assert.equal((await payments.getAttempt(actor,unknown.id)).status,'PENDING');
  await assert.rejects(payments.cancelCash(actor,unknown.id),error=>error.status===409);
  assert.equal((await payments.processGateway(queryData(unknown,'02'),'QUERY')).RspCode,'00');
  assert.equal((await payments.getAttempt(actor,unknown.id)).status,'FAILED');assert.match((await payments.getAttempt(actor,unknown.id)).status_message,/không thành công/);
  assert.equal((await Order.findDetail(third.orderId,branchId)).paymentStatus,'UNPAID');
  const fraud=await start(third.orderId,'VNPAY','');
  await payments.processGateway(callback(fraud,{code:'07',status:'00',number:'10000003'}));assert.equal((await payments.getAttempt(actor,fraud.id)).status,'REVIEW');
  const [[still]]=await sql('SELECT COUNT(*) AS count FROM revenue_entries WHERE branch_id=?',[branchId]);assert.equal(Number(still.count),2);
  assert.equal((await payments.reviewAttempts(actor)).length,2);
  // Query errors hold the order; the persisted lease survives a new caller.
  const autoTableId=randomUUID();
  await sql('INSERT INTO dining_tables(id,branch_id,name,capacity) VALUES(?,?,?,2)',[autoTableId,branchId,'Bàn đối soát tự động kiểm thử']);
  const fourth=await Order.confirmAdditions({tableId:autoTableId,branchId,userId:serverId,rawItems:[{dishId,quantity:1}]}),automatic=await start(fourth.orderId,'VNPAY','');
  await payments.scheduleReconciliation(automatic.reference);
  assert.ok((await payments.pendingReconciliations()).some(row=>row.id===automatic.id));
  let gatewayCalls=0;
  globalThis.fetch=async()=>{gatewayCalls++;return {ok:true,json:async()=>({vnp_ResponseCode:'94',vnp_Message:'Request is duplicated'})};};
  await assert.rejects(payments.reconcileGatewayAttempt(automatic.id),error=>error.status===429);
  await assert.rejects(payments.reconcileGatewayAttempt(automatic.id),error=>error.status===429);
  assert.equal(gatewayCalls,1);assert.equal((await payments.getAttempt(actor,automatic.id)).status,'PENDING');
  assert.equal((await payments.pendingReconciliations()).some(row=>row.id===automatic.id),false);
  await sql('UPDATE payment_attempts SET gateway_next_query_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 SECOND) WHERE id=?',[automatic.id]);
  const success=queryData(automatic,'00');success.vnp_TransactionNo='10000004';
  const signedFields=['vnp_ResponseId','vnp_Command','vnp_ResponseCode','vnp_Message','vnp_TmnCode','vnp_TxnRef','vnp_Amount','vnp_BankCode','vnp_PayDate','vnp_TransactionNo','vnp_TransactionType','vnp_TransactionStatus','vnp_OrderInfo','vnp_PromotionCode','vnp_PromotionAmount'];
  success.vnp_SecureHash=vnpay.hmac(signedFields.map(key=>success[key]||'').join('|'),process.env.VNP_HASH_SECRET);
  globalThis.fetch=async()=>({ok:true,json:async()=>success});
  await payments.reconcileGatewayAttempt(automatic.id);
  assert.equal((await payments.getAttempt(actor,automatic.id)).status,'PAID');
  assert.equal((await Order.findDetail(fourth.orderId,branchId)).paymentStatus,'PAID');
  const [[automaticLedger]]=await sql('SELECT COUNT(*) AS count FROM revenue_entries WHERE order_id=?',[fourth.orderId]);assert.equal(Number(automaticLedger.count),1);
  // Exercise the actual public Return route, including duplicate refresh and late IPN.
  const fifth=await Order.confirmAdditions({tableId:autoTableId,branchId,userId:serverId,rawItems:[{dishId,quantity:1}]}),fallbackBank=await start(fifth.orderId,'VNPAY',voucher);
  const returnData=callback(fallbackBank,{number:'10000005'});
  assert.equal((await payments.processGateway(returnData,'RETURN_SANDBOX')).RspCode,'97');
  process.env.VNP_SANDBOX_RETURN_FALLBACK='true';
  assert.equal((await payments.processGateway({...returnData,vnp_SecureHash:'bad'},'RETURN_SANDBOX')).RspCode,'97');
  assert.equal((await payments.processGateway(callback(fallbackBank,{number:'10000005',amount:'1'}),'RETURN_SANDBOX')).RspCode,'04');
  assert.equal((await payments.processGateway(callback(fallbackBank,{number:'10000005',code:'24',status:'02'}),'RETURN_SANDBOX')).RspCode,'97');
  assert.equal((await payments.getAttempt(actor,fallbackBank.id)).status,'PENDING');
  const {default:app}=await moduleAt('src/app.js');const httpServer=app.listen(0,'127.0.0.1');await new Promise(resolve=>httpServer.once('listening',resolve));
  try {
    const url='http://127.0.0.1:'+httpServer.address().port+'/payments/vnpay/return?'+new URLSearchParams(returnData);
    for(let i=0;i<2;i++){const response=await originalFetch(url,{redirect:'manual'});assert.equal(response.status,200);const html=await response.text();assert.ok(html.includes('data-current-status="PAID"'));assert.match(html,/data-receipt-url="[^"]*\/payments\/receipts\/[a-f0-9-]+"/);assert.ok(html.includes('sau 5 giây'));}
  }finally{await new Promise(resolve=>httpServer.close(resolve));}
  assert.equal((await payments.getAttempt(actor,fallbackBank.id)).status,'PAID');
  assert.equal((await Order.findDetail(fifth.orderId,branchId)).paymentStatus,'PAID');
  assert.equal((await payments.processGateway(returnData,'IPN')).RspCode,'02');
  const [[fallbackTotals]]=await sql('SELECT (SELECT COUNT(*) FROM payment_receipts WHERE attempt_id=?) AS receipts,(SELECT COUNT(*) FROM revenue_entries WHERE order_id=?) AS revenues',[fallbackBank.id,fifth.orderId]);assert.equal(Number(fallbackTotals.receipts),1);assert.equal(Number(fallbackTotals.revenues),1);
  const [[audit]]=await sql('SELECT source,outcome FROM payment_gateway_events WHERE attempt_id=? ORDER BY id LIMIT 1',[fallbackBank.id]);assert.equal(audit.source,'RETURN_SANDBOX');assert.equal(audit.outcome,'PAID');
  const [[fallbackVoucher]]=await sql('SELECT used_count,reserved_count FROM payment_vouchers WHERE code=?',[voucher]);assert.equal(Number(fallbackVoucher.reserved_count),0);assert.equal(Number(fallbackVoucher.used_count),3);
  console.log('Signed sandbox Return route passed: disabled/tampered/wrong-amount/failure rejection, receipt redirect, replay and late IPN idempotency, distinct audit source, order paid, voucher consumed and one ledger entry.');
  console.log('Real MySQL payment checks passed: cash confirmation/change, vouchers/reservations, idempotency, one receipt/revenue entry, order freeze/release, signed VNPay success/failure/repeats, display-only Return URL, amount/checksum rejection, unknown/late/fraud handling and immutable revenue.');
} finally {
  globalThis.fetch=originalFetch;
  Object.assign(db,original);await connection.rollback();connection.release();
  const [[remaining]]=await db.execute('SELECT COUNT(*) AS count FROM branches WHERE id=?',[branchId]);assert.equal(Number(remaining.count),0,'Payment fixtures must not remain in the database');
  await db.end();
  for(const [key,value] of [['VNP_TMN_CODE',savedEnv.tmn],['VNP_HASH_SECRET',savedEnv.secret],['VNP_SANDBOX_RETURN_FALLBACK',savedEnv.fallback]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}
}
