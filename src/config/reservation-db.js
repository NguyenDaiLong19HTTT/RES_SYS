import db from './db.js';
// Share the existing pool/database; the source module expects UTC Date values.
const dates=new Set(['starts_at','ends_at','created_at','updated_at','confirmed_at','cancelled_at','cancel_requested_at','processed_at']);
function convert([rows,fields]) {
  if(Array.isArray(rows))rows=rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,dates.has(key)&&typeof value==='string'?new Date(value.replace(' ','T')+'Z'):value])));
  return [rows,fields];
}
const query=(connection,sql,params)=>connection.query(sql,params).then(convert);
export const pool={query:(sql,params)=>query(db,sql,params)};
export async function withTransaction(work,{retries=2}={}) {
  for(let attempt=0;;attempt++) {
    const connection=await db.getConnection();
    try {
      // Current committed schedule after waiting on a shared table lock.
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      const result=await work({query:(sql,params)=>query(connection,sql,params)});
      await connection.commit();return result;
    } catch(error) {
      await connection.rollback().catch(()=>{});
      if(['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(error.code)&&attempt<retries)continue;
      throw error;
    } finally {connection.release();}
  }
}
export default {pool,withTransaction};
