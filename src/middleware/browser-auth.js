import {accountForToken} from '../model/auth.model.js';
export const browserCookieName='restaurant.access';
const cookieOptions=()=>({httpOnly:true,sameSite:'lax',secure:process.env.COOKIE_SECURE==='true',path:'/',maxAge:8*3600000});
export function setBrowserToken(res,token) {res.cookie(browserCookieName,token,cookieOptions());}
export function clearBrowserToken(res) {res.clearCookie(browserCookieName,{path:'/',httpOnly:true,sameSite:'lax',secure:process.env.COOKIE_SECURE==='true'});}
export async function inventoryLogin(req,res,next) {
  try {
    const value=req.get('cookie')?.split(';').map(part=>part.trim()).find(part=>part.startsWith(browserCookieName+'='))?.slice(browserCookieName.length+1);
    const token=value && decodeURIComponent(value);
    const account=token && await accountForToken(token);
    if(!account) {
      clearBrowserToken(res);
      const returnTo=req.method==='GET'?req.originalUrl:req.baseUrl==='/orders'?'/orders':req.baseUrl==='/payments'?'/payments':'/transfers';
      return res.redirect('/dang-nhap?returnTo='+encodeURIComponent(returnTo));
    }
    req.inventoryAccessToken=token;
    req.user={id:account.accountId,fullName:account.fullName || account.email || account.role,role:account.role,branchId:account.branchId,branchName:account.branchName};
    res.locals.user=req.user;
    next();
  } catch(error) {next(error);}
}
