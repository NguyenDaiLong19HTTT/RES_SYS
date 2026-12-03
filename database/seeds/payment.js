import db,{transaction} from '../../src/config/db.js';
export const demoVouchers=[
  ['GIAM10','Giảm 10%, tối đa 50.000đ','PERCENT',10,100000,50000],
  ['GIAM15','Giảm 15%, tối đa 100.000đ','PERCENT',15,300000,100000],
  ['GIAM20K','Giảm 20.000đ','FIXED',20000,150000,20000],
  ['GIAM50K','Giảm 50.000đ','FIXED',50000,400000,50000],
  ['NHOM100K','Giảm 100.000đ cho nhóm','FIXED',100000,800000,100000]
];
export async function seedPayments() {
  if(process.env.SEED_DEMO!=='true')return;
  await transaction(db,async connection=>{
    for(const row of demoVouchers)await connection.execute(`INSERT IGNORE INTO payment_vouchers(code,name,kind,value_vnd,min_subtotal,max_discount,valid_from,valid_until)
      VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(),DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 YEAR))`,row);
  });
}
