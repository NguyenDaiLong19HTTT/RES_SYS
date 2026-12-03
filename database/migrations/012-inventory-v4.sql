-- (1) gop kho lanh va kho chinh thanh 1 va nguyen lieu trung thi cong 1
INSERT INTO stock_balances (warehouse_id, ingredient_id, quantity)
SELECT main.id, sb.ingredient_id, sb.quantity
    FROM stock_balances sb
    JOIN warehouses cold ON cold.id = sb.warehouse_id AND cold.code = 'K-TD-LANH'
    JOIN warehouses main ON main.code = 'K-TD'
ON DUPLICATE KEY UPDATE quantity = stock_balances.quantity + VALUES(quantity);

DELETE sb FROM stock_balances sb JOIN warehouses w ON w.id = sb.warehouse_id WHERE w.code = 'K-TD-LANH';
DELETE FROM warehouses WHERE code = 'K-TD-LANH';


-- (2) Mỗi chi nhánh đúng một kho.
ALTER TABLE warehouses ADD UNIQUE KEY uq_warehouses_branch (branch_id);

-- (3) Phiếu nhập luôn có kho: điền kho của chi nhánh cho phiếu cũ còn trống, rồi bắt buộc NOT NULL.
UPDATE import_slips s JOIN warehouses w ON w.branch_id = s.branch_id
   SET s.warehouse_id = w.id WHERE s.warehouse_id IS NULL;
ALTER TABLE import_slips DROP CHECK ck_import_warehouse;
ALTER TABLE import_slips MODIFY warehouse_id INT NOT NULL;


-- (4) Số lượng 2 chữ số thập phân.
ALTER TABLE ingredients     MODIFY min_quantity   DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE transfer_items  MODIFY quantity       DECIMAL(14,2) NOT NULL;
ALTER TABLE stock_balances  MODIFY quantity       DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE stock_movements MODIFY quantity_delta DECIMAL(14,2) NOT NULL,
                            MODIFY balance_after  DECIMAL(14,2) NOT NULL;