import {readFile} from 'node:fs/promises';
import db,{transaction} from '../../src/config/db.js';
import {splitSql} from '../sql.js';
export async function seedInventory() {
  if(process.env.SEED_DEMO!=='true')return;
  await db.query('CREATE TABLE IF NOT EXISTS data_seeds (name VARCHAR(100) PRIMARY KEY,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  const [[applied]]=await db.execute('SELECT name FROM data_seeds WHERE name=?',['demo-inventory-v1']);
  if(applied)return;
  const sql=await readFile(new URL('./inventory.sql',import.meta.url),'utf8');
  await transaction(db,async connection=>{
    for(const statement of splitSql(sql))await connection.query(statement);
    await connection.execute('INSERT INTO data_seeds(name) VALUES(?)',['demo-inventory-v1']);
  });
  console.log('Seeded inventory: original 5 ingredients, 3 warehouses and 15 stock balances.');
}
