import {randomUUID} from 'node:crypto';
import db, {one, transaction} from '../config/db.js';
import {call, fail, internal, manager, requiredText, staffUrl, validDatetime} from '../middleware/api.js';
import {FIXED_POSITIONS} from '../model/schedule-positions.js';
import {canRegister, isNextWeekShift, registrationDeadline, sqlUtc, weekOf} from '../model/schedule-week.js';
import {nowSql, shift, requirements, registrationsForShift, cancelApprovedRegistration, assignmentAllowed, insertAssignment, reviewDecision, reviewOne} from '../model/schedule.model.js';
import {queries} from '../model/schedule.model.js';

export const createShift = async (req,res) => {
  manager(req,req.params.branchId);
  const startsAt = validDatetime(req.body.startsAt,'Giờ bắt đầu');
  const endsAt = validDatetime(req.body.endsAt,'Giờ kết thúc');
  if (!isNextWeekShift(`${startsAt.replace(' ','T')}Z`,`${endsAt.replace(' ','T')}Z`)) {
    throw fail(400,'Chỉ được tạo ca làm trong tuần tiếp theo (thứ Hai đến hết Chủ nhật, giờ Việt Nam)');
  }
  const deadline = sqlUtc(registrationDeadline(`${startsAt.replace(' ','T')}Z`));
  if (endsAt <= startsAt || deadline >= startsAt) throw fail(400,'Thời gian ca không hợp lệ');
  const count = req.body.requiredCount;
  if (!Number.isSafeInteger(count) || count < 17) throw fail(400,'Ca cần ít nhất 17 nhân viên');
  const positions=requirements(req.body,count);
  const id = randomUUID();
  await transaction(db, async connection=>{
    await queries.insertShift( [id,req.params.branchId,startsAt,endsAt,deadline,count],connection);
    for (const position of positions) await queries.insertShiftPosition( [id,position.positionId,position.requiredCount],connection);
  });
  res.status(201).json({id});
};

export const listShifts = async (req,res) => {
  if (req.actor.branchId !== req.params.branchId || !['QUAN_LY_CHI_NHANH','NHAN_VIEN_PHUC_VU','NHAN_VIEN_TIEP_NHAN','NHAN_VIEN_BEP'].includes(req.actor.role)) throw fail(403,'Không có quyền xem ca làm của chi nhánh này');
  const [rows] = await queries.listShifts( [req.actor.id,req.params.branchId]);
  const summaries=new Map();
  if(req.actor.role==='QUAN_LY_CHI_NHANH') {
    const [positions]=await queries.listBranchShiftPositionSummaries( [req.params.branchId]);
    const [requests]=await queries.listBranchShiftRequestSummaries( [req.params.branchId]);
    for(const position of positions) summaries.set(`${position.shift_id}:${position.position_id}`,{
      position_id:position.position_id,required_count:Number(position.required_count),approved_count:Number(position.approved_count),requested_count:0
    });
    for(const request of requests) {
      const summary=summaries.get(`${request.shift_id}:${request.position_id}`);
      if(summary)summary.requested_count=Number(request.requested_count);
    }
  }
  res.json(rows.map(row => ({...row,
    ...(req.actor.role==='QUAN_LY_CHI_NHANH'?{position_summary:FIXED_POSITIONS.map(position=>summaries.get(`${row.id}:${position.id}`)).filter(Boolean)}:{}),
    staffing_status: Number(row.approved_count) >= row.required_count && Number(row.pending_count) === 0
      ? 'COMPLETE'
      : row.registration_deadline <= nowSql() ? 'SHORTAGE' : canRegister(`${row.starts_at.replace(' ','T')}Z`) ? 'REGISTRATION_OPEN' : 'SCHEDULED',
    shortage_count: Math.max(0, row.required_count - Number(row.approved_count))
  })));
};

export const registerShift = async (req,res) => {
  if (!['NHAN_VIEN_PHUC_VU','NHAN_VIEN_TIEP_NHAN','NHAN_VIEN_BEP'].includes(req.actor.role)) throw fail(403,'Chỉ nhân viên được đăng ký ca');
  const selected = await shift(req.params.shiftId);
  if (selected.branch_id !== req.actor.branchId) throw fail(403,'Ca không thuộc chi nhánh của nhân viên');
  if (!canRegister(`${selected.starts_at.replace(' ','T')}Z`)) throw fail(409,'Chỉ được đăng ký ca tuần tiếp theo từ 00:00 thứ Sáu đến hết Chủ nhật (giờ Việt Nam)');
  const employee = await call(staffUrl(`/internal/employees/${req.actor.id}`));
  if (employee.status !== 'ACTIVE' || employee.branchId !== selected.branch_id) throw fail(403,'Nhân viên không hợp lệ');
  const [positions] = await queries.findShiftPosition( [selected.id,employee.positionId]);
  if (!positions.length || positions[0].required_count===0) throw fail(409,'Ca này không cần vị trí việc làm của bạn');
  const id = randomUUID();
  await queries.insertRegistration( [id,selected.id,employee.id,employee.positionId]);
  res.status(201).json({id,status:'PENDING'});
};

