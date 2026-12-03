export const roles=(...allowed)=>(req,_res,next)=>{
  if(allowed.includes(req.actor?.role)) return next();
  next(Object.assign(new Error('Không có quyền thực hiện thao tác này'),{status:403}));
};
export function manager(req,branchId) {
  if(req.actor?.role!=='QUAN_LY_CHI_NHANH' || req.actor.branchId!==branchId)
    throw Object.assign(new Error('Không có quyền quản lý chi nhánh này'),{status:403});
}
