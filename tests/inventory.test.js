/**
 * TEST MODULE KHO (UC20–UC25) — chạy qua HTTP như người dùng thật, trên CSDL giả (tests/helpers/inventory-db.js).
 * Chạy:  node --test --test-concurrency=1 tests/inventory.test.js
 *
 * Dữ liệu ban đầu (giống seed v4), đơn vị kg:
 *   Quận 1     : gạo 15, bò 3,  rau 4
 *   Thủ Đức    : gạo 120, bò 65, rau 42
 *   Bình Thạnh : gạo 60, bò 4,  rau 8
 *   Mức tối thiểu: gạo 20, bò 5, rau 5
 */
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import db from '../src/config/db.js';
import app from '../src/app.js';
import { inventoryDatabase, branchIds } from './helpers/inventory-db.js';
import { parseQuantity, fromMilli, toMilli, display } from '../src/utils/inventory/quantity.js';
import { splitSql } from '../database/sql.js';
import { seedInventory } from '../database/seeds/inventory.js';
// [TỐI ƯU 2026-12-07] hàm phân trang và hàm tự thử lại khi trùng mã.
import { paginate, pageUrl } from '../src/utils/inventory/pagination.js';
import { insertWithUniqueCode } from '../src/utils/inventory/codes.js';

const [QUAN_1, THU_DUC, BINH_THANH] = branchIds;
const BEEF = 2;
const VEGETABLE = 3;
const RICE = 1;

let server;
let baseUrl;
let fake;
let manager; // quản lý Quận 1 (chi nhánh yêu cầu)
let managerB; // quản lý Thủ Đức (thường là chi nhánh cấp)
let managerC; // quản lý Bình Thạnh
let owner; // chủ chuỗi
const originalDb = { query: db.query, execute: db.execute, getConnection: db.getConnection };

/** Trình duyệt giả: giữ cookie, tự lấy mã CSRF từ trang trước khi gửi form. */
class Browser {
  cookies = new Map();

  async request(path, body, options = {}) {
    const headers = { cookie: [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ') };
    if (body) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
    }
    Object.assign(headers, options.headers);

    const response = await fetch(baseUrl + path, {
      redirect: 'manual',
      ...options,
      method: body ? 'POST' : options.method || 'GET',
      headers,
      body: body ? new URLSearchParams(body) : undefined,
    });

    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      const isDeleted = cookie.includes('Max-Age=0') || cookie.includes('Expires=Thu, 01 Jan 1970');
      if (isDeleted) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, pair.slice(separator + 1));
      }
    }
    return { status: response.status, location: response.headers.get('location'), text: await response.text() };
  }

  async login(name) {
    const response = await fetch(baseUrl + '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: name + '@example.com', password: 'DemoPassword123!' }),
    });
    assert.equal(response.status, 200);
    this.token = (await response.json()).data.accessToken;
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      const separator = pair.indexOf('=');
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    return this;
  }

  /** Mở trang `fromPage` để lấy mã CSRF, rồi gửi form tới `path`. */
  async post(path, body = {}, fromPage = '/transfers') {
    const page = await this.request(fromPage);
    assert.equal(page.status, 200, page.text);
    const match = /name="_csrf" value="([^"]+)"/.exec(page.text);
    assert.ok(match, 'Không tìm thấy mã CSRF trên trang ' + fromPage);
    return this.request(path, { _csrf: match[1], ...body });
  }
}

/** [[mãNguyênLiệu, sốLượng], ...] → các ô form items[0][ingredientId], items[0][quantity], ... */
function formItems(rows) {
  const fields = {};
  rows.forEach(([ingredientId, quantity], index) => {
    fields[`items[${index}][ingredientId]`] = ingredientId;
    fields[`items[${index}][quantity]`] = quantity;
  });
  return fields;
}

/** Quản lý Quận 1 tạo yêu cầu; trả về yêu cầu vừa tạo trong CSDL giả. */
async function createRequest(rows = [[BEEF, '5'], [VEGETABLE, '2']], by = manager) {
  const response = await by.post('/transfers', { reason: 'Bổ sung nguyên liệu cuối tuần', ...formItems(rows) }, '/transfers/new');
  assert.equal(response.status, 302, response.text);
  const id = Number(response.location.split('/').pop());
  return currentRequest(id);
}

function currentRequest(id) {
  return fake.state.requests.find((request) => request.id === id);
}

