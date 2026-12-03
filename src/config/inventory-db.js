import pool from './db.js';
export {pool};
const retryable=new Set(['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT']);
// The original inventory transaction/retry contract, using the application's one pool.
export async function withTransaction(work,retries=2) {
  for(let attempt=0;;attempt++) {
    const connection=await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result=await work(connection);
      await connection.commit();
      return result;
    } catch(error) {
      await connection.rollback().catch(()=>{});
      if(retryable.has(error.code)&&attempt<retries)continue;
      throw error;
    } finally {connection.release();}
  }
}
