import db,{transaction} from '../../src/config/db.js';
import {hashPassword} from '../../src/model/auth.model.js';
import {defaultRequirements} from '../../src/model/schedule-positions.js';

import {fileURLToPath} from 'node:url';

const branchId='11111111-1111-4111-8111-111111111111';
const positionId='10000000-0000-0000-0000-000000000001';
const cases={ready:[9001,'TEST XÓA - THÀNH CÔNG'],attendance:[9002,'TEST XÓA - NGÀY CÔNG CHƯA XONG'],shift:[9003,'TEST XÓA - CA CHƯA XONG'],pending:[9004,'TEST XÓA - ĐĂNG KÝ CHỜ XỬ LÝ']};
const fixtureId=(kind,n)=>`${kind}0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const sqlTime=date=>date.toISOString().slice(0,19).replace('T',' ');
function currentShiftWindow() {
  const hour=60*60*1000;
  const vietnamNow=new Date(Date.now()+7*hour);
  const localHour=vietnamNow.getUTCHours();
  const startHour=localHour<8?0:localHour<12?8:localHour<16?12:localHour<22?16:22;
  const endHour=startHour===0?8:startHour===22?32:startHour===16?22:startHour+4;
  const starts=new Date(Date.UTC(vietnamNow.getUTCFullYear(),vietnamNow.getUTCMonth(),vietnamNow.getUTCDate(),startHour-7));
  return {starts,ends:new Date(starts.getTime()+(endHour-startHour)*hour)};
}

export async function seedEmployeeDeactivationTest(scenario='ready',{once=false}={}) {
  if(!['ready','attendance','shift','pending'].includes(scenario)) throw new Error('Usage: node database/seeds/employee-deactivation-test.js [ready|attendance|shift|pending]');
  if(process.env.SEED_DEMO!=='true') return;
  const [number,name]=cases[scenario];
  const employeeId=fixtureId('e',number),accountId=fixtureId('a',number),shiftId=fixtureId('b',number);
  const registrationId=fixtureId('c',number),attendanceId=fixtureId('f',number);
  const email=`test-xoa-${scenario}@example.com`;
  const marker=`employee-deactivation-${scenario}-${scenario==='pending'?'v4':'v3'}`;
  const password=process.env.SEED_PASSWORD;
  if(!password || password.length<12 || password.length>128) throw new Error('SEED_PASSWORD must contain 12–128 characters');
  await transaction(db,async connection=>{
    if(once) {
      const [applied]=await connection.execute('SELECT name FROM data_seeds WHERE name=?',[marker]);
      if(applied.length && scenario!=='shift') return;
      if(applied.length && scenario==='shift') {
        const [registration]=await connection.execute('SELECT status FROM registrations WHERE id=?',[registrationId]);
        if(registration[0]?.status==='APPROVED') {
          const {starts,ends}=currentShiftWindow();
          await connection.execute('UPDATE shifts SET starts_at=?,ends_at=?,registration_deadline=? WHERE id=?',
            [sqlTime(starts),sqlTime(ends),sqlTime(new Date(starts.getTime()-24*60*60*1000)),shiftId]);
        }
        return;
      }
    }
    const [branches]=await connection.execute('SELECT id FROM branches WHERE id=?',[branchId]);
    if(!branches.length) throw new Error('Chưa có chi nhánh Quận 1; cần seed demo trước.');
    const [existing]=await connection.execute('SELECT id FROM employees WHERE id=?',[employeeId]);
    if(once && existing.length && scenario==='ready') {
      await connection.execute('INSERT INTO data_seeds(name) VALUES(?)',[marker]);
      return;
    }
    const [current]=existing.length?await connection.execute('SELECT status FROM employees WHERE id=?',[employeeId]):[[]];
    if(once && current[0]?.status==='INACTIVE') return;
    await connection.execute('DELETE FROM attendance WHERE id=?',[attendanceId]);
    await connection.execute('DELETE FROM registrations WHERE id=?',[registrationId]);
    await connection.execute('DELETE FROM shift_positions WHERE shift_id=?',[shiftId]);
    await connection.execute('DELETE FROM shifts WHERE id=?',[shiftId]);
    if(!existing.length || !once) await connection.execute(`INSERT INTO employees(id,branch_id,position_id,full_name,date_of_birth,gender,citizen_id,phone,email,address,start_date,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,'ACTIVE') ON DUPLICATE KEY UPDATE status='ACTIVE'`,
      [employeeId,branchId,positionId,name,'1995-05-15','OTHER',String(900000000000+number),`09${String(number).padStart(8,'0')}`,email,'Dữ liệu kiểm thử, Quận 1','2024-01-01']);
    if(!existing.length || !once) await connection.execute(`INSERT INTO accounts(id,employee_id,branch_id,email,password_hash,role,status)
      VALUES(?,?,?,?,?,'NHAN_VIEN_PHUC_VU','ACTIVE') ON DUPLICATE KEY UPDATE status='ACTIVE',token_version=token_version+1`,
      [accountId,employeeId,branchId,email,hashPassword(password)]);
    if(scenario!=='ready') {
      const hour=60*60*1000;
      const vietnamNow=new Date(Date.now()+7*hour);
      const daysToNextMonday=(8-vietnamNow.getUTCDay())%7||7;
      const currentWindow=scenario==='shift'?currentShiftWindow():null;
      const starts=currentWindow?currentWindow.starts:scenario==='pending'
        ?new Date(Date.UTC(vietnamNow.getUTCFullYear(),vietnamNow.getUTCMonth(),vietnamNow.getUTCDate()+daysToNextMonday,5)) // 12:00 Vietnam, next Monday
        :new Date(Date.now()+(scenario==='attendance'?-32:-1)*hour);
      const ends=currentWindow?currentWindow.ends:new Date(starts.getTime()+(scenario==='pending'?4:8)*hour);
      await connection.execute('INSERT INTO shifts(id,branch_id,starts_at,ends_at,registration_deadline,required_count) VALUES(?,?,?,?,?,17)',
        [shiftId,branchId,sqlTime(starts),sqlTime(ends),sqlTime(new Date(starts.getTime()-24*hour))]);
      for(const position of defaultRequirements(17)) await connection.execute('INSERT INTO shift_positions(shift_id,position_id,required_count) VALUES(?,?,?)',
        [shiftId,position.positionId,position.requiredCount]);
      if(scenario==='attendance') await connection.execute('INSERT INTO attendance(id,employee_id,shift_id,status) VALUES(?,?,?,?)',[attendanceId,employeeId,shiftId,'OPEN']);
      else await connection.execute('INSERT INTO registrations(id,shift_id,employee_id,position_id,status) VALUES(?,?,?,?,?)',
        [registrationId,shiftId,employeeId,positionId,scenario==='shift'?'APPROVED':'PENDING']);
    }
    if(once) await connection.execute('INSERT IGNORE INTO data_seeds(name) VALUES(?)',[marker]);
  });
  console.log(`Đã chuẩn bị nhân viên ${email} tại Quận 1; kịch bản: ${scenario}.`);
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  try {await seedEmployeeDeactivationTest(process.argv[2]||'ready');}
  catch(error) {console.error(error);process.exitCode=1;}
  finally {await db.end();}
}