function stock(warehouseId, ingredientId) {
  return fake.state.balances.get(`${warehouseId}:${ingredientId}`);
}

function setBranchStatus(branchId, status) {
  fake.state.branches.find((branch) => branch.id === branchId).status = status;
}

async function approve(request, supplierBranchId, version = 1) {
  return owner.post(`/transfers/${request.id}/approve`, { version, supplierBranchId }, `/transfers/${request.id}`);
}

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  Object.assign(db, originalDb);
  await db.end();
});

beforeEach(async () => {
  fake = inventoryDatabase();
  db.query = fake.query;
  db.execute = fake.execute;
  db.getConnection = fake.getConnection;
  [manager, managerB, managerC, owner] = await Promise.all(
    ['manager1', 'manager2', 'manager3', 'owner'].map((name) => new Browser().login(name)),
  );
});

// ---------------------------------------------------------------------------------------------
// Đăng nhập, phân quyền, CSRF
// ---------------------------------------------------------------------------------------------

test('đăng nhập chung mở được trang kho; chưa đăng nhập bị chuyển về trang đăng nhập', async () => {
  const anonymous = new Browser();
  const denied = await anonymous.request('/transfers');
  assert.equal(denied.status, 302);
  assert.match(denied.location, /dang-nhap\?returnTo=/);

  const page = await manager.request('/transfers/new');
  assert.equal(page.status, 200);
  assert.match(page.text, /Gửi duyệt/);
  assert.ok(fake.state.sessions.size > 0, 'Phiên module kho được lưu');

  assert.equal((await manager.request('/inventory')).location, '/transfers');
  assert.equal((await manager.request('/transfers/not-a-number')).status, 404);
});

test('CSRF và phân quyền theo vai trò / chi nhánh', async () => {
  assert.equal((await manager.request('/transfers', { reason: 'Không có CSRF' })).status, 403);
  assert.equal((await owner.post('/transfers', { reason: 'Chủ chuỗi tạo thử', ...formItems([[RICE, '1']]) })).status, 403);

  const request = await createRequest();
  assert.equal((await managerC.request(`/transfers/${request.id}`)).status, 403, 'Bình Thạnh không liên quan');
  assert.equal((await managerB.request(`/transfers/${request.id}/edit`)).status, 403, 'Thủ Đức không sửa được yêu cầu của Quận 1');
  assert.equal((await manager.post(`/transfers/${request.id}/approve`, { version: 1, supplierBranchId: THU_DUC })).status, 403, 'Quản lý không được duyệt');

  const employee = await new Browser().login('employee1');
  assert.equal((await employee.request('/stock')).status, 403, 'Nhân viên phục vụ không vào module kho');
});

// ---------------------------------------------------------------------------------------------
// UC20 tạo, UC22 cập nhật, UC21 xóa
// ---------------------------------------------------------------------------------------------

test('UC20: kiểm tra dữ liệu nhập, giữ lại dữ liệu khi lỗi', async () => {
  let response = await manager.post('/transfers', { reason: 'Thiếu hàng cuối tuần' }, '/transfers/new');
  assert.equal(response.status, 400);
  assert.match(response.text, /Chưa có nguyên liệu nào trong danh sách/); // 12.1

  response = await manager.post('/transfers', { reason: 'Thiếu hàng cuối tuần', ...formItems([[BEEF, '1'], [BEEF, '2']]) }, '/transfers/new');
  assert.match(response.text, /Nguyên liệu đã có trong danh sách/); // 12.3

  // 12.4: số lượng không hợp lệ, kể cả 3 chữ số thập phân (v4 chỉ cho 2) và dấu phẩy (chỉ nhận dấu chấm).
  for (const quantity of ['0', '-1', 'abc', '1.234', '1,5', '1000000.01']) {
    response = await manager.post('/transfers', { reason: 'Thiếu hàng cuối tuần', ...formItems([[BEEF, quantity]]) }, '/transfers/new');
    assert.equal(response.status, 400, 'Số lượng ' + quantity);
    assert.match(response.text, /Số lượng nguyên liệu không hợp lệ/);
  }

  response = await manager.post('/transfers', { reason: 'abc', ...formItems([[BEEF, '1']]) }, '/transfers/new');
  assert.match(response.text, /Lý do dài từ 5 đến 500 ký tự/); // 12.7
  assert.match(response.text, /value="1"/, 'Dữ liệu đã nhập được giữ lại');

  assert.equal(fake.state.requests.length, 0, 'Không tạo yêu cầu nào');

  // Biên hợp lệ: 2 chữ số thập phân.
  const request = await createRequest([[BEEF, '0.25']]);
  assert.equal(fake.state.items.find((item) => item.request_id === request.id).quantity, '0.25');
});

