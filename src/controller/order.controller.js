import DiningTable from '../model/order-table.model.js';
import MenuItem from '../model/order-menu.model.js';
import Order from '../model/order.model.js';
import {ensureCsrf} from '../middleware/order.js';

function renderOptions(req) {
  const notice = req.session.notice || null;
  delete req.session.notice;
  return {
    user: req.session.user,
    csrfToken: ensureCsrf(req),
    notice,
    formatVnd: (value) => new Intl.NumberFormat('vi-VN').format(Number(value || 0)) + ' ₫',
    formatDate: (value) => value
      ? new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: '2-digit' }).format(new Date(typeof value==='string' && /^\d{4}-\d{2}-\d{2} /.test(value) ? value.replace(' ','T')+'Z' : value))
      : 'Chưa có order',
  };
}

async function showTables(req, res, next) {
  try {
    const tables = await DiningTable.findByBranch(req.session.user.branchId);
    res.render('order/index', { ...renderOptions(req), tables, selectedTable: null, menu: [], order: null, error: null });
  } catch (error) { next(error); }
}

async function showTable(req, res, next) {
  try {
    const tables = await DiningTable.findByBranch(req.session.user.branchId);
    const selectedTable = tables.find((table) => table.id === req.params.tableId);
    if (!selectedTable) return res.status(404).render('order/error', { title: 'Không tìm thấy bàn', message: 'Bàn không thuộc chi nhánh hoặc đang ngừng hoạt động.', user: req.session.user });
    const [menu, openOrder] = await Promise.all([
      MenuItem.findActive(req.session.user.branchId),
      Order.findOpenForTable(selectedTable.id, req.session.user.branchId),
    ]);
    const order = openOrder ? await Order.findDetail(openOrder.id, req.session.user.branchId) : null;
    res.render('order/index', { ...renderOptions(req), tables: [], selectedTable, menu, order, error: null });
  } catch (error) { next(error); }
}

async function confirmAdditions(req, res, next) {
  try {
    let items;
    try { items = JSON.parse(String(req.body.items || '')); }
    catch { return res.status(422).render('order/error', { title: 'Giỏ hàng không hợp lệ', message: 'Chọn lại món rồi xác nhận.', user: req.session.user }); }
    const result = await Order.confirmAdditions({
      tableId: req.params.tableId,
      branchId: req.session.user.branchId,
      userId: req.session.user.id,
      rawItems: items,
    });
    req.session.notice = result.created ? 'Order đã được xác nhận.' : 'Món đã được thêm vào order.';
    res.redirect(`/orders/tables/${encodeURIComponent(req.params.tableId)}`);
  } catch (error) {
    if (error.status) {
      const tables = await DiningTable.findByBranch(req.session.user.branchId).catch(() => []);
      const selectedTable = tables.find((table) => table.id === req.params.tableId) || null;
      const [menu, openOrder] = selectedTable ? await Promise.all([
        MenuItem.findActive(req.session.user.branchId).catch(() => []),
        Order.findOpenForTable(selectedTable.id, req.session.user.branchId).catch(() => null),
      ]) : [[], null];
      const order = openOrder ? await Order.findDetail(openOrder.id, req.session.user.branchId).catch(() => null) : null;
      return res.status(error.status).render('order/index', {
        ...renderOptions(req), tables: selectedTable ? [] : tables, selectedTable, menu, order, error: error.message,
      });
    }
    next(error);
  }
}

export {showTables,showTable,confirmAdditions};
