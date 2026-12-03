CREATE TABLE IF NOT EXISTS ingredients (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  unit VARCHAR(20) NOT NULL,
  min_quantity DECIMAL(14,3) NOT NULL DEFAULT 0,
  CONSTRAINT ck_ingredients_min CHECK (min_quantity >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS warehouses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  branch_id CHAR(36) NOT NULL,
  code VARCHAR(30) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  status ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  CONSTRAINT fk_warehouses_branch FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS stock_balances (
  warehouse_id INT NOT NULL,
  ingredient_id INT NOT NULL,
  quantity DECIMAL(14,3) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (warehouse_id, ingredient_id),
  CONSTRAINT fk_balances_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_balances_ingredient FOREIGN KEY (ingredient_id) REFERENCES ingredients(id),
  -- Không bao giờ âm kho (BR087).
  CONSTRAINT ck_balances_non_negative CHECK (quantity >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS transfer_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NOT NULL UNIQUE,
  requester_branch_id CHAR(36) NOT NULL,
  supplier_branch_id CHAR(36) NULL,
  supplier_warehouse_id INT NULL,
  reason VARCHAR(500) NOT NULL,
  status ENUM('PENDING_APPROVAL','APPROVED','EXPORTED','IMPORTED','REJECTED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  rejection_reason VARCHAR(500) NULL,
  version INT NOT NULL DEFAULT 1,
  created_by CHAR(36) NOT NULL,
  approved_by CHAR(36) NULL,
  approved_at DATETIME NULL,
  rejected_by CHAR(36) NULL,
  rejected_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_tr_requester FOREIGN KEY (requester_branch_id) REFERENCES branches(id),
  CONSTRAINT fk_tr_supplier FOREIGN KEY (supplier_branch_id) REFERENCES branches(id),
  CONSTRAINT fk_tr_warehouse FOREIGN KEY (supplier_warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_tr_created_by FOREIGN KEY (created_by) REFERENCES accounts(id),
  -- BR076: lý do bắt buộc (5–500 ký tự).
  CONSTRAINT ck_tr_reason CHECK (CHAR_LENGTH(TRIM(reason)) >= 5),
  -- Chi nhánh cấp khác chi nhánh yêu cầu.
  CONSTRAINT ck_tr_supplier_differs CHECK (supplier_branch_id IS NULL OR supplier_branch_id <> requester_branch_id),
  -- BR086: đã duyệt thì phải ghi nhận chi nhánh và kho cấp.
  CONSTRAINT ck_tr_supplier_when_approved CHECK (
    status IN ('PENDING_APPROVAL','REJECTED') OR (supplier_branch_id IS NOT NULL AND supplier_warehouse_id IS NOT NULL)
  ),
  -- BR085: từ chối phải có lý do.
  CONSTRAINT ck_tr_rejection_reason CHECK (status <> 'REJECTED' OR CHAR_LENGTH(TRIM(rejection_reason)) >= 5),
  INDEX ix_tr_status (status, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS transfer_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  ingredient_id INT NOT NULL,
  quantity DECIMAL(14,3) NOT NULL,
  note VARCHAR(255) NULL,
  CONSTRAINT fk_items_request FOREIGN KEY (request_id) REFERENCES transfer_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_items_ingredient FOREIGN KEY (ingredient_id) REFERENCES ingredients(id),
  -- BR077: số lượng > 0, mỗi nguyên liệu chỉ một dòng.
  CONSTRAINT ck_items_quantity CHECK (quantity > 0),
  UNIQUE KEY uq_items_request_ingredient (request_id, ingredient_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS export_slips (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NOT NULL UNIQUE,
  request_id INT NOT NULL UNIQUE,
  branch_id CHAR(36) NOT NULL,
  warehouse_id INT NOT NULL,
  status ENUM('PENDING','CONFIRMED') NOT NULL DEFAULT 'PENDING',
  confirmed_by CHAR(36) NULL,
  confirmed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_export_request FOREIGN KEY (request_id) REFERENCES transfer_requests(id),
  CONSTRAINT fk_export_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_export_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS import_slips (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(30) NOT NULL UNIQUE,
  request_id INT NOT NULL UNIQUE,
  branch_id CHAR(36) NOT NULL,
  warehouse_id INT NULL,
  status ENUM('PENDING','CONFIRMED') NOT NULL DEFAULT 'PENDING',
  confirmed_by CHAR(36) NULL,
  confirmed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_import_request FOREIGN KEY (request_id) REFERENCES transfer_requests(id),
  CONSTRAINT fk_import_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_import_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT ck_import_warehouse CHECK (status = 'PENDING' OR warehouse_id IS NOT NULL)
) ENGINE=InnoDB;

-- Sổ biến động kho: UNIQUE(nguồn, nguyên liệu) chặn trừ/cộng hai lần cho cùng một phiếu.
CREATE TABLE IF NOT EXISTS stock_movements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  warehouse_id INT NOT NULL,
  ingredient_id INT NOT NULL,
  quantity_delta DECIMAL(14,3) NOT NULL,
  balance_after DECIMAL(14,3) NOT NULL,
  source_type ENUM('EXPORT_SLIP','IMPORT_SLIP','SEED') NOT NULL,
  source_id INT NOT NULL,
  created_by CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mv_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_mv_ingredient FOREIGN KEY (ingredient_id) REFERENCES ingredients(id),
  CONSTRAINT ck_mv_delta CHECK (quantity_delta <> 0),
  UNIQUE KEY uq_mv_source (source_type, source_id, ingredient_id)
) ENGINE=InnoDB;

-- Nhật ký thao tác: ghi trong cùng transaction với thay đổi, không sửa/xóa (xem triggers.sql).
CREATE TABLE IF NOT EXISTS audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NULL,
  request_code VARCHAR(30) NOT NULL,
  action VARCHAR(30) NOT NULL,
  actor_id CHAR(36) NOT NULL,
  actor_role VARCHAR(30) NOT NULL,
  actor_branch_id CHAR(36) NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NULL,
  details JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX ix_audit_request (request_id, id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS inventory_web_sessions (
  id VARCHAR(128) PRIMARY KEY,
  session_data JSON NOT NULL,
  expires_at DATETIME NOT NULL,
  INDEX (expires_at)
);