export const cancelOwnRegistration = async (req,res) => {
  if (!['NHAN_VIEN_PHUC_VU','NHAN_VIEN_TIEP_NHAN','NHAN_VIEN_BEP'].includes(req.actor.role)) throw fail(403,'Chỉ nhân viên được hủy đăng ký của mình');
  await transaction(db,async connection=>{
    const [shifts]=await queries.lockShiftForSelfCancel([req.params.shiftId],connection);
    const selected=one(shifts);
    if (!selected) throw fail(404,'Ca làm việc không tồn tại');
    if (selected.branch_id!==req.actor.branchId) throw fail(403,'Ca không thuộc chi nhánh của nhân viên');
    const [registrations]=await queries.findSelfRegistration([selected.id,req.actor.id],connection);
    const registration=one(registrations);
    if (!registration || registration.status!=='PENDING') throw fail(409,'Chỉ có thể hủy đăng ký đang chờ duyệt; ca đã duyệt không thể hủy');
    await queries.removeSelfRegistration([registration.id],connection);
  });
  res.json({message:'Đã hủy đăng ký ca'});
};

export const cancelRegistration = async (req,res) => {
  manager(req,req.params.branchId);
  await transaction(db,async connection=>{
    const [shifts]=await queries.lockShiftForCancel([req.params.shiftId],connection);
    const selected=one(shifts);
    if (!selected || selected.branch_id!==req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
    const [registrations]=await queries.findRegistrationToCancel([req.params.id,selected.id],connection);
    const registration=one(registrations);
    if (registration?.status==='PENDING') await queries.removePendingRegistration([registration.id],connection);
    else await cancelApprovedRegistration(connection,selected,registration);
  });
  res.json({message:'Đã hủy đăng ký ca'});
};

export const listShiftRegistrations = async (req,res) => {
  manager(req,req.params.branchId);
  const selected = await shift(req.params.shiftId);
  if (selected.branch_id !== req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
  res.json(await registrationsForShift(selected.id));
};

export const listRegistrations = async (req,res) => {
  manager(req,req.params.branchId);
  const [rows]=await queries.listBranchRegistrations([req.params.branchId]);
  res.json(await Promise.all(rows.map(async row=>{
    const employee=await call(staffUrl(`/internal/employees/${row.employee_id}`));
    return {...row,employee_name:employee.fullName,position_id:row.position_id||employee.positionId};
  })));
};

export const getStaffing = async (req,res) => {
  manager(req,req.params.branchId);
  const selected=await shift(req.params.shiftId);
  if(selected.branch_id!==req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
  const [requirements]=await queries.listShiftPositions( [selected.id]);
  const registrations=await registrationsForShift(selected.id);
  res.json({shift:selected,positions:FIXED_POSITIONS.map(position=>{
    const assigned=registrations.filter(row=>row.position_id===position.id);
    return {positionId:position.id,name:position.name,requiredCount:requirements.find(row=>row.position_id===position.id)?.required_count||0,approvedCount:assigned.filter(row=>row.status==='APPROVED').length,pendingCount:assigned.filter(row=>row.status==='PENDING').length,registrations:assigned};
  })});
};

export const getShiftDetail = async (req,res) => {
  manager(req,req.params.branchId);
  const selected = await shift(req.params.shiftId);
  if (selected.branch_id !== req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
  const [positions] = await queries.listDetailPositions( [selected.id]);
  const [requests] = await queries.listShiftRequests( [selected.id]);
  const [assigned] = await queries.listAssignedRegistrations([selected.id]);
  const [unavailable] = await queries.listUnavailableEmployees(
    [selected.id,selected.branch_id,selected.ends_at,selected.starts_at]);
  const assignedEmployees=await Promise.all(assigned.map(async item=>{
    const employee=await call(staffUrl(`/internal/employees/${item.employee_id}`));
    return {id:item.id,employeeId:item.employee_id,positionId:item.position_id,employeeName:employee.fullName};
  }));
  const shortage = positions.reduce((sum,row)=>sum+Math.max(0,row.required_count-row.approved_count),0);
  res.json({shift:selected,positions,requests,assignedEmployees,unavailableEmployeeIds:unavailable.map(row=>row.employee_id),shortage,
    status:shortage===0?'COMPLETE':selected.registration_deadline<=nowSql()?'SHORTAGE':canRegister(`${selected.starts_at.replace(' ','T')}Z`)?'REGISTRATION_OPEN':'SCHEDULED',
    registrationsAvailable:true});
};

export const assignEmployee = async (req,res) => {
  manager(req,req.params.branchId);
  const employeeId=requiredText(req.body.employeeId,'Nhân viên',36);
  const employee=await call(staffUrl(`/internal/employees/${employeeId}`));
  if(employee.status!=='ACTIVE' || employee.branchId!==req.params.branchId) throw fail(403,'Nhân viên không hoạt động hoặc không thuộc chi nhánh');
  const connection=await db.getConnection();
  const lockName=`assign:${employeeId}`;
  let acquired=false;
  try {
    const [locks]=await queries.acquireAssignmentLock([lockName],connection);
    if(locks[0].acquired!==1) throw fail(409,'Đang cập nhật lịch của nhân viên, vui lòng thử lại');
    acquired=true;
    await connection.beginTransaction();
    const [shifts]=await queries.lockShiftForAssignment([req.params.shiftId],connection);
    const selected=one(shifts);
    if(!selected || selected.branch_id!==req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
    assignmentAllowed(selected);
    const assignment=await insertAssignment(connection,selected,employee,req.actor.id);
    await connection.commit();
    res.status(201).json(assignment);
  } catch(error) {
    await connection.rollback();
    throw error;
  } finally {
    if(acquired) await queries.releaseAssignmentLock([lockName],connection);
    connection.release();
  }
};

export const assignEmployees = async (req,res) => {
  manager(req,req.params.branchId);
  const ids=req.body.employeeIds;
  if(!Array.isArray(ids)||ids.length<1||ids.length>100||ids.some(id=>typeof id!=='string'||!id.trim()||id.length>36)||new Set(ids).size!==ids.length) throw fail(400,'Chọn từ 1 đến 100 nhân viên không trùng nhau');
  const employees=await Promise.all([...ids].sort().map(id=>call(staffUrl(`/internal/employees/${id}`))));
  if(employees.some(employee=>employee.status!=='ACTIVE'||employee.branchId!==req.params.branchId)) throw fail(403,'Nhân viên không hoạt động hoặc không thuộc chi nhánh');
  const connection=await db.getConnection();
  const acquired=[];
  try {
    for(const employee of employees) {
      const lockName=`assign:${employee.id}`;
      const [locks]=await queries.acquireBulkAssignmentLock([lockName],connection);
      if(locks[0].acquired!==1) throw fail(409,'Đang cập nhật lịch của nhân viên, vui lòng thử lại');
      acquired.push(lockName);
    }
    await connection.beginTransaction();
    const [shifts]=await queries.lockShiftForBulkAssignment([req.params.shiftId],connection);
    const selected=one(shifts);
    if(!selected||selected.branch_id!==req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
    assignmentAllowed(selected);
    const assignments=[];
    for(const employee of employees) assignments.push(await insertAssignment(connection,selected,employee,req.actor.id));
    await connection.commit();
    res.status(201).json({assignments});
  }catch(error){await connection.rollback();throw error;}
  finally{for(const lockName of acquired.reverse()) await queries.releaseBulkAssignmentLock([lockName],connection);connection.release();}
};

export const removeAssignment = async (req,res) => {
  manager(req,req.params.branchId);
  await transaction(db,async connection=>{
    const [shifts]=await queries.lockShiftForUnassign([req.params.shiftId],connection);
    const selected=one(shifts);
    if(!selected || selected.branch_id!==req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
    assignmentAllowed(selected,true);
    const [rows]=await queries.findAssignment([req.params.id,selected.id],connection);
    const assigned=one(rows);
    if(!assigned || assigned.source!=='MANAGER' || assigned.status!=='APPROVED') throw fail(404,'Không tìm thấy phân công trực tiếp');
    const [attendance]=await queries.findAssignmentAttendance([selected.id,assigned.employee_id],connection);
    if(attendance.length) throw fail(409,'Ca đã có dữ liệu ngày công, không thể bỏ gán');
    await queries.removeAssignment([assigned.id],connection);
  });
  res.json({message:'Đã bỏ gán nhân viên'});
};

export const reviewRegistration = async (req,res) => {
  manager(req,req.params.branchId);
  const {decision,reason}=reviewDecision(req.body);
  const candidate=await shift(req.params.shiftId);
  if(candidate.branch_id!==req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
  await registrationsForShift(req.params.shiftId);
  res.json(await transaction(db,connection=>reviewOne(connection,req.params.branchId,req.params.shiftId,req.params.id,req.actor.id,decision,reason)));
};

export const reviewRegistrations = async (req,res) => {
  manager(req,req.params.branchId);
  const {decision,reason}=reviewDecision(req.body);
  const items=req.body.items;
  if(!Array.isArray(items) || items.length<1 || items.length>100 || items.some(item=>!item || typeof item.id!=='string' || typeof item.shiftId!=='string')) throw fail(400,'Chọn từ 1 đến 100 đăng ký hợp lệ');
  if(new Set(items.map(item=>item.id)).size!==items.length) throw fail(400,'Danh sách đăng ký bị trùng');
  const sorted=[...items].sort((a,b)=>a.shiftId.localeCompare(b.shiftId)||a.id.localeCompare(b.id));
  for(const shiftId of new Set(sorted.map(item=>item.shiftId))) {
    const candidate=await shift(shiftId);
    if(candidate.branch_id!==req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
    await registrationsForShift(shiftId);
  }
  const results=await transaction(db,async connection=>{
    const reviewed=[];
    for(const item of sorted) reviewed.push(await reviewOne(connection,req.params.branchId,item.shiftId,item.id,req.actor.id,decision,reason));
    return reviewed;
  });
  res.json({reviewed:results});
};

export const requestStaff = async (req,res) => {
  manager(req,req.params.branchId);
  const selected = await shift(req.params.shiftId);
  if (selected.branch_id !== req.params.branchId) throw fail(404,'Ca không thuộc chi nhánh');
  if (selected.starts_at <= nowSql()) throw fail(409,'Không thể gửi yêu cầu bổ sung cho ca đã bắt đầu');
  if (weekOf(`${selected.starts_at.replace(' ','T')}Z`) !== weekOf(new Date())) throw fail(409,'Chỉ được gửi yêu cầu bổ sung cho ca thuộc tuần hiện tại');
  const quantities = req.body.positionQuantities === undefined
    ? [{positionId:requiredText(req.body.positionId,'Vị trí việc làm',36),quantity:req.body.quantity}]
    : req.body.positionQuantities;
  if (!Array.isArray(quantities) || !quantities.length || quantities.length>FIXED_POSITIONS.length ||
      quantities.some(item=>!FIXED_POSITIONS.some(position=>position.id===item.positionId) || !Number.isSafeInteger(item.quantity) || item.quantity<0) ||
      new Set(quantities.map(item=>item.positionId)).size!==quantities.length ||
      !quantities.some(item=>item.quantity>0) || quantities.some(item=>item.quantity>5)) throw fail(400,'Mỗi vị trí chỉ được yêu cầu bổ sung từ 1 đến 5 nhân viên');
  const note = req.body.note == null ? null : String(req.body.note).trim();
  if (note?.length > 2000) throw fail(400,'Ghi chú quá dài');
  const ids = [];
  await transaction(db, async connection => {
    const [locked]=await queries.lockShiftForStaffRequest([selected.id],connection);
    if (!locked.length) throw fail(404,'Ca làm việc không tồn tại');
    if (locked[0].starts_at <= nowSql()) throw fail(409,'Không thể gửi yêu cầu bổ sung cho ca đã bắt đầu');
    for (const item of quantities.filter(value=>value.quantity>0)) {
      const [existing]=await queries.findExistingStaffRequest([selected.id,item.positionId],connection);
      if (existing.length) throw fail(409,`Vị trí ${FIXED_POSITIONS.find(position=>position.id===item.positionId).name} đã được yêu cầu bổ sung cho ca này`);
      const id=randomUUID();
      await queries.insertStaffRequest( [id,selected.id,selected.branch_id,item.positionId,item.quantity,note,req.actor.id],connection);
      ids.push(id);
    }
  });
  res.status(201).json({id:ids[0],ids,status:'PENDING',message:'Gửi yêu cầu bổ sung nhân viên thành công'});
};

export const listStaffRequests = async (req,res) => {
  manager(req,req.params.branchId);
  const [rows] = await queries.listBranchRequests( [req.params.branchId]);
  res.json(rows);
};

export const listOwnerRequests = async (req,res) => {
  if (req.actor.role !== 'CHU_CHUOI') throw fail(403,'Chỉ chủ chuỗi được xem toàn bộ yêu cầu');
  const [rows] = await queries.listOwnerRequests();
  res.json(rows);
};

export const internalBlockers = async (req,res) => {
  const id = req.params.id;
  const [attendance] = await queries.listOpenAttendance( [id]);
  const [shifts] = await queries.listUnfinishedShifts( [id]);
  const [approvedUpcoming] = await queries.listApprovedUpcomingRegistrations( [id]);
  const [pending] = await queries.listPendingRegistrations( [id]);
  res.json({openAttendance:!!attendance.length,unfinishedShift:!!shifts.length,approvedRegistration:!!approvedUpcoming.length,pendingRegistration:!!pending.length,attendance,shifts,approvedUpcoming,pending});
};
