import {randomUUID} from 'node:crypto';
import db, {one, transaction} from '../config/db.js';
import {call, fail, internal, requiredText, staffUrl} from '../middleware/api.js';
import {FIXED_POSITIONS, defaultRequirements} from '../model/schedule-positions.js';
import {weekOf} from '../model/schedule-week.js';

const nowSql = () => new Date().toISOString().slice(0,19).replace('T',' ');
async function shift(id) {
  const [rows] = await db.execute('SELECT * FROM shifts WHERE id=?', [id]);
  if (!rows.length) throw fail(404,'Ca làm việc không tồn tại');
  return rows[0];
}
function requirements(body,total) {
  if (body.positionRequirements === undefined) return defaultRequirements(total);
  if (!Array.isArray(body.positionRequirements) || body.positionRequirements.length !== FIXED_POSITIONS.length) throw fail(400,'Cần khai báo đủ ba vị trí cố định');
  const result=FIXED_POSITIONS.map(position=>{
    const matches=body.positionRequirements.filter(item=>item.positionId===position.id);
    if (matches.length!==1 || !Number.isSafeInteger(matches[0].requiredCount) || matches[0].requiredCount<position.minimum) throw fail(400,`Ca cần ít nhất ${position.minimum} nhân viên ${position.name}`);
    return {positionId:position.id,requiredCount:matches[0].requiredCount};
  });
  if (result.reduce((sum,item)=>sum+item.requiredCount,0)!==total) throw fail(400,'Tổng nhân sự theo vị trí phải bằng số nhân viên cần');
  return result;
}
async function registrationsForShift(shiftId) {
  const [rows] = await db.execute('SELECT * FROM registrations WHERE shift_id=? ORDER BY registered_at', [shiftId]);
  return Promise.all(rows.map(async row=>{
    const employee=await call(staffUrl(`/internal/employees/${row.employee_id}`));
    if (!row.position_id) await db.execute('UPDATE registrations SET position_id=? WHERE id=? AND position_id IS NULL', [employee.positionId,row.id]);
    return {...row,position_id:row.position_id||employee.positionId,employee_name:employee.fullName};
  }));
}

async function cancelApprovedRegistration(connection,selected,registration) {
  if (!registration || registration.status!=='APPROVED' || registration.source!=='EMPLOYEE') throw fail(409,'Chỉ hủy được đăng ký của nhân viên đã duyệt');
  if (selected.starts_at<=nowSql()) throw fail(409,'Không thể hủy khi ca đã bắt đầu');
  const [attendance]=await connection.execute('SELECT id FROM attendance WHERE shift_id=? AND employee_id=? LIMIT 1',[selected.id,registration.employee_id]);
  if (attendance.length) throw fail(409,'Ca đã có dữ liệu ngày công');
  await connection.execute('DELETE FROM registrations WHERE id=?',[registration.id]);
}

function assignmentAllowed(selected,removing=false) {
  const startWeek=weekOf(`${selected.starts_at.replace(' ','T')}Z`);
  const currentWeek=weekOf(new Date());
  if (![currentWeek,currentWeek+7*86400000].includes(startWeek) || selected.ends_at<=nowSql()) {
    throw fail(409,removing?'Chỉ được hủy phân công của ca chưa kết thúc':'Chỉ được gán nhân viên cho ca chưa kết thúc thuộc tuần hiện tại hoặc tuần tới');
  }
}

