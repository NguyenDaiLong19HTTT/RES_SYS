import {randomUUID,createHash} from 'node:crypto';
import db,{normalizeName,dishView,findDish,nameAvailable,listDishes,insertDish,updateDish,deleteDish,listDishBranches,saveDishBranches} from '../model/menu.model.js';

const fail=(status,message,details)=>Object.assign(new Error(message),{status,details});
const digest=value=>createHash('sha256').update(value).digest('hex');
const isOwner=req=>req.account.role==='CHU_CHUOI';
const ensureOwner=req=>{if(!isOwner(req)) throw fail(403,'Không có quyền quản lý món ăn');};
const ensureReader=req=>{if(!['CHU_CHUOI','NHAN_VIEN_PHUC_VU','NHAN_VIEN_TIEP_NHAN','QUAN_LY_CHI_NHANH'].includes(req.account.role)) throw fail(403,'Không có quyền xem món ăn');};
const validImageUrl=value=>{
  if(/^\/images\/[a-zA-Z0-9_./-]+$/.test(value)&&!value.includes('..')) return true;
  try {const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;} catch{return false;}
};
function input(body,partial=false) {
  if(!body||typeof body!=='object'||Array.isArray(body)) throw fail(400,'Dữ liệu không hợp lệ');
  const fields={},out={};
  for(const key of Object.keys(body)) if(!['name','category','priceVnd','description','imageUrl'].includes(key)) fields[key]='Trường không được phép cập nhật';
  for(const key of ['name','category']) if(!partial||Object.hasOwn(body,key)) {
    const value=body[key];
    if(typeof value!=='string'||!value.trim()||[...value.trim()].length>(key==='name'?200:100)) fields[key]=key==='name'?'Tên món bắt buộc, tối đa 200 ký tự':'Loại món bắt buộc, tối đa 100 ký tự';
    else out[key]=value.trim().normalize('NFC');
  }
  if(!partial||Object.hasOwn(body,'priceVnd')) {
    if(!Number.isSafeInteger(body.priceVnd)||body.priceVnd<=0||body.priceVnd>999999999999) fields.priceVnd='Giá bán phải là số nguyên VND lớn hơn 0';
    else out.priceVnd=body.priceVnd;
  }
  for(const key of ['description','imageUrl']) {
    if(Object.hasOwn(body,key)) {
      if(body[key]!==null&&typeof body[key]!=='string') fields[key]='Giá trị không hợp lệ';
      else {
        const value=body[key]?.trim()||null;
        if(value&&value.length>(key==='description'?2000:2048)) fields[key]='Nội dung quá dài';
        else if(key==='imageUrl'&&value&&!validImageUrl(value)) fields[key]='Đường dẫn ảnh không hợp lệ';
        else out[key]=value;
      }
    } else if(!partial) out[key]=null;
  }
  if(partial&&!Object.keys(body).length) fields.form='Chưa có thông tin cập nhật';
  if(Object.keys(fields).length) throw fail(422,'Vui lòng kiểm tra thông tin món ăn',fields);
  return out;
}
function expectedVersion(req) {
  const match=req.get('If-Match')?.match(/^(?:"([1-9]\d*)"|([1-9]\d*))$/);
  const number=Number(match?.[1]||match?.[2]);
  if(!Number.isSafeInteger(number)) throw fail(400,'If-Match phải chứa version đã đọc');
  return number;
}
function keyFor(req) {
  const key=req.get('Idempotency-Key');
  if(!key||!/^[a-zA-Z0-9_-]{8,128}$/.test(key)) throw fail(400,'Cần Idempotency-Key gồm 8–128 ký tự');
  return key;
}
async function transaction(handler) {
  const connection=await db.getConnection();
  try {await connection.beginTransaction();const result=await handler(connection);await connection.commit();return result;}
  catch(error){await connection.rollback();throw error;}
  finally{connection.release();}
}
async function claimKey(connection,scope,hash) {
  await connection.execute('INSERT INTO menu_idempotency_keys(scope_key,request_hash) VALUES (?,?) ON DUPLICATE KEY UPDATE scope_key=scope_key',[scope,hash]);
  const [[saved]]=await connection.execute('SELECT * FROM menu_idempotency_keys WHERE scope_key=? FOR UPDATE',[scope]);
  if(saved.request_hash!==hash) throw fail(409,'Mã yêu cầu đã dùng cho nội dung khác');
  return saved.response_json;
}
export async function availability(req,res) {
  ensureOwner(req);
  const {name,excludeDishId}=req.query;
  if(typeof name!=='string'||!name.trim()||[...name.trim()].length>200||excludeDishId!==undefined&&typeof excludeDishId!=='string') throw fail(422,'Tên món bắt buộc, tối đa 200 ký tự',{name:'Tên món không hợp lệ'});
  res.json({data:{available:await nameAvailable(name,excludeDishId||'')}});
}
export async function list(req,res) {
  ensureReader(req);
  const page=Number(req.query.page??1),limit=Number(req.query.limit??20),status=req.query.status||'ACTIVE',q=req.query.q||'';
  if(!Number.isInteger(page)||page<1||page>1000000||!Number.isInteger(limit)||limit<1||limit>100) throw fail(400,'page từ 1; limit từ 1 đến 100');
  if(!['ACTIVE','DELETED','ALL'].includes(status)) throw fail(400,'Trạng thái không hợp lệ');
  if(!isOwner(req)&&status!=='ACTIVE') throw fail(403,'Chỉ được xem món đang bán');
  if(typeof q!=='string'||q.length>200) throw fail(400,'Từ khóa quá dài');
  const result=await listDishes({status,page,limit,q});
  res.json({data:result.rows.map(dishView),meta:{page,limit,total:result.total}});
}
export async function detail(req,res) {
  ensureReader(req);
  const row=await findDish(req.params.id);
  if(!row||!isOwner(req)&&row.status!=='ACTIVE') throw fail(404,'Không tìm thấy món ăn');
  res.set('ETag',`"${row.version}"`).json({data:dishView(row)});
}
export async function branchSettings(req,res) {
  ensureOwner(req);
  const dish=await findDish(req.params.id);
  if(!dish||dish.status!=='ACTIVE') throw fail(404,'KhÃ´ng tÃ¬m tháº¥y mÃ³n Äƒn Ä‘ang bÃ¡n');
  res.json({data:await listDishBranches(dish.id)});
}
export async function updateBranchSettings(req,res) {
  ensureOwner(req);
  const branches=req.body?.branches;
  if(!Array.isArray(branches)||!branches.length||branches.length>100) throw fail(422,'Danh sÃ¡ch cáº¥u hÃ¬nh chi nhÃ¡nh khÃ´ng há»£p lá»‡',{branches:'Cáº§n nháº­p cáº¥u hÃ¬nh cho cÃ¡c chi nhÃ¡nh'});
  const seen=new Set(),errors={};
  for(const [index,branch] of branches.entries()) {
    if(!branch||typeof branch.branchId!=='string'||!branch.branchId||seen.has(branch.branchId)) errors[`branches.${index}.branchId`]='Chi nhÃ¡nh khÃ´ng há»£p lá»‡ hoáº·c bá»‹ trÃ¹ng';
    else seen.add(branch.branchId);
    if(typeof branch.isAvailable!=='boolean') errors[`branches.${index}.isAvailable`]='Tráº¡ng thÃ¡i bÃ¡n khÃ´ng há»£p lá»‡';
    if(!Number.isSafeInteger(branch.priceVnd)||branch.priceVnd<=0||branch.priceVnd>999999999999) errors[`branches.${index}.priceVnd`]='GiÃ¡ pháº£i lÃ  sá»‘ nguyÃªn VND lá»›n hÆ¡n 0';
    for(const key of Object.keys(branch||{})) if(!['branchId','isAvailable','priceVnd'].includes(key)) errors[`branches.${index}.${key}`]='TrÆ°á»ng khÃ´ng Ä‘Æ°á»£c phÃ©p cáº­p nháº­t';
  }
  if(Object.keys(errors).length) throw fail(422,'Vui lÃ²ng kiá»ƒm tra cáº¥u hÃ¬nh chi nhÃ¡nh',errors);
  const saved=await transaction(async connection=>{
    const [[dish]]=await connection.execute("SELECT id,status FROM dishes WHERE id=? FOR UPDATE",[req.params.id]);
    if(!dish||dish.status!=='ACTIVE') throw fail(404,'KhÃ´ng tÃ¬m tháº¥y mÃ³n Äƒn Ä‘ang bÃ¡n');
    const [activeBranches]=await connection.execute("SELECT id FROM branches WHERE status='ACTIVE' ORDER BY id");
    if(activeBranches.length!==branches.length||activeBranches.some(row=>!seen.has(row.id))) throw fail(422,'Cáº§n cáº¥u hÃ¬nh Ä‘áº§y Ä‘á»§ cÃ¡c chi nhÃ¡nh Ä‘ang hoáº¡t Ä‘á»™ng');
    await saveDishBranches(connection,dish.id,branches);
    return listDishBranches(dish.id,connection);
  });
  res.json({data:saved});
}
export async function create(req,res) {
  ensureOwner(req);
  const dish=input(req.body),key=keyFor(req),scope=digest(`${req.account.accountId}:create-dish:${key}`),hash=digest(JSON.stringify(dish));
  const body=await transaction(async connection=>{
    const saved=await claimKey(connection,scope,hash);
    if(saved) return typeof saved==='string'?JSON.parse(saved):saved;
    if(!await nameAvailable(dish.name,'',connection)) throw fail(409,'Tên món đã tồn tại',{name:'Tên món đã tồn tại'});
    const id=randomUUID();
    await insertDish(connection,{...dish,id,code:`DISH-${id}`});
    const response={data:dishView(await findDish(id,connection))};
    await connection.execute('UPDATE menu_idempotency_keys SET response_json=? WHERE scope_key=?',[JSON.stringify(response),scope]);
    return response;
  });
  res.status(201).location(`/api/v1/dishes/${body.data.id}`).json(body);
}
async function change(req,res,deleting) {
  ensureOwner(req);
  const expected=expectedVersion(req),dish=deleting?null:input(req.body,true);
  const scope=deleting?digest(`${req.account.accountId}:delete-dish:${keyFor(req)}`):null;
  const hash=deleting?digest(JSON.stringify({id:req.params.id,expected})):null;
  const result=await transaction(async connection=>{
    if(deleting&&await claimKey(connection,scope,hash)) return null;
    const row=await findDish(req.params.id,connection,true);
    if(!row) throw fail(404,'Không tìm thấy món ăn');
    if(row.version!==expected) throw fail(409,'Món đã thay đổi. Hãy tải lại trước khi lưu.');
    if(row.status==='DELETED') throw fail(409,'Món đã xóa không thể cập nhật hoặc khôi phục');
    if(deleting) {
      await deleteDish(connection,row.id);
      await connection.execute('UPDATE menu_idempotency_keys SET response_json=? WHERE scope_key=?',['{"status":204}',scope]);
      return null;
    }
    if(dish.name&&!await nameAvailable(dish.name,row.id,connection)) throw fail(409,'Tên món đã tồn tại',{name:'Tên món đã tồn tại'});
    const updated={...dishView(row),...dish};
    await updateDish(connection,row.id,updated);
    return dishView(await findDish(row.id,connection));
  });
  if(deleting) res.status(204).end();
  else res.set('ETag',`"${result.version}"`).json({data:result});
}
export const update=(req,res)=>change(req,res,false);
export const remove=(req,res)=>change(req,res,true);
