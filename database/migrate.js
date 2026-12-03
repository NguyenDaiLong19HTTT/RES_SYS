import {readdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import db from '../src/config/db.js';
import {splitSql} from './sql.js';
export async function migrate() {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(255) PRIMARY KEY,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migration_steps (name VARCHAR(255) NOT NULL,step_number INT NOT NULL,statement_hash CHAR(64) NOT NULL,PRIMARY KEY(name,step_number))`);
  const directory=new URL('./migrations/',import.meta.url);
  for(const name of (await readdir(directory)).filter(name=>name.endsWith('.sql')).sort()) {
    const [applied]=await db.execute('SELECT name FROM schema_migrations WHERE name=?',[name]);
    if(applied.length) continue;
    const sql=await readFile(new URL(name,directory),'utf8');
    for(const [index,statement] of splitSql(sql).entries()) {
      const hash=createHash('sha256').update(statement).digest('hex');
      const [[step]]=await db.execute('SELECT statement_hash FROM schema_migration_steps WHERE name=? AND step_number=?',[name,index]);
      if(step) {if(step.statement_hash!==hash)throw new Error('An unfinished migration was edited after a completed step: '+name);continue;}
      await db.query(statement);
      await db.execute('INSERT INTO schema_migration_steps(name,step_number,statement_hash) VALUES(?,?,?)',[name,index,hash]);
    }
    await db.execute('INSERT INTO schema_migrations(name) VALUES(?)',[name]);
    console.log(`Applied ${name}`);
  }
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  try {await migrate();} catch(error){console.error(error);process.exitCode=1;} finally {await db.end();}
}
