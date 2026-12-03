
import db, {transaction} from '../config/db.js';
import {fail, requiredText, validDate} from '../middleware/api.js';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const accountRole = positionId => positionId === '10000000-0000-0000-0000-000000000002' ? 'NHAN_VIEN_TIEP_NHAN' : positionId === '10000000-0000-0000-0000-000000000003' ? 'NHAN_VIEN_BEP' : 'NHAN_VIEN_PHUC_VU';

function validate(body, create) {
  const fields = {};
  for (const [key, label, max] of [['fullName','Họ tên',150],['phone','Số điện thoại',15],['email','Email',255],['address','Địa chỉ',255],['positionId','Vị trí',36]]) {
    if (create || body[key] !== undefined) fields[key] = requiredText(body[key],label,max);
  }
  if (create || body.dateOfBirth !== undefined) fields.dateOfBirth = validDate(body.dateOfBirth,'Ngày sinh');
  if (create || body.startDate !== undefined) fields.startDate = validDate(body.startDate,'Ngày bắt đầu');
  if (create || body.gender !== undefined) {
    if (!['MALE','FEMALE','OTHER'].includes(body.gender)) throw fail(400,'Giới tính không hợp lệ');
    fields.gender = body.gender;
  }
  if (create) fields.citizenId = requiredText(body.citizenId,'CCCD',12);
  if (fields.citizenId && !/^\d{12}$/.test(fields.citizenId)) throw fail(400,'CCCD phải gồm 12 chữ số');
  if (fields.phone && !/^0\d{9,10}$/.test(fields.phone)) throw fail(400,'Số điện thoại không hợp lệ');
  if (fields.email && !emailPattern.test(fields.email)) throw fail(400,'Email không hợp lệ');
  if (fields.email) fields.email = fields.email.toLowerCase();
  if (fields.dateOfBirth) {
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(new Date()).map(part=>[part.type,Number(part.value)]));
    const today=new Date(parts.year,parts.month-1,parts.day);
    const year = Number(fields.dateOfBirth.slice(0,4));
    if (year < today.getFullYear()-100) throw fail(400,'Năm sinh không hợp lý (tối đa 100 tuổi)');
    const adult = new Date(today.getFullYear()-18,today.getMonth(),today.getDate());
    if (new Date(`${fields.dateOfBirth}T00:00:00`) > adult) throw fail(400,'Nhân viên chưa đủ 18 tuổi;');
  }
  return fields;
}
async function checkPosition(positionId) {
  const [rows] = await db.execute('SELECT id FROM positions WHERE id=?', [positionId]);
  if (!rows.length) throw fail(400,'Vị trí việc làm không tồn tại');
}
async function duplicate(fields, excludeId = '') {
  for (const [key,column,label] of [['citizenId','citizen_id','CCCD'],['phone','phone','Số điện thoại'],['email','email','Email']]) {
    if (fields[key] === undefined) continue;
    const [rows] = await db.execute(`SELECT id FROM employees WHERE ${column}=? AND id<>?`, [fields[key],excludeId]);
    if (rows.length) throw fail(409,`${label} đã được sử dụng`);
  }
}
async function employee(id) {
  const [rows] = await db.execute('SELECT * FROM employees WHERE id=?', [id]);
  if (!rows.length) throw fail(404,'Không tìm thấy nhân viên');
  return rows[0];
}

export {emailPattern,accountRole,validate,checkPosition,duplicate,employee};

export function updateEmployeeFields(entries,map,id) {
  return db.execute(`UPDATE employees SET ${entries.map(([key])=>`${map[key]}=?`).join(',')} WHERE id=?`,[...entries.map(([,value])=>value),id]);
}

// Persistence operations shared by HTTP controllers; callers may pass their transaction.
export const queries={
  listPositions:(params=[],connection=db)=>connection.execute('SELECT * FROM positions',params),
  listEmployees:(params=[],connection=db)=>connection.execute('SELECT e.*,p.name AS position_name FROM employees e JOIN positions p ON p.id=e.position_id WHERE e.branch_id=? ORDER BY e.created_at DESC',params),
  insertEmployee:(params=[],connection=db)=>connection.execute('INSERT INTO employees(id,branch_id,position_id,full_name,date_of_birth,gender,citizen_id,phone,email,address,start_date) VALUES(?,?,?,?,?,?,?,?,?,?,?)',params),
  removeEmployee:(params=[],connection=db)=>connection.execute('DELETE FROM employees WHERE id=?',params),
  deactivateEmployee:(params=[],connection=db)=>connection.execute('UPDATE employees SET status=? WHERE id=?',params)
};
