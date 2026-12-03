import db from '../../config/db.js';
import errors from './errors.js';
export async function getBranch(id) {
  const [[row]]=await db.execute('SELECT id,name,status,accepts_reservations FROM branches WHERE id=?',[id]);
  return row?{id:row.id,name:row.name,status:row.status,acceptsReservations:Boolean(row.accepts_reservations)}:null;
}
export async function listBranches() {
  const [rows]=await db.execute('SELECT id,name,status,address,phone,accepts_reservations FROM branches ORDER BY name');
  return rows.map(({accepts_reservations,...row})=>({...row,acceptsReservations:Boolean(accepts_reservations)}));
}
export async function assertAcceptsReservations(id) {
  const branch=await getBranch(id);
  if(!branch)throw errors.notFound('BRANCH_NOT_FOUND','Chi nhánh không tồn tại',{field:'branchId'});
  if(branch.status!=='ACTIVE')throw errors.unprocessable('BRANCH_INACTIVE','Chi nhánh đang ngừng hoạt động',{field:'branchId'});
  if(!branch.acceptsReservations)throw errors.unprocessable('BRANCH_NOT_ACCEPTING_RESERVATIONS','Chi nhánh này tạm ngừng nhận đặt bàn',{field:'branchId'});
  return branch;
}
export default {getBranch,listBranches,assertAcceptsReservations};
