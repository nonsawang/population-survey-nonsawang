const POLICY_VERSION = 'referout-20261225';

const REQUIRED_SERIALS = Object.freeze(['referout_id', 'o_refer_number']);

const DEFAULT_MAPPING = Object.freeze({
  referHospcode: '10708',
  rfrcs: '1',
  referCause: 2,
  referType: 0,
  referPoint: 'OPD',
  department: 'OPD',
  fallbackDepcode: '002',
  fallbackDoctor: '0026',
  fitPdx: 'Z121',
  hepPdx: 'Z115',
  updateMophPhr: 'Y',
});

function resolveConfig(envCfg = {}) {
  const referCauseNum = Number(envCfg.HOSXP_REFEROUT_CAUSE || DEFAULT_MAPPING.referCause);
  return {
    policyVersion: POLICY_VERSION,
    requiredSerials: [...REQUIRED_SERIALS],
    mapping: {
      ...DEFAULT_MAPPING,
      referHospcode: String(envCfg.HOSXP_REFEROUT_HOSPCODE || DEFAULT_MAPPING.referHospcode).trim(),
      rfrcs: String(envCfg.HOSXP_REFEROUT_RFRCS || DEFAULT_MAPPING.rfrcs).trim(),
      referCause: Number.isSafeInteger(referCauseNum) && referCauseNum > 0 ? referCauseNum : DEFAULT_MAPPING.referCause,
      fallbackDoctor: String(envCfg.HOSXP_REFEROUT_DOCTOR || DEFAULT_MAPPING.fallbackDoctor).trim(),
      fallbackDepcode: String(envCfg.HOSXP_REFEROUT_DEPCODE || DEFAULT_MAPPING.fallbackDepcode).trim(),
    },
  };
}

module.exports = {
  POLICY_VERSION,
  REQUIRED_SERIALS,
  DEFAULT_MAPPING,
  resolveConfig,
};
