import pool from '../config/db.js';

async function findActive() {
  const [rows] = await pool.execute(
    `SELECT id, name, category, image_url AS imageUrl, price_vnd AS unitPriceVnd, CASE WHEN category='Đồ uống' THEN '🥤' WHEN category='Khai vị' THEN '🥢' ELSE '🍲' END AS icon
     FROM dishes WHERE status = 'ACTIVE' ORDER BY category, name`,
  );
  return rows.map((item) => ({ ...item, unitPriceVnd: Number(item.unitPriceVnd) }));
}

export default {findActive};
