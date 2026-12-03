import db,{transaction} from '../../src/config/db.js';
import {hashPassword} from '../../src/model/auth.model.js';
import {weekOf,registrationDeadline,sqlUtc} from '../../src/model/schedule-week.js';
import {FIXED_POSITIONS,defaultRequirements} from '../../src/model/schedule-positions.js';

export const branchIds=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
const id=(kind,n)=>`${kind}0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
export async function seed(now=new Date()) {
  if(process.env.SEED_DEMO!=='true') {console.log('Demo seed skipped (set SEED_DEMO=true to enable).');return;}
  const password=process.env.SEED_PASSWORD;
  if(!password || password.length<12 || password.length>128) throw new Error('SEED_PASSWORD must contain 12–128 characters');
  const hash=hashPassword(password);
  await db.query(`CREATE TABLE IF NOT EXISTS data_seeds (name VARCHAR(100) PRIMARY KEY,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  const [applied]=await db.execute('SELECT name FROM data_seeds WHERE name=?',['demo-v1']);
  if(applied.length) {console.log('Demo seed already applied; existing data preserved.');return;}
  await transaction(db,async connection=>{
    for(const [index,branchId] of branchIds.entries()) await connection.execute('INSERT INTO branches(id,name) VALUES(?,?)',[branchId,['Quận 1','Thủ Đức','Bình Thạnh'][index]]);
    for(const position of FIXED_POSITIONS) await connection.execute('INSERT INTO positions(id,name) VALUES(?,?) ON DUPLICATE KEY UPDATE name=VALUES(name)',[position.id,position.name]);
    const account=async(n,email,role,branchId=null,employeeId=null)=>connection.execute('INSERT INTO accounts(id,email,password_hash,role,branch_id,employee_id) VALUES(?,?,?,?,?,?)',[id('a',n),email,hash,role,branchId,employeeId]);
    await account(1,'owner@example.com','CHU_CHUOI');
    const monday=weekOf(now);
    for(const [branchIndex,branchId] of branchIds.entries()) {
      const managerId=id('a',branchIndex+2);
      await account(branchIndex+2,`manager${branchIndex+1}@example.com`,'QUAN_LY_CHI_NHANH',branchId);
      const employees=[];
      for(let index=0;index<20;index++) {
        const n=branchIndex*20+index+1;
        const employeeId=id('e',n);
        const position=FIXED_POSITIONS[index<6?0:index<9?1:2];
        const email=`employee${n}@example.com`;
        await connection.execute('INSERT INTO employees(id,branch_id,position_id,full_name,date_of_birth,gender,citizen_id,phone,email,address,start_date,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[
          employeeId,branchId,position.id,`Nhân viên ${n} · ${position.name}`,'1995-05-15',index%2?'FEMALE':'MALE',String(100000000000+n),`09${String(n).padStart(8,'0')}`,email,`Địa chỉ giả lập ${n}, TP.HCM`,'2024-01-01',index===19?'INACTIVE':'ACTIVE'
        ]);
        await account(n+100,email,position.id===FIXED_POSITIONS[0].id?'NHAN_VIEN_PHUC_VU':position.id===FIXED_POSITIONS[1].id?'NHAN_VIEN_TIEP_NHAN':'NHAN_VIEN_BEP',branchId,employeeId);
        if(index===19) await connection.execute("UPDATE accounts SET status='INACTIVE' WHERE employee_id=?",[employeeId]);
        employees.push({id:employeeId,positionId:position.id});
      }
        // Generate dates relative to the first boot, in Vietnam's current and next weeks.
      for(let index=0;index<6;index++) {
        const shiftId=id('b',branchIndex*10+index+1);
        const day=index<2?5+index:7+index-2;
        const starts=new Date(monday+day*86400000+3600000); // 08:00 Vietnam
        const ends=new Date(starts.getTime()+4*3600000);
        await connection.execute('INSERT INTO shifts(id,branch_id,starts_at,ends_at,registration_deadline,required_count) VALUES(?,?,?,?,?,17)',[shiftId,branchId,sqlUtc(starts),sqlUtc(ends),sqlUtc(registrationDeadline(starts))]);
        for(const position of defaultRequirements(17)) await connection.execute('INSERT INTO shift_positions VALUES(?,?,?)',[shiftId,position.positionId,position.requiredCount]);
        for(let e=0;e<5;e++) {
          const status=e===0||index<2&&e>=2?'APPROVED':e===1?'REJECTED':'PENDING';
          await connection.execute('INSERT INTO registrations(id,shift_id,employee_id,position_id,status,source,reviewed_by,rejection_reason) VALUES(?,?,?,?,?,?,?,?)',[id('c',branchIndex*100+index*10+e+1),shiftId,employees[e].id,employees[e].positionId,status,e===0?'MANAGER':'EMPLOYEE',status==='PENDING'?null:managerId,e===1?'Dữ liệu giả lập: đã đủ nhân sự trong khung giờ':null]);
        }
        if(index===0) await connection.execute('INSERT INTO staff_requests(id,shift_id,branch_id,position_id,quantity,note,requested_by) VALUES(?,?,?,?,?,?,?)',[id('d',branchIndex+1),shiftId,branchId,FIXED_POSITIONS[2].id,3,'Dữ liệu giả lập: cần bổ sung nhân viên bếp',managerId]);
      }
    }
    await connection.execute('INSERT INTO data_seeds(name) VALUES(?)',['demo-v1']);
  });
  console.log('Seeded 3 branches, 60 employees, 64 accounts, 18 shifts, 90 registrations, 3 requests.');
}
