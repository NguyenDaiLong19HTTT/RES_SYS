import {accountForToken} from '../model/auth.model.js';
export default async function auth(req,_res,next) {
  try {
    const token=req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const account=token && await accountForToken(token);
    if(!account) throw Object.assign(new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn'),{status:401});
    req.account=account;
    req.actor={...account,id:account.employeeId || account.accountId};
    next();
  } catch(error) {next(error);}
}
