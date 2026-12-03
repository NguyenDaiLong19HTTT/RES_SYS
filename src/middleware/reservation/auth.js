import auth from '../auth.js';
import policy from '../../utils/reservation/policy.js';
import errors from '../../utils/reservation/errors.js';
const {ROLES,PERMISSIONS,can,inBranch}=policy;
export function authenticate(req,res,next) {
  auth(req,res,error=>{
    if(error)return next(errors.unauthorized(error.message));
    req.user={accountId:req.account.accountId,role:req.account.role,branchId:req.account.branchId};next();
  });
}
export const requirePermission=permission=>(req,_res,next)=>{
  if(!PERMISSIONS[permission]||!can(req.user,permission))return next(errors.forbidden('ROLE_FORBIDDEN','Vai trò của bạn không được phép thực hiện thao tác này',{permission,requiredRoles:PERMISSIONS[permission]}));
  next();
};
export function assertBranchScope(user,branchId) {
  if(!inBranch(user,branchId))throw errors.forbidden('BRANCH_SCOPE_FORBIDDEN','Bạn chỉ được thao tác đơn đặt bàn của chi nhánh mình',{branchId});
}
export default {ROLES,authenticate,requirePermission,assertBranchScope};
