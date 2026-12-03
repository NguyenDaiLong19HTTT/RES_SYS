import {randomBytes,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import db from '../config/db.js';

export function hashPassword(password) {
  const salt=randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password,salt,64).toString('hex')}`;
}
export function verifyPassword(password,stored) {
  const [salt,hash]=stored.split(':');
  const expected=Buffer.from(hash,'hex');
  const actual=scryptSync(password,salt,64);
  return expected.length===actual.length && timingSafeEqual(expected,actual);
}
const tokenHash=token=>createHash('sha256').update(token).digest('hex');
export async function login(email,password) {
  const [rows]=await db.execute('SELECT * FROM accounts WHERE email=? AND status=?',[email.toLowerCase(),'ACTIVE']);
  const account=rows[0];
  if(!account || !verifyPassword(password,account.password_hash)) return null;
  const token=randomBytes(32).toString('hex');
  await db.execute('DELETE FROM sessions WHERE expires_at<=UTC_TIMESTAMP()');
  await db.execute('INSERT INTO sessions(token_hash,account_id,expires_at) VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 8 HOUR))',[tokenHash(token),account.id]);
  return {accessToken:token};
}
export async function accountForToken(token) {
  const [rows]=await db.execute(`SELECT a.id AS accountId,a.employee_id AS employeeId,a.branch_id AS branchId,a.role,a.status,a.token_version AS tokenVersion,
    a.email,COALESCE(e.full_name,a.email) AS fullName,b.name AS branchName
    FROM sessions s JOIN accounts a ON a.id=s.account_id
    LEFT JOIN employees e ON e.id=a.employee_id
    LEFT JOIN branches b ON b.id=a.branch_id
    WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP() AND a.status='ACTIVE'`,[tokenHash(token)]);
  return rows[0] || null;
}
export async function revokeToken(token) {await db.execute('DELETE FROM sessions WHERE token_hash=?',[tokenHash(token)]);}
