import db from '../../config/db.js';
import errors from './errors.js';
export async function listOrders(reservationId) {
  const [rows]=await db.execute('SELECT id,status FROM orders WHERE reservation_id=?',[reservationId]);
  return rows.map(row=>({...row,cancellable:row.status==='DRAFT'}));
}
export async function cancelOrder(id,{reservationId}) {
  const [result]=await db.execute("UPDATE orders SET status='CANCELLED',version=version+1 WHERE id=? AND reservation_id=? AND status='DRAFT'",[id,reservationId]);
  if(result.affectedRows)return {id,status:'CANCELLED'};
  const [[row]]=await db.execute('SELECT status FROM orders WHERE id=? AND reservation_id=?',[id,reservationId]);
  if(!row)throw errors.notFound('ORDER_NOT_FOUND','Không tìm thấy order đi kèm');
  if(row.status!=='CANCELLED')throw errors.conflict('ORDER_LOCKED','Order đã gửi chế biến, không thể hủy đơn đặt bàn',{orderId:id});
  return {id,status:row.status};
}
export default {listOrders,cancelOrder};
