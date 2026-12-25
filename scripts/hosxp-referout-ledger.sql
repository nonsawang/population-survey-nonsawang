CREATE TABLE IF NOT EXISTS survey_referout_import_ledger (
  ledger_key VARCHAR(64) NOT NULL PRIMARY KEY,
  person_id VARCHAR(64) NOT NULL,
  referral_type VARCHAR(16) NOT NULL,
  hn VARCHAR(9) NOT NULL,
  vn VARCHAR(13) NOT NULL,
  referout_id INT NOT NULL,
  refer_number VARCHAR(10) NOT NULL,
  refer_date DATE NOT NULL,
  refer_hospcode VARCHAR(9) NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  imported_at DATETIME NOT NULL,
  policy_version VARCHAR(40) NOT NULL,
  UNIQUE KEY survey_referout_vn_type (vn, referral_type),
  UNIQUE KEY survey_referout_id_uq (referout_id),
  KEY survey_referout_person (person_id)
) ENGINE=InnoDB
