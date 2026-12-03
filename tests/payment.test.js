import test,{before,after,beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import app from '../src/app.js';
import db from '../src/config/db.js';
import {orderDatabase} from './helpers/order-db.js';
import {discountFor,voucherCode,returnedResult,startPayment,confirmCash,cashier,processGateway,reconcileGatewayAttempt,publicResult} from '../src/model/payment.model.js';
import {reconcileBatch} from '../src/service/payment-reconciliation.js';
import {configuration,canonical,buildPayment,verifyCallback,gatewayTime,hmac,verifyQueryResponse,queryPayment} from '../src/config/vnpay.js';
import {demoVouchers} from '../database/seeds/payment.js';
let server,base,fake;
const original={execute:db.execute,query:db.query,getConnection:db.getConnection},previous={tmn:process.env.VNP_TMN_CODE,secret:process.env.VNP_HASH_SECRET,bank:process.env.VNP_BANK_CODE,fallback:process.env.VNP_SANDBOX_RETURN_FALLBACK};
const config={tmnCode:'TEST0001',secret:'payment-tests-only-not-a-real-merchant-secret',returnUrl:'http://localhost:3000/payments/vnpay/return',bankCode:'VNPAYQR',ready:true};
const signed=params=>({...params,vnp_SecureHash:hmac(canonical(params),config.secret)});
before(async()=>{server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}`;});
after(async()=>{await new Promise(resolve=>server.close(resolve));Object.assign(db,original);await db.end();for(const [key,value] of [['VNP_TMN_CODE',previous.tmn],['VNP_HASH_SECRET',previous.secret],['VNP_BANK_CODE',previous.bank],['VNP_SANDBOX_RETURN_FALLBACK',previous.fallback]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
beforeEach(()=>{process.env.VNP_SANDBOX_RETURN_FALLBACK='false';process.env.VNP_TMN_CODE=config.tmnCode;process.env.VNP_HASH_SECRET=config.secret;process.env.VNP_BANK_CODE='VNPAYQR';fake=orderDatabase();db.execute=fake.execute;db.query=fake.query;db.getConnection=fake.getConnection;});

class Browser {
  cookies=new Map();
  async login(name) {
    const response=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:name+'@example.com',password:'DemoPassword123!'})});assert.equal(response.status,200);
    for(const raw of response.headers.getSetCookie()){const pair=raw.split(';')[0],at=pair.indexOf('=');this.cookies.set(pair.slice(0,at),pair.slice(at+1));}return this;
  }
  async request(path,body) {
    const response=await fetch(base+path,{redirect:'manual',method:body?'POST':'GET',headers:{cookie:[...this.cookies].map(([key,value])=>`${key}=${value}`).join('; '),...(body?{'content-type':'application/x-www-form-urlencoded'}:{})},body:body?new URLSearchParams(body):undefined});
    return {status:response.status,location:response.headers.get('location'),text:await response.text()};
  }
}
test('only reception staff can enter payment pages; other roles cannot collect money',async()=>{
  const anonymous=await new Browser().request('/payments');assert.equal(anonymous.status,302);assert.match(anonymous.location,/returnTo=%2Fpayments/);
  for(const name of ['employee1','manager1','owner','chef'])assert.equal((await (await new Browser().login(name)).request('/payments')).status,403);
  assert.throws(()=>cashier({role:'NHAN_VIEN_PHUC_VU',id:'server',branchId:'b'}),error=>error.status===403);
  await assert.rejects(confirmCash({role:'QUAN_LY_CHI_NHANH'},'a',{confirmed:true,received:100000}),error=>error.status===403);
});
test('reception workspace is rendered with common navigation and enforces CSRF before payment mutations',async()=>{
  const execute=db.execute;
  db.execute=async(sql,params)=>{
    if(sql.includes('FROM dining_tables t JOIN orders o'))return [[]];
    if(sql.includes('FROM payment_receipts r')||sql.includes('FROM revenue_entries')||sql.includes("p.status='REVIEW'"))return [[]];
    return execute(sql,params);
  };
  const reception=await new Browser().login('reception');
  const home=await reception.request('/payments');assert.equal(home.status,200);assert.match(home.text,/Thanh toán tại quầy/);assert.match(home.text,/Nhân viên tiếp nhận/);assert.match(home.text,/Không có bàn chờ thanh toán/);
  assert.equal((await reception.request('/payments/attempts/invalid/cash',{received:'500000',receivedConfirmed:'yes'})).status,403);
  assert.equal((await reception.request('/payments/history')).status,200);
  assert.equal((await reception.request('/payments/revenue?date=2026-02-30')).status,422);
});
test('five demo voucher rules produce bounded integer discounts and reject invalid eligibility',()=>{
  assert.equal(demoVouchers.length,5);assert.equal(new Set(demoVouchers.map(v=>v[0])).size,5);
  const baseVoucher={code:'GIAM10',kind:'PERCENT',value_vnd:10,min_subtotal:100000,max_discount:50000,used_count:0,reserved_count:0,max_uses:10,active:1,valid_from:'2026-01-01 00:00:00',valid_until:'2027-01-01 00:00:00'};
  assert.equal(discountFor(baseVoucher,200001,'2026-10-27 00:00:00'),20000);
  assert.equal(discountFor(baseVoucher,1000000,'2026-10-27 00:00:00'),50000);
  assert.equal(discountFor({...baseVoucher,kind:'FIXED',value_vnd:20000},200000,'2026-10-27 00:00:00'),20000);
  assert.throws(()=>discountFor(baseVoucher,99999,'2026-10-27 00:00:00'),error=>error.status===422);
  assert.throws(()=>discountFor({...baseVoucher,reserved_count:10},200000,'2026-10-27 00:00:00'),error=>error.status===409);
  assert.throws(()=>discountFor(baseVoucher,200000,'2027-01-01 00:00:00'),error=>error.status===422);
  assert.equal(voucherCode(' giam10 '),'GIAM10');assert.throws(()=>voucherCode('bad code'),error=>error.status===422);
});
test('VNPay URL uses sandbox, exact multiplied amount, GMT+7, QR mode and canonical HMAC-SHA512',()=>{
  const request=buildPayment({reference:'a'.repeat(32),amount_vnd:180000},'::1',new Date('2026-10-27T17:00:00Z'),config);
  const url=new URL(request.url),params=Object.fromEntries(url.searchParams);
  assert.equal(url.host,'sandbox.vnpayment.vn');assert.equal(params.vnp_Amount,'18000000');assert.equal(params.vnp_BankCode,'VNPAYQR');assert.equal(params.vnp_CreateDate,'20261028000000');assert.equal(params.vnp_ExpireDate,'20261028001500');assert.equal(params.vnp_IpAddr,'127.0.0.1');
  const unsigned=url.search.slice(1).split('&vnp_SecureHash=')[0];assert.equal(params.vnp_SecureHash,createHmac('sha512',config.secret).update(unsigned).digest('hex'));
  assert.equal(gatewayTime(new Date('2026-10-27T16:59:59Z')),'20261027235959');
  assert.ok(!request.url.includes(config.secret));
});
test('callbacks reject tampering, duplicate-value parameters and wrong merchants before database writes',async()=>{
  const data=signed({vnp_TmnCode:config.tmnCode,vnp_TxnRef:'a'.repeat(32),vnp_Amount:'18000000',vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:'1001'});
  assert.ok(verifyCallback(data,config));assert.equal(verifyCallback({...data,vnp_Amount:'1'},config),false);assert.equal(verifyCallback({...data,vnp_Amount:['18000000','1']},config),false);assert.equal(verifyCallback({...data,vnp_TmnCode:'OTHER001'},config),false);
  db.execute=()=>assert.fail('Invalid callback must never query or mutate financial data');
  const response=await processGateway({...data,vnp_SecureHash:'bad'});assert.equal(response.RspCode,'97');
  const http=await fetch(base+'/payments/vnpay/ipn?vnp_SecureHash=bad');assert.equal(http.status,200);assert.equal((await http.json()).RspCode,'97');
});
test('Return URL is display-only even when its success signature is valid',async()=>{
  const reference='b'.repeat(32),token='c'.repeat(64);
  db.execute=async sql=>{assert.equal(sql,'SELECT * FROM payment_attempts WHERE reference=?');return [[{id:'attempt',reference,method:'VNPAY',gateway_tmn_code:config.tmnCode,amount_vnd:180000,status:'PENDING',public_token:token}]];};
  db.getConnection=()=>assert.fail('A browser return must not open a settlement transaction');
  const result=await returnedResult(signed({vnp_TmnCode:config.tmnCode,vnp_TxnRef:reference,vnp_Amount:'18000000',vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:'1001'}));
  assert.equal(result.status,'PENDING');assert.equal(result.token,token);
});
test('a confirmed return shows success with its protected receipt destination for delayed navigation',async()=>{
  const oldBase=process.env.PAYMENT_WORKSPACE_URL;process.env.PAYMENT_WORKSPACE_URL='http://localhost:3000';
  const reference='b'.repeat(32);
  db.execute=async sql=>{
    if(sql==='SELECT * FROM payment_attempts WHERE reference=?')return [[{id:'attempt',reference,method:'VNPAY',gateway_tmn_code:config.tmnCode,amount_vnd:180000,status:'PAID',public_token:'c'.repeat(64)}]];
    if(sql==='SELECT * FROM payment_receipts WHERE attempt_id=?')return [[{id:'confirmed-receipt'}]];
    assert.fail('A confirmed browser return must not mutate financial state: '+sql);
  };
  db.getConnection=()=>assert.fail('Receipt navigation must never settle a payment');
  try {
    const params=signed({vnp_TmnCode:config.tmnCode,vnp_TxnRef:reference,vnp_Amount:'18000000',vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:'1001'});
    const response=await fetch(base+'/payments/vnpay/return?'+new URLSearchParams(params),{redirect:'manual'});
    assert.equal(response.status,200);assert.equal(response.headers.get('location'),null);const html=await response.text();assert.ok(html.includes('data-current-status="PAID"'));assert.ok(html.includes('data-receipt-url="http://localhost:3000/payments/receipts/confirmed-receipt"'));assert.ok(html.includes('sau 5 giây'));
  } finally {if(oldBase===undefined)delete process.env.PAYMENT_WORKSPACE_URL;else process.env.PAYMENT_WORKSPACE_URL=oldBase;}
});
test('public polling offers receipt navigation only after a paid attempt has a receipt',async()=>{
  const oldBase=process.env.PAYMENT_WORKSPACE_URL;delete process.env.PAYMENT_WORKSPACE_URL;
  let status='PENDING';
  db.execute=async()=>[[{status,amount_vnd:180000,status_message:null,receipt_id:'receipt'}]];
  try {
    assert.equal((await publicResult('c'.repeat(64))).receiptUrl,null);
    status='FAILED';assert.equal((await publicResult('c'.repeat(64))).receiptUrl,null);
    status='PAID';assert.equal((await publicResult('c'.repeat(64))).receiptUrl,'/payments/receipts/receipt');
  } finally {if(oldBase!==undefined)process.env.PAYMENT_WORKSPACE_URL=oldBase;}
});
test('missing merchant credentials disable transfer initiation before reserving vouchers or locking an order',async()=>{
  delete process.env.VNP_HASH_SECRET;assert.equal(configuration().ready,false);
  db.getConnection=()=>assert.fail('No financial transaction should start without gateway configuration');
  await assert.rejects(startPayment({role:'NHAN_VIEN_TIEP_NHAN',branchId:'branch',id:'cashier'},{orderId:'order',expectedVersion:1,method:'VNPAY',requestKey:randomUUID()}),error=>error.status===503);
});
test('querydr validates the gateway response signature and does not confuse API success with payment success',async()=>{
  const attempt={reference:'d'.repeat(32),gateway_create_date:'20261027120000'};
  const fields=['vnp_ResponseId','vnp_Command','vnp_ResponseCode','vnp_Message','vnp_TmnCode','vnp_TxnRef','vnp_Amount','vnp_BankCode','vnp_PayDate','vnp_TransactionNo','vnp_TransactionType','vnp_TransactionStatus','vnp_OrderInfo','vnp_PromotionCode','vnp_PromotionAmount'];
  const data={vnp_ResponseId:'response1',vnp_Command:'querydr',vnp_ResponseCode:'00',vnp_Message:'Success',vnp_TmnCode:config.tmnCode,vnp_TxnRef:attempt.reference,vnp_Amount:'18000000',vnp_BankCode:'NCB',vnp_PayDate:'20261027120100',vnp_TransactionNo:'1001',vnp_TransactionType:'01',vnp_TransactionStatus:'02',vnp_OrderInfo:'Test'};
  data.vnp_SecureHash=createHmac('sha512',config.secret).update(fields.map(k=>data[k]||'').join('|')).digest('hex');
  assert.ok(verifyQueryResponse(data,config));assert.equal(verifyQueryResponse({...data,vnp_TransactionStatus:'00'},config),false);
  const result=await queryPayment(attempt,'127.0.0.1',{config,fetcher:async(url,options)=>{
    assert.equal(url,'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction');const body=JSON.parse(options.body);assert.equal(body.vnp_TransactionDate,attempt.gateway_create_date);assert.ok(body.vnp_SecureHash);return {ok:true,json:async()=>data};
  }});assert.equal(result.vnp_TransactionStatus,'02');
  await assert.rejects(queryPayment(attempt,'127.0.0.1',{config,fetcher:async()=>{throw new Error('network offline');}}),error=>error.status===503);
  await assert.rejects(queryPayment(attempt,'127.0.0.1',{config,fetcher:async()=>({ok:true,json:async()=>({vnp_ResponseCode:'94',vnp_Message:'Request is duplicated'})})}),error=>error.status===429&&error.message.includes('5 phút'));
  await assert.rejects(queryPayment(attempt,'127.0.0.1',{config,fetcher:async()=>({ok:true,json:async()=>({...data,vnp_SecureHash:undefined,vnp_TransactionStatus:'00'})})}),error=>error.status===502);
});
test('background reconciliation continues after one gateway error and checks each selected attempt once',async()=>{
  const checked=[];
  await reconcileBatch({list:async()=>[{id:'one'},{id:'two'}],check:async id=>{checked.push(id);if(id==='one')throw Object.assign(new Error('Rate limited'),{status:429});}});
  assert.deepEqual(checked,['one','two']);
});
test('persisted query claim prevents parallel manual/background requests and never settles an unsigned gateway error',async()=>{
  const oldFetch=globalThis.fetch;let claimed=false,calls=0,savedError=false;
  db.execute=async sql=>{
    if(sql.startsWith('SELECT * FROM payment_attempts'))return [[{id:'attempt',method:'VNPAY',status:'PENDING',gateway_tmn_code:config.tmnCode,reference:'d'.repeat(32),gateway_create_date:'20261027120000'}]];
    if(sql.includes('SET gateway_next_query_at=')){const affectedRows=claimed?0:1;claimed=true;return [{affectedRows}];}
    if(sql.includes('SET gateway_query_error=')){savedError=true;return [{affectedRows:1}];}
    assert.fail('Unexpected payment mutation: '+sql);
  };
  db.getConnection=()=>assert.fail('Unsigned API errors must never settle a payment');
  globalThis.fetch=async()=>{calls++;return {ok:true,json:async()=>({vnp_ResponseCode:'94',vnp_Message:'Request is duplicated'})};};
  try {
    const outcomes=await Promise.allSettled([reconcileGatewayAttempt('attempt'),reconcileGatewayAttempt('attempt')]);
    assert.equal(calls,1);assert.ok(savedError);assert.ok(outcomes.every(r=>r.status==='rejected'&&r.reason.status===429));
  } finally {globalThis.fetch=oldFetch;}
});

test('unsigned VNPay API error 99 remains pending and gives actionable diagnostics',async()=>{
  db.getConnection=()=>assert.fail('Unsigned error must never start settlement');
  await assert.rejects(queryPayment({reference:'d'.repeat(32),gateway_create_date:'20261031123524'},'127.0.0.1',{config,fetcher:async()=>({ok:true,json:async()=>({vnp_ResponseCode:'99',vnp_Message:'Unexpected error'})})}),error=>error.status===409&&error.message.includes('99')&&error.message.includes('không thanh toán lần nữa'));
  db.execute=async()=>[[{status:'PENDING',amount_vnd:250000,status_message:null,gateway_query_error:'VNPay trả mã 99',receipt_id:null}]];
  const pending=await publicResult('c'.repeat(64));assert.equal(pending.status,'PENDING');assert.equal(pending.status_message,'VNPay trả mã 99');assert.equal(pending.receiptUrl,null);
});

test('sandbox Return fallback is opt-in and rejects unsigned, failed and wrong-merchant returns before settlement',async()=>{
 const data=signed({vnp_TmnCode:config.tmnCode,vnp_TxnRef:'a'.repeat(32),vnp_Amount:'18000000',vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:'1001',vnp_PayDate:'20261031123751'});
 db.execute=()=>assert.fail('Rejected sandbox callback must not touch financial data');db.getConnection=()=>assert.fail('Rejected callback must not start settlement');
 assert.equal((await processGateway(data,'RETURN_SANDBOX')).RspCode,'97');
 process.env.VNP_SANDBOX_RETURN_FALLBACK='true';assert.equal(configuration().sandboxReturnFallback,true);
 for(const invalid of [{...data,vnp_SecureHash:'bad'},signed({...data,vnp_ResponseCode:'24',vnp_TransactionStatus:'02'}),signed({...data,vnp_TmnCode:'OTHER001'}),signed({...data,vnp_PayDate:''})])assert.equal((await processGateway(invalid,'RETURN_SANDBOX')).RspCode,'97');
});