async function insertAssignment(connection,selected,employee,actorId) {
  const [existing]=await connection.execute('SELECT id FROM registrations WHERE shift_id=? AND employee_id=?',[selected.id,employee.id]);
  if(existing.length) throw fail(409,'Nhân viên đã đăng ký hoặc được gán cho ca này');
  const [overlap]=await connection.execute(`SELECT r.id FROM registrations r JOIN shifts s ON s.id=r.shift_id
    WHERE r.employee_id=? AND r.status='APPROVED' AND s.starts_at<? AND s.ends_at>? LIMIT 1`,
    [employee.id,selected.ends_at,selected.starts_at]);
  if(overlap.length) throw fail(409,'Nhân viên đã có ca được duyệt trùng giờ');
  const [positions]=await connection.execute('SELECT required_count FROM shift_positions WHERE shift_id=? AND position_id=?',[selected.id,employee.positionId]);
  if(!positions.length || positions[0].required_count===0) throw fail(409,'Ca không cần vị trí của nhân viên này');
  const [counts]=await connection.execute("SELECT COUNT(*) AS total FROM registrations WHERE shift_id=? AND position_id=? AND status='APPROVED'",[selected.id,employee.positionId]);
  if(counts[0].total>=positions[0].required_count) throw fail(409,'Vị trí này đã đủ nhân viên');
  const id=randomUUID();
  await connection.execute("INSERT INTO registrations(id,shift_id,employee_id,position_id,source,status,reviewed_at,reviewed_by) VALUES(?,?,?,?, 'MANAGER','APPROVED',UTC_TIMESTAMP(),?)",[id,selected.id,employee.id,employee.positionId,actorId]);
  return {id,employeeId:employee.id,positionId:employee.positionId,status:'APPROVED'};
}

function reviewDecision(body) {
  if (!['APPROVED','REJECTED'].includes(body.decision)) throw fail(400,'Quyết định phải là APPROVED hoặc REJECTED');
  return {decision:body.decision,reason:body.decision==='REJECTED'?requiredText(body.reason,'Lý do từ chối',500):null};
}

async function reviewOne(connection,branchId,shiftId,id,actorId,decision,reason) {
  const [shifts] = await connection.execute('SELECT * FROM shifts WHERE id=? FOR UPDATE',[shiftId]);
  const selected=one(shifts);
  if (!selected || selected.branch_id!==branchId) throw fail(404,'Ca không thuộc chi nhánh');
  if (weekOf(`${selected.starts_at.replace(' ','T')}Z`)!==weekOf(new Date())+7*86400000) throw fail(409,'Chỉ được duyệt hoặc từ chối đăng ký của ca tuần tới');
  const [registrations]=await connection.execute('SELECT * FROM registrations WHERE id=? AND shift_id=? FOR UPDATE',[id,shiftId]);
  const registration=one(registrations);
  if (!registration) throw fail(404,'Đăng ký ca không tồn tại');
  if (registration.status!=='PENDING') throw fail(409,'Đăng ký đã được xử lý');
  if (decision==='APPROVED') {
    const [overlap]=await connection.execute(`SELECT r.id FROM registrations r JOIN shifts s ON s.id=r.shift_id
      WHERE r.employee_id=? AND r.status='APPROVED' AND r.id<>? AND s.starts_at<? AND s.ends_at>? LIMIT 1`,
      [registration.employee_id,registration.id,selected.ends_at,selected.starts_at]);
    if(overlap.length) throw fail(409,'Nhân viên đã có ca được duyệt trùng giờ');
    const [counts]=await connection.execute('SELECT COUNT(*) AS total FROM registrations WHERE shift_id=? AND status=?',[shiftId,'APPROVED']);
    if(counts[0].total>=selected.required_count) throw fail(409,'Ca đã đủ nhân viên');
    const [positions]=await connection.execute('SELECT required_count FROM shift_positions WHERE shift_id=? AND position_id=?',[shiftId,registration.position_id]);
    if(!positions.length || positions[0].required_count===0) throw fail(409,'Ca không có chỉ tiêu cho vị trí này');
    const [positionCounts]=await connection.execute('SELECT COUNT(*) AS total FROM registrations WHERE shift_id=? AND position_id=? AND status=?',[shiftId,registration.position_id,'APPROVED']);
    if(positionCounts[0].total>=positions[0].required_count) throw fail(409,'Vị trí này đã đủ nhân viên');
  }
  await connection.execute('UPDATE registrations SET status=?,reviewed_at=UTC_TIMESTAMP(),reviewed_by=?,rejection_reason=? WHERE id=?',[decision,actorId,reason,id]);
  return {id,status:decision,branchId};
}

export {nowSql,shift,requirements,registrationsForShift,cancelApprovedRegistration,assignmentAllowed,insertAssignment,reviewDecision,reviewOne};

