import {randomBytes} from 'node:crypto';
export function ensureCsrf(req) {
  if(!req.session.csrfToken)req.session.csrfToken=randomBytes(32).toString('hex');
  return req.session.csrfToken;
}
export function requireServer(req,res,next) {
  if(req.session.user?.role!=='SERVER')return res.status(403).render('order/error',{
    title:'Không có quyền thao tác',message:'Chỉ tài khoản nhân viên phục vụ mới được xác nhận order.',user:req.session.user
  });
  next();
}
export function requireCsrf(req,res,next) {
  const expected=req.session.csrfToken,supplied=req.body?._csrf;
  if(!expected||typeof supplied!=='string'||supplied!==expected)return res.status(403).render('order/error',{
    title:'Phiên thao tác đã hết hạn',message:'Tải lại trang và thử lại thao tác.',user:req.session.user
  });
  next();
}
