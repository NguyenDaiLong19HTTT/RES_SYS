// ============================================================================
// FILE: src/model/inventory.model.js
// VAI TRÒ: "cửa gom" (barrel file) của các model kho. Không chứa logic, chỉ xuất lại.
// Nhờ file này, controller chỉ cần MỘT dòng import:
//   import { TransferRequest, ExportSlip } from '../model/inventory.model.js';
// thay vì import từng file trong thư mục src/model/inventory/.
// Cú pháp: export {default as Branch} from '...' = lấy phần export default của file đó, xuất lại với tên Branch.
// ============================================================================
// Inventory's public model entry point; domain rules stay in the source feature models.
// Chi nhánh (chỉ đọc bảng branches).
export {default as Branch} from './inventory/branch.model.js';
// Danh mục nguyên liệu (bảng ingredients).
export {default as Ingredient} from './inventory/ingredient.model.js';
// Kho của chi nhánh (bảng warehouses).
export {default as Warehouse} from './inventory/warehouse.model.js';
// Tồn kho + sổ biến động (bảng stock_balances, stock_movements).
export {default as StockBalance} from './inventory/stock-balance.model.js';
// Yêu cầu điều phối: UC20, UC21, UC22, UC25 (bảng transfer_requests, transfer_items).
export {default as TransferRequest} from './inventory/transfer-request.model.js';
// Phiếu xuất kho: UC23 (bảng export_slips).
export {default as ExportSlip} from './inventory/export-slip.model.js';
// Phiếu nhập kho: UC24 (bảng import_slips).
export {default as ImportSlip} from './inventory/import-slip.model.js';
// Nhật ký thao tác (bảng audit_logs).
export {default as AuditLog} from './inventory/audit-log.model.js';
