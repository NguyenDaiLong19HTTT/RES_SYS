-- Lớp bảo vệ cuối ở CSDL: kể cả khi ai đó sửa thẳng bằng SQL, dữ liệu vẫn đúng đặc tả.
-- Ghi chú: MySQL bật binlog thì tài khoản tạo trigger cần quyền SUPER hoặc
-- log_bin_trust_function_creators=1 (docker compose đã cấu hình sẵn).

DROP TRIGGER IF EXISTS trg_tr_before_update;
DELIMITER $$
CREATE TRIGGER trg_tr_before_update BEFORE UPDATE ON transfer_requests FOR EACH ROW
BEGIN
  -- BR083: chỉ đi theo đúng trình tự, không nhảy cóc, không quay lại.
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('APPROVED','REJECTED'))
    OR (OLD.status = 'APPROVED' AND NEW.status = 'EXPORTED')
    OR (OLD.status = 'EXPORTED' AND NEW.status = 'IMPORTED')
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'INVALID_STATUS_TRANSITION';
  END IF;
  -- BR079/BR080: đã rời trạng thái chờ duyệt thì không đổi lý do/chi nhánh yêu cầu.
  IF OLD.status <> 'PENDING_APPROVAL' AND (NEW.reason <> OLD.reason OR NEW.requester_branch_id <> OLD.requester_branch_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REQUEST_LOCKED';
  END IF;
  -- Khóa lạc quan: mỗi lần cập nhật phải tăng version.
  IF NEW.version <> OLD.version + 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VERSION_NOT_INCREMENTED';
  END IF;
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_tr_before_delete;
DELIMITER $$
CREATE TRIGGER trg_tr_before_delete BEFORE DELETE ON transfer_requests FOR EACH ROW
BEGIN
  IF OLD.status <> 'PENDING_APPROVAL' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REQUEST_LOCKED';
  END IF;
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_items_before_insert;
DELIMITER $$
CREATE TRIGGER trg_items_before_insert BEFORE INSERT ON transfer_items FOR EACH ROW
BEGIN
  IF (SELECT status FROM transfer_requests WHERE id = NEW.request_id) <> 'PENDING_APPROVAL' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REQUEST_LOCKED';
  END IF;
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_items_before_update;
DELIMITER $$
CREATE TRIGGER trg_items_before_update BEFORE UPDATE ON transfer_items FOR EACH ROW
BEGIN
  IF (SELECT status FROM transfer_requests WHERE id = OLD.request_id) <> 'PENDING_APPROVAL' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REQUEST_LOCKED';
  END IF;
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_items_before_delete;
DELIMITER $$
CREATE TRIGGER trg_items_before_delete BEFORE DELETE ON transfer_items FOR EACH ROW
BEGIN
  IF (SELECT status FROM transfer_requests WHERE id = OLD.request_id) <> 'PENDING_APPROVAL' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'REQUEST_LOCKED';
  END IF;
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_export_before_update;
DELIMITER $$
CREATE TRIGGER trg_export_before_update BEFORE UPDATE ON export_slips FOR EACH ROW
BEGIN
  IF OLD.status = 'CONFIRMED' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'SLIP_ALREADY_CONFIRMED';
  END IF;
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_import_before_update;
DELIMITER $$
CREATE TRIGGER trg_import_before_update BEFORE UPDATE ON import_slips FOR EACH ROW
BEGIN
  IF OLD.status = 'CONFIRMED' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'SLIP_ALREADY_CONFIRMED';
  END IF;
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_movements_no_update;
DELIMITER $$
CREATE TRIGGER trg_movements_no_update BEFORE UPDATE ON stock_movements FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'APPEND_ONLY';
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_movements_no_delete;
DELIMITER $$
CREATE TRIGGER trg_movements_no_delete BEFORE DELETE ON stock_movements FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'APPEND_ONLY';
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_audit_no_update;
DELIMITER $$
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_logs FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'APPEND_ONLY';
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS trg_audit_no_delete;
DELIMITER $$
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_logs FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'APPEND_ONLY';
END$$
DELIMITER ;
