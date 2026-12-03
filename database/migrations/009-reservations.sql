DROP PROCEDURE IF EXISTS mvc_prepare_reservation_tables;
DELIMITER $$
CREATE PROCEDURE mvc_prepare_reservation_tables()
BEGIN
  IF NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='branches' AND COLUMN_NAME='accepts_reservations') THEN
    ALTER TABLE branches ADD COLUMN accepts_reservations BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN address VARCHAR(255) NULL, ADD COLUMN phone VARCHAR(20) NULL;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='dining_tables' AND COLUMN_NAME='code') THEN
    ALTER TABLE dining_tables ADD COLUMN code VARCHAR(20) NULL, ADD COLUMN location VARCHAR(100) NULL;
  END IF;
  UPDATE dining_tables SET code=CONCAT('B-',RIGHT(id,12)) WHERE code IS NULL;
  IF NOT EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='dining_tables' AND INDEX_NAME='uq_dining_branch_code') THEN
    ALTER TABLE dining_tables MODIFY code VARCHAR(20) NOT NULL DEFAULT '', ADD UNIQUE KEY uq_dining_branch_code(branch_id,code);
  END IF;
END$$
DELIMITER ;
CALL mvc_prepare_reservation_tables();
DROP PROCEDURE mvc_prepare_reservation_tables;
DROP TRIGGER IF EXISTS trg_dining_table_default_code;
DELIMITER $$
CREATE TRIGGER trg_dining_table_default_code BEFORE INSERT ON dining_tables FOR EACH ROW
BEGIN
  IF NEW.code IS NULL OR NEW.code='' THEN
    SET NEW.code=CONCAT('B-',UPPER(RIGHT(REPLACE(NEW.id,'-',''),16)));
  END IF;
END$$
DELIMITER ;
-- reservation_db schema v1. branch_id / account ids are ID references only (no cross-schema FK).
-- All DATETIME columns hold UTC; the web converts to Asia/Ho_Chi_Minh for display.



-- A phone number is contact data, not a login identity. Rows are reused only for an identical (phone, name).
CREATE TABLE IF NOT EXISTS reservation_customers (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  phone VARCHAR(15) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_customers_phone (phone, full_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reservations (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  code VARCHAR(32) NOT NULL,
  customer_id VARCHAR(36) NOT NULL,
  branch_id VARCHAR(36) NOT NULL,
  table_id CHAR(36) NULL,
  starts_at DATETIME(3) NOT NULL,
  ends_at DATETIME(3) NOT NULL,
  party_size SMALLINT NOT NULL,
  service_type ENUM('DINE_IN','PRE_ORDER') NOT NULL,
  status ENUM('PENDING','CONFIRMED','CANCEL_PENDING','CANCELLED') NOT NULL DEFAULT 'PENDING',
  cancel_reason VARCHAR(500) NULL,
  confirmed_by VARCHAR(64) NULL,
  confirmed_at DATETIME(3) NULL,
  cancelled_by VARCHAR(64) NULL,
  cancel_requested_at DATETIME(3) NULL,
  cancelled_at DATETIME(3) NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_res_code (code),
  KEY ix_res_branch (branch_id, status, starts_at),
  KEY ix_res_table (table_id, status, starts_at),
  CONSTRAINT fk_res_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_res_customer FOREIGN KEY (customer_id) REFERENCES reservation_customers(id),
  CONSTRAINT fk_res_table FOREIGN KEY (table_id) REFERENCES dining_tables(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Outbox: every message to a customer (SMS) or to the branch's reception (STAFF) is written in the same
-- transaction as the change. A worker hands PENDING rows to the adapter; v1 uses a simulator.
CREATE TABLE IF NOT EXISTS reservation_notifications (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  reservation_id VARCHAR(36) NOT NULL,
  branch_id VARCHAR(36) NOT NULL,
  channel ENUM('SMS','STAFF') NOT NULL,
  recipient VARCHAR(64) NOT NULL,
  event ENUM('CREATED','CONFIRMED','UPDATED','CANCELLED') NOT NULL,
  content VARCHAR(500) NOT NULL,
  status ENUM('PENDING','SIMULATED','SENT','FAILED') NOT NULL DEFAULT 'PENDING',
  attempts INT NOT NULL DEFAULT 0,
  last_error VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  processed_at DATETIME(3) NULL,
  KEY ix_notif_status (status, created_at),
  KEY ix_notif_branch (branch_id, created_at),
  CONSTRAINT fk_notif_reservation FOREIGN KEY (reservation_id) REFERENCES reservations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reservation_idempotency_keys (
  scope VARCHAR(160) NOT NULL,
  idem_key VARCHAR(128) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  status_code SMALLINT NULL,
  response_body JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (scope, idem_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE orders MODIFY status ENUM('DRAFT','SUBMITTED','CANCELLED') NOT NULL DEFAULT 'SUBMITTED',
 ADD COLUMN reservation_id VARCHAR(36) NULL,
 ADD CONSTRAINT fk_orders_reservation FOREIGN KEY(reservation_id) REFERENCES reservations(id),
 ADD INDEX ix_orders_reservation(reservation_id,status);
