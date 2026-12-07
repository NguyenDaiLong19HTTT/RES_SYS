/**
 * KIỂM TRA MODULE KHO TRÊN MYSQL THẬT (UC20–UC25, thiết kế v4).
 * Kiểm tra những thứ CSDL giả trong tests/ không làm được: trigger, CHECK, UNIQUE, khóa ngoại.
 *
 * Toàn bộ chạy trong MỘT transaction lớn; mỗi transaction của model trở thành một SAVEPOINT.
 * Cuối cùng ROLLBACK hết → không để lại dữ liệu thử nào.
 *
 * Chạy (cần MySQL đang chạy, đã migrate tới 012):  npm run test:inventory:mysql
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const importModule = (path) => import(pathToFileURL(resolve(path)).href);
const { default: db } = await importModule('src/config/db.js');
const { TransferRequest, ExportSlip, ImportSlip } = await importModule('src/model/inventory.model.js');
const { hashPassword } = await importModule('src/model/auth.model.js');

const originalDb = { execute: db.execute, query: db.query, getConnection: db.getConnection };
const connection = await db.getConnection();
const tag = randomUUID().slice(0, 8);

const branchA = randomUUID(); // chi nhánh yêu cầu
const branchB = randomUUID(); // chi nhánh đủ hàng
const branchC = randomUUID(); // chi nhánh thiếu hàng
const owner = { id: randomUUID(), role: 'CHU_CHUOI', branchId: null };
const managerA = { id: randomUUID(), role: 'QUAN_LY_CHI_NHANH', branchId: branchA };
const managerB = { id: randomUUID(), role: 'QUAN_LY_CHI_NHANH', branchId: branchB };
const managerC = { id: randomUUID(), role: 'QUAN_LY_CHI_NHANH', branchId: branchC };

const hasStatus = (code) => (error) => error.status === code;
const isDbGuard = (message) => (error) => error.sqlState === '45000' && error.sqlMessage === message;

try {
  await connection.beginTransaction();

  // ---- Dữ liệu thử ----
  for (const [id, name] of [[branchA, 'Kiểm thử kho A'], [branchB, 'Kiểm thử kho B'], [branchC, 'Kiểm thử kho C']]) {
    await connection.execute('INSERT INTO branches(id, name) VALUES(?, ?)', [id, `${name}, tự rollback`]);
  }
  for (const user of [owner, managerA, managerB, managerC]) {
    await connection.execute(
      'INSERT INTO accounts(id, branch_id, email, password_hash, role) VALUES(?, ?, ?, ?, ?)',
      [user.id, user.branchId, `test-inventory-${user.id}@example.invalid`, hashPassword(randomUUID()), user.role],
    );
  }
  const insertId = async (sql, params) => (await connection.execute(sql, params))[0].insertId;
  // Nguyên liệu thử có mức tối thiểu 0 (mặc định) để các con số dễ theo dõi.
  const beef = await insertId('INSERT INTO ingredients(code, name, unit) VALUES(?, ?, ?)', [`T-BO-${tag}`, 'Thịt bò kiểm thử', 'kg']);
  const veg = await insertId('INSERT INTO ingredients(code, name, unit) VALUES(?, ?, ?)', [`T-RAU-${tag}`, 'Rau kiểm thử', 'kg']);
  const addWarehouse = (branchId, code) =>
    insertId('INSERT INTO warehouses(branch_id, code, name) VALUES(?, ?, ?)', [branchId, `${code}-${tag}`, `Kho ${code} kiểm thử`]);
  const whA = await addWarehouse(branchA, 'A');
  const whB = await addWarehouse(branchB, 'B');
  const whC = await addWarehouse(branchC, 'C');
  for (const [warehouseId, ingredientId, quantity] of [[whB, beef, '10'], [whB, veg, '5'], [whC, beef, '1']]) {
    await connection.execute('INSERT INTO stock_balances(warehouse_id, ingredient_id, quantity) VALUES(?, ?, ?)', [warehouseId, ingredientId, quantity]);
  }

  // Cho model dùng chính kết nối này; transaction của model → SAVEPOINT.
  const proxy = {
    execute: connection.execute.bind(connection),
    query: connection.query.bind(connection),
    beginTransaction: () => connection.query('SAVEPOINT inventory_operation'),
    commit: () => connection.query('RELEASE SAVEPOINT inventory_operation'),
    rollback: () => connection.query('ROLLBACK TO SAVEPOINT inventory_operation'),
    release: () => {},
  };
  db.execute = proxy.execute;
  db.query = proxy.query;
  db.getConnection = async () => proxy;

  const one = async (sql, params) => (await connection.query(sql, params))[0][0];
  const qty = async (warehouseId, ingredientId) =>
    Number((await one('SELECT quantity FROM stock_balances WHERE warehouse_id = ? AND ingredient_id = ?', [warehouseId, ingredientId]))?.quantity ?? 0);
  const findRequest = (id) => one('SELECT * FROM transfer_requests WHERE id = ?', [id]);
  const reason = 'Bổ sung nguyên liệu cho ca tối';
  const items = [{ ingredientId: beef, quantity: '5' }, { ingredientId: veg, quantity: '2' }];

  // ---- UC20: kiểm tra dữ liệu, quyền, tạo ----
  await assert.rejects(
    TransferRequest.create(managerA, { reason: 'abc', items: [] }),
    (error) => error.status === 400 && error.details.errors.reason && error.details.errors.items === 'Chưa có nguyên liệu nào trong danh sách',
  );
  await assert.rejects(
    TransferRequest.create(managerA, { reason, items: [{ ingredientId: beef, quantity: '1' }, { ingredientId: beef, quantity: '2' }] }),
    (error) => error.details.errors.rows[1] === 'Nguyên liệu đã có trong danh sách, hãy sửa số lượng ở dòng đó',
  );
  for (const quantity of ['0', '-1', '1.234', 'abc']) {
    await assert.rejects(
      TransferRequest.create(managerA, { reason, items: [{ ingredientId: beef, quantity }] }),
      (error) => error.details.errors.rows[0] === 'Số lượng nguyên liệu không hợp lệ',
    );
  }
  await assert.rejects(TransferRequest.create(owner, { reason, items }), hasStatus(403));

  const created = await TransferRequest.create(managerA, { reason, items });
  let row = await findRequest(created.id);
  assert.equal(row.status, 'PENDING_APPROVAL');
  assert.equal(row.requester_branch_id, branchA);
  assert.equal(row.version, 1);

  // UC20 12.8: chi nhánh ngừng hoạt động không tạo được yêu cầu.
  await connection.execute("UPDATE branches SET status = 'INACTIVE' WHERE id = ?", [branchC]);
  await assert.rejects(TransferRequest.create(managerC, { reason, items }), hasStatus(409));
  await connection.execute("UPDATE branches SET status = 'ACTIVE' WHERE id = ?", [branchC]);

  // ---- UC22: cập nhật giữ trạng thái, tăng version, chặn bản cũ và chi nhánh khác ----
  await assert.rejects(TransferRequest.update(managerB, created.id, 1, { reason, items }), hasStatus(403));
  await TransferRequest.update(managerA, created.id, 1, {
    reason: `${reason} (sửa)`,
    items: [{ ingredientId: beef, quantity: '6' }, { ingredientId: veg, quantity: '2' }],
  });
  row = await findRequest(created.id);
  assert.equal(row.status, 'PENDING_APPROVAL');
  assert.equal(row.version, 2);
  await assert.rejects(TransferRequest.update(managerA, created.id, 1, { reason, items }), hasStatus(409));
  await assert.rejects(
    TransferRequest.update(managerA, created.id, 2, { reason, items: [] }),
    (error) => error.details.errors.items.startsWith('Yêu cầu phải có ít nhất một nguyên liệu'),
  );

  // ---- UC21: xóa khi chờ duyệt; nhật ký vẫn còn ----
  const removable = await TransferRequest.create(managerA, { reason, items: [{ ingredientId: veg, quantity: '1' }] });
  await assert.rejects(TransferRequest.remove(managerB, removable.id, 1), hasStatus(403));
  await TransferRequest.remove(managerA, removable.id, 1);
  assert.equal(await findRequest(removable.id), undefined);
  assert.equal(Number((await one('SELECT COUNT(*) AS n FROM transfer_items WHERE request_id = ?', [removable.id])).n), 0);
  assert.equal((await one('SELECT action FROM audit_logs WHERE request_id = ? ORDER BY id DESC LIMIT 1', [removable.id])).action, 'DELETED');

  // ---- UC25: chọn CHI NHÁNH, chỉ chủ chuỗi, kiểm tra lại lúc duyệt ----
  const detail = { ...row, items: (await TransferRequest.itemsFor([created.id])).get(created.id) };
  const suppliers = await TransferRequest.eligibleSuppliers(detail);
  const supplierOf = (id) => suppliers.find((branch) => branch.id === id);
  assert.equal(supplierOf(branchA), undefined, 'Không gợi ý chính chi nhánh yêu cầu');
  assert.equal(supplierOf(branchB).eligible, true);
  assert.equal(supplierOf(branchC).eligible, false);

  await assert.rejects(TransferRequest.approve(managerA, created.id, 2, branchB), hasStatus(403));
  await assert.rejects(TransferRequest.approve(owner, created.id, 2, ''), (error) => error.status === 400 && error.field === 'supplierBranchId');
  await assert.rejects(TransferRequest.approve(owner, created.id, 2, branchA), (error) => error.status === 400 && error.field === 'supplierBranchId');
  await assert.rejects(TransferRequest.approve(owner, created.id, 2, branchC), (error) => error.status === 409 && error.details.shortages.length === 2);
  await assert.rejects(TransferRequest.approve(owner, created.id, 1, branchB), hasStatus(409)); // version cũ

  const approved = await TransferRequest.approve(owner, created.id, 2, branchB);
  row = await findRequest(created.id);
  assert.equal(row.status, 'APPROVED');
  assert.equal(row.supplier_branch_id, branchB);
  assert.equal(row.supplier_warehouse_id, whB);
  const exportSlip = await one('SELECT * FROM export_slips WHERE request_id = ?', [created.id]);
  assert.equal(exportSlip.code, approved.exportSlipCode);
  assert.equal(exportSlip.status, 'PENDING');
  assert.equal(exportSlip.branch_id, branchB);
  assert.equal(await qty(whB, beef), 10, 'Duyệt chưa trừ kho');

  // Tồn khả dụng: kho B có 10 kg bò, đã hứa 6 → khả dụng 4.
  const overRequest = await TransferRequest.create(managerC, { reason, items: [{ ingredientId: beef, quantity: '5' }] });
  const overDetail = { ...(await findRequest(overRequest.id)), items: (await TransferRequest.itemsFor([overRequest.id])).get(overRequest.id) };
  const lineB = (await TransferRequest.eligibleSuppliers(overDetail)).find((branch) => branch.id === branchB).lines[0];
  assert.deepEqual([lineB.onHand, lineB.reserved, lineB.available, lineB.ok], ['10', '6', '4', false]);
  await assert.rejects(
    TransferRequest.approve(owner, overRequest.id, 1, branchB),
    (error) => error.status === 409 && error.details.shortages[0].available === '4',
  );
  assert.equal((await findRequest(overRequest.id)).status, 'PENDING_APPROVAL', 'Duyệt bị chặn thì vẫn chờ duyệt');

  // Đã duyệt thì không sửa / xóa / từ chối được.
  await assert.rejects(TransferRequest.update(managerA, created.id, 3, { reason, items }), hasStatus(409));
  await assert.rejects(TransferRequest.remove(managerA, created.id, 3), hasStatus(409));
  await assert.rejects(TransferRequest.reject(owner, created.id, 3, 'Không cần nữa'), hasStatus(409));

  // UC25 7.1: từ chối cần lý do.
  const rejectable = await TransferRequest.create(managerC, { reason, items: [{ ingredientId: veg, quantity: '1' }] });
  await assert.rejects(TransferRequest.reject(owner, rejectable.id, 1, '  '), (error) => error.status === 400 && error.field === 'rejectionReason');
  await TransferRequest.reject(owner, rejectable.id, 1, 'Chi nhánh đã tự mua');
  const rejected = await findRequest(rejectable.id);
  assert.equal(rejected.status, 'REJECTED');
  assert.equal(rejected.rejection_reason, 'Chi nhánh đã tự mua');

  // ---- UC23: chỉ chi nhánh cấp xác nhận; trừ kho một lần; tạo phiếu nhập GẮN SẴN kho nhận ----
  await assert.rejects(ExportSlip.confirm(managerA, exportSlip.id), hasStatus(403));
  const exported = await ExportSlip.confirm(managerB, exportSlip.id);
  assert.equal(await qty(whB, beef), 4);
  assert.equal(await qty(whB, veg), 3);
  assert.equal((await findRequest(created.id)).status, 'EXPORTED');
  assert.equal((await one('SELECT status FROM export_slips WHERE id = ?', [exportSlip.id])).status, 'CONFIRMED');
  await assert.rejects(ExportSlip.confirm(managerB, exportSlip.id), hasStatus(409));
  assert.equal(await qty(whB, beef), 4, 'Xác nhận lần hai không trừ thêm');

  const importSlip = await one('SELECT * FROM import_slips WHERE request_id = ?', [created.id]);
  assert.equal(importSlip.code, exported.importCode);
  assert.equal(importSlip.branch_id, branchA);
  assert.equal(importSlip.warehouse_id, whA, 'Phiếu nhập gắn sẵn kho chính của chi nhánh yêu cầu');
  assert.equal(importSlip.status, 'PENDING');

  // UC23 9.1: tồn giảm sau khi duyệt → không trừ phần nào.
  const shortRequest = await TransferRequest.create(managerA, { reason, items: [{ ingredientId: beef, quantity: '3' }, { ingredientId: veg, quantity: '1' }] });
  await TransferRequest.approve(owner, shortRequest.id, 1, branchB);
  const shortSlip = await one('SELECT * FROM export_slips WHERE request_id = ?', [shortRequest.id]);
  await connection.execute('UPDATE stock_balances SET quantity = 2 WHERE warehouse_id = ? AND ingredient_id = ?', [whB, beef]);
  await assert.rejects(ExportSlip.confirm(managerB, shortSlip.id), (error) => error.status === 409 && error.details.shortages.length === 1);
  assert.equal(await qty(whB, beef), 2);
  assert.equal(await qty(whB, veg), 3);
  assert.equal((await one('SELECT status FROM export_slips WHERE id = ?', [shortSlip.id])).status, 'PENDING');

  // ---- UC24: chỉ chi nhánh yêu cầu xác nhận; cộng kho một lần ----
  await assert.rejects(ImportSlip.confirm(managerB, importSlip.id), hasStatus(403));

  // UC24 9.2: chi nhánh yêu cầu ngừng hoạt động → không nhập.
  await connection.execute("UPDATE branches SET status = 'INACTIVE' WHERE id = ?", [branchA]);
  await assert.rejects(ImportSlip.confirm(managerA, importSlip.id), hasStatus(409));
  await connection.execute("UPDATE branches SET status = 'ACTIVE' WHERE id = ?", [branchA]);

  await ImportSlip.confirm(managerA, importSlip.id);
  assert.equal(await qty(whA, beef), 6);
  assert.equal(await qty(whA, veg), 2);
  assert.equal((await findRequest(created.id)).status, 'IMPORTED');
  await assert.rejects(ImportSlip.confirm(managerA, importSlip.id), hasStatus(409));
  assert.equal(await qty(whA, beef), 6, 'Xác nhận lần hai không cộng thêm');

  // ---- Sổ biến động và nhật ký ----
  const movements = (
    await connection.query(
      'SELECT source_type, quantity_delta, balance_after FROM stock_movements WHERE source_id IN (?, ?) AND ingredient_id = ? ORDER BY id',
      [exportSlip.id, importSlip.id, beef],
    )
  )[0];
  assert.deepEqual(
    movements.map((m) => [m.source_type, Number(m.quantity_delta), Number(m.balance_after)]),
    [['EXPORT_SLIP', -6, 4], ['IMPORT_SLIP', 6, 6]],
  );
  const actions = (await connection.query('SELECT action FROM audit_logs WHERE request_id = ? ORDER BY id', [created.id]))[0].map((a) => a.action);
  assert.deepEqual(actions, ['CREATED', 'UPDATED', 'APPROVED', 'EXPORT_CONFIRMED', 'IMPORT_CONFIRMED']);

  // ---- Phạm vi xem theo chi nhánh ----
  // [TỐI ƯU 2026-12-07] list() trả về { rows, pagination } → lấy .rows.
  const listA = (await TransferRequest.list(managerA, {})).rows;
  assert.ok(listA.some((r) => r.id === created.id));
  assert.ok(!listA.some((r) => r.id === rejectable.id));
  assert.ok((await TransferRequest.list(managerB, {})).rows.some((r) => r.id === created.id), 'Chi nhánh cấp thấy yêu cầu');
  assert.equal(await TransferRequest.findForUser(managerC, created.id).catch((error) => error.status), 403);

  // ---- Lớp bảo vệ ở CSDL (ràng buộc, trigger) ----
  const expectDbBlocks = async (sql, params, check) => {
    await connection.query('SAVEPOINT inventory_guard');
    try {
      await assert.rejects(connection.execute(sql, params), check);
    } finally {
      await connection.query('ROLLBACK TO SAVEPOINT inventory_guard');
    }
  };
  await expectDbBlocks('UPDATE stock_balances SET quantity = -1 WHERE warehouse_id = ? AND ingredient_id = ?', [whB, beef], (e) => e.code === 'ER_CHECK_CONSTRAINT_VIOLATED');
  await expectDbBlocks("UPDATE transfer_requests SET status = 'PENDING_APPROVAL', version = version + 1 WHERE id = ?", [created.id], isDbGuard('INVALID_STATUS_TRANSITION'));
  await expectDbBlocks('DELETE FROM transfer_requests WHERE id = ?', [created.id], isDbGuard('REQUEST_LOCKED'));
  await expectDbBlocks('UPDATE transfer_items SET quantity = 1 WHERE request_id = ?', [created.id], isDbGuard('REQUEST_LOCKED'));
  await expectDbBlocks("UPDATE export_slips SET status = 'PENDING' WHERE id = ?", [exportSlip.id], isDbGuard('SLIP_ALREADY_CONFIRMED'));
  await expectDbBlocks('UPDATE import_slips SET confirmed_by = NULL WHERE id = ?', [importSlip.id], isDbGuard('SLIP_ALREADY_CONFIRMED'));
  await expectDbBlocks('DELETE FROM stock_movements WHERE source_id = ? AND source_type = ?', [exportSlip.id, 'EXPORT_SLIP'], isDbGuard('APPEND_ONLY'));
  await expectDbBlocks('UPDATE audit_logs SET action = ? WHERE request_id = ?', ['X', created.id], isDbGuard('APPEND_ONLY'));
  await expectDbBlocks(
    'INSERT INTO stock_movements(warehouse_id, ingredient_id, quantity_delta, balance_after, source_type, source_id) VALUES(?, ?, ?, ?, ?, ?)',
    [whA, beef, 1, 7, 'IMPORT_SLIP', importSlip.id],
    (e) => e.code === 'ER_DUP_ENTRY',
  );
  // v4: mỗi chi nhánh một kho (UNIQUE warehouses.branch_id).
  await expectDbBlocks('INSERT INTO warehouses(branch_id, code, name) VALUES(?, ?, ?)', [branchA, `A2-${tag}`, 'Kho thứ hai'], (e) => e.code === 'ER_DUP_ENTRY');

  console.log('Kiểm tra MySQL thật cho module kho: ĐẠT (UC20–UC25, v4: chọn chi nhánh, phiếu nhập gắn kho, chi nhánh ngừng hoạt động, ràng buộc CSDL).');
} finally {
  Object.assign(db, originalDb);
  await connection.rollback();
  connection.release();
  const [[count]] = await db.execute('SELECT COUNT(*) AS total FROM branches WHERE id IN (?, ?, ?)', [branchA, branchB, branchC]);
  assert.equal(Number(count.total), 0, 'Không được để lại dữ liệu thử');
  await db.end();
}
