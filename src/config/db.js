import 'dotenv/config';
import mysql from 'mysql2/promise';

const db=mysql.createPool({
  host:process.env.DB_HOST || '127.0.0.1',
  port:Number(process.env.DB_PORT || 3306),
  user:process.env.DB_USER || 'restaurant',
  password:process.env.DB_PASSWORD || '',
  database:process.env.DB_NAME || 'restaurant_mvc',
  charset:'utf8mb4', timezone:'Z', dateStrings:true,
  waitForConnections:true, connectionLimit:10
});
export default db;
export const one=rows=>rows[0] || null;
export async function transaction(pool,fn) {
  const connection=await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result=await fn(connection);
    await connection.commit();
    return result;
  } catch(error) {await connection.rollback();throw error;}
  finally {connection.release();}
}
