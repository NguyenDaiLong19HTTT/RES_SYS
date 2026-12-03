import express from 'express';
import {home as customerHome} from './controller/customer.controller.js';
import helmet from 'helmet';
import {fileURLToPath} from 'node:url';
import db from './config/db.js';
import authRoutes from './router/auth.routes.js';
import staffRoutes from './router/staff.routes.js';
import scheduleRoutes from './router/schedule.routes.js';
import menuRoutes from './router/menu.routes.js';
import inventoryRoutes from './router/inventory.routes.js';
import orderRoutes from './router/order.routes.js';
import paymentRoutes from './router/payment.routes.js';
import reservationRoutes from './router/reservation.routes.js';
import reservationPages from './router/reservation-pages.routes.js';
import errors from './middleware/error-handler.js';

const app=express();
app.disable('x-powered-by');
// Railway terminates HTTPS at its reverse proxy. Trust that proxy so
// express-session can issue Secure cookies when COOKIE_SECURE=true.
if(process.env.COOKIE_SECURE==='true')app.set('trust proxy',1);
app.set('view engine','ejs');
app.set('views',fileURLToPath(new URL('./view',import.meta.url)));
app.use(express.json({limit:'32kb'}));
app.use((req,_res,next)=>{req.body ||= {};next();});
app.get('/health',(_req,res)=>res.json({ok:true}));
app.get('/health/ready',async(_req,res,next)=>{
  try {await db.query('SELECT 1');res.json({ready:true});} catch(error){next(error);}
});
app.use(express.static(fileURLToPath(new URL('../public',import.meta.url))));
app.use('/api/v1/auth',authRoutes);
app.use('/api/v1',(req,res,next)=>/^\/(?:reservations|branches)(?:\/|$)/.test(req.path)?reservationRoutes(req,res,next):next());
// Preserve the gateway response envelope expected by the original HR view.
const envelope=(_req,res,next)=>{const json=res.json.bind(res);res.json=data=>json({data});next();};
// Internal service endpoints are private implementation details in this monolith.
const hideInternal=(req,res,next)=>req.path.startsWith('/internal/')?res.status(404).json({error:{message:'Không tìm thấy tài nguyên'}}):next();
app.use('/api/v1/staff',hideInternal,envelope,staffRoutes);
app.use('/api/v1/schedule',hideInternal,envelope,scheduleRoutes);
app.use('/api/v1/dishes',menuRoutes);
app.use('/orders',orderRoutes);
app.use('/payments',paymentRoutes);
app.use(reservationPages);
app.get(['/hr','/hr/','/hr/index.html','/staff'],(_req,res)=>res.render('staff/index'));
// Menu image URLs accept HTTP/HTTPS; keep scripts restricted to this app.
app.get('/app/mon-an',helmet({
  contentSecurityPolicy:{directives:{'img-src':["'self'",'data:','https:','http:'],'upgrade-insecure-requests':process.env.COOKIE_SECURE==='true'?[]:null}},
  strictTransportSecurity:process.env.COOKIE_SECURE==='true',
}),(_req,res)=>res.render('menu/index'));
app.get('/app',(_req,res)=>res.render('index'));
app.get('/manager',(_req,res)=>res.redirect('/orders'));
app.get('/dang-nhap',(_req,res)=>res.render('auth/index'));
app.get('/login',(_req,res)=>res.redirect('/dang-nhap'));
app.get('/',helmet({contentSecurityPolicy:{directives:{'img-src':["'self'",'data:','https:','http:'],'upgrade-insecure-requests':process.env.COOKIE_SECURE==='true'?[]:null}},strictTransportSecurity:process.env.COOKIE_SECURE==='true'}),customerHome);
app.use(inventoryRoutes);
app.use((_req,_res,next)=>next(Object.assign(new Error('Không tìm thấy tài nguyên'),{status:404})));
// Restore the raw JSON writer on errors so they do not receive a success envelope.
app.use((error,req,res,next)=>{res.json=express.response.json;errors(error,req,res,next);});
export default app;
