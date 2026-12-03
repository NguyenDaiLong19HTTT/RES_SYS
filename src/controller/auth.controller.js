import {login,revokeToken} from '../model/auth.model.js';
import {setBrowserToken,clearBrowserToken} from '../middleware/browser-auth.js';
export async function signIn(req,res) {
  const {email,password}=req.body;
  if(typeof email!=='string'||typeof password!=='string'||email.length>255||password.length>128)
    throw Object.assign(new Error('Thông tin đăng nhập không hợp lệ'),{status:400});
  const result=await login(email,password);
  if(!result) throw Object.assign(new Error('Email hoặc mật khẩu không đúng'),{status:401});
  setBrowserToken(res,result.accessToken);
  res.json({data:result});
}
export const me=(req,res)=>res.json({data:{...req.account,id:req.account.accountId}});
export async function signOut(req,res) {
  await revokeToken(req.get('authorization').slice(7));clearBrowserToken(res);res.json({data:{message:'Đã đăng xuất'}});
}
export function browserSession(req,res) {
  setBrowserToken(res,req.get('authorization').slice(7));res.json({data:{ok:true}});
}