test('UC20 12.8: chi nhánh ngừng hoạt động thì không tạo được yêu cầu', async () => {
  setBranchStatus(QUAN_1, 'INACTIVE');
  await manager.post('/transfers', { reason: 'Bổ sung nguyên liệu', ...formItems([[BEEF, '5']]) }, '/transfers/new');
  assert.match((await manager.request('/transfers')).text, /Chi nhánh của bạn đang ngừng hoạt động/);
  assert.equal(fake.state.requests.length, 0);
});

test('UC22 / UC21: sửa và xóa khi "Chờ duyệt", chặn form cũ (version), có nhật ký', async () => {
  const request = await createRequest([[BEEF, '2']]);

  const update = await manager.post(
    `/transfers/${request.id}`,
    { version: 1, reason: 'Cập nhật cho tiệc cưới', ...formItems([[BEEF, '3'], [RICE, '5']]) },
    `/transfers/${request.id}/edit`,
  );
  assert.equal(update.status, 302);
  assert.equal(request.version, 2);
  assert.equal(request.status, 'PENDING_APPROVAL', 'Cập nhật không đổi trạng thái (BR080)');
  assert.equal(fake.state.items.filter((item) => item.request_id === request.id).length, 2);

  // 11.8: form cũ (version 1) bị từ chối.
  await manager.post(`/transfers/${request.id}`, { version: 1, reason: 'Bản cũ không được ghi đè', ...formItems([[BEEF, '9']]) }, `/transfers/${request.id}/edit`);
  assert.match((await manager.request(`/transfers/${request.id}`)).text, /Dữ liệu đã được người khác cập nhật/);
  assert.equal(currentRequest(request.id).reason, 'Cập nhật cho tiệc cưới');

  // UC21: xóa → yêu cầu và dòng nguyên liệu biến mất, nhật ký còn.
  const removed = await manager.post(`/transfers/${request.id}/delete`, { version: 2 }, `/transfers/${request.id}`);
  assert.equal(removed.location, '/transfers');
  assert.equal(fake.state.requests.length, 0);
  assert.equal(fake.state.items.length, 0);
  assert.deepEqual(fake.state.audit.map((entry) => entry.action), ['CREATED', 'UPDATED', 'DELETED']);
});

// ---------------------------------------------------------------------------------------------
// UC25 duyệt / từ chối
// ---------------------------------------------------------------------------------------------

