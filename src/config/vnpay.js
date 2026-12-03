import {createHmac,timingSafeEqual,randomUUID} from 'node:crypto';
const fail=(status,message)=>Object.assign(new Error(message),{status});
export const payEndpoint='https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
const queryEndpoint='https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
export function configuration() {
  const tmnCode=(process.env.VNP_TMN_CODE||'').trim(),secret=(process.env.VNP_HASH_SECRET||'').trim();
  const base=(process.env.PUBLIC_BASE_URL||'http://localhost:3000').replace(/\/$/,'');
  const returnUrl=process.env.VNP_RETURN_URL||base+'/payments/vnpay/return';
  const ready=/^[a-zA-Z0-9]{8}$/.test(tmnCode)&&secret.length>=16;
  return {tmnCode,secret,returnUrl,ready,sandboxReturnFallback:process.env.VNP_SANDBOX_RETURN_FALLBACK==='true'&&payEndpoint.startsWith('https://sandbox.vnpayment.vn/'),bankCode:process.env.VNP_BANK_CODE===undefined?'VNPAYQR':process.env.VNP_BANK_CODE.trim()};
}
export function requireConfiguration() {
  const config=configuration();
  if(!config.ready)throw fail(503,'Chuyển khoản chưa sẵn sàng. Vui lòng kết nối tài khoản VNPay sandbox.');
  const url=new URL(config.returnUrl);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw fail(503,'Đường dẫn nhận kết quả VNPay chưa hợp lệ.');
  return config;
}
export function gatewayTime(value=new Date()) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',numberingSystem:'latn'}).formatToParts(new Date(value)).map(p=>[p.type,p.value]));
  return ['year','month','day','hour','minute','second'].map(k=>parts[k]).join('');
}
export const requestIp=value=>value==='::1'||!value?'127.0.0.1':value.replace(/^::ffff:/,'');
const encode=value=>encodeURIComponent(value).replace(/%20/g,'+');
export function canonical(params) {
  return Object.keys(params).filter(k=>k.startsWith('vnp_')&&!['vnp_SecureHash','vnp_SecureHashType'].includes(k)).sort().map(k=>{
    if(typeof params[k]!=='string'||params[k].length>2048)throw fail(400,'Tham số VNPay không hợp lệ.');
    return `${encode(k)}=${encode(params[k])}`;
  }).join('&');
}
export const hmac=(text,secret)=>createHmac('sha512',secret).update(text,'utf8').digest('hex');
const equalHash=(expected,supplied)=>typeof supplied==='string'&&/^[a-f0-9]{128}$/i.test(supplied)&&timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(supplied,'hex'));
export function verifyCallback(params,config=requireConfiguration()) {
  try {return params.vnp_TmnCode===config.tmnCode&&equalHash(hmac(canonical(params),config.secret),params.vnp_SecureHash);}catch{return false;}
}
export function buildPayment(attempt,ip,now=new Date(),config=requireConfiguration()) {
  const params={vnp_Version:'2.1.0',vnp_Command:'pay',vnp_TmnCode:config.tmnCode,vnp_Amount:(BigInt(attempt.amount_vnd)*100n).toString(),vnp_CurrCode:'VND',vnp_TxnRef:attempt.reference,vnp_OrderInfo:'Thanh toan nha hang '+attempt.reference,vnp_OrderType:'other',vnp_Locale:'vn',vnp_ReturnUrl:config.returnUrl,vnp_IpAddr:requestIp(ip),vnp_CreateDate:gatewayTime(now),vnp_ExpireDate:gatewayTime(new Date(now.getTime()+15*60000))};
  if(config.bankCode)params.vnp_BankCode=config.bankCode;
  const query=canonical(params);
  return {url:payEndpoint+'?'+query+'&vnp_SecureHash='+hmac(query,config.secret),createDate:params.vnp_CreateDate};
}
const queryResponseFields=['vnp_ResponseId','vnp_Command','vnp_ResponseCode','vnp_Message','vnp_TmnCode','vnp_TxnRef','vnp_Amount','vnp_BankCode','vnp_PayDate','vnp_TransactionNo','vnp_TransactionType','vnp_TransactionStatus','vnp_OrderInfo','vnp_PromotionCode','vnp_PromotionAmount'];
export function verifyQueryResponse(data,config=requireConfiguration()) {
  if(data.vnp_TmnCode!==config.tmnCode||data.vnp_Command!=='querydr')return false;
  if(queryResponseFields.some(k=>data[k]!==undefined&&typeof data[k]!=='string'))return false;
  return equalHash(hmac(queryResponseFields.map(k=>data[k]||'').join('|'),config.secret),data.vnp_SecureHash);
}
export async function queryPayment(attempt,ip,{fetcher=fetch,config=requireConfiguration()}={}) {
  const body={vnp_RequestId:randomUUID().replaceAll('-',''),vnp_Version:'2.1.0',vnp_Command:'querydr',vnp_TmnCode:config.tmnCode,vnp_TxnRef:attempt.reference,vnp_TransactionDate:attempt.gateway_create_date,vnp_CreateDate:gatewayTime(),vnp_IpAddr:requestIp(ip),vnp_OrderInfo:'Kiem tra thanh toan '+attempt.reference};
  body.vnp_SecureHash=hmac(['vnp_RequestId','vnp_Version','vnp_Command','vnp_TmnCode','vnp_TxnRef','vnp_TransactionDate','vnp_CreateDate','vnp_IpAddr','vnp_OrderInfo'].map(k=>body[k]).join('|'),config.secret);
  let response;
  try {response=await fetcher(queryEndpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});}catch{throw fail(503,'Chưa thể kết nối VNPay. Giao dịch vẫn đang chờ đối soát, chưa ghi nhận doanh thu.');}
  if(!response.ok)throw fail(503,'VNPay chưa trả được kết quả. Vui lòng kiểm tra lại sau.');
  const data=await response.json();
  // Gateway API errors can be unsigned (for example duplicate query code 94).
  // They never authorize changing a payment or recognizing revenue.
  if(data?.vnp_ResponseCode==='94')throw fail(429,'VNPay đang giới hạn truy vấn lặp. Vui lòng chờ ít nhất 5 phút rồi kiểm tra lại; không thanh toán lần nữa.');
  if(data&&typeof data.vnp_ResponseCode==='string'&&data.vnp_ResponseCode!=='00') {
    const code=/^\d{2}$/.test(data.vnp_ResponseCode)?data.vnp_ResponseCode:'không hợp lệ';
    const reason={'02':'merchant không hợp lệ','03':'định dạng yêu cầu không hợp lệ','91':'không tìm thấy giao dịch','97':'chữ ký yêu cầu không hợp lệ','99':'lỗi xử lý tại cổng VNPay'}[code]||'chưa xác nhận được kết quả';
    throw fail(409,`VNPay trả mã ${code}: ${reason}. Chưa ghi nhận thanh toán. Hệ thống sẽ thử đối soát lại; không thanh toán lần nữa.`);
  }
  if(!data||typeof data!=='object')throw fail(502,'Phản hồi truy vấn VNPay không hợp lệ. Chưa cập nhật thanh toán.');
  if(!verifyQueryResponse(data,config)||data.vnp_TxnRef!==attempt.reference)throw fail(502,'Không xác thực được phản hồi truy vấn VNPay. Chưa cập nhật thanh toán.');
  if(data.vnp_ResponseCode!=='00')throw fail(409,'VNPay chưa xác nhận được giao dịch. Giữ trạng thái chờ và kiểm tra lại.');
  return data;
}
export const responseMessage=code=>({
  '00':'Giao dịch thành công.','07':'Giao dịch cần kiểm tra với VNPay.','09':'Tài khoản chưa đăng ký dịch vụ ngân hàng trực tuyến.','10':'Thông tin xác thực không đúng.','11':'Giao dịch hết hạn.','12':'Tài khoản thanh toán bị khóa.','13':'OTP không đúng.','24':'Khách đã hủy thanh toán.','51':'Tài khoản không đủ số dư.','65':'Vượt hạn mức giao dịch.','75':'Ngân hàng đang bảo trì.','79':'Quá số lần xác thực.'
}[code]||'Thanh toán chưa thành công. Vui lòng kiểm tra lại.');
