CREATE TABLE IF NOT EXISTS payment_vouchers (
  code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  kind ENUM('PERCENT','FIXED') NOT NULL,
  value_vnd INT UNSIGNED NOT NULL,
  min_subtotal BIGINT UNSIGNED NOT NULL DEFAULT 0,
  max_discount BIGINT UNSIGNED NOT NULL,
  max_uses INT UNSIGNED NOT NULL DEFAULT 1000,
  used_count INT UNSIGNED NOT NULL DEFAULT 0,
  reserved_count INT UNSIGNED NOT NULL DEFAULT 0,
  valid_from DATETIME NOT NULL,
  valid_until DATETIME NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  CHECK (value_vnd>0 AND (kind<>'PERCENT' OR value_vnd<=100)),
  CHECK (max_discount>0 AND used_count+reserved_count<=max_uses)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS payment_attempts (
  id CHAR(36) PRIMARY KEY,
  reference VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  public_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  request_key CHAR(36) NOT NULL UNIQUE,
  request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  order_id CHAR(36) NOT NULL,
  branch_id CHAR(36) NOT NULL,
  cashier_id CHAR(36) NOT NULL,
  order_version INT UNSIGNED NOT NULL,
  method ENUM('CASH','VNPAY') NOT NULL,
  status ENUM('PENDING','PAID','FAILED','CANCELLED','REVIEW') NOT NULL DEFAULT 'PENDING',
  subtotal_vnd BIGINT UNSIGNED NOT NULL,
  discount_vnd BIGINT UNSIGNED NOT NULL DEFAULT 0,
  amount_vnd BIGINT UNSIGNED NOT NULL,
  voucher_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  voucher_reserved BOOLEAN NOT NULL DEFAULT FALSE,
  cash_received BIGINT UNSIGNED NULL,
  change_vnd BIGINT UNSIGNED NULL,
  gateway_url TEXT NULL,
  gateway_create_date CHAR(14) CHARACTER SET ascii NULL,
  gateway_tmn_code CHAR(8) CHARACTER SET ascii NULL,
  gateway_response_code VARCHAR(10) CHARACTER SET ascii NULL,
  gateway_transaction_status VARCHAR(10) CHARACTER SET ascii NULL,
  gateway_transaction_no VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
  gateway_bank_code VARCHAR(30) CHARACTER SET ascii NULL,
  status_message VARCHAR(500) NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  paid_at DATETIME NULL,
  active_order_id CHAR(36) GENERATED ALWAYS AS (CASE WHEN status='PENDING' THEN order_id ELSE NULL END) STORED,
  UNIQUE KEY uq_payment_pending_order(active_order_id),
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (cashier_id) REFERENCES accounts(id),
  FOREIGN KEY (voucher_code) REFERENCES payment_vouchers(code),
  CHECK (amount_vnd>0 AND subtotal_vnd=discount_vnd+amount_vnd),
  INDEX (branch_id,created_at),
  INDEX (order_id,status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS payment_receipts (
  id CHAR(36) PRIMARY KEY,
  code VARCHAR(40) CHARACTER SET ascii NOT NULL UNIQUE,
  attempt_id CHAR(36) NOT NULL UNIQUE,
  order_id CHAR(36) NOT NULL UNIQUE,
  branch_id CHAR(36) NOT NULL,
  cashier_id CHAR(36) NOT NULL,
  method ENUM('CASH','VNPAY') NOT NULL,
  subtotal_vnd BIGINT UNSIGNED NOT NULL,
  discount_vnd BIGINT UNSIGNED NOT NULL,
  amount_vnd BIGINT UNSIGNED NOT NULL,
  voucher_code VARCHAR(32) CHARACTER SET ascii NULL,
  cash_received BIGINT UNSIGNED NULL,
  change_vnd BIGINT UNSIGNED NULL,
  paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (attempt_id) REFERENCES payment_attempts(id),
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  FOREIGN KEY (cashier_id) REFERENCES accounts(id),
  CHECK (amount_vnd>0 AND subtotal_vnd=discount_vnd+amount_vnd),
  INDEX (branch_id,paid_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS revenue_entries (
  id CHAR(36) PRIMARY KEY,
  receipt_id CHAR(36) NOT NULL UNIQUE,
  order_id CHAR(36) NOT NULL UNIQUE,
  branch_id CHAR(36) NOT NULL,
  amount_vnd BIGINT UNSIGNED NOT NULL,
  method ENUM('CASH','VNPAY') NOT NULL,
  recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (receipt_id) REFERENCES payment_receipts(id),
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (branch_id) REFERENCES branches(id),
  INDEX (branch_id,recorded_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS payment_gateway_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  attempt_id CHAR(36) NOT NULL,
  source ENUM('IPN','QUERY') NOT NULL,
  response_code VARCHAR(10) CHARACTER SET ascii NOT NULL,
  transaction_status VARCHAR(10) CHARACTER SET ascii NOT NULL,
  transaction_no VARCHAR(32) CHARACTER SET ascii NULL,
  outcome VARCHAR(30) CHARACTER SET ascii NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (attempt_id) REFERENCES payment_attempts(id),
  INDEX (attempt_id,created_at)
) ENGINE=InnoDB;

DROP TRIGGER IF EXISTS trg_payment_receipts_no_update;
DELIMITER $$
CREATE TRIGGER trg_payment_receipts_no_update BEFORE UPDATE ON payment_receipts FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PAYMENT_APPEND_ONLY';
END$$
DELIMITER ;
DROP TRIGGER IF EXISTS trg_payment_receipts_no_delete;
DELIMITER $$
CREATE TRIGGER trg_payment_receipts_no_delete BEFORE DELETE ON payment_receipts FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PAYMENT_APPEND_ONLY';
END$$
DELIMITER ;
DROP TRIGGER IF EXISTS trg_revenue_entries_no_update;
DELIMITER $$
CREATE TRIGGER trg_revenue_entries_no_update BEFORE UPDATE ON revenue_entries FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PAYMENT_APPEND_ONLY';
END$$
DELIMITER ;
DROP TRIGGER IF EXISTS trg_revenue_entries_no_delete;
DELIMITER $$
CREATE TRIGGER trg_revenue_entries_no_delete BEFORE DELETE ON revenue_entries FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PAYMENT_APPEND_ONLY';
END$$
DELIMITER ;
