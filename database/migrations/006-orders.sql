CREATE TABLE IF NOT EXISTS dining_tables (
  id CHAR(36) NOT NULL PRIMARY KEY,
  branch_id CHAR(36) NOT NULL,
  name VARCHAR(80) NOT NULL,
  capacity SMALLINT UNSIGNED NOT NULL DEFAULT 2,
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_tables_branch_name (branch_id, name),
  CONSTRAINT fk_tables_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  INDEX idx_tables_branch_status (branch_id, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS orders (
  id CHAR(36) NOT NULL PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  branch_id CHAR(36) NOT NULL,
  table_id CHAR(36) NOT NULL,
  status ENUM('SUBMITTED', 'CANCELLED') NOT NULL DEFAULT 'SUBMITTED',
  payment_status ENUM('UNPAID', 'PAID') NOT NULL DEFAULT 'UNPAID',
  total_vnd BIGINT UNSIGNED NOT NULL DEFAULT 0,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_by CHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  active_table_id CHAR(36) GENERATED ALWAYS AS (
    CASE WHEN payment_status = 'UNPAID' AND status = 'SUBMITTED' THEN table_id ELSE NULL END
  ) STORED,
  UNIQUE KEY uq_orders_one_unpaid_order_per_table (branch_id, active_table_id),
  CONSTRAINT fk_orders_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_orders_table FOREIGN KEY (table_id) REFERENCES dining_tables(id),
  CONSTRAINT fk_orders_staff FOREIGN KEY (created_by) REFERENCES accounts(id),
  INDEX idx_orders_branch_created (branch_id, created_at),
  INDEX idx_orders_table_updated (table_id, updated_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS order_items (
  id CHAR(36) NOT NULL PRIMARY KEY,
  order_id CHAR(36) NOT NULL,
  menu_item_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  dish_name_snapshot VARCHAR(200) NOT NULL,
  unit_price_vnd BIGINT UNSIGNED NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  line_total_vnd BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_menu FOREIGN KEY (menu_item_id) REFERENCES dishes(id),
  CONSTRAINT chk_order_item_quantity CHECK (quantity > 0),
  UNIQUE KEY uq_order_item_menu (order_id, menu_item_id),
  INDEX idx_order_items_order (order_id)
) ENGINE=InnoDB;
