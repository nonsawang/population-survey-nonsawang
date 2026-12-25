const POLICY_VERSION = 'new-person-20261225';

const REQUIRED_SERIALS = Object.freeze(['PCU-HN', 'person_id', 'house_id']);

const DEFAULT_MAPPING = Object.freeze({
  chwpart: '45',
  amppart: '01',
  tmbpart: '03',
  citizenship: '99',
  nationality: '99',
  religion: '01',
  marrystatus: '1',
  defaultOccupation: '001',
  pttypeFallback: '89',
  walkinPttype: 'WA',
  walkinVillageMoo: '0',
  walkinHouseId: 4898,
  hnPadLength: 7,
  staff: 'survey-new-person',
});

function resolveConfig(envCfg = {}) {
  const walkinHouseId = Number(envCfg.HOSXP_NEW_PERSON_WALKIN_HOUSE_ID || DEFAULT_MAPPING.walkinHouseId);
  const hnPadLength = Number(envCfg.HOSXP_NEW_PERSON_HN_PAD_LENGTH || DEFAULT_MAPPING.hnPadLength);
  return {
    policyVersion: POLICY_VERSION,
    requiredSerials: [...REQUIRED_SERIALS],
    mapping: {
      ...DEFAULT_MAPPING,
      pttypeFallback: String(envCfg.HOSXP_NEW_PERSON_PTTYPE_FALLBACK || DEFAULT_MAPPING.pttypeFallback).trim(),
      walkinPttype: String(envCfg.HOSXP_NEW_PERSON_WALKIN_PTTYPE || DEFAULT_MAPPING.walkinPttype).trim(),
      walkinVillageMoo: String(envCfg.HOSXP_NEW_PERSON_WALKIN_MOO ?? DEFAULT_MAPPING.walkinVillageMoo).trim(),
      walkinHouseId: Number.isSafeInteger(walkinHouseId) && walkinHouseId > 0 ? walkinHouseId : DEFAULT_MAPPING.walkinHouseId,
      hnPadLength: Number.isSafeInteger(hnPadLength) && hnPadLength >= 6 && hnPadLength <= 9 ? hnPadLength : DEFAULT_MAPPING.hnPadLength,
      staff: String(envCfg.HOSXP_NEW_PERSON_STAFF || DEFAULT_MAPPING.staff).trim().slice(0, 25) || DEFAULT_MAPPING.staff,
    },
  };
}

module.exports = {
  POLICY_VERSION,
  REQUIRED_SERIALS,
  DEFAULT_MAPPING,
  resolveConfig,
};
