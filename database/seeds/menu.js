import db,{transaction} from '../../src/config/db.js';
import {normalizeName} from '../../src/model/menu.model.js';

export async function seedMenu() {
  if(process.env.SEED_DEMO!=='true') return;
  await db.query('CREATE TABLE IF NOT EXISTS data_seeds (name VARCHAR(100) PRIMARY KEY,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  const [[applied]]=await db.execute('SELECT name FROM data_seeds WHERE name=?',['demo-menu-v1']);
  if(applied) return;
  await transaction(db,async connection=>{
    const rows=[
      ['11111111-1111-4111-8111-111111111111','Phở bò đặc biệt','Món chính',85000,'/images/pho.svg','ACTIVE'],
      ['22222222-2222-4222-8222-222222222222','Gỏi cuốn tôm thịt','Khai vị',55000,'/images/goi.svg','ACTIVE'],
      ['33333333-3333-4333-8333-333333333333','Trà đào cam sả','Đồ uống',39000,'/images/tra.svg','ACTIVE'],
      ['44444444-4444-4444-8444-444444444444','Bánh flan truyền thống','Tráng miệng',25000,null,'DELETED']
    ];
    for(const [id,name,category,price,image,status] of rows) await connection.execute(
      'INSERT IGNORE INTO dishes(id,code,name,normalized_name,category,price_vnd,description,image_url,status) VALUES (?,?,?,?,?,?,?,?,?)',
      [id,`DISH-${id}`,name,normalizeName(name),category,price,'Dữ liệu mẫu để kiểm thử giao diện.',image,status]
    );
    await connection.execute('INSERT INTO data_seeds(name) VALUES(?)',['demo-menu-v1']);
  });
}
