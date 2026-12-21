CREATE TABLE IF NOT EXISTS survey_dental_import_ledger (
  ledger_key VARCHAR(64) NOT NULL PRIMARY KEY,
  person_id VARCHAR(32) NOT NULL,
  hn VARCHAR(9) NOT NULL,
  vn VARCHAR(13) NOT NULL,
  screen_date DATE NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  dental_care_id INT,
  dtmain_count INT NOT NULL DEFAULT 0,
  pp_special_count INT NOT NULL DEFAULT 0,
  person_screen_head_id INT,
  imported_at DATETIME NOT NULL,
  policy_version VARCHAR(40) NOT NULL,
  UNIQUE KEY survey_dental_hn_date (hn, screen_date),
  KEY survey_dental_person (person_id),
  KEY survey_dental_vn (vn)
) ENGINE=InnoDB