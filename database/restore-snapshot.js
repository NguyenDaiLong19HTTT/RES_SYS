import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import db from '../src/config/db.js';
import {splitSql} from './sql.js';
const projectRoot=fileURLToPath(new URL('../',import.meta.url));
export async function restoreSnapshot(pool=db,{file=process.env.BOOTSTRAP_SNAPSHOT_FILE||'database/snapshots/team-demo.sql'}={}) {
  if(file==='none')return false;
  const [tables]=await pool.query('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
  if(tables.some(table=>table.name==='snapshot_import_state')) {
    const [[state]]=await pool.query('SELECT status FROM snapshot_import_state WHERE id=1');
    if(state?.status!=='COMPLETE')throw new Error('Snapshot initialization was interrupted. Existing data is preserved; retry with a new empty Docker volume.');
  }
  // Never overwrite a database that already contains project tables/data.
  if(tables.length)return false;
  const fullPath=resolve(projectRoot,file);
  if(!fullPath.startsWith(projectRoot)||!fullPath.endsWith('.sql'))throw new Error('Snapshot must be an SQL file inside the project.');
  let sql;
  try {sql=await readFile(fullPath,'utf8');}
  catch(error){if(error.code==='ENOENT')return false;throw error;}
  const manifest=JSON.parse(await readFile(resolve(dirname(fullPath),'team-demo.manifest.json'),'utf8'));
  if(manifest.format!==1||createHash('sha256').update(sql).digest('hex')!==manifest.sha256)throw new Error('Snapshot checksum is invalid. Database was not changed.');
  const connection=await pool.getConnection();
  try {
    await connection.query("CREATE TABLE snapshot_import_state(id TINYINT PRIMARY KEY,status VARCHAR(20) NOT NULL,sha256 CHAR(64) NOT NULL)");
    await connection.execute("INSERT INTO snapshot_import_state VALUES(1,'IMPORTING',?)",[manifest.sha256]);
    for(const statement of splitSql(sql))await connection.query(statement);
    for(const [table,expected] of Object.entries(manifest.tableCounts)) {
      if(!/^[a-z0-9_]+$/i.test(table))throw new Error('Invalid table name in snapshot manifest.');
      const [[row]]=await connection.query('SELECT COUNT(*) AS count FROM `'+table+'`');
      if(Number(row.count)!==expected)throw new Error('Snapshot row count does not match: '+table);
    }
    await connection.query("UPDATE snapshot_import_state SET status='COMPLETE' WHERE id=1");
    console.log('Restored team test-data snapshot from '+manifest.createdAtVietnam+'. Existing databases are never overwritten.');
    return true;
  } catch(error) {
    await connection.query("UPDATE snapshot_import_state SET status='FAILED' WHERE id=1").catch(()=>{});throw error;
  } finally {connection.release();}
}
