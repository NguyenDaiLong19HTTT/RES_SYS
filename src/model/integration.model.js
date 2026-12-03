// In-process adapters replace the package's remote services; all use the same pool.
import {randomUUID} from 'node:crypto';
import db from '../config/db.js';
import {hashPassword} from './auth.model.js';
const fail=(status,message)=>Object.assign(new Error(message),{status});
export async function call(url,options={}) {
  const [service,path]=[url.slice(0,url.indexOf(':')),url.slice(url.indexOf(':')+1)];
  const method=options.method || 'GET';
  const body=options.body?JSON.parse(options.body):{};
  if(service==='branch') {
    const id=path.split('/')[4];
    const [rows]=await db.execute(`SELECT * FROM branches${id?' WHERE id=?':''}`,id?[decodeURIComponent(id)]:[]);
    if(id && !rows.length) throw fail(404,'Chi nhánh không tồn tại');
    return {data:id?rows[0]:rows};
  }
  if(service==='staff') {
    const id=path.split('/')[3];
    if(path.startsWith('/internal/positions/')) {
      const [rows]=await db.execute('SELECT id FROM positions WHERE id=?',[id]);
      if(!rows.length) throw fail(400,'Vị trí việc làm không tồn tại');
      return rows[0];
    }
    const [rows]=await db.execute('SELECT id,branch_id AS branchId,position_id AS positionId,full_name AS fullName,status FROM employees WHERE id=?',[id]);
    if(!rows.length) throw fail(404,'Không tìm thấy nhân viên');
    return rows[0];
  }
  if(service==='schedule' && path.endsWith('/blockers')) {
    const id=path.split('/')[3];
    const [attendance]=await db.execute("SELECT a.id,a.shift_id,a.status,s.starts_at,s.ends_at FROM attendance a JOIN shifts s ON s.id=a.shift_id WHERE a.employee_id=? AND a.status='OPEN' ORDER BY s.starts_at",[id]);
    const [shifts]=await db.execute("SELECT r.id,r.shift_id,s.starts_at,s.ends_at FROM registrations r JOIN shifts s ON s.id=r.shift_id WHERE r.employee_id=? AND r.status='APPROVED' AND s.starts_at<=UTC_TIMESTAMP() AND s.ends_at>UTC_TIMESTAMP() ORDER BY s.starts_at",[id]);
    const [approvedUpcoming]=await db.execute("SELECT r.id,r.shift_id,s.starts_at,s.ends_at FROM registrations r JOIN shifts s ON s.id=r.shift_id WHERE r.employee_id=? AND r.status='APPROVED' AND s.starts_at>UTC_TIMESTAMP() ORDER BY s.starts_at",[id]);
    const [pending]=await db.execute("SELECT r.id,r.shift_id,s.starts_at,s.ends_at FROM registrations r JOIN shifts s ON s.id=r.shift_id WHERE r.employee_id=? AND r.status='PENDING' ORDER BY s.starts_at",[id]);
    return {openAttendance:!!attendance.length,unfinishedShift:!!shifts.length,approvedRegistration:!!approvedUpcoming.length,pendingRegistration:!!pending.length,attendance,shifts,approvedUpcoming,pending};
  }
  if(service==='identity') {
    const id=path.split('/')[4];
    if(method==='POST') {
      await db.execute('INSERT INTO accounts(id,employee_id,branch_id,email,password_hash,role) VALUES(?,?,?,?,?,?)',[randomUUID(),body.id,body.branchId,body.email,hashPassword(body.password),body.role]);
      return {id:body.id,status:'ACTIVE'};
    }
    if(method==='DELETE') {
      await db.execute('DELETE FROM accounts WHERE employee_id=?',[id]);return {};
    }
    const [rows]=await db.execute('SELECT * FROM accounts WHERE employee_id=?',[id]);
    if(!rows.length) throw fail(404,'Tài khoản nhân viên không tồn tại');
    if(method==='PATCH') {
      await db.execute('UPDATE accounts SET email=?,role=?,status=?,token_version=token_version+1 WHERE employee_id=?',[body.email||rows[0].email,body.role||rows[0].role,body.status||rows[0].status,id]);
      await db.execute('DELETE FROM sessions WHERE account_id=?',[rows[0].id]);
    }
    return {id,status:body.status||rows[0].status,role:body.role||rows[0].role};
  }
  throw fail(500,'Adapter nội bộ không được hỗ trợ');
}
