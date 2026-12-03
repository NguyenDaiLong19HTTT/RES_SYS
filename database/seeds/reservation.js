import {readFile} from 'node:fs/promises';
import db,{transaction} from '../../src/config/db.js';
import {splitSql} from '../sql.js';
const sourceTables=[
 ['101',0,1,2],['102',0,5,4],['103',0,6,4],['104',0,9,6],['105',0,10,10],
 ['201',1,1,2],['202',1,5,4],['203',1,9,8],['301',2,5,4],['302',2,6,4]
];
const branches=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
export async function seedReservations() {
  if(process.env.SEED_DEMO!=='true')return;
  await db.query('CREATE TABLE IF NOT EXISTS data_seeds(name VARCHAR(100) PRIMARY KEY,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  const [[applied]]=await db.execute('SELECT name FROM data_seeds WHERE name=?',['demo-reservation-v1']);if(applied)return;
  let sql=await readFile(new URL('./reservation.sql',import.meta.url),'utf8');
  await transaction(db,async connection=>{
    const [[reception]]=await connection.execute("SELECT id FROM accounts WHERE branch_id=? AND role='NHAN_VIEN_TIEP_NHAN' AND status='ACTIVE' ORDER BY email LIMIT 1",[branches[0]]);
    if(!reception)throw new Error('Reservation seed requires the common reception account seed.');
    for(const [suffix,branchIndex,number,capacity] of sourceTables) {
      const name=number===10?'Phòng VIP 1':`Bàn ${String(number).padStart(2,'0')}`;
      const [[existing]]=await connection.execute('SELECT id,capacity FROM dining_tables WHERE branch_id=? AND name=?',[branches[branchIndex],name]);
      const id=existing?.id||`70000000-0000-4000-8000-${suffix.padStart(12,'0')}`;
      if(!existing)await connection.execute('INSERT INTO dining_tables(id,branch_id,name,capacity,location) VALUES(?,?,?,?,?)',[id,branches[branchIndex],name,capacity,number>=9?'Khu đặt trước':null]);
      if(existing&&existing.capacity<capacity)throw new Error('Shared reservation table does not have the required capacity. Existing data preserved.');
      sql=sql.replaceAll(`70000000-0000-4000-8000-${suffix.padStart(12,'0')}`,id);
    }
    sql=sql.replaceAll('f0000000-0000-4000-8000-000000000006',reception.id);
    for(const statement of splitSql(sql))await connection.query(statement);
    const metadata=[['12 Lê Lợi, Quận 1, TP.HCM','028 3822 0001',true],['45 Võ Văn Ngân, TP. Thủ Đức','028 3896 0002',true],['88 Xô Viết Nghệ Tĩnh, Bình Thạnh','028 3512 0003',false]];
    for(const [index,branch] of branches.entries())await connection.execute('UPDATE branches SET address=COALESCE(address,?),phone=COALESCE(phone,?),accepts_reservations=? WHERE id=?',[...metadata[index],branch]);
    // Replace the source mock order records with real shared orders. These
    // fixtures preserve the DRAFT cancellation and SUBMITTED refusal scenarios.
    const [[dish]]=await connection.execute("SELECT id,name,price_vnd FROM dishes WHERE status='ACTIVE' ORDER BY id LIMIT 1");
    for(const [number,status] of [[2,'DRAFT'],[3,'SUBMITTED']]) {
      const reservationId=`72000000-0000-4000-8000-${String(number).padStart(12,'0')}`;
      const [[reservation]]=await connection.execute('SELECT branch_id,table_id FROM reservations WHERE id=?',[reservationId]);
      const orderId=`0a000000-0000-4000-8000-${String(number-1).padStart(12,'0')}`;
      await connection.execute('INSERT INTO orders(id,code,branch_id,table_id,status,total_vnd,created_by,reservation_id) VALUES(?,?,?,?,?,?,?,?)',[orderId,`ORD-RES-DEMO-${number}`,reservation.branch_id,reservation.table_id,status,dish.price_vnd,reception.id,reservationId]);
      await connection.execute('INSERT INTO order_items(id,order_id,menu_item_id,dish_name_snapshot,unit_price_vnd,quantity,line_total_vnd) VALUES(UUID(),?,?,?,?,1,?)',[orderId,dish.id,dish.name,dish.price_vnd,dish.price_vnd]);
    }
    await connection.execute('INSERT INTO data_seeds(name) VALUES(?)',['demo-reservation-v1']);
  });
  console.log('Reservation seed applied: 6 original scenarios merged with shared branches, accounts, tables and orders.');
}
