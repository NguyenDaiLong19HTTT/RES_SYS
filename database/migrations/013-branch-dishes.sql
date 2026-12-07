CREATE TABLE IF NOT EXISTS branch_dishes (
  branch_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  dish_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  is_available TINYINT(1) NOT NULL DEFAULT 1,
  price_vnd BIGINT UNSIGNED NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (branch_id, dish_id),
  CONSTRAINT fk_branch_dishes_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_branch_dishes_dish FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE,
  CONSTRAINT chk_branch_dish_available CHECK (is_available IN (0,1)),
  CONSTRAINT chk_branch_dish_price CHECK (price_vnd > 0 AND price_vnd <= 999999999999),
  INDEX idx_branch_dishes_lookup (dish_id, is_available)
) ENGINE=InnoDB;

INSERT IGNORE INTO branch_dishes (branch_id, dish_id, is_available, price_vnd)
SELECT b.id, d.id, IF(d.status='ACTIVE',1,0), d.price_vnd
FROM branches b CROSS JOIN dishes d;