test('UC25: màn hình chọn CHI NHÁNH, chặn chi nhánh không đáp ứng, chưa chọn, hoặc tự chọn mình', async () => {
  const request = await createRequest(); // bò 5, rau 2

  const page = await owner.request(`/transfers/${request.id}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /name="supplierBranchId" value="22222222/, 'Thủ Đức chọn được');
  assert.match(page.text, /value="33333333[^"]*" disabled/, 'Bình Thạnh không đủ (bò 4) nên bị khóa');
  assert.doesNotMatch(page.text, /value="11111111/, 'Không hiện chi nhánh yêu cầu');
  assert.doesNotMatch((await manager.request(`/transfers/${request.id}`)).text, /name="supplierBranchId"/, 'Chỉ chủ chuỗi thấy phần duyệt');

  await approve(request, BINH_THANH); // 8.3
  assert.match((await owner.request(`/transfers/${request.id}`)).text, /Chi nhánh được chọn không còn đủ toàn bộ nguyên liệu/);

  await approve(request, ''); // 8.1
  assert.match((await owner.request(`/transfers/${request.id}`)).text, /Chọn chi nhánh cung cấp/);

  await approve(request, QUAN_1); // 8.2
  assert.match((await owner.request(`/transfers/${request.id}`)).text, /Không thể chọn chính chi nhánh yêu cầu/);

  assert.equal(currentRequest(request.id).status, 'PENDING_APPROVAL');
  assert.equal(fake.state.exports.length, 0);
});

test('UC25: tồn khả dụng trừ phần đã hứa và phải còn ≥ mức tồn tối thiểu', async () => {
  // Thủ Đức có 65 kg bò, tối thiểu 5. Duyệt 30 kg → đã hứa 30, khả dụng còn 35.
  const first = await createRequest([[BEEF, '30']]);
  await approve(first, THU_DUC);
  assert.equal(currentRequest(first.id).status, 'APPROVED');
  assert.equal(stock(2, BEEF), '65.00', 'Duyệt chưa trừ kho');

  // Xin 31: còn lại 35 − 31 = 4 < 5 → không đáp ứng.
  const tooMuch = await createRequest([[BEEF, '31']]);
  const page = (await owner.request(`/transfers/${tooMuch.id}`)).text;
  assert.match(page, /value="22222222[^"]*" disabled/);
  assert.match(page, /khả dụng 35, cần 31,\s*còn lại 4 \/ tối thiểu 5/);
  await approve(tooMuch, THU_DUC);
  assert.equal(currentRequest(tooMuch.id).status, 'PENDING_APPROVAL', 'Bị chặn khi duyệt (kiểm tra lại có khóa)');

  // Xin đúng 30: còn lại 5 = tối thiểu → đáp ứng (biên).
  const exact = await createRequest([[BEEF, '30']]);
  await approve(exact, THU_DUC);
  assert.equal(currentRequest(exact.id).status, 'APPROVED');
});

test('UC25 7.1: từ chối bắt buộc có lý do, sau đó yêu cầu bị khóa', async () => {
  const request = await createRequest([[RICE, '5']]);
  await owner.post(`/transfers/${request.id}/reject`, { version: 1, rejectionReason: 'ok' }, `/transfers/${request.id}`);
  assert.equal(currentRequest(request.id).status, 'PENDING_APPROVAL'); // 7.1.3a

  await owner.post(`/transfers/${request.id}/reject`, { version: 1, rejectionReason: 'Chi nhánh đã đủ hàng' }, `/transfers/${request.id}`);
  assert.equal(currentRequest(request.id).status, 'REJECTED');
  assert.equal(currentRequest(request.id).rejection_reason, 'Chi nhánh đã đủ hàng');
  assert.doesNotMatch((await manager.request(`/transfers/${request.id}`)).text, /Xác nhận xóa/, 'Không còn nút xóa');
});

// ---------------------------------------------------------------------------------------------
// UC23 xuất kho, UC24 nhập kho
// ---------------------------------------------------------------------------------------------

test('Luồng đầy đủ: duyệt → xuất → nhập, tồn đổi đúng một lần, phiếu nhập gắn sẵn kho nhận', async () => {
  const request = await createRequest(); // bò 5, rau 2
  await approve(request, THU_DUC);
  assert.equal(currentRequest(request.id).supplier_branch_id, THU_DUC);
  assert.equal(currentRequest(request.id).supplier_warehouse_id, 2);
  assert.equal(fake.state.exports.length, 1);

  // Đã duyệt thì không xóa được nữa.
  await manager.post(`/transfers/${request.id}/delete`, { version: 2 }, `/transfers/${request.id}`);
  assert.equal(fake.state.requests.length, 1);

  const exportSlip = fake.state.exports[0];
  // Quận 1 không xác nhận được phiếu xuất của Thủ Đức.
  await manager.post(`/slips/export/${exportSlip.id}/confirm`, {}, '/slips/export');
  assert.equal(exportSlip.status, 'PENDING');

  const exportPage = await managerB.request(`/slips/export/${exportSlip.id}`);
  assert.match(exportPage.text, /Sau khi xuất/);

  // Bấm xác nhận 2 lần (UC23 9.2): kho chỉ bị trừ một lần.
  await managerB.post(`/slips/export/${exportSlip.id}/confirm`, {}, `/slips/export/${exportSlip.id}`);
  await managerB.post(`/slips/export/${exportSlip.id}/confirm`, {}, '/slips/export');
  assert.equal(stock(2, BEEF), '60');
  assert.equal(stock(2, VEGETABLE), '40');
  assert.equal(fake.state.movements.length, 2);
  assert.equal(currentRequest(request.id).status, 'EXPORTED');

  // Phiếu nhập được tạo, đã gắn kho chính Quận 1 (v4).
  assert.equal(fake.state.imports.length, 1);
  const importSlip = fake.state.imports[0];
  assert.equal(importSlip.warehouse_id, 1);
  const importPage = await manager.request(`/slips/import/${importSlip.id}`);
  assert.match(importPage.text, /Kho chính Quận 1/);
  assert.doesNotMatch(importPage.text, /name="warehouseId"/, 'Không còn ô chọn kho');

  // Bấm xác nhận nhập 2 lần (UC24 9.1): kho chỉ được cộng một lần.
  await manager.post(`/slips/import/${importSlip.id}/confirm`, {}, `/slips/import/${importSlip.id}`);
  await manager.post(`/slips/import/${importSlip.id}/confirm`, {}, '/slips/import');
  assert.equal(stock(1, BEEF), '8');
  assert.equal(stock(1, VEGETABLE), '6');
  assert.equal(fake.state.movements.length, 4);
  assert.equal(currentRequest(request.id).status, 'IMPORTED');
  assert.deepEqual(fake.state.audit.map((entry) => entry.action), ['CREATED', 'APPROVED', 'EXPORT_CONFIRMED', 'IMPORT_CONFIRMED']);
});

test('UC23 9.1: tồn giảm sau khi duyệt thì không xuất phần nào, không tạo phiếu nhập', async () => {
  const request = await createRequest();
  await approve(request, THU_DUC);
  fake.state.balances.set(`2:${BEEF}`, '1.00');

  await managerB.post('/slips/export/1/confirm', {}, '/slips/export');
  assert.match((await managerB.request('/slips/export/1')).text, /Kho không đủ nguyên liệu để xuất/);
  assert.equal(stock(2, BEEF), '1.00');
  assert.equal(stock(2, VEGETABLE), '42.00', 'Rau đủ nhưng cũng không bị trừ');
  assert.equal(fake.state.movements.length, 0);
  assert.equal(fake.state.imports.length, 0);
  assert.equal(currentRequest(request.id).status, 'APPROVED');
});

test('UC23 9.3 / UC24 9.2: chi nhánh ngừng hoạt động thì không xuất / không nhập', async () => {
  const request = await createRequest();
  await approve(request, THU_DUC);

  // Thủ Đức đóng cửa sau khi được duyệt → không xuất được.
  setBranchStatus(THU_DUC, 'INACTIVE');
  await managerB.post('/slips/export/1/confirm', {}, '/slips/export/1');
  assert.match((await managerB.request('/slips/export/1')).text, /Chi nhánh cung cấp đang ngừng hoạt động/);
  assert.equal(stock(2, BEEF), '65.00');

  // Mở lại, xuất xong; Quận 1 đóng cửa trước khi nhập → không nhập được.
  setBranchStatus(THU_DUC, 'ACTIVE');
  await managerB.post('/slips/export/1/confirm', {}, '/slips/export/1');
  assert.equal(currentRequest(request.id).status, 'EXPORTED');

  setBranchStatus(QUAN_1, 'INACTIVE');
  await manager.post('/slips/import/1/confirm', {}, '/slips/import/1');
  assert.match((await manager.request('/slips/import/1')).text, /Chi nhánh đang ngừng hoạt động, chưa thể nhập kho/);
  assert.equal(stock(1, BEEF), '3.00');
  assert.equal(fake.state.imports[0].status, 'PENDING');
});

// ---------------------------------------------------------------------------------------------
// Tồn kho, đăng xuất, dữ liệu mẫu, tiện ích
// ---------------------------------------------------------------------------------------------

test('Trang tồn kho: chủ chuỗi chọn chi nhánh, quản lý chỉ xem chi nhánh mình', async () => {
  const ownerPage = await owner.request('/stock?branchId=' + THU_DUC);
  assert.equal(ownerPage.status, 200);
  assert.match(ownerPage.text, /Kho chính Thủ Đức/);
  assert.doesNotMatch(ownerPage.text, /Kho chính Quận 1/);

  const managerPage = await manager.request('/stock?branchId=' + THU_DUC);
  assert.match(managerPage.text, /Kho chính Quận 1/);
  assert.doesNotMatch(managerPage.text, /Kho chính Thủ Đức/);
});

test('Đăng xuất thu hồi phiên; tài khoản bị khóa không dùng lại được phiên cũ', async () => {
  await manager.post('/logout');
  assert.match((await manager.request('/transfers')).location, /dang-nhap/);
  const profile = await fetch(baseUrl + '/api/v1/auth/me', { headers: { authorization: 'Bearer ' + manager.token } });
  assert.equal(profile.status, 401);

  fake.state.accounts.find((account) => account.id === 'manager2').status = 'INACTIVE';
  assert.match((await managerB.request('/stock')).location, /dang-nhap/);
});

test('Phiên trình duyệt tạo từ token API và đăng xuất API dùng chung một phiên', async () => {
  const browser = new Browser();
  const bridge = await browser.request('/api/v1/auth/browser-session', undefined, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + manager.token },
  });
  assert.equal(bridge.status, 200);
  assert.equal((await browser.request('/transfers')).status, 200);

  const logout = await browser.request('/api/v1/auth/logout', undefined, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + manager.token },
  });
  assert.equal(logout.status, 200);
  assert.match((await browser.request('/transfers')).location, /dang-nhap/);
});

test('Dữ liệu mẫu: dùng chi nhánh có sẵn, mỗi chi nhánh một kho, không ghi đè khi khởi động lại', async () => {
  const oldSetting = process.env.SEED_DEMO;
  process.env.SEED_DEMO = 'true';
  const statements = [];
  let applied = false;
  db.query = async () => [[]];
  db.execute = async () => [applied ? [{ name: 'demo-inventory-v1' }] : []];
  db.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    query: async (sql) => {
      statements.push(sql);
      return [[]];
    },
    execute: async () => {
      applied = true;
      return [[]];
    },
  });
  try {
    await seedInventory();
    assert.equal(statements.length, 3);
    const warehouseSql = statements.find((sql) => sql.startsWith('INSERT IGNORE INTO warehouses'));
    for (const branchId of branchIds) {
      const count = warehouseSql.split(branchId).length - 1;
      assert.equal(count, 1, 'Mỗi chi nhánh đúng một kho');
    }
    assert.ok(!statements.some((sql) => /INSERT.*(?:accounts|users|branches)\s*\(/i.test(sql)), 'Không tạo tài khoản/chi nhánh');

    await seedInventory();
    assert.equal(statements.length, 3, 'Đã có mốc seed thì không chèn lại (giữ tồn kho hiện có)');
  } finally {
    if (oldSetting === undefined) delete process.env.SEED_DEMO;
    else process.env.SEED_DEMO = oldSetting;
  }
});

test('Số lượng tính bằng phần nghìn: chính xác, tối đa 2 chữ số thập phân; trigger được tách đúng', async () => {
  assert.equal(parseQuantity('1.05'), 1050);
  assert.equal(parseQuantity('1,05'), null, 'Dấu phẩy bị từ chối, chỉ nhận dấu chấm');
  assert.equal(display('1000.50'), '1000.5', 'Hiển thị dấu chấm, không phân cách hàng nghìn');
  assert.equal(parseQuantity('1.005'), null, '3 chữ số thập phân bị từ chối');
  assert.equal(fromMilli(toMilli('0.1') + toMilli('0.2')), '0.3', 'Không bị sai số như số thực');
  assert.equal(toMilli('-2.5'), -2500);
  assert.equal(fromMilli(-2500), '-2.5');

  const sql = await readFile(new URL('../database/migrations/005-inventory-triggers.sql', import.meta.url), 'utf8');
  const statements = splitSql(sql);
  const triggers = statements.filter((statement) => statement.startsWith('CREATE TRIGGER'));
  assert.equal(triggers.length, 11);
  assert.equal(statements.length, 22);
  for (const trigger of triggers) {
    assert.match(trigger, /BEGIN/);
    assert.match(trigger, /END$/);
    assert.doesNotMatch(trigger, /DELIMITER/);
  }
});

// ---------------------------------------------------------------------------------------------
// [TỐI ƯU 2026-12-07] Phân trang, tự thử lại khi trùng mã, chỉ mục (migration 014)
// ---------------------------------------------------------------------------------------------

test('Phân trang: tính đúng số trang, OFFSET; giá trị ?page= sai được đưa về trang hợp lệ', () => {
  // 45 dòng, 20 dòng/trang → 3 trang; trang 3 bỏ qua 40 dòng, hiện dòng 41–45.
  const third = paginate('3', 45);
  assert.equal(third.totalPages, 3);
  assert.equal(third.offset, 40);
  assert.equal(third.from, 41);
  assert.equal(third.to, 45);
  assert.equal(third.hasNext, false);
  assert.equal(third.hasPrevious, true);
  // Giá trị lạ trên URL → trang 1; vượt trang cuối → trang cuối.
  for (const bad of [undefined, '', 'abc', '0', '-2', '1.5']) {
    assert.equal(paginate(bad, 45).page, 1, `?page=${bad} phải về trang 1`);
  }
  assert.equal(paginate('999', 45).page, 3);
  // Danh sách rỗng: vẫn 1 trang, không có dòng nào.
  const empty = paginate('1', 0);
  assert.deepEqual([empty.totalPages, empty.offset, empty.from, empty.to], [1, 0, 0, 0]);
  // Link chuyển trang giữ nguyên bộ lọc.
  assert.equal(pageUrl('/transfers', { status: 'APPROVED', side: '' }, 2), '/transfers?status=APPROVED&side=&page=2');
});

test('Danh sách yêu cầu chia trang 20 dòng: trang 2 có phần còn lại, link giữ bộ lọc', async () => {
  // 21 yêu cầu của Quận 1 → trang 1 có 20, trang 2 có 1 (yêu cầu cũ nhất).
  const created = [];
  for (let index = 0; index < 21; index++) {
    created.push(await createRequest([[BEEF, '1']]));
  }
  const first = await manager.request('/transfers?status=PENDING_APPROVAL');
  assert.equal(first.status, 200);
  assert.match(first.text, /Hiển thị 1–20 \/ 21/);
  assert.match(first.text, /href="\/transfers\?status=PENDING_APPROVAL&amp;side=&amp;page=2"/, 'Link trang 2 giữ bộ lọc');
  assert.ok(!first.text.includes(`/transfers/${created[0].id}"`), 'Yêu cầu cũ nhất không nằm ở trang 1');

  const second = await manager.request('/transfers?status=PENDING_APPROVAL&page=2');
  assert.match(second.text, /Hiển thị 21–21 \/ 21/);
  assert.ok(second.text.includes(`/transfers/${created[0].id}"`), 'Yêu cầu cũ nhất nằm ở trang 2');

  // ?page= sai không gây lỗi.
  assert.equal((await manager.request('/transfers?page=abc')).status, 200);
  assert.equal((await manager.request('/transfers?page=999')).status, 200);
});

test('Trùng mã DP/PX/PN: tự sinh mã khác và thử lại; lỗi trùng cột khác thì báo ngay', async () => {
  // Giả lập MySQL báo trùng cột code ở 2 lần đầu, lần 3 thành công.
  const duplicateCode = Object.assign(new Error('dup'), {
    code: 'ER_DUP_ENTRY',
    sqlMessage: "Duplicate entry 'DP-261207-AAAAA' for key 'transfer_requests.code'",
  });
  const tried = [];
  const { code, result } = await insertWithUniqueCode('DP', async (newCode) => {
    tried.push(newCode);
    if (tried.length < 3) throw duplicateCode;
    return { insertId: 99 };
  });
  assert.equal(tried.length, 3, 'Thử 3 lần');
  assert.equal(code, tried[2], 'Trả về mã của lần thành công');
  assert.equal(result.insertId, 99);
  assert.match(code, /^DP-\d{6}-[0-9A-Z]{5}$/);

  // Trùng cột KHÁC (request_id UNIQUE: một yêu cầu chỉ một phiếu) → không thử lại, ném lỗi ngay.
  const duplicateRequest = Object.assign(new Error('dup'), {
    code: 'ER_DUP_ENTRY',
    sqlMessage: "Duplicate entry '5' for key 'export_slips.request_id'",
  });
  let calls = 0;
  await assert.rejects(
    insertWithUniqueCode('PX', async () => {
      calls += 1;
      throw duplicateRequest;
    }),
    (error) => error === duplicateRequest,
  );
  assert.equal(calls, 1);

  // Trùng mã cả 5 lần (gần như không thể) → báo lỗi, không lặp vô hạn.
  calls = 0;
  await assert.rejects(
    insertWithUniqueCode('PN', async () => {
      calls += 1;
      throw duplicateCode;
    }),
  );
  assert.equal(calls, 5);
});

test('Migration 014 chỉ thêm 5 chỉ mục, tách câu đúng', async () => {
  const sql = await readFile(new URL('../database/migrations/014-inventory-indexes.sql', import.meta.url), 'utf8');
  const statements = splitSql(sql);
  assert.equal(statements.length, 5);
  for (const statement of statements) {
    assert.match(statement, /^ALTER TABLE \w+ ADD INDEX ix_\w+ \([\w, ]+\)$/);
  }
});
