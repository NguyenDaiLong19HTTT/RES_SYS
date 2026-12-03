import pool from '../config/db.js';

async function findByBranch(branchId) {
  const [rows] = await pool.execute(
    `SELECT t.id, t.name, t.capacity, t.status,
            MAX(o.updated_at) AS last_order_updated_at,
            MAX(CASE WHEN o.payment_status = 'UNPAID' AND o.status = 'SUBMITTED' THEN 1 ELSE 0 END) AS occupied
     FROM dining_tables t
     LEFT JOIN orders o ON o.table_id = t.id
     WHERE t.branch_id = ? AND t.status = 'ACTIVE'
     GROUP BY t.id, t.name, t.capacity, t.status
     ORDER BY t.name`,
    [branchId],
  );
  return rows;
}

async function findActiveById(id, branchId, connection = pool, lock = false) {
  const [rows] = await connection.execute(
    `SELECT id, branch_id AS branchId, name, capacity, status
     FROM dining_tables WHERE id = ? AND branch_id = ? AND status = 'ACTIVE'${lock ? ' FOR UPDATE' : ''}`,
    [id, branchId],
  );
  return rows[0] || null;
}

export default {findByBranch,findActiveById};
