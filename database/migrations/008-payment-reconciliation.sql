ALTER TABLE payment_attempts
  ADD COLUMN gateway_returned_at DATETIME NULL,
  ADD COLUMN gateway_next_query_at DATETIME NULL,
  ADD COLUMN gateway_query_error VARCHAR(500) NULL,
  ADD INDEX ix_payment_reconciliation(method,status,gateway_next_query_at);
