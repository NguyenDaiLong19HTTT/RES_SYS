import {randomUUID} from 'node:crypto';
import {call, fail, identityUrl, internal, manager, requiredText, scheduleUrl} from '../middleware/api.js';
import {accountRole, validate, checkPosition, duplicate, employee, updateEmployeeFields} from '../model/staff.model.js';
import {queries} from '../model/staff.model.js';

export const listBranches = async(req,res)=>{const branches=await call('branch:'+'/internal/v1/branches');res.json(branches.data.filter(b=>req.actor.role==='CHU_CHUOI'||b.id===req.actor.branchId));};

export const listPositions = async (_req,res) => {
  const [rows] = await queries.listPositions(); res.json(rows);
};

export const listEmployees = async (req,res) => {
  manager(req,req.params.branchId);
  const [rows] = await queries.listEmployees( [req.params.branchId]);
  res.json(rows);
};

export const getEmployee = async (req,res) => {
  manager(req,req.params.branchId);
  const record = await employee(req.params.id);
  if (record.branch_id !== req.params.branchId) throw fail(404,'Không tìm thấy nhân viên trong chi nhánh');
  res.json(record);
};

export const validateField = async (req,res) => {
  manager(req,req.params.branchId);
  const {field,value,excludeId=''}=req.query;
  if (!['citizenId','phone','email','dateOfBirth'].includes(field)) throw fail(400,'Trường kiểm tra không hợp lệ');
  const fields=validate({[field]:value},false);
  if (field==='citizenId') {
    fields.citizenId=requiredText(value,'CCCD',12);
    if (!/^\d{12}$/.test(fields.citizenId)) throw fail(400,'CCCD phải gồm 12 chữ số');
  }
  await duplicate(fields,excludeId);
  res.json({valid:true});
};

export const getBlockers = async (req,res) => {
  manager(req,req.params.branchId);
  const current=await employee(req.params.id);
  if (current.branch_id!==req.params.branchId) throw fail(404,'Không tìm thấy nhân viên trong chi nhánh');
  res.json(await call(scheduleUrl(`/internal/employees/${current.id}/blockers`)));
};

export const createEmployee = async (req,res) => {
  const branchId = req.params.branchId;
  manager(req,branchId);
  const fields = validate(req.body,true);
  await checkPosition(fields.positionId);
  await duplicate(fields);
  const branches = await call('branch:'+'/internal/v1/branches/'+encodeURIComponent(branchId));
  if (branches.data?.status!=='ACTIVE') throw fail(404,'Chi nhánh không tồn tại');
  const id = randomUUID();
  const password=req.body.initialPassword;if(typeof password!=='string'||password.length<12||password.length>128)throw fail(400,'Mật khẩu tạm cần từ 12 đến 128 ký tự');
  await queries.insertEmployee( [id,branchId,fields.positionId,fields.fullName,fields.dateOfBirth,fields.gender,fields.citizenId,fields.phone,fields.email,fields.address,fields.startDate]);
  try {
    await call(identityUrl('/internal/v1/staff-accounts'),{method:'POST',body:JSON.stringify({id,email:fields.email,password,branchId,role:accountRole(fields.positionId)})});
  } catch (error) {
    await call(identityUrl(`/internal/v1/staff-accounts/${id}`),{method:'DELETE'}).catch(compensation => console.error('Account compensation failed',id,compensation));
    await queries.removeEmployee( [id]);
    throw error;
  }
  res.status(201).json({id,branchId,username:fields.email});
};

export const updateEmployee = async (req,res) => {
  manager(req,req.params.branchId);
  const current = await employee(req.params.id);
  if (current.branch_id !== req.params.branchId) throw fail(404,'Không tìm thấy nhân viên trong chi nhánh');
  if (current.status !== 'ACTIVE') throw fail(409,'Tài khoản nhân viên không hoạt động');
  const account = await call(identityUrl(`/internal/v1/staff-accounts/${current.id}`));
  if (account.status !== 'ACTIVE') throw fail(409,'Tài khoản nhân viên không hoạt động');
  if (req.body.confirm !== true) throw fail(400,'Cần xác nhận cập nhật');
  const allowed = new Set(['confirm','fullName','dateOfBirth','phone','email','address','positionId']);
  if (Object.keys(req.body).some(key => !allowed.has(key))) throw fail(400,'Có trường không được phép cập nhật');
  const fields = validate(req.body,false);
  if (!Object.keys(fields).length) throw fail(400,'Không có thay đổi');
  if (fields.positionId) await checkPosition(fields.positionId);
  await duplicate(fields,req.params.id);
  const map = {fullName:'full_name',dateOfBirth:'date_of_birth',phone:'phone',email:'email',address:'address',positionId:'position_id'};
  const entries = Object.entries(fields).filter(([key]) => map[key]);
  if (!entries.length) throw fail(400,'Trường này không được phép cập nhật');
  if (fields.email || fields.positionId) await call(identityUrl(`/internal/v1/staff-accounts/${current.id}`),{method:'PATCH',body:JSON.stringify({email:fields.email||current.email,role:fields.positionId?accountRole(fields.positionId):account.role})});
  try {
    await updateEmployeeFields(entries,map,current.id);
  } catch (error) {
    if (fields.email || fields.positionId) await call(identityUrl(`/internal/v1/staff-accounts/${current.id}`),{method:'PATCH',body:JSON.stringify({email:current.email,role:account.role})}).catch(compensation => console.error('Email compensation failed',current.id,compensation));
    throw error;
  }
  res.json({message:'Cập nhật thông tin nhân viên thành công'});
};

export const deactivateEmployee = async (req,res) => {
  manager(req,req.params.branchId);
  if (req.body?.confirm !== true) throw fail(400,'Cần xác nhận ngừng hoạt động');
  const current = await employee(req.params.id);
  if (current.branch_id !== req.params.branchId) throw fail(404,'Không tìm thấy nhân viên trong chi nhánh');
  if (current.status !== 'ACTIVE') throw fail(409,'Nhân viên đã ngừng hoạt động');
  const blockers = await call(scheduleUrl(`/internal/employees/${current.id}/blockers`));
  if (blockers.openAttendance) throw fail(409,'Dữ liệu ngày công của nhân viên chưa được hoàn tất.');
  if (blockers.unfinishedShift) throw fail(409,'Nhân viên vẫn còn ca làm việc chưa hoàn tất.');
  if (blockers.approvedRegistration) throw fail(409,'Nhân viên còn đăng ký ca làm việc đã được duyệt.');
  if (blockers.pendingRegistration) throw fail(409,'Nhân viên còn đăng ký ca làm việc chưa được xử lý.');
  await call(identityUrl(`/internal/v1/staff-accounts/${current.id}`),{method:'PATCH',body:JSON.stringify({status:'INACTIVE'})});
  await queries.deactivateEmployee( ['INACTIVE',current.id]);
  res.json({message:'Ngừng hoạt động tài khoản nhân viên thành công'});
};

export const internalEmployee = async (req,res) => {
  const record = await employee(req.params.id);
  res.json({id:record.id,branchId:record.branch_id,positionId:record.position_id,fullName:record.full_name,status:record.status});
};

export const internalPosition = async (req,res) => {
  await checkPosition(req.params.id); res.json({id:req.params.id});
};
