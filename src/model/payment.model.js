import {randomUUID,randomBytes,createHash} from 'node:crypto';
import db,{transaction} from '../config/db.js';
import {buildPayment,requireConfiguration,verifyCallback,verifyQueryResponse,queryPayment,responseMessage} from '../config/vnpay.js';
export const fail=(status,message)=>Object.assign(new Error(message),{status});
const sqlNow=()=>new Date().toISOString().slice(0,19).replace('T',' ');
export function cashier(actor) {
  if(actor?.role!=='NHAN_VIEN_TIEP_NHAN'||!actor.branchId||!actor.id)throw fail(403,'Chỉ nhân viên tiếp nhận được thực hiện thanh toán tại chi nhánh.');
}
export function voucherCode(value='') {
  if(typeof value!=='string'||value.trim().length>32)throw fail(422,'Mã voucher không hợp lệ.');
  const code=value.trim().toUpperCase();
  if(code&&!/^[A-Z0-9_-]+$/.test(code))throw fail(422,'Mã voucher chỉ gồm chữ, số, dấu gạch ngang.');
  return code;
}
export function discountFor(voucher,subtotal,now=sqlNow()) {
  const amount=BigInt(subtotal);
  if(!voucher)return 0;
  if(!voucher.active||voucher.valid_from>now||voucher.valid_until<=now)throw fail(422,'Voucher chưa có hiệu lực hoặc đã hết hạn.');
  if(BigInt(voucher.min_subtotal)>amount)throw fail(422,`Hóa đơn cần tối thiểu ${Number(voucher.min_subtotal).toLocaleString('vi-VN')}đ để dùng voucher này.`);
  if(Number(voucher.used_count)+Number(voucher.reserved_count)>=Number(voucher.max_uses))throw fail(409,'Voucher đã hết lượt sử dụng.');
  const value=voucher.kind==='PERCENT'?amount*BigInt(voucher.value_vnd)/100n:BigInt(voucher.value_vnd);
  return Number([value,BigInt(voucher.max_discount),amount-1n].reduce((a,b)=>a<b?a:b));
}
async function voucher(connection,code,lock=false) {
  if(!code)return null;
  const [[row]]=await connection.execute(`SELECT * FROM payment_vouchers WHERE code=?${lock?' FOR UPDATE':''}`,[code]);
  if(!row)throw fail(422,'Không tìm thấy voucher.');
  return row;
}
async function lockOrder(connection,id,actor=null) {
  const [[pointer]]=await connection.execute('SELECT table_id,branch_id FROM orders WHERE id=?',[id]);
  if(!pointer||actor&&pointer.branch_id!==actor.branchId)throw fail(404,'Không tìm thấy hóa đơn trong chi nhánh.');
  await connection.execute('SELECT id FROM dining_tables WHERE id=? FOR UPDATE',[pointer.table_id]);
  const [[order]]=await connection.execute('SELECT * FROM orders WHERE id=? FOR UPDATE',[id]);
  if(!order)throw fail(404,'Không tìm thấy hóa đơn.');
  return order;
}
async function attemptById(id,connection=db,lock=false) {
  const [[row]]=await connection.execute(`SELECT * FROM payment_attempts WHERE id=?${lock?' FOR UPDATE':''}`,[id]);
  if(!row)throw fail(404,'Không tìm thấy giao dịch thanh toán.');
  return row;
}
async function receiptByAttempt(id,connection=db) {
  const [[row]]=await connection.execute(`SELECT * FROM payment_receipts WHERE attempt_id=?${connection===db?'':' FOR SHARE'}`,[id]);return row||null;
}
async function reserve(connection,attempt) {
  if(!attempt.voucher_code)return;
  await connection.execute('UPDATE payment_vouchers SET reserved_count=reserved_count+1 WHERE code=?',[attempt.voucher_code]);
}
async function release(connection,attempt,used=false) {
  if(!attempt.voucher_reserved)return;
  const [[row]]=await connection.execute('SELECT * FROM payment_vouchers WHERE code=? FOR UPDATE',[attempt.voucher_code]);
  if(!row||Number(row.reserved_count)<1)throw fail(409,'Lượt giữ voucher cần được đối soát.');
  await connection.execute('UPDATE payment_vouchers SET reserved_count=reserved_count-1,used_count=used_count+? WHERE code=?',[used?1:0,attempt.voucher_code]);
  await connection.execute('UPDATE payment_attempts SET voucher_reserved=FALSE WHERE id=?',[attempt.id]);
  attempt.voucher_reserved=false;
}
async function settle(connection,attempt,order,{cashReceived=null,cashierId=attempt.cashier_id}={}) {
  const receipt=await receiptByAttempt(attempt.id,connection);
  if(receipt)return receipt;
  if(order.payment_status!=='UNPAID'||order.status!=='SUBMITTED'||Number(order.version)!==Number(attempt.order_version)||BigInt(order.total_vnd)!==BigInt(attempt.subtotal_vnd))throw fail(409,'Hóa đơn đã thay đổi hoặc đã thanh toán. Cần đối soát giao dịch.');
  await release(connection,attempt,true);
  const id=randomUUID(),code='HD-'+randomUUID().replaceAll('-','').slice(0,20).toUpperCase();
  const change=cashReceived===null?null:Number(BigInt(cashReceived)-BigInt(attempt.amount_vnd));
  await connection.execute(`INSERT INTO payment_receipts(id,code,attempt_id,order_id,branch_id,cashier_id,method,subtotal_vnd,discount_vnd,amount_vnd,voucher_code,cash_received,change_vnd)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,[id,code,attempt.id,order.id,attempt.branch_id,cashierId,attempt.method,attempt.subtotal_vnd,attempt.discount_vnd,attempt.amount_vnd,attempt.voucher_code,cashReceived,change]);
  await connection.execute('INSERT INTO revenue_entries(id,receipt_id,order_id,branch_id,amount_vnd,method) VALUES(?,?,?,?,?,?)',[randomUUID(),id,order.id,attempt.branch_id,attempt.amount_vnd,attempt.method]);
  await connection.execute("UPDATE orders SET payment_status='PAID',version=version+1 WHERE id=?",[order.id]);
  await connection.execute("UPDATE payment_attempts SET status='PAID',paid_at=UTC_TIMESTAMP(),cashier_id=?,cash_received=?,change_vnd=?,status_message=? WHERE id=?",[cashierId,cashReceived,change,'Thanh toán thành công. Đã ghi nhận doanh thu.',attempt.id]);
  return await receiptByAttempt(attempt.id,connection);
}
export async function listTables(actor) {
  cashier(actor);
  const [rows]=await db.execute(`SELECT t.id,t.name,t.capacity,o.id AS order_id,o.code,o.total_vnd,o.version,
    (SELECT p.status FROM payment_attempts p WHERE p.order_id=o.id AND p.status IN ('PENDING','REVIEW') ORDER BY p.created_at DESC LIMIT 1) AS payment_state
    FROM dining_tables t JOIN orders o ON o.table_id=t.id AND o.branch_id=t.branch_id
    WHERE t.branch_id=? AND o.status='SUBMITTED' AND o.payment_status='UNPAID' ORDER BY t.name`,[actor.branchId]);
  return rows;
}
export async function checkout(actor,tableId,code='') {
  cashier(actor);code=voucherCode(code);
  const [[order]]=await db.execute(`SELECT o.*,t.name AS table_name FROM orders o JOIN dining_tables t ON t.id=o.table_id
    WHERE o.table_id=? AND o.branch_id=? AND o.status='SUBMITTED' AND o.payment_status='UNPAID'`,[tableId,actor.branchId]);
  if(!order)throw fail(404,'Bàn không có order chưa thanh toán tại chi nhánh.');
  const [items]=await db.execute('SELECT dish_name_snapshot AS name,quantity,unit_price_vnd,line_total_vnd FROM order_items WHERE order_id=? ORDER BY created_at,id',[order.id]);
  const [active]=await db.execute("SELECT * FROM payment_attempts WHERE order_id=? AND status IN ('PENDING','REVIEW') ORDER BY created_at DESC LIMIT 1",[order.id]);
  const selected=await voucher(db,code),discount=discountFor(selected,order.total_vnd);
  return {order,items,active:active[0]||null,voucher:selected,code,discount,amount:Number(order.total_vnd)-discount};
}
export async function startPayment(actor,{orderId,expectedVersion,code='',method,requestKey,ip}) {
  cashier(actor);code=voucherCode(code);
  if(!['CASH','VNPAY'].includes(method))throw fail(422,'Chọn tiền mặt hoặc chuyển khoản qua VNPay.');
  if(typeof requestKey!=='string'||!/^[a-f0-9-]{36}$/i.test(requestKey))throw fail(422,'Yêu cầu thanh toán chưa hợp lệ. Tải lại hóa đơn.');
  const version=Number(expectedVersion);
  if(!Number.isSafeInteger(version)||version<1)throw fail(422,'Phiên bản hóa đơn không hợp lệ.');
  const config=method==='VNPAY'?requireConfiguration():null;
  const hash=createHash('sha256').update(JSON.stringify([actor.id,orderId,version,code,method])).digest('hex');
  return transaction(db,async connection=>{
    const order=await lockOrder(connection,orderId,actor);
    const [[existing]]=await connection.execute('SELECT * FROM payment_attempts WHERE request_key=? FOR UPDATE',[requestKey]);
    if(existing){if(existing.request_hash!==hash)throw fail(409,'Mã yêu cầu đã dùng cho nội dung khác.');return existing;}
    if(order.status!=='SUBMITTED'||order.payment_status!=='UNPAID')throw fail(409,'Hóa đơn đã thanh toán hoặc không thể thanh toán.');
    if(Number(order.version)!==version)throw fail(409,'Nhân viên phục vụ vừa cập nhật order. Tải lại để kiểm tra tổng tiền mới.');
    const [pending]=await connection.execute("SELECT id FROM payment_attempts WHERE order_id=? AND status IN ('PENDING','REVIEW') LIMIT 1 FOR UPDATE",[orderId]);
    if(pending.length)throw fail(409,'Hóa đơn đang có giao dịch thanh toán. Mở giao dịch hiện tại để xử lý.');
    // A pointer lookup can establish an older REPEATABLE READ snapshot before the
    // table lock is acquired. Read current locked lines, not that older snapshot.
    const [lines]=await connection.execute('SELECT line_total_vnd FROM order_items WHERE order_id=? FOR UPDATE',[orderId]);
    const total=lines.reduce((sum,line)=>sum+BigInt(line.line_total_vnd),0n);
    if(total<=0n||total!==BigInt(order.total_vnd))throw fail(409,'Tổng các dòng món chưa khớp hóa đơn. Vui lòng kiểm tra lại order.');
    const selected=await voucher(connection,code,true),discount=discountFor(selected,order.total_vnd);
    const now=new Date(),attempt={id:randomUUID(),reference:randomUUID().replaceAll('-',''),public_token:randomBytes(32).toString('hex'),request_key:requestKey,request_hash:hash,order_id:order.id,branch_id:order.branch_id,cashier_id:actor.id,order_version:version,method,status:'PENDING',subtotal_vnd:Number(order.total_vnd),discount_vnd:discount,amount_vnd:Number(order.total_vnd)-discount,voucher_code:code||null,voucher_reserved:Boolean(code),expires_at:new Date(now.getTime()+15*60000).toISOString().slice(0,19).replace('T',' ')};
    const gateway=config?buildPayment(attempt,ip,now,config):null;
    await reserve(connection,attempt);
    await connection.execute(`INSERT INTO payment_attempts(id,reference,public_token,request_key,request_hash,order_id,branch_id,cashier_id,order_version,method,subtotal_vnd,discount_vnd,amount_vnd,voucher_code,voucher_reserved,expires_at,gateway_url,gateway_create_date,gateway_tmn_code)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[attempt.id,attempt.reference,attempt.public_token,requestKey,hash,orderId,actor.branchId,actor.id,version,method,attempt.subtotal_vnd,discount,attempt.amount_vnd,attempt.voucher_code,Boolean(code),attempt.expires_at,gateway?.url||null,gateway?.createDate||null,config?.tmnCode||null]);
    return await attemptById(attempt.id,connection);
  });
}
export async function getAttempt(actor,id) {
  cashier(actor);
  const attempt=await attemptById(id);
  if(attempt.branch_id!==actor.branchId)throw fail(404,'Không tìm thấy giao dịch tại chi nhánh.');
  const receipt=await receiptByAttempt(id);
  const [[order]]=await db.execute('SELECT o.code,t.id AS table_id,t.name AS table_name FROM orders o JOIN dining_tables t ON t.id=o.table_id WHERE o.id=?',[attempt.order_id]);
  return {...attempt,receipt,order};
}
export async function confirmCash(actor,id,{received,confirmed}) {
  cashier(actor);
  if(confirmed!==true&&confirmed!=='yes')throw fail(422,'Cần xác nhận đã nhận đủ tiền mặt từ khách.');
  if(!/^\d{1,13}$/.test(String(received)))throw fail(422,'Nhập số tiền mặt nhận được theo VND.');
  return transaction(db,async connection=>{
    const pointer=await attemptById(id,connection);
    const order=await lockOrder(connection,pointer.order_id,actor),attempt=await attemptById(id,connection,true);
    if(attempt.method!=='CASH')throw fail(409,'Giao dịch này không thanh toán bằng tiền mặt.');
    if(attempt.status==='PAID')return await receiptByAttempt(id,connection);
    if(attempt.status!=='PENDING')throw fail(409,'Giao dịch không còn chờ nhận tiền mặt.');
    if(BigInt(received)<BigInt(attempt.amount_vnd))throw fail(422,'Tiền mặt nhận được chưa đủ để thanh toán.');
    return settle(connection,attempt,order,{cashReceived:Number(received),cashierId:actor.id});
  });
}
export async function cancelCash(actor,id) {
  cashier(actor);
  return transaction(db,async connection=>{
    const pointer=await attemptById(id,connection);await lockOrder(connection,pointer.order_id,actor);
    const attempt=await attemptById(id,connection,true);
    if(attempt.method!=='CASH'||attempt.status!=='PENDING')throw fail(409,'Chỉ hủy được giao dịch tiền mặt chưa xác nhận nhận tiền.');
    await release(connection,attempt);
    await connection.execute("UPDATE payment_attempts SET status='CANCELLED',status_message=? WHERE id=?",['Đã hủy giao dịch tiền mặt. Chưa ghi nhận doanh thu.',id]);
    return attempt.order_id;
  });
}
function decision(data,source) {
  const code=data.vnp_ResponseCode,status=data.vnp_TransactionStatus;
  if(code==='00'&&status==='00')return 'PAID';
  if(code==='07'||['04','05','06','07','09'].includes(status)||status==='00')return 'REVIEW';
  if(source==='QUERY')return status==='02'?'FAILED':status==='01'?'PENDING':'REVIEW';
  if(code==='24')return 'CANCELLED';
  if(status==='02'||['09','10','11','12','13','51','65','75','79','99'].includes(code))return 'FAILED';
  return code==='00'&&status==='01'?'PENDING':'REVIEW';
}
async function event(connection,attempt,data,source,outcome) {
  await connection.execute('INSERT INTO payment_gateway_events(attempt_id,source,response_code,transaction_status,transaction_no,outcome) VALUES(?,?,?,?,?,?)',[attempt.id,source,data.vnp_ResponseCode,data.vnp_TransactionStatus,data.vnp_TransactionNo||null,outcome]);
}
export async function processGateway(data,source='IPN') {
  let config;try{config=requireConfiguration();}catch{return {RspCode:'99',Message:'Gateway not configured'};}
  // Sandbox-only, explicitly enabled signed Return fallback. Audit it separately
  // from IPN; never allow a browser result to settle real gateway payments.
  if(source==='RETURN_SANDBOX'&&(!config.sandboxReturnFallback||data.vnp_ResponseCode!=='00'||data.vnp_TransactionStatus!=='00'||!/^\d{14}$/.test(data.vnp_PayDate||'')))return {RspCode:'97',Message:'Sandbox return confirmation unavailable'};
  if(!['IPN','QUERY','RETURN_SANDBOX'].includes(source)||(source==='QUERY'?!verifyQueryResponse(data,config):!verifyCallback(data,config)))return {RspCode:'97',Message:'Invalid checksum'};
  if(!/^[a-f0-9]{32}$/i.test(data.vnp_TxnRef||'')||!/^\d{1,12}$/.test(data.vnp_Amount||'')||!/^\d{2}$/.test(data.vnp_ResponseCode||'')||!/^\d{2}$/.test(data.vnp_TransactionStatus||''))return {RspCode:'04',Message:'Invalid data'};
  return transaction(db,async connection=>{
    const [[pointer]]=await connection.execute('SELECT * FROM payment_attempts WHERE reference=?',[data.vnp_TxnRef]);
    if(!pointer||pointer.method!=='VNPAY')return {RspCode:'01',Message:'Order not found'};
    const order=await lockOrder(connection,pointer.order_id),attempt=await attemptById(pointer.id,connection,true);
    if(attempt.gateway_tmn_code!==data.vnp_TmnCode||BigInt(data.vnp_Amount)!==BigInt(attempt.amount_vnd)*100n||data.vnp_CurrCode&&data.vnp_CurrCode!=='VND')return {RspCode:'04',Message:'Invalid amount or merchant'};
    if(attempt.status==='PAID'){await event(connection,attempt,data,source,'DUPLICATE');return {RspCode:'02',Message:'Order already confirmed'};}
    const outcome=decision(data,source);
    if(attempt.status!=='PENDING') {
      await event(connection,attempt,data,source,outcome==='PAID'?'LATE_SUCCESS_REVIEW':'DUPLICATE');
      if(outcome==='PAID'&&attempt.status!=='REVIEW')await connection.execute("UPDATE payment_attempts SET status='REVIEW',status_message=? WHERE id=?",['VNPay báo thành công sau khi giao dịch đã kết thúc. Chưa ghi nhận thêm doanh thu; cần đối soát.',attempt.id]);
      return {RspCode:'02',Message:'Result recorded for review'};
    }
    if(outcome==='PAID') {
      if(!/^[1-9]\d{0,31}$/.test(data.vnp_TransactionNo||''))return {RspCode:'04',Message:'Invalid transaction number'};
      const [duplicate]=await connection.execute('SELECT id FROM payment_attempts WHERE gateway_transaction_no=? AND id<>? LIMIT 1',[data.vnp_TransactionNo,attempt.id]);
      if(duplicate.length||order.payment_status!=='UNPAID'||order.status!=='SUBMITTED'||Number(order.version)!==Number(attempt.order_version)||BigInt(order.total_vnd)!==BigInt(attempt.subtotal_vnd)) {
        await connection.execute("UPDATE payment_attempts SET status='REVIEW',status_message=? WHERE id=?",['Kết quả VNPay cần đối soát do hóa đơn hoặc mã giao dịch không khớp. Chưa ghi nhận doanh thu.',attempt.id]);
        await event(connection,attempt,data,source,'REVIEW');return {RspCode:'00',Message:'Recorded for reconciliation'};
      }
      await connection.execute('UPDATE payment_attempts SET gateway_transaction_no=?,gateway_response_code=?,gateway_transaction_status=?,gateway_bank_code=? WHERE id=?',[data.vnp_TransactionNo,data.vnp_ResponseCode,data.vnp_TransactionStatus,data.vnp_BankCode||null,attempt.id]);
      await settle(connection,attempt,order);
    } else if(['FAILED','CANCELLED'].includes(outcome)) {
      await release(connection,attempt);
      await connection.execute('UPDATE payment_attempts SET status=?,gateway_response_code=?,gateway_transaction_status=?,status_message=? WHERE id=?',[outcome,data.vnp_ResponseCode,data.vnp_TransactionStatus,source==='QUERY'?'VNPay xác nhận giao dịch không thành công. Chưa ghi nhận doanh thu.':responseMessage(data.vnp_ResponseCode),attempt.id]);
    } else if(outcome==='REVIEW')await connection.execute("UPDATE payment_attempts SET status='REVIEW',gateway_response_code=?,gateway_transaction_status=?,status_message=? WHERE id=?",[data.vnp_ResponseCode,data.vnp_TransactionStatus,'Giao dịch chưa xác định chắc chắn. Giữ hóa đơn để đối soát, chưa ghi nhận doanh thu.',attempt.id]);
    await event(connection,attempt,data,source,outcome);
    return {RspCode:'00',Message:'Confirm success'};
  });
}
export async function reconcile(actor,id,ip) {
  const attempt=await getAttempt(actor,id);
  await reconcileGatewayAttempt(attempt.id,ip);
  return getAttempt(actor,id);
}
export async function scheduleReconciliation(reference) {
  // A verified browser return is a scheduling hint, never proof of payment.
  await db.execute("UPDATE payment_attempts SET gateway_returned_at=COALESCE(gateway_returned_at,UTC_TIMESTAMP()) WHERE reference=? AND method='VNPAY' AND status='PENDING'",[reference]);
}
export async function reconcileGatewayAttempt(id,ip='127.0.0.1') {
  const attempt=await attemptById(id);
  if(attempt.method!=='VNPAY'||attempt.status!=='PENDING')throw fail(409,'Chỉ truy vấn giao dịch VNPay đang chờ kết quả.');
  if(attempt.gateway_tmn_code!==requireConfiguration().tmnCode)throw fail(409,'Tài khoản VNPay đã thay đổi. Cần đối soát bằng cấu hình ban đầu.');
  // Persist the cooldown before network I/O: browser refreshes, manual checks,
  // multiple app instances and restarts cannot consume the same query window.
  const [claim]=await db.execute(`UPDATE payment_attempts SET gateway_next_query_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 310 SECOND),gateway_query_error=NULL
    WHERE id=? AND method='VNPAY' AND status='PENDING' AND (gateway_next_query_at IS NULL OR gateway_next_query_at<=UTC_TIMESTAMP())`,[id]);
  if(claim.affectedRows!==1)throw fail(429,'Giao dịch đang được kiểm tra hoặc đang chờ lượt truy vấn VNPay tiếp theo. Hệ thống sẽ tự kiểm tra lại, không thanh toán lần nữa.');
  try {
    const data=await queryPayment(attempt,ip);
    const result=await processGateway(data,'QUERY');
    if(!['00','02'].includes(result.RspCode))throw fail(409,'Kết quả VNPay chưa khớp giao dịch. Chưa cập nhật thanh toán.');
    return result;
  } catch(error) {
    await db.execute("UPDATE payment_attempts SET gateway_query_error=? WHERE id=? AND status='PENDING'",[error.status?error.message:'Chưa truy vấn được VNPay. Hệ thống sẽ kiểm tra lại.',id]);
    throw error;
  }
}
export async function pendingReconciliations() {
  const [rows]=await db.execute(`SELECT id FROM payment_attempts WHERE method='VNPAY' AND status='PENDING'
    AND gateway_tmn_code=?
    AND (gateway_returned_at IS NOT NULL OR created_at<=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 2 MINUTE))
    AND (gateway_next_query_at IS NULL OR gateway_next_query_at<=UTC_TIMESTAMP())
    ORDER BY created_at LIMIT 5`,[requireConfiguration().tmnCode]);
  return rows;
}
export async function receipt(actor,id) {
  cashier(actor);
  const [[row]]=await db.execute(`SELECT r.*,o.code AS order_code,t.name AS table_name,a.email AS cashier_name FROM payment_receipts r
    JOIN orders o ON o.id=r.order_id JOIN dining_tables t ON t.id=o.table_id JOIN accounts a ON a.id=r.cashier_id WHERE r.id=? AND r.branch_id=?`,[id,actor.branchId]);
  if(!row)throw fail(404,'Không tìm thấy phiếu thanh toán tại chi nhánh.');
  const [items]=await db.execute('SELECT dish_name_snapshot AS name,quantity,unit_price_vnd,line_total_vnd FROM order_items WHERE order_id=? ORDER BY created_at,id',[row.order_id]);
  return {...row,items};
}
export async function history(actor) {
  cashier(actor);
  const [rows]=await db.execute(`SELECT r.*,t.name AS table_name FROM payment_receipts r JOIN orders o ON o.id=r.order_id JOIN dining_tables t ON t.id=o.table_id WHERE r.branch_id=? ORDER BY r.paid_at DESC LIMIT 100`,[actor.branchId]);return rows;
}
export async function reviewAttempts(actor) {
  cashier(actor);
  const [rows]=await db.execute("SELECT p.id,p.reference,p.amount_vnd,p.status_message,t.name AS table_name FROM payment_attempts p JOIN orders o ON o.id=p.order_id JOIN dining_tables t ON t.id=o.table_id WHERE p.branch_id=? AND p.status='REVIEW' ORDER BY p.created_at DESC LIMIT 100",[actor.branchId]);
  return rows;
}
export async function revenue(actor,date) {
  cashier(actor);
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw fail(422,'Ngày xem doanh thu không hợp lệ.');
  const start=new Date(date+'T00:00:00+07:00').toISOString().slice(0,19).replace('T',' '),end=new Date(new Date(date+'T00:00:00+07:00').getTime()+86400000).toISOString().slice(0,19).replace('T',' ');
  const [rows]=await db.execute('SELECT method,COUNT(*) AS count,COALESCE(SUM(amount_vnd),0) AS total FROM revenue_entries WHERE branch_id=? AND recorded_at>=? AND recorded_at<? GROUP BY method',[actor.branchId,start,end]);
  return rows;
}
export async function publicResult(token) {
  if(!/^[a-f0-9]{64}$/.test(token||''))throw fail(404,'Không tìm thấy giao dịch.');
  const [[row]]=await db.execute(`SELECT p.status,p.amount_vnd,p.status_message,p.gateway_query_error,r.id AS receipt_id FROM payment_attempts p
    LEFT JOIN payment_receipts r ON r.attempt_id=p.id WHERE p.public_token=?`,[token]);
  if(!row)throw fail(404,'Không tìm thấy giao dịch.');
  return {status:row.status,amount_vnd:row.amount_vnd,status_message:row.status==='PENDING'?(row.gateway_query_error||row.status_message):row.status_message,receiptUrl:row.status==='PAID'&&row.receipt_id?workspaceReceiptUrl(row.receipt_id):null};
}
function workspaceReceiptUrl(id) {
  const path='/payments/receipts/'+encodeURIComponent(id),base=(process.env.PAYMENT_WORKSPACE_URL||'').trim();
  if(!base)return path;
  let url;try {url=new URL(base);}catch {throw fail(503,'Địa chỉ giao diện thanh toán chưa hợp lệ.');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw fail(503,'Địa chỉ giao diện thanh toán chưa hợp lệ.');
  return url.origin+path;
}
export async function returnedResult(params) {
  if(!verifyCallback(params))throw fail(400,'Không xác thực được kết quả từ VNPay.');
  const [[attempt]]=await db.execute('SELECT * FROM payment_attempts WHERE reference=?',[params.vnp_TxnRef]);
  if(!attempt||attempt.method!=='VNPAY'||attempt.gateway_tmn_code!==params.vnp_TmnCode||!/^\d{1,12}$/.test(params.vnp_Amount||'')||BigInt(params.vnp_Amount)!==BigInt(attempt.amount_vnd)*100n)throw fail(400,'Kết quả không khớp giao dịch thanh toán.');
  // The browser redirect never settles an order or recognizes revenue.
  const receipt=attempt.status==='PAID'?await receiptByAttempt(attempt.id):null;
  return {status:attempt.status,amount_vnd:attempt.amount_vnd,status_message:attempt.status==='PENDING'?(attempt.gateway_query_error||attempt.status_message):attempt.status_message,token:attempt.public_token,reported:responseMessage(params.vnp_ResponseCode),receiptUrl:receipt?workspaceReceiptUrl(receipt.id):null};
}
