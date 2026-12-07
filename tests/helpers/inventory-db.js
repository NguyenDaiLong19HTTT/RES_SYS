/**
 * CSDL GIẢ cho test module kho (chạy không cần MySQL).
 *
 * Dữ liệu nằm trong bộ nhớ (object `state`). Hàm `query` nhìn vào câu SQL mà model gửi tới,
 * nhận ra đó là câu nào rồi đọc/ghi `state` tương ứng. Câu SQL nào chưa được hỗ trợ → test báo lỗi ngay,
 * để biết cần bổ sung khi model đổi SQL.
 *
 * Kiểm tra trên MySQL THẬT (trigger, CHECK, khóa dòng) nằm ở scripts/check-inventory-mysql.mjs.
 */
import assert from 'node:assert/strict';
import { hashPassword } from '../../src/model/auth.model.js';
import { toMilli, fromMilli } from '../../src/utils/inventory/quantity.js';

export const branchIds = [
  '11111111-1111-4111-8111-111111111111', // Quận 1
  '22222222-2222-4222-8222-222222222222', // Thủ Đức
  '33333333-3333-4333-8333-333333333333', // Bình Thạnh
];

const password = hashPassword('DemoPassword123!');
const NOW = '2026-10-26 12:00:00';

function makeAccount(id, role, branchId) {
  return { id, email: id + '@example.com', role, branch_id: branchId, status: 'ACTIVE', password_hash: password };
}

