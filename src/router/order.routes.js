import {Router,urlencoded} from 'express';
import session from 'express-session';
import helmet from 'helmet';
import {randomBytes} from 'node:crypto';
import BrowserSessionStore from '../model/inventory/session-store.model.js';
import {inventoryLogin as browserLogin,clearBrowserToken} from '../middleware/browser-auth.js';
import {revokeToken} from '../model/auth.model.js';
import {ensureCsrf,requireCsrf,requireServer} from '../middleware/order.js';
import * as controller from '../controller/order.controller.js';

const router=Router(),secure=process.env.COOKIE_SECURE==='true';
router.use(helmet({contentSecurityPolicy:{directives:{'img-src':["'self'",'data:','https:','http:'],'upgrade-insecure-requests':secure?[]:null}},strictTransportSecurity:secure}));
router.use(browserLogin);
// The source module allows servers to order and managers to view. No other actor gains access.
router.use((req,res,next)=>{
  if(!['NHAN_VIEN_PHUC_VU','QUAN_LY_CHI_NHANH'].includes(req.user.role))return res.status(403).render('order/error',{
    title:'Không có quyền truy cập',message:'Chức năng order dành cho nhân viên phục vụ; quản lý chi nhánh được xem.',user:null
  });
  next();
});
router.use(urlencoded({extended:false,limit:'100kb'}));
router.use(session({name:'restaurant-order.sid',secret:process.env.SESSION_SECRET||randomBytes(32).toString('hex'),store:new BrowserSessionStore(),resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:'lax',secure,maxAge:8*3600000}}));
router.use((req,res,next)=>{
  if(req.session.user?.id!==req.user.id){delete req.session.csrfToken;delete req.session.notice;}
  // Presentation adapter keeps SERVER/MANAGER checks in the original views and POS script intact.
  req.session.user={id:req.user.id,username:req.user.fullName,displayName:req.user.fullName,role:req.user.role==='NHAN_VIEN_PHUC_VU'?'SERVER':'MANAGER',branchId:req.user.branchId};
  res.locals.csrfToken=ensureCsrf(req);
  next();
});
router.get('/',controller.showTables);
router.get('/tables/:tableId',controller.showTable);
router.post('/tables/:tableId/confirm',requireServer,requireCsrf,controller.confirmAdditions);
router.post('/logout',requireCsrf,async(req,res,next)=>{
  try {
    await revokeToken(req.inventoryAccessToken);clearBrowserToken(res);
    req.session.destroy(error=>{if(error)return next(error);res.clearCookie('restaurant-order.sid');res.redirect('/dang-nhap?loggedOut=1');});
  } catch(error){next(error);}
});
router.use((_req,res)=>res.status(404).render('order/error',{title:'Không tìm thấy trang',message:'Đường dẫn này không tồn tại.',user:null}));
router.use((error,req,res,next)=>{
  if(res.headersSent)return next(error);
  if(!error.status)console.error('Order request failed',error.code||error.message);
  res.status(error.status||500).render('order/error',{title:error.status?'Không thể thực hiện thao tác':'Lỗi hệ thống',message:error.status?error.message:'Có lỗi xảy ra. Vui lòng thử lại sau.',user:req.session?.user||null});
});
export default router;
