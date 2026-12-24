CREATE TABLE IF NOT EXISTS survey_hep_import_ledger (
  ledger_key VARCHAR(64) NOT NULL PRIMARY KEY,
  person_id VARCHAR(32) NOT NULL,
  virus_type VARCHAR(8) NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  vn VARCHAR(13) NOT NULL,
  hn VARCHAR(9) NOT NULL,
  screen_date DATE NOT NULL,
  lab_order_number INT NOT NULL,
  lab_result VARCHAR(20) NOT NULL,
  pp_special_code VARCHAR(16) NOT NULL,
  fee_code VARCHAR(20) NOT NULL,
  imported_at DATETIME NOT NULL,
  policy_version VARCHAR(40) NOT NULL,
  UNIQUE KEY survey_hep_hn_virus_date (hn, virus_type, screen_date),
  KEY survey_hep_person (person_id),
  KEY survey_hep_vn (vn)
) ENGINE=InnoDB
