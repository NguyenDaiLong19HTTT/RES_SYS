import db from '../config/db.js';

export const normalizeName=name=>name.trim().normalize('NFC').toLowerCase();
export const dishView=row=>({
  id:row.id,code:row.code,name:row.name,category:row.category,
  priceVnd:Number(row.price_vnd),description:row.description,imageUrl:row.image_url,
  status:row.status,version:row.version,
  createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString()
});
export async function findDish(id,connection=db,lock=false) {
  const [[row]]=await connection.execute(`SELECT * FROM dishes WHERE id=? OR code=?${lock?' FOR UPDATE':''}`,[id,id]);
  return row || null;
}
export async function nameAvailable(name,excludeId='',connection=db) {
  const [[row]]=await connection.execute('SELECT id FROM dishes WHERE normalized_name=? AND id<>? LIMIT 1',[normalizeName(name),excludeId]);
  return !row;
}
export async function listDishes({status,page,limit,q}) {
  const terms=[],params=[];
  if(status!=='ALL'){terms.push('status=?');params.push(status);}
  if(q){terms.push('(LOCATE(?,normalized_name)>0 OR LOCATE(?,CONVERT(code USING utf8mb4))>0)');params.push(normalizeName(q),q.trim());}
  const where=terms.length?` WHERE ${terms.join(' AND ')}`:'';
  const [[count]]=await db.execute(`SELECT COUNT(*) AS total FROM dishes${where}`,params);
  const [rows]=await db.query(`SELECT * FROM dishes${where} ORDER BY created_at DESC,id LIMIT ? OFFSET ?`,[...params,limit,(page-1)*limit]);
  return {rows,total:Number(count.total)};
}
export async function insertDish(connection,dish) {
  await connection.execute('INSERT INTO dishes(id,code,name,normalized_name,category,price_vnd,description,image_url) VALUES (?,?,?,?,?,?,?,?)',[
    dish.id,dish.code,dish.name,normalizeName(dish.name),dish.category,dish.priceVnd,dish.description,dish.imageUrl
  ]);
  await connection.execute(`INSERT INTO branch_dishes(branch_id,dish_id,is_available,price_vnd)
    SELECT id,?,1,? FROM branches WHERE status='ACTIVE'`,[dish.id,dish.priceVnd]);
}
export async function listDishBranches(dishId,connection=db) {
  const [rows]=await connection.execute(`SELECT b.id AS branchId,b.name AS branchName,
      COALESCE(bd.is_available,1) AS isAvailable,COALESCE(bd.price_vnd,d.price_vnd) AS priceVnd
    FROM branches b CROSS JOIN dishes d
    LEFT JOIN branch_dishes bd ON bd.branch_id=b.id AND bd.dish_id=d.id
    WHERE d.id=? AND b.status='ACTIVE' ORDER BY b.name,b.id`,[dishId]);
  return rows.map(row=>({...row,isAvailable:Boolean(row.isAvailable),priceVnd:Number(row.priceVnd)}));
}
export async function saveDishBranches(connection,dishId,branches) {
  for(const branch of branches) await connection.execute(`INSERT INTO branch_dishes(branch_id,dish_id,is_available,price_vnd)
    VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE is_available=VALUES(is_available),price_vnd=VALUES(price_vnd)`,
    [branch.branchId,dishId,branch.isAvailable?1:0,branch.priceVnd]);
}
export async function updateDish(connection,id,dish) {
  if(dish.priceVnd!==undefined) {
    const [[current]]=await connection.execute('SELECT price_vnd FROM dishes WHERE id=? FOR UPDATE',[id]);
    if(current&&Number(current.price_vnd)!==Number(dish.priceVnd)) await connection.execute('UPDATE branch_dishes SET price_vnd=? WHERE dish_id=? AND price_vnd=?',[dish.priceVnd,id,current.price_vnd]);
  }
  await connection.execute('UPDATE dishes SET name=?,normalized_name=?,category=?,price_vnd=?,description=?,image_url=?,version=version+1 WHERE id=?',[
    dish.name,normalizeName(dish.name),dish.category,dish.priceVnd,dish.description,dish.imageUrl,id
  ]);
}
export async function deleteDish(connection,id) {
  await connection.execute("UPDATE dishes SET status='DELETED',version=version+1 WHERE id=?",[id]);
}
export default db;