// Persistence operations shared by HTTP controllers; callers may pass their transaction.
export const queries={
  insertShift:(params=[],connection=db)=>connection.execute('INSERT INTO shifts(id,branch_id,starts_at,ends_at,registration_deadline,required_count) VALUES(?,?,?,?,?,?)',params),
  insertShiftPosition:(params=[],connection=db)=>connection.execute('INSERT INTO shift_positions(shift_id,position_id,required_count) VALUES(?,?,?)',params),
  listShifts:(params=[],connection=db)=>connection.execute(`SELECT s.*, COALESCE(c.pending_count,0) AS pending_count,
    COALESCE(c.approved_count,0) AS approved_count, mine.status AS my_status, mine.rejection_reason AS my_rejection_reason
    FROM shifts s
    LEFT JOIN (SELECT shift_id,
      SUM(status='PENDING') AS pending_count,
      SUM(status='APPROVED') AS approved_count
      FROM registrations GROUP BY shift_id) c ON c.shift_id=s.id
    LEFT JOIN registrations mine ON mine.shift_id=s.id AND mine.employee_id=?
    WHERE s.branch_id=? ORDER BY s.starts_at`,params),
  listBranchShiftPositionSummaries:(params=[],connection=db)=>connection.execute(`SELECT sp.shift_id,sp.position_id,sp.required_count,COUNT(r.id) AS approved_count
    FROM shift_positions sp JOIN shifts s ON s.id=sp.shift_id
    LEFT JOIN registrations r ON r.shift_id=sp.shift_id AND r.position_id=sp.position_id AND r.status='APPROVED'
    WHERE s.branch_id=? GROUP BY sp.shift_id,sp.position_id,sp.required_count`,params),
  listBranchShiftRequestSummaries:(params=[],connection=db)=>connection.execute(`SELECT shift_id,position_id,SUM(quantity) AS requested_count
    FROM staff_requests WHERE branch_id=? AND status IN ('PENDING','APPROVED')
    GROUP BY shift_id,position_id`,params),
  findShiftPosition:(params=[],connection=db)=>connection.execute('SELECT required_count FROM shift_positions WHERE shift_id=? AND position_id=?',params),
  insertRegistration:(params=[],connection=db)=>connection.execute('INSERT INTO registrations(id,shift_id,employee_id,position_id) VALUES(?,?,?,?)',params),
  lockShiftForSelfCancel:(params=[],connection=db)=>connection.execute('SELECT * FROM shifts WHERE id=? FOR UPDATE',params),
  findSelfRegistration:(params=[],connection=db)=>connection.execute('SELECT * FROM registrations WHERE shift_id=? AND employee_id=? FOR UPDATE',params),
  removeSelfRegistration:(params=[],connection=db)=>connection.execute('DELETE FROM registrations WHERE id=?',params),
  lockShiftForCancel:(params=[],connection=db)=>connection.execute('SELECT * FROM shifts WHERE id=? FOR UPDATE',params),
  findRegistrationToCancel:(params=[],connection=db)=>connection.execute('SELECT * FROM registrations WHERE id=? AND shift_id=? FOR UPDATE',params),
  removePendingRegistration:(params=[],connection=db)=>connection.execute('DELETE FROM registrations WHERE id=?',params),
  listBranchRegistrations:(params=[],connection=db)=>connection.execute(`SELECT r.*,s.starts_at,s.ends_at FROM registrations r
    JOIN shifts s ON s.id=r.shift_id WHERE s.branch_id=? ORDER BY s.starts_at,r.registered_at`,params),
  listShiftPositions:(params=[],connection=db)=>connection.execute('SELECT position_id,required_count FROM shift_positions WHERE shift_id=?',params),
  listDetailPositions:(params=[],connection=db)=>connection.execute(`SELECT sp.position_id,sp.required_count,
    (SELECT COUNT(*) FROM registrations r WHERE r.shift_id=sp.shift_id AND r.position_id=sp.position_id AND r.status='APPROVED') AS approved_count
    FROM shift_positions sp WHERE sp.shift_id=?`,params),
  listShiftRequests:(params=[],connection=db)=>connection.execute('SELECT id,position_id,quantity,note,status,created_at FROM staff_requests WHERE shift_id=? ORDER BY created_at DESC',params),
  listAssignedRegistrations:(params=[],connection=db)=>connection.execute("SELECT id,employee_id,position_id FROM registrations WHERE shift_id=? AND source='MANAGER' AND status='APPROVED'",params),
  listUnavailableEmployees:(params=[],connection=db)=>connection.execute(`SELECT DISTINCT r.employee_id FROM registrations r JOIN shifts s ON s.id=r.shift_id
    WHERE r.status='APPROVED' AND r.shift_id<>? AND s.branch_id=? AND s.starts_at<? AND s.ends_at>?`,params),
  acquireAssignmentLock:(params=[],connection=db)=>connection.execute('SELECT GET_LOCK(?,5) AS acquired',params),
  lockShiftForAssignment:(params=[],connection=db)=>connection.execute('SELECT * FROM shifts WHERE id=? FOR UPDATE',params),
  releaseAssignmentLock:(params=[],connection=db)=>connection.execute('SELECT RELEASE_LOCK(?)',params),
  acquireBulkAssignmentLock:(params=[],connection=db)=>connection.execute('SELECT GET_LOCK(?,5) AS acquired',params),
  lockShiftForBulkAssignment:(params=[],connection=db)=>connection.execute('SELECT * FROM shifts WHERE id=? FOR UPDATE',params),
  releaseBulkAssignmentLock:(params=[],connection=db)=>connection.execute('SELECT RELEASE_LOCK(?)',params),
  lockShiftForUnassign:(params=[],connection=db)=>connection.execute('SELECT * FROM shifts WHERE id=? FOR UPDATE',params),
  findAssignment:(params=[],connection=db)=>connection.execute('SELECT * FROM registrations WHERE id=? AND shift_id=? FOR UPDATE',params),
  findAssignmentAttendance:(params=[],connection=db)=>connection.execute('SELECT id FROM attendance WHERE shift_id=? AND employee_id=? LIMIT 1',params),
  removeAssignment:(params=[],connection=db)=>connection.execute('DELETE FROM registrations WHERE id=?',params),
  lockShiftForStaffRequest:(params=[],connection=db)=>connection.execute('SELECT id,starts_at FROM shifts WHERE id=? FOR UPDATE',params),
  findExistingStaffRequest:(params=[],connection=db)=>connection.execute('SELECT id FROM staff_requests WHERE shift_id=? AND position_id=? LIMIT 1',params),
  insertStaffRequest:(params=[],connection=db)=>connection.execute('INSERT INTO staff_requests(id,shift_id,branch_id,position_id,quantity,note,requested_by) VALUES(?,?,?,?,?,?,?)',params),
  listBranchRequests:(params=[],connection=db)=>connection.execute('SELECT * FROM staff_requests WHERE branch_id=? ORDER BY created_at DESC',params),
  listOwnerRequests:(params=[],connection=db)=>connection.execute('SELECT * FROM staff_requests ORDER BY created_at DESC',params),
  listOpenAttendance:(params=[],connection=db)=>connection.execute("SELECT a.id,a.shift_id,a.status,s.starts_at,s.ends_at FROM attendance a JOIN shifts s ON s.id=a.shift_id WHERE a.employee_id=? AND a.status='OPEN' ORDER BY s.starts_at",params),
  listUnfinishedShifts:(params=[],connection=db)=>connection.execute("SELECT r.id,r.shift_id,s.starts_at,s.ends_at FROM registrations r JOIN shifts s ON s.id=r.shift_id WHERE r.employee_id=? AND r.status='APPROVED' AND s.starts_at<=UTC_TIMESTAMP() AND s.ends_at>UTC_TIMESTAMP() ORDER BY s.starts_at",params),
  listApprovedUpcomingRegistrations:(params=[],connection=db)=>connection.execute("SELECT r.id,r.shift_id,s.starts_at,s.ends_at FROM registrations r JOIN shifts s ON s.id=r.shift_id WHERE r.employee_id=? AND r.status='APPROVED' AND s.starts_at>UTC_TIMESTAMP() ORDER BY s.starts_at",params),
  listPendingRegistrations:(params=[],connection=db)=>connection.execute("SELECT r.id,r.shift_id,s.starts_at,s.ends_at FROM registrations r JOIN shifts s ON s.id=r.shift_id WHERE r.employee_id=? AND r.status='PENDING' ORDER BY s.starts_at",params)
};
