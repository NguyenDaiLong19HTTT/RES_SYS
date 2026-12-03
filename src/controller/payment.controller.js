import {randomUUID} from 'node:crypto';
import QRCode from 'qrcode';
import * as payments from '../model/payment.model.js';
import {configuration} from '../config/vnpay.js';
export const money=value=>new Intl.NumberFormat('vi-VN').format(Number(value||0))+' ₫';
export const dateTime=value=>value?new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'}).format(new Date(String(value).replace(' ','T')+'Z')):'—';
const labels={PENDING:'Chờ thanh toán',PAID:'Đã thanh toán',FAILED:'Không thành công',CANCELLED:'Đã hủy',REVIEW:'Cần đối soát'};
export const viewHelpers={money,dateTime,paymentLabels:labels};
export async function index(req,res) {
  res.render('payment/index',{title:'Thanh toán tại quầy',active:'payments',tables:await payments.listTables(req.user)});
}
export async function checkout(req,res) {
  let data,error=null;
  try {data=await payments.checkout(req.user,req.params.tableId,req.query.voucher||'');}
  catch(caught) {
    if(!req.query.voucher||![422,409].includes(caught.status))throw caught;
    data=await payments.checkout(req.user,req.params.tableId);error=caught.message;
  }
  res.render('payment/checkout',{title:'Kiểm tra hóa đơn',active:'payments',...data,error,enteredCode:req.query.voucher||data.code,requestKey:randomUUID(),vnpayReady:configuration().ready});
}
export async function start(req,res) {
  const attempt=await payments.startPayment(req.user,{orderId:req.params.orderId,expectedVersion:req.body.version,code:req.body.voucher||'',method:req.body.method,requestKey:req.body.requestKey,ip:req.ip});
  res.redirect('/payments/attempts/'+attempt.id);
}
export async function attempt(req,res) {
  const payment=await payments.getAttempt(req.user,req.params.id);
  if(payment.receipt)return res.redirect('/payments/receipts/'+payment.receipt.id);
  const qr=payment.method==='VNPAY'&&payment.status==='PENDING'&&payment.gateway_url?await QRCode.toDataURL(payment.gateway_url,{width:300,margin:2,errorCorrectionLevel:'M'}):null;
  res.render('payment/attempt',{title:'Xử lý thanh toán',active:'payments',payment,qr});
}
export async function cash(req,res) {
  const receipt=await payments.confirmCash(req.user,req.params.id,{received:req.body.received,confirmed:req.body.receivedConfirmed});
  res.redirect('/payments/receipts/'+receipt.id);
}
export async function cancel(req,res) {await payments.cancelCash(req.user,req.params.id);res.redirect('/payments');}
export async function status(req,res) {
  const payment=await payments.getAttempt(req.user,req.params.id);
  res.json({data:{status:payment.status,message:payment.status==='PENDING'?(payment.gateway_query_error||payment.status_message):payment.status_message,receiptUrl:payment.receipt?'/payments/receipts/'+payment.receipt.id:null}});
}
export async function reconcile(req,res) {await payments.reconcile(req.user,req.params.id,req.ip);res.redirect('/payments/attempts/'+req.params.id);}
export async function receipt(req,res) {res.render('payment/receipt',{title:'Phiếu thanh toán',active:'history',receipt:await payments.receipt(req.user,req.params.id)});}
export async function history(req,res) {res.render('payment/history',{title:'Lịch sử thanh toán',active:'history',receipts:await payments.history(req.user),reviews:await payments.reviewAttempts(req.user)});}
export async function revenue(req,res) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  const date=req.query.date||`${parts.year}-${parts.month}-${parts.day}`;
  const rows=await payments.revenue(req.user,date);
  res.render('payment/revenue',{title:'Doanh thu tại quầy',active:'revenue',date,rows,total:rows.reduce((n,r)=>n+Number(r.total),0)});
}
export async function ipn(req,res) {
  try {res.json(await payments.processGateway(req.query,'IPN'));}
  catch(error){console.error('VNPay IPN update failed',error.code||'UNEXPECTED');res.json({RspCode:'99',Message:'Update failed, please retry'});}
}
export async function returned(req,res) {
  res.set('Cache-Control','no-store');
  let result=await payments.returnedResult(req.query);
  if(result.status==='PENDING'&&configuration().sandboxReturnFallback&&req.query.vnp_ResponseCode==='00'&&req.query.vnp_TransactionStatus==='00') {
    const confirmation=await payments.processGateway(req.query,'RETURN_SANDBOX');
    if(!['00','02'].includes(confirmation.RspCode))throw Object.assign(new Error('Chưa xác nhận được thanh toán sandbox. Cần kiểm tra giao dịch.'),{status:409});
    result=await payments.returnedResult(req.query);
  }
  if(result.status==='PENDING')await payments.scheduleReconciliation(req.query.vnp_TxnRef);
  res.render('payment/result',{title:'Kết quả VNPay sandbox',result,error:null,money});
}
export async function publicStatus(req,res) {res.set('Cache-Control','no-store');res.json({data:await payments.publicResult(req.params.token)});}
