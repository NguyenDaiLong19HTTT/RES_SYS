INSERT IGNORE INTO ingredients (id, code, name, unit, min_quantity) VALUES
  (1, 'NL-GAO',     'Gạo tám thơm', 'kg',  20),
  (2, 'NL-BO',      'Thịt bò thăn', 'kg',  5),
  (3, 'NL-RAU',     'Rau xà lách',  'kg',  5),
  (4, 'NL-NUOCMAM', 'Nước mắm',     'lít', 5),
  (5, 'NL-TRUNG',   'Trứng gà',     'quả', 100);

INSERT IGNORE INTO warehouses (id, branch_id, code, name) VALUES
  (1, '11111111-1111-4111-8111-111111111111', 'K-Q1',      'Kho chính Quận 1'),
  (2, '22222222-2222-4222-8222-222222222222', 'K-TD',      'Kho chính Thủ Đức'),
  (4, '33333333-3333-4333-8333-333333333333', 'K-BT',      'Kho Bình Thạnh');

-- Quận 1 thiếu bò và rau; Thủ Đức dư (kho chính đủ mọi thứ); Bình Thạnh đủ một phần.
INSERT IGNORE INTO stock_balances (warehouse_id, ingredient_id, quantity) VALUES
  (1, 1, 15), (1, 2, 3),  (1, 3, 4),  (1, 4, 6),  (1, 5, 60),
  (2, 1, 120),(2, 2, 65), (2, 3, 42), (2, 4, 25), (2, 5, 550),
  (4, 1, 60), (4, 2, 4),  (4, 3, 8),  (4, 4, 12), (4, 5, 150);
