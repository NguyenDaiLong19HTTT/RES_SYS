import {Router,urlencoded} from 'express';
import session from 'express-session';
import helmet from 'helmet';
import {randomBytes} from 'node:crypto';
import BrowserSessionStore from '../model/inventory/session-store.model.js';
import {inventoryLogin as browserLogin} from '../middleware/browser-auth.js';
import {ensureCsrf} from '../middleware/order.js';
import {route} from '../middleware/api.js';
import {renderSidebar,renderTopbar} from '../../public/js/workspace-shell.js';
import * as controller from '../controller/payment.controller.js';
const router=Router(),secure=process.env.COOKIE_SECURE==='true';
router.use(helmet({contentSecurityPolicy:{directives:{'upgrade-insecure-requests':secure?[]:null}},strictTransportSecurity:secure}));
// Public server-to-server callback and customer return; neither depends on a cashier browser session.
router.get('/vnpay/ipn',controller.ipn);
router.get('/vnpay/return',route(controller.returned));
router.get('/public/:token',route(controller.publicStatus));
router.use(browserLogin);
router.use((req,res,next)=>{
  if(req.user.role!=='NHAN_VIEN_TIEP_NHAN')return res.status(403).render('payment/result',{title:'Không có quyền thanh toán',result:null,error:'Chỉ nhân viên tiếp nhận được thực hiện thanh toán tại quầy.',money:controller.money});
  next();
});
router.use(urlencoded({extended:false,limit:'32kb'}));
router.use(session({name:'restaurant-payment.sid',secret:process.env.SESSION_SECRET||randomBytes(32).toString('hex'),store:new BrowserSessionStore(),resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:'lax',secure,maxAge:8*3600000}}));
router.use((req,res,next)=>{
  if(req.session.accountId!==req.user.id){delete req.session.csrfToken;req.session.accountId=req.user.id;}
  Object.assign(res.locals,controller.viewHelpers,{renderSidebar,renderTopbar,csrfToken:ensureCsrf(req)});
  res.set('Cache-Control','no-store');
  if(req.method==='POST'&&(typeof req.body._csrf!=='string'||req.body._csrf!==req.session.csrfToken))return res.status(403).render('payment/error',{title:'Phiên thao tác hết hạn',active:'payments',message:'Tải lại trang trước khi xác nhận thanh toán.'});
  next();
});
router.get('/',route(controller.index));
router.get('/history',route(controller.history));
router.get('/revenue',route(controller.revenue));
router.get('/tables/:tableId',route(controller.checkout));
router.post('/orders/:orderId/start',route(controller.start));
router.get('/attempts/:id',route(controller.attempt));
router.get('/attempts/:id/status',route(controller.status));
router.post('/attempts/:id/cash',route(controller.cash));
router.post('/attempts/:id/cancel',route(controller.cancel));
router.post('/attempts/:id/reconcile',route(controller.reconcile));
router.get('/receipts/:id',route(controller.receipt));
router.use((_req,_res,next)=>next(Object.assign(new Error('Không tìm thấy trang thanh toán.'),{status:404})));
router.use((error,req,res,next)=>{
  if(res.headersSent)return next(error);
  if(!error.status)console.error('Payment request failed',error.code||'UNEXPECTED');
  const message=error.status?error.message:'Không thể xử lý thanh toán lúc này. Vui lòng thử lại.';
  if(req.session?.accountId&&res.locals.renderSidebar)res.status(error.status||500).render('payment/error',{title:'Chưa thể hoàn tất thanh toán',active:'payments',message});
  else res.status(error.status||500).render('payment/result',{title:'Kết quả thanh toán',result:null,error:message,money:controller.money});
});
export default router;
