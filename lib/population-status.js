export const RESIDENCY_TYPES = [
  { code: '0', label: 'มาอาศัยในเขตแต่ไม่อยู่ตามทะเบียนบ้าน เช่น คนเร่ร่อน' },
  { code: '1', label: 'มีชื่อในทะเบียนบ้าน และอยู่อาศัยจริง' },
  { code: '2', label: 'มีชื่อในทะเบียนบ้าน แต่ไม่ได้อยู่อาศัย' },
  { code: '3', label: 'ไม่มีชื่อในทะเบียนบ้าน แต่มาอยู่อาศัย' },
  { code: '4', label: 'บุคคลนอกเขต' },
];
export const DISCHARGE_TYPES = [
  { code: '9', label: 'ยังไม่จำหน่าย' },
  { code: '1', label: 'เสียชีวิต' },
  { code: '2', label: 'ย้าย' },
  { code: '3', label: 'สาบสูญ' },
];
const text = value => String(value ?? '').trim();

export function populationStatus(row) {
  const rawType = text(row.residency_type);
  if (Number(row.status_model_version) !== 1) {
    const legacyDischarge = rawType === '0', deceased = rawType === '4';
    return { residencyType: legacyDischarge || deceased ? '' : rawType, dischargeCode: legacyDischarge ? '' : deceased ? '1' : '9', legacyDischarge, deceased, active: !legacyDischarge && !deceased, needsReview: legacyDischarge || deceased, migrated: false };
  }
  const dischargeCode = text(row.person_discharge_id);
  const knownDischarge = DISCHARGE_TYPES.some(item => item.code === dischargeCode);
  const knownResidency = RESIDENCY_TYPES.some(item => item.code === rawType);
  return { residencyType: rawType, dischargeCode, legacyDischarge: dischargeCode === '' && text(row.legacy_residency_type) === '0', deceased: dischargeCode === '1', active: dischargeCode === '9', needsReview: !knownDischarge || !knownResidency, migrated: true };
}

export function inSurveyScope(row) {
  const state = populationStatus(row);
  return state.active && state.residencyType !== '4';
}

export function statusUpdate(residencyType, dischargeCode) {
  if (residencyType !== '' && !RESIDENCY_TYPES.some(item => item.code === residencyType)) throw new Error('ประเภทอยู่อาศัยไม่ถูกต้อง');
  if (!DISCHARGE_TYPES.some(item => item.code === dischargeCode)) throw new Error('กรุณาเลือกเหตุจำหน่ายตาม HOSxP');
  return { residency_type: residencyType || null, person_discharge_id: Number(dischargeCode), status_model_version: 1 };
}

// Export only a complete, explicitly mapped record. Death/date updates need
// a separate reviewed workflow in HOSxP, not an inferred date or boolean.
export function hosxpStatusPayload(row) {
  const state = populationStatus(row);
  if (!state.migrated || state.needsReview) throw new Error('ต้องตรวจประเภทอยู่อาศัยและเหตุจำหน่ายก่อนส่ง HOSxP');
  return { house_regist_type_id: Number(state.residencyType), person_discharge_id: Number(state.dischargeCode) };
}

export function surveyOutcomeStatus(record) {
  if (!record || typeof record !== 'object') return null;
  const hasMappedFields =
    Object.prototype.hasOwnProperty.call(record, 'residencyType') ||
    Object.prototype.hasOwnProperty.call(record, 'dischargeCode') ||
    Object.prototype.hasOwnProperty.call(record, 'deceased');
  const hasRawFields =
    Object.prototype.hasOwnProperty.call(record, 'residency_type') ||
    Object.prototype.hasOwnProperty.call(record, 'person_discharge_id') ||
    Object.prototype.hasOwnProperty.call(record, 'status_model_version');

  let residencyType = '';
  let dischargeCode = '';
  let deceased = false;

  if (hasRawFields && !hasMappedFields) {
    const state = populationStatus(record);
    residencyType = state.residencyType;
    dischargeCode = state.dischargeCode;
    deceased = state.deceased;
  } else {
    residencyType = text(record.residencyType);
    dischargeCode = text(record.dischargeCode);
    deceased = Boolean(record.deceased) || dischargeCode === '1';
  }

  if (deceased || dischargeCode === '1') {
    return {
      kind: 'deceased',
      isExemptComplete: true,
      icon: '🕊️',
      shortLabel: 'เสียชีวิตแล้ว',
      detailLabel:
        residencyType === '4'
          ? 'เสียชีวิตแล้ว • บุคคลนอกเขต (Type 4) — ถือว่าสำรวจแล้ว'
          : 'เสียชีวิตแล้ว (จำหน่ายในทะเบียน) — ถือว่าสำรวจแล้ว',
      badgeClass: 'bg-danger-subtle text-danger border border-danger-subtle',
    };
  }
  if (dischargeCode === '2') {
    return {
      kind: 'moved_out',
      isExemptComplete: true,
      icon: '🚚',
      shortLabel: 'ย้ายออกไปแล้ว',
      detailLabel: 'จำหน่าย: ย้ายออกไปแล้ว — ถือว่าสำรวจแล้ว',
      badgeClass: 'bg-warning-subtle text-warning-emphasis border border-warning-subtle',
    };
  }
  if (dischargeCode === '3') {
    return {
      kind: 'missing',
      isExemptComplete: true,
      icon: '❓',
      shortLabel: 'สาบสูญ',
      detailLabel: 'จำหน่าย: สาบสูญ — ถือว่าสำรวจแล้ว',
      badgeClass: 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle',
    };
  }
  if (residencyType === '4') {
    return {
      kind: 'outside',
      isExemptComplete: true,
      icon: '🌍',
      shortLabel: 'อยู่นอกเขต (Type 4)',
      detailLabel: 'บุคคลนอกเขตรับผิดชอบ (Type 4) — ถือว่าสำรวจแล้ว',
      badgeClass: 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle',
    };
  }
  return null;
}

export function isSurveyExemptComplete(record) {
  return Boolean(surveyOutcomeStatus(record)?.isExemptComplete);
}
