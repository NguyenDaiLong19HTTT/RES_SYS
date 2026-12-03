import db,{transaction} from '../../src/config/db.js';
import {normalizeName} from '../../src/model/menu.model.js';
import {branchIds} from './demo.js';
export async function seedOrders() {
  if(process.env.SEED_DEMO!=='true')return;
  await db.query('CREATE TABLE IF NOT EXISTS data_seeds (name VARCHAR(100) PRIMARY KEY,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  const [[applied]]=await db.execute('SELECT name FROM data_seeds WHERE name=?',['demo-order-v1']);
  if(applied)return;
  await transaction(db,async connection=>{
    // Original eight tables for Quận 1; same layout for the other shared demo branches.
    for(const [branchIndex,branchId] of branchIds.entries()) {
      const [[branch]]=await connection.execute('SELECT id FROM branches WHERE id=?',[branchId]);
      if(!branch)continue;
      for(let index=0;index<8;index++) {
        const id=`22222222-2222-4222-8222-${String(branchIndex*8+index+1).padStart(12,'0')}`;
        await connection.execute('INSERT IGNORE INTO dining_tables(id,branch_id,name,capacity) VALUES(?,?,?,?)',[id,branchId,`Bàn ${String(index+1).padStart(2,'0')}`,index<4?2:4]);
      }
    }
    const dishes=[
      ['33333333-3333-4333-8333-000000000001','Bánh xèo','Món chính',40000],
      ['33333333-3333-4333-8333-000000000002','Cháo trắng hột vịt lộn','Món chính',50000],
      ['33333333-3333-4333-8333-000000000003','Gỏi cuốn tôm thịt','Khai vị',55000],
      ['33333333-3333-4333-8333-000000000004','Trà đào cam sả','Đồ uống',39000],
      ['33333333-3333-4333-8333-000000000005','Phở bò đặc biệt','Món chính',85000]
    ];
    // Reuse existing shared dishes, including a previously deleted or repriced item.
    for(const [id,name,category,price] of dishes) {
      const [[exists]]=await connection.execute('SELECT id FROM dishes WHERE normalized_name=?',[normalizeName(name)]);
      if(exists)continue;
      await connection.execute('INSERT INTO dishes(id,code,name,normalized_name,category,price_vnd) VALUES(?,?,?,?,?,?)',[id,`DISH-${id}`,name,normalizeName(name),category,price]);
    }
    await connection.execute('INSERT INTO data_seeds(name) VALUES(?)',['demo-order-v1']);
  });
  console.log('Order seed applied: original menu merged into shared dishes; 8 tables per demo branch.');
}
