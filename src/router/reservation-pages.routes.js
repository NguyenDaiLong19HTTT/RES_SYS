import {Router} from 'express';
import helmet from 'helmet';
import {inventoryLogin as browserLogin} from '../middleware/browser-auth.js';
import {renderSidebar,renderTopbar} from '../../public/js/workspace-shell.js';
import branches from '../utils/reservation/branchClient.js';
const router=Router();
router.use(['/dat-ban','/app/dat-ban'],helmet({contentSecurityPolicy:{directives:{'upgrade-insecure-requests':process.env.COOKIE_SECURE==='true'?[]:null}},strictTransportSecurity:process.env.COOKIE_SECURE==='true'}));
const bootstrap=data=>JSON.stringify(data).replaceAll('<','\\u003c');
router.get('/dat-ban',async(_req,res)=>{
  res.set('Cache-Control','no-store');
  res.render('reservation/index',{title:'Đặt bàn tại nhà hàng',staff:false,bootstrap:bootstrap({account:null,accessToken:null,branches:await branches.listBranches()})});
});
const pages=[['/app/dat-ban','Quản lý đặt bàn','reservations'],['/app/dat-ban/lich-ban','Lịch bàn','table-schedule'],['/app/dat-ban/thong-bao','Hộp thư thông báo','reservation-notifications']];
for(const [path,title,active] of pages)router.get(path,browserLogin,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(req.user.role!=='NHAN_VIEN_TIEP_NHAN')return res.status(403).render('reservation/forbidden',{title:'Không có quyền quản lý đặt bàn'});
  res.render('reservation/index',{title,active,staff:true,user:req.user,renderSidebar,renderTopbar,bootstrap:bootstrap({account:req.user,accessToken:req.inventoryAccessToken,branches:await branches.listBranches()})});
});
export default router;
