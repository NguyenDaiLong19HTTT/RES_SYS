import pool from '../config/db.js';

async function findActive(branchId) {
  const [rows] = await pool.execute(
    `SELECT d.id,d.name,d.category,d.image_url AS imageUrl,
       COALESCE(bd.price_vnd,d.price_vnd) AS unitPriceVnd,
       CASE WHEN d.category='Đồ uống' THEN '🥤' WHEN d.category='Khai vị' THEN '🥢' ELSE '🍲' END AS icon
     FROM dishes d LEFT JOIN branch_dishes bd ON bd.dish_id=d.id AND bd.branch_id=?
     WHERE d.status='ACTIVE' AND COALESCE(bd.is_available,1)=1 ORDER BY d.category,d.name`,
    [branchId],
  );
  return rows.map((item) => ({ ...item, unitPriceVnd: Number(item.unitPriceVnd) }));
}

export default {findActive};