export function inventoryDatabase() {
  // Dữ liệu giống seed v4: mỗi chi nhánh một kho; tồn Thủ Đức đã gộp kho lạnh.
  const state = {
    accounts: [
      makeAccount('owner', 'CHU_CHUOI', null),
      makeAccount('manager1', 'QUAN_LY_CHI_NHANH', branchIds[0]),
      makeAccount('manager2', 'QUAN_LY_CHI_NHANH', branchIds[1]),
      makeAccount('manager3', 'QUAN_LY_CHI_NHANH', branchIds[2]),
      makeAccount('employee1', 'NHAN_VIEN_PHUC_VU', branchIds[0]),
    ],
    branches: [
      { id: branchIds[0], name: 'Quận 1', status: 'ACTIVE' },
      { id: branchIds[1], name: 'Thủ Đức', status: 'ACTIVE' },
      { id: branchIds[2], name: 'Bình Thạnh', status: 'ACTIVE' },
    ],
    ingredients: [
      { id: 1, code: 'NL-GAO', name: 'Gạo tám thơm', unit: 'kg', min_quantity: '20.00' },
      { id: 2, code: 'NL-BO', name: 'Thịt bò thăn', unit: 'kg', min_quantity: '5.00' },
      { id: 3, code: 'NL-RAU', name: 'Rau xà lách', unit: 'kg', min_quantity: '5.00' },
    ],
    warehouses: [
      { id: 1, branch_id: branchIds[0], name: 'Kho chính Quận 1', status: 'ACTIVE' },
      { id: 2, branch_id: branchIds[1], name: 'Kho chính Thủ Đức', status: 'ACTIVE' },
      { id: 4, branch_id: branchIds[2], name: 'Kho Bình Thạnh', status: 'ACTIVE' },
    ],
    // Tồn kho: khóa "mãKho:mãNguyênLiệu" → số lượng (chuỗi, như MySQL trả về).
    balances: new Map([
      ['1:1', '15.00'], ['1:2', '3.00'], ['1:3', '4.00'],
      ['2:1', '120.00'], ['2:2', '65.00'], ['2:3', '42.00'],
      ['4:1', '60.00'], ['4:2', '4.00'], ['4:3', '8.00'],
    ]),
    requests: [],
    items: [],
    exports: [],
    imports: [],
    movements: [],
    audit: [],
    auth: new Map(), // phiên đăng nhập chung: token → mã tài khoản
    sessions: new Map(), // phiên của module kho
    transactions: [],
  };

  // ---- Hàm tra cứu nhỏ ----
  const findWarehouse = (id) => state.warehouses.find((w) => w.id === Number(id));
  const findAccount = (id) => state.accounts.find((a) => a.id === id);
  const findBranch = (id) => state.branches.find((b) => b.id === id);
  const findRequest = (id) => state.requests.find((r) => r.id === Number(id));
  const findIngredient = (id) => state.ingredients.find((i) => i.id === Number(id));
  const balanceKey = (warehouseId, ingredientId) => `${warehouseId}:${ingredientId}`;

  function insertRow(table, row) {
    let maxId = 0;
    for (const existing of table) {
      maxId = Math.max(maxId, existing.id);
    }
    row.id = maxId + 1;
    table.push(row);
    return [{ insertId: row.id }];
  }

  function itemRows(requestIds) {
    return state.items
      .filter((item) => requestIds.includes(item.request_id))
      .map((item) => {
        const ingredient = findIngredient(item.ingredient_id);
        return {
          ...item,
          ingredient_name: ingredient.name,
          ingredient_code: ingredient.code,
          unit: ingredient.unit,
          min_quantity: ingredient.min_quantity,
        };
      });
  }

  function viewRequest(request) {
    return {
      ...request,
      requester_name: findBranch(request.requester_branch_id)?.name,
      supplier_name: findBranch(request.supplier_branch_id)?.name,
      supplier_warehouse_name: findWarehouse(request.supplier_warehouse_id)?.name,
      created_by_name: findAccount(request.created_by)?.email,
    };
  }

  function viewSlip(slip) {
    const request = findRequest(slip.request_id);
    return {
      ...slip,
      warehouse_name: findWarehouse(slip.warehouse_id)?.name,
      request_code: request.code,
      request_reason: request.reason,
      request_status: request.status,
      requester_branch_id: request.requester_branch_id,
      supplier_branch_id: request.supplier_branch_id,
      requester_name: findBranch(request.requester_branch_id)?.name,
      supplier_name: findBranch(request.supplier_branch_id)?.name,
      supplier_warehouse_name: findWarehouse(request.supplier_warehouse_id)?.name,
      confirmed_by_name: findAccount(slip.confirmed_by)?.email,
    };
  }

  // [TỐI ƯU 2026-12-07] Hai hàm lọc dùng CHUNG cho câu COUNT(*) và câu lấy dữ liệu có LIMIT/OFFSET,
  // giống model thật dùng chung một chuỗi WHERE cho cả hai câu.
  /** Lọc yêu cầu theo WHERE của TransferRequest.list. Trả về { rows, nextIndex } (nextIndex: vị trí tham số kế tiếp = LIMIT). */
  function filterRequests(sql, params) {
    let rows = state.requests;
    let index = 0;
    if (sql.includes('(tr.requester_branch_id = ? OR tr.supplier_branch_id = ?)')) {
      const branchId = params[index];
      index += 2;
      rows = rows.filter((r) => r.requester_branch_id === branchId || r.supplier_branch_id === branchId);
    } else if (sql.includes('WHERE tr.requester_branch_id = ?')) {
      const branchId = params[index++];
      rows = rows.filter((r) => r.requester_branch_id === branchId);
    } else if (sql.includes('WHERE tr.supplier_branch_id = ?')) {
      const branchId = params[index++];
      rows = rows.filter((r) => r.supplier_branch_id === branchId);
    }
    if (sql.includes('tr.status = ?')) {
      const status = params[index++];
      rows = rows.filter((r) => r.status === status);
    }
    return { rows, nextIndex: index };
  }

  /** Lọc phiếu theo WHERE của ExportSlip.list / ImportSlip.list. */
  function filterSlips(sql, params) {
    let rows = sql.includes('export_slips') ? state.exports : state.imports;
    let index = 0;
    if (sql.includes('s.branch_id = ?')) {
      const branchId = params[index++];
      rows = rows.filter((s) => s.branch_id === branchId);
    }
    if (sql.includes('s.status = ?')) {
      const status = params[index++];
      rows = rows.filter((s) => s.status === status);
    }
    return { rows, nextIndex: index };
  }

  async function query(rawSql, params = []) {
    const sql = rawSql.replace(/\s+/g, ' ').trim();

    // ---- Đăng nhập và phiên làm việc (module định danh, dùng chung) ----
    if (sql.startsWith('SELECT * FROM accounts WHERE email=')) {
      return [state.accounts.filter((a) => a.email === params[0] && a.status === 'ACTIVE')];
    }
    if (sql.startsWith('DELETE FROM sessions WHERE expires_at')) return [[]];
    if (sql.startsWith('INSERT INTO sessions')) {
      state.auth.set(params[0], params[1]);
      return [[]];
    }
    if (sql.includes('FROM sessions s JOIN accounts')) {
      const account = findAccount(state.auth.get(params[0]));
      if (!account || account.status !== 'ACTIVE') return [[]];
      return [[{
        accountId: account.id,
        employeeId: null,
        branchId: account.branch_id,
        role: account.role,
        status: account.status,
        email: account.email,
        fullName: account.email,
        branchName: findBranch(account.branch_id)?.name,
      }]];
    }
    if (sql.startsWith('DELETE FROM sessions WHERE token_hash')) {
      state.auth.delete(params[0]);
      return [[]];
    }
    if (sql.startsWith('SELECT session_data')) {
      return [state.sessions.has(params[0]) ? [{ session_data: state.sessions.get(params[0]) }] : []];
    }
    if (sql.startsWith('INSERT INTO inventory_web_sessions')) {
      state.sessions.set(params[0], params[1]);
      return [[]];
    }
    if (sql.startsWith('DELETE FROM inventory_web_sessions')) {
      state.sessions.delete(params[0]);
      return [[]];
    }
    if (sql.startsWith('UPDATE inventory_web_sessions')) return [[]];

    // ---- Chi nhánh, nguyên liệu, kho ----
    if (sql.startsWith("SELECT * FROM branches WHERE status = 'ACTIVE' AND id <> ?")) {
      return [state.branches.filter((b) => b.status === 'ACTIVE' && b.id !== params[0])];
    }
    if (sql.startsWith("SELECT * FROM branches WHERE status = 'ACTIVE'")) {
      return [state.branches.filter((b) => b.status === 'ACTIVE')];
    }
    if (sql.startsWith('SELECT * FROM ingredients WHERE id IN (?)')) {
      return [state.ingredients.filter((i) => params[0].includes(i.id))];
    }
    if (sql.startsWith('SELECT * FROM ingredients')) {
      return [state.ingredients];
    }
    if (sql.startsWith('SELECT w.* FROM warehouses w JOIN branches b')) {
      // Warehouse.findMainByBranch: chỉ khi chi nhánh đang hoạt động.
      const branch = findBranch(params[0]);
      if (!branch || branch.status !== 'ACTIVE') return [[]];
      return [state.warehouses.filter((w) => w.branch_id === params[0])];
    }
    if (sql.startsWith('SELECT * FROM warehouses WHERE branch_id = ?')) {
      return [state.warehouses.filter((w) => w.branch_id === params[0])];
    }

    // ---- Tồn kho ----
    if (sql.startsWith('SELECT ingredient_id, quantity FROM stock_balances')) {
      const [warehouseId, ingredientIds] = params;
      const rows = [];
      for (const id of ingredientIds) {
        const key = balanceKey(warehouseId, id);
        if (state.balances.has(key)) rows.push({ ingredient_id: id, quantity: state.balances.get(key) });
      }
      return [rows];
    }
    if (sql.startsWith('SELECT ti.ingredient_id, ti.quantity FROM transfer_items ti JOIN transfer_requests tr')) {
      // Lượng đã hứa cấp: yêu cầu "Đã duyệt" chọn kho này.
      const [warehouseId, ingredientIds] = params;
      const rows = state.items
        .filter((item) => {
          const request = findRequest(item.request_id);
          return request && request.status === 'APPROVED' && request.supplier_warehouse_id === Number(warehouseId) && ingredientIds.includes(item.ingredient_id);
        })
        .map((item) => ({ ingredient_id: item.ingredient_id, quantity: item.quantity }));
      return [rows];
    }
    if (sql.startsWith('SELECT w.id AS warehouse_id')) {
      // StockBalance.findByBranch: kho của chi nhánh × mọi nguyên liệu.
      const rows = [];
      for (const warehouse of state.warehouses.filter((w) => w.branch_id === params[0])) {
        for (const ingredient of state.ingredients) {
          rows.push({
            ...ingredient,
            ingredient_id: ingredient.id,
            warehouse_id: warehouse.id,
            warehouse_name: warehouse.name,
            quantity: state.balances.get(balanceKey(warehouse.id, ingredient.id)) || '0',
            updated_at: NOW,
          });
        }
      }
      return [rows];
    }
    if (sql.startsWith('SELECT COUNT(*) AS total FROM stock_movements m')) {
      // [TỐI ƯU 2026-12-07] Đếm sổ biến động của chi nhánh (StockBalance.movements, câu 1).
      const total = state.movements.filter((m) => findWarehouse(m.warehouse_id).branch_id === params[0]).length;
      return [[{ total }]];
    }
    if (sql.startsWith('SELECT m.*')) {
      // [TỐI ƯU 2026-12-07] Sổ biến động có phân trang: mới nhất trước, cắt theo LIMIT ? OFFSET ?.
      const [branchId, limit, offset] = params;
      const rows = state.movements
        .filter((m) => findWarehouse(m.warehouse_id).branch_id === branchId)
        .sort((a, b) => b.id - a.id)
        .slice(offset, offset + limit)
        .map((m) => ({ ...m, warehouse_name: findWarehouse(m.warehouse_id).name, ingredient_name: findIngredient(m.ingredient_id).name, unit: 'kg' }));
      return [rows];
    }
    if (sql.startsWith('UPDATE stock_balances SET quantity')) {
      const key = balanceKey(params[1], params[2]);
      state.balances.set(key, fromMilli(toMilli(state.balances.get(key)) + toMilli(params[0])));
      return [[]];
    }
    if (sql.startsWith('INSERT INTO stock_balances')) {
      const key = balanceKey(params[0], params[1]);
      state.balances.set(key, fromMilli(toMilli(state.balances.get(key) || '0') + toMilli(params[2])));
      return [[]];
    }
    if (sql.startsWith('SELECT quantity FROM stock_balances')) {
      return [[{ quantity: state.balances.get(balanceKey(params[0], params[1])) }]];
    }
    if (sql.startsWith('INSERT INTO stock_movements')) {
      return insertRow(state.movements, {
        warehouse_id: params[0], ingredient_id: params[1], quantity_delta: params[2], balance_after: params[3],
        source_type: params[4], source_id: params[5], created_by: params[6], created_at: NOW,
      });
    }

    // ---- Yêu cầu điều phối ----
    if (sql.startsWith('SELECT COUNT(*) AS total FROM transfer_requests tr')) {
      // [TỐI ƯU 2026-12-07] Câu 1 của danh sách có phân trang.
      const { rows } = filterRequests(sql, params);
      return [[{ total: rows.length }]];
    }
    if (sql.startsWith('SELECT tr.*')) {
      if (sql.includes('WHERE tr.id = ?')) {
        return [state.requests.filter((r) => r.id === Number(params[0])).map(viewRequest)];
      }
      // [TỐI ƯU 2026-12-07] Danh sách có phân trang: lọc → mới nhất trước (id giảm dần) → cắt theo LIMIT ? OFFSET ?.
      const { rows, nextIndex } = filterRequests(sql, params);
      const [limit, offset] = [params[nextIndex], params[nextIndex + 1]];
      const sorted = [...rows].sort((a, b) => b.id - a.id);
      return [sorted.slice(offset, offset + limit).map(viewRequest)];
    }
    if (sql.startsWith('SELECT ti.*')) return [itemRows(params[0])];
    if (sql.startsWith('SELECT a.*')) {
      const rows = state.audit
        .filter((a) => a.request_id === Number(params[0]))
        .map((a) => ({ ...a, actor_name: findAccount(a.actor_id)?.email, actor_branch_name: findBranch(a.actor_branch_id)?.name }));
      return [rows];
    }
    if (sql.startsWith('SELECT * FROM transfer_requests')) {
      const request = findRequest(params[0]);
      return [request ? [{ ...request }] : []];
    }
    if (sql.startsWith('INSERT INTO transfer_requests')) {
      return insertRow(state.requests, {
        code: params[0], requester_branch_id: params[1], reason: params[2], created_by: params[3],
        supplier_branch_id: null, supplier_warehouse_id: null, rejection_reason: null,
        status: 'PENDING_APPROVAL', version: 1, created_at: NOW,
      });
    }
    if (sql.startsWith('INSERT INTO transfer_items')) {
      return insertRow(state.items, { request_id: params[0], ingredient_id: params[1], quantity: params[2], note: params[3] });
    }
    if (sql.startsWith('UPDATE transfer_requests SET reason')) {
      const request = findRequest(params[1]);
      request.reason = params[0];
      request.version++;
      return [[]];
    }
    if (sql.startsWith('DELETE FROM transfer_items')) {
      state.items = state.items.filter((i) => i.request_id !== params[0]);
      return [[]];
    }
    if (sql.startsWith('DELETE FROM transfer_requests')) {
      // ON DELETE CASCADE: xóa yêu cầu thì xóa luôn các dòng nguyên liệu.
      state.requests = state.requests.filter((r) => r.id !== params[0]);
      state.items = state.items.filter((i) => i.request_id !== params[0]);
      return [[]];
    }
    if (sql.startsWith("UPDATE transfer_requests SET status = 'APPROVED'")) {
      const request = findRequest(params[3]);
      Object.assign(request, { status: 'APPROVED', supplier_branch_id: params[0], supplier_warehouse_id: params[1], approved_by: params[2], version: request.version + 1 });
      return [[]];
    }
    if (sql.startsWith("UPDATE transfer_requests SET status = 'REJECTED'")) {
      const request = findRequest(params[2]);
      Object.assign(request, { status: 'REJECTED', rejection_reason: params[0], rejected_by: params[1], version: request.version + 1 });
      return [[]];
    }
    if (sql.startsWith("UPDATE transfer_requests SET status = 'EXPORTED'") || sql.startsWith("UPDATE transfer_requests SET status = 'IMPORTED'")) {
      const request = findRequest(params[0]);
      request.status = sql.includes("'EXPORTED'") ? 'EXPORTED' : 'IMPORTED';
      request.version++;
      return [[]];
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      return insertRow(state.audit, {
        request_id: params[0], request_code: params[1], action: params[2], actor_id: params[3], actor_role: params[4],
        actor_branch_id: params[5], from_status: params[6], to_status: params[7], details: params[8], created_at: NOW,
      });
    }

    // ---- Phiếu xuất / phiếu nhập ----
    if (sql.startsWith('SELECT * FROM export_slips')) {
      return [state.exports.filter((s) => s.id === Number(params[0])).map((s) => ({ ...s }))];
    }
    if (sql.startsWith('SELECT * FROM import_slips')) {
      return [state.imports.filter((s) => s.id === Number(params[0])).map((s) => ({ ...s }))];
    }
    if (sql.startsWith('SELECT COUNT(*) AS total FROM export_slips s') || sql.startsWith('SELECT COUNT(*) AS total FROM import_slips s')) {
      // [TỐI ƯU 2026-12-07] Câu 1 của danh sách phiếu có phân trang.
      const { rows } = filterSlips(sql, params);
      return [[{ total: rows.length }]];
    }
    if (sql.startsWith('SELECT s.*')) {
      const allRows = sql.includes('FROM export_slips') ? state.exports : state.imports;
      if (sql.includes('WHERE s.request_id = ?')) {
        return [allRows.filter((s) => s.request_id === Number(params[0])).map(viewSlip)];
      }
      if (sql.includes('WHERE s.id = ?')) {
        return [allRows.filter((s) => s.id === Number(params[0])).map(viewSlip)];
      }
      // [TỐI ƯU 2026-12-07] Danh sách có phân trang: phiếu đang chờ lên đầu, rồi mới nhất trước; cắt theo LIMIT ? OFFSET ?.
      const { rows, nextIndex } = filterSlips(sql, params);
      const [limit, offset] = [params[nextIndex], params[nextIndex + 1]];
      const sorted = [...rows].sort((a, b) => {
        const pendingFirst = Number(b.status === 'PENDING') - Number(a.status === 'PENDING');
        return pendingFirst !== 0 ? pendingFirst : b.id - a.id;
      });
      return [sorted.slice(offset, offset + limit).map(viewSlip)];
    }
    if (sql.startsWith('INSERT INTO export_slips')) {
      return insertRow(state.exports, { code: params[0], request_id: params[1], branch_id: params[2], warehouse_id: params[3], status: 'PENDING' });
    }
    if (sql.startsWith('INSERT INTO import_slips')) {
      return insertRow(state.imports, { code: params[0], request_id: params[1], branch_id: params[2], warehouse_id: params[3], status: 'PENDING' });
    }
    if (sql.startsWith('UPDATE export_slips')) {
      Object.assign(state.exports.find((s) => s.id === params[1]), { status: 'CONFIRMED', confirmed_by: params[0], confirmed_at: NOW });
      return [[]];
    }
    if (sql.startsWith('UPDATE import_slips')) {
      Object.assign(state.imports.find((s) => s.id === params[1]), { status: 'CONFIRMED', confirmed_by: params[0], confirmed_at: NOW });
      return [[]];
    }

    assert.fail('Câu SQL chưa được CSDL giả hỗ trợ: ' + sql);
  }

  /**
   * Kết nối giả có transaction: các transaction chạy LẦN LƯỢT (giống khóa của MySQL);
   * rollback trả dữ liệu về như lúc bắt đầu transaction.
   */
  let previousTransaction = Promise.resolve();
  async function getConnection() {
    let snapshot;
    let finish;
    return {
      query,
      execute: query,
      async beginTransaction() {
        const waitFor = previousTransaction;
        previousTransaction = new Promise((resolve) => {
          finish = resolve;
        });
        await waitFor;
        snapshot = structuredClone({
          requests: state.requests, items: state.items, exports: state.exports, imports: state.imports,
          audit: state.audit, movements: state.movements, balances: state.balances,
        });
        state.transactions.push('begin');
      },
      async commit() {
        state.transactions.push('commit');
      },
      async rollback() {
        Object.assign(state, snapshot);
        state.transactions.push('rollback');
      },
      release() {
        if (finish) finish();
      },
    };
  }

  return { state, query, execute: query, getConnection };
}
