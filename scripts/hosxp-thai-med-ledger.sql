CREATE TABLE IF NOT EXISTS survey_thai_med_import_ledger (
  ledger_key VARCHAR(64) NOT NULL PRIMARY KEY,
  person_id VARCHAR(64) NOT NULL,
  hn VARCHAR(9) NOT NULL,
  vn VARCHAR(13) NOT NULL,
  screen_date DATE NOT NULL,
  health_med_service_id INT NOT NULL,
  health_med_queue_id INT NOT NULL,
  operation_count INT NOT NULL DEFAULT 0,
  drug_count INT NOT NULL DEFAULT 0,
  total_price DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  in_hospcode_service CHAR(1) NOT NULL DEFAULT 'N',
  payload_hash CHAR(64) NOT NULL,
  imported_at DATETIME NOT NULL,
  policy_version VARCHAR(40) NOT NULL,
  UNIQUE KEY survey_thai_med_hn_date (hn, screen_date),
  KEY survey_thai_med_person (person_id),
  KEY survey_thai_med_vn (vn)
) ENGINE=InnoDB
