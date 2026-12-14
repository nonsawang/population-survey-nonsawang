// Atomic DM/HT PCU (person_dmht_*) payload builder and transactional writer for HOSxP.
const defaultCfg = require('./hosxp-screening2570-config.cjs');

function numPos(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const SYMPTOM_NHSO_COLUMNS = Object.freeze([
  ['s1', 'history_leg_dm_operation'],
  ['s2', 'history_water_thirst'],
  ['s3', 'history_eat_thin'],
  ['s4', 'history_lip_disease'],
  ['s5', 'history_eye_blur'],
  ['s6', 'black_axilla'],
  ['s7', 'history_deliver_over_4kg'],
  ['s8', 'history_urine_night'],
  ['s9', 'history_weight_lost'],
  ['s10', 'history_skin_genital_itch'],
  ['s11', 'history_hand_leg_nerve'],
  ['s12', 'history_high_fpg_ogtt'],
]);

const EXERCISE_TYPE_MAP = Object.freeze({
  none: 1,
  lt_3_per_week: 2,
  '3_per_week': 3,
  gt_3_per_week: 4,
  daily_30m: 5,
});

function buildDmhtPayload({
  formData = {},
  vitals = {},
  ageYears,
  sex = '2',
  screenDate,
  time,
  cfg = defaultCfg,
} = {}) {
  if (!cfg?.mapping?.writeDmht) {
    return { eligible: false, reason: 'disabled' };
  }
  const ageNum = Number(ageYears);
  if (!Number.isFinite(ageNum) || ageNum < 35) {
    return { eligible: false, reason: 'age_under_35' };
  }

  const s1 = formData?.s1 || {};
  const s2 = formData?.s2 || {};
  const s3 = formData?.s3 || {};

  const sbp1 = numPos(s2.sbp1);
  const dbp1 = numPos(s2.dbp1);
  const sbp2 = numPos(s2.sbp2);
  const dbp2 = numPos(s2.dbp2);
  const bp1Valid = sbp1 !== null && dbp1 !== null;
  const bp2Valid = sbp2 !== null && dbp2 !== null;

  const activeBps = bp2Valid ? sbp2 : bp1Valid ? sbp1 : numPos(vitals?.bps);
  const activeBpd = bp2Valid ? dbp2 : bp1Valid ? dbp1 : numPos(vitals?.bpd);
  const hasBp = activeBps !== null && activeBpd !== null;

  const dtx = numPos(s3.dtxMgDl);
  const fasting = s3.fastingType !== 'postprandial';
  const hasDtx = dtx !== null;

  if (!hasBp && !hasDtx) {
    return { eligible: false, reason: 'no_dmht_measurements' };
  }

  const bw = numPos(vitals?.bw) ?? numPos(s1.weightKg);
  const height = numPos(vitals?.height) ?? numPos(s1.heightCm);
  const waist = numPos(vitals?.waist) ?? numPos(s1.waistCm);
  const bmi =
    numPos(vitals?.bmi) ??
    (bw !== null && height !== null && height > 40
      ? Math.round((bw / (height / 100) ** 2) * 10) / 10
      : null);

  const isMale = String(sex) === '1';
  const pc = formData?.personalChronic || {};
  const fc = formData?.familyChronic || {};
  const ps = formData?.pastSymptoms || {};

  let dmRiskCount = 0;
  for (const [k] of SYMPTOM_NHSO_COLUMNS) {
    if (ps[k]) dmRiskCount += 1;
  }

  let dmScreenScore = 0;
  if (ageNum >= 50) dmScreenScore += 2;
  else if (ageNum >= 45) dmScreenScore += 1;
  if (isMale) dmScreenScore += 2;
  if (bmi !== null) {
    if (bmi >= 27.5) dmScreenScore += 5;
    else if (bmi >= 23) dmScreenScore += 3;
  }
  if (waist !== null && (isMale ? waist >= 90 : waist >= 80)) dmScreenScore += 2;
  if (pc.ht || (hasBp && (activeBps >= 140 || activeBpd >= 90))) dmScreenScore += 2;
  if (fc.dm) dmScreenScore += 4;

  let dmStatusId = 1;
  if (pc.dm) dmStatusId = 4;
  else if (hasDtx && ((fasting && dtx >= 126) || (!fasting && dtx >= 200))) dmStatusId = 3;
  else if (
    (hasDtx && ((fasting && dtx >= 100) || (!fasting && dtx >= 140))) ||
    dmScreenScore >= 6
  ) {
    dmStatusId = 2;
  }

  let htStatusId = 1;
  if (pc.ht) htStatusId = 5;
  else if (hasBp && (activeBps >= 140 || activeBpd >= 90)) htStatusId = 4;
  else if (hasBp && (activeBps >= 130 || activeBpd >= 85)) htStatusId = 3;
  else if (fc.ht || (bmi !== null && bmi >= 25) || formData?.s8?.status === 'current') {
    htStatusId = 2;
  }

  const obesityStatusId =
    (bmi !== null && bmi >= 25) ||
    (waist !== null && (isMale ? waist >= 90 : waist >= 80))
      ? 2
      : 1;

  let manageTypeId = 1;
  if (pc.dm || pc.ht) manageTypeId = 4;
  else if (dmStatusId === 3 || htStatusId === 4) manageTypeId = 3;
  else if (dmStatusId === 2 || htStatusId === 3 || obesityStatusId === 2) manageTypeId = 2;

  const screenDateTime = `${screenDate} ${time}`;
  const bpsInt = hasBp ? Math.round(activeBps) : null;
  const bpdInt = hasBp ? Math.round(activeBpd) : null;
  const dtxInt = hasDtx ? Math.round(dtx) : null;

  const summaryFields = {
    person_dm_screen_status_id: dmStatusId,
    person_ht_screen_status_id: htStatusId,
    person_obesity_screen_status_id: obesityStatusId,
    person_stroke_screen_status_id: 1,
    person_mi_screen_status_id: 1,
    person_dmht_manage_type_id: manageTypeId,
    dm_screen_score: dmScreenScore,
    dm_risk_count: dmRiskCount,
    dm_patient: pc.dm ? 'Y' : null,
    ht_patient: pc.ht ? 'Y' : null,
    last_screen_datetime: screenDateTime,
    status_active: 'Y',
    online_send: 'N',
    online_send_hospcode: '',
    person_age_y: Math.trunc(ageNum),
  };

  const headFields = {
    screen_date: screenDate,
    screen_time: time,
    dm_risk_count: dmRiskCount,
    staff: 'lan-auto',
    body_height: height,
    body_weight: bw,
    waist,
    bmi,
    last_bps: bpsInt,
    last_bpd: bpdInt,
    cormobidity_count: 0,
    last_fgc: fasting && dtxInt !== null ? dtxInt : null,
    last_fgc_no_food_limit: !fasting && dtxInt !== null ? dtxInt : null,
    dm_screen_score: dmScreenScore,
    age_y: Math.trunc(ageNum),
    in_hospital: cfg.mapping.servicePlaceTypeId === 1 ? 'Y' : 'N',
    doctor_code: cfg.mapping.doctor,
    screen_hospcode: cfg.mapping.destHospcode,
  };

  const smokingStatus = String(formData?.s8?.status || '').trim();
  const drinkingStatus = String(formData?.s9?.status || '').trim();
  const exFreq = String(formData?.s10?.frequency || '').trim();

  const nhsoFields = {
    family_parent_dm_disease: fc.dm ? 'Y' : 'N',
    family_parent_ht_disease: fc.ht ? 'Y' : 'N',
    family_parent_copd_disease: fc.copd ? 'Y' : 'N',
    family_parent_unknown_disease: 'N',
    family_relate_unknown_disease: 'Y',
    history_dm_disease: pc.dm ? 'Y' : 'N',
    history_ht_disease: pc.ht ? 'Y' : 'N',
    history_heart_disease: pc.cad ? 'Y' : 'N',
    present_smoking: smokingStatus ? (smokingStatus === 'current' ? 'Y' : 'N') : null,
    present_smoking_and_stop: smokingStatus ? (smokingStatus === 'quit' ? 'Y' : 'N') : null,
    present_non_smoking: smokingStatus ? (smokingStatus === 'never' ? 'Y' : 'N') : null,
    present_drinking_alcohol: drinkingStatus ? (drinkingStatus === 'current' ? 'Y' : 'N') : null,
    present_drinking_once_and_stop: drinkingStatus
      ? drinkingStatus === 'quit_1y'
        ? 'Y'
        : 'N'
      : null,
    present_non_drinking_alcohol: drinkingStatus
      ? drinkingStatus === 'never'
        ? 'Y'
        : 'N'
      : null,
    present_exercise_type_id: Object.hasOwn(EXERCISE_TYPE_MAP, exFreq)
      ? EXERCISE_TYPE_MAP[exFreq]
      : null,
  };
  for (const [k, col] of SYMPTOM_NHSO_COLUMNS) {
    nhsoFields[col] = ps[k] ? 'Y' : 'N';
  }

  const bpReadings = [];
  if (bp1Valid) {
    bpReadings.push({ screen_no: 1, bps: Math.round(sbp1), bpd: Math.round(dbp1) });
  }
  if (bp2Valid) {
    bpReadings.push({
      screen_no: bpReadings.length + 1,
      bps: Math.round(sbp2),
      bpd: Math.round(dbp2),
    });
  }
  if (bpReadings.length === 0 && hasBp) {
    bpReadings.push({ screen_no: 1, bps: bpsInt, bpd: bpdInt });
  }

  const fgcReading =
    dtxInt !== null
      ? {
          screen_datetime: screenDateTime,
          fgc_result: dtxInt,
          food_limit: fasting ? 'Y' : 'N',
        }
      : null;

  return {
    eligible: true,
    dmStatusId,
    htStatusId,
    obesityStatusId,
    manageTypeId,
    dmScreenScore,
    dmRiskCount,
    summaryFields,
    headFields,
    nhsoFields,
    bpReadings,
    fgcReading,
  };
}

async function writeDmhtInTransaction(
  db,
  {
    hosxpPersonId,
    cid,
    villageId = null,
    houseId = null,
    seqId = null,
    fiscalYear,
    payload,
    serialFn,
    insertFn,
    guidFn,
  }
) {
  if (!payload?.eligible) {
    return {
      dmhtStatus: payload?.reason || 'not_eligible',
      dmhtSummaryId: null,
      dmhtHeadId: null,
    };
  }

  const [existingRows] = await db.execute(
    'SELECT person_dmht_screen_summary_id,last_screen_datetime FROM person_dmht_screen_summary WHERE person_id=? AND bdg_year=? FOR UPDATE',
    [hosxpPersonId, fiscalYear]
  );

  let summaryId;
  if (existingRows.length > 0) {
    summaryId = existingRows[0].person_dmht_screen_summary_id;
    if (existingRows[0].last_screen_datetime) {
      return {
        dmhtStatus: 'skipped_already_screened',
        dmhtSummaryId: summaryId,
        dmhtHeadId: null,
      };
    }

    const [existingHeads] = await db.execute(
      'SELECT person_dmht_risk_screen_head_id FROM person_dmht_risk_screen_head WHERE person_dmht_screen_summary_id=? LIMIT 1 FOR UPDATE',
      [summaryId]
    );
    if (existingHeads.length > 0) {
      return {
        dmhtStatus: 'skipped_already_screened',
        dmhtSummaryId: summaryId,
        dmhtHeadId: existingHeads[0].person_dmht_risk_screen_head_id,
      };
    }

    const sf = payload.summaryFields;
    await db.execute(
      `UPDATE person_dmht_screen_summary
       SET person_dm_screen_status_id=?,person_ht_screen_status_id=?,person_obesity_screen_status_id=?,
           person_stroke_screen_status_id=?,person_mi_screen_status_id=?,person_dmht_manage_type_id=?,
           dm_screen_score=?,dm_risk_count=?,dm_patient=?,ht_patient=?,last_screen_datetime=?,
           status_active=?,online_send=?,online_send_hospcode=?,person_age_y=?,fake_seq_id=COALESCE(?,fake_seq_id)
       WHERE person_dmht_screen_summary_id=?`,
      [
        sf.person_dm_screen_status_id,
        sf.person_ht_screen_status_id,
        sf.person_obesity_screen_status_id,
        sf.person_stroke_screen_status_id,
        sf.person_mi_screen_status_id,
        sf.person_dmht_manage_type_id,
        sf.dm_screen_score,
        sf.dm_risk_count,
        sf.dm_patient,
        sf.ht_patient,
        sf.last_screen_datetime,
        sf.status_active,
        sf.online_send,
        sf.online_send_hospcode,
        sf.person_age_y,
        seqId,
        summaryId,
      ]
    );
  } else {
    summaryId = await serialFn(db, 'person_dmht_screen_summary_id');
    await insertFn(db, 'person_dmht_screen_summary', {
      person_dmht_screen_summary_id: summaryId,
      person_id: hosxpPersonId,
      bdg_year: fiscalYear,
      village_id: villageId ?? null,
      house_id: houseId ?? null,
      cid,
      fake_seq_id: seqId ?? null,
      hos_guid: guidFn(),
      ...payload.summaryFields,
    });
  }

  const headId = await serialFn(db, 'person_dmht_risk_screen_head_id');
  await insertFn(db, 'person_dmht_risk_screen_head', {
    person_dmht_risk_screen_head_id: headId,
    person_dmht_screen_summary_id: summaryId,
    hos_guid: guidFn(),
    ...payload.headFields,
  });

  const [existingNhso] = await db.execute(
    'SELECT person_dmht_nhso_screen_id FROM person_dmht_nhso_screen WHERE person_dmht_screen_summary_id=? LIMIT 1 FOR UPDATE',
    [summaryId]
  );
  if (existingNhso.length === 0) {
    const nhsoId = await serialFn(db, 'person_dmht_nhso_screen_id');
    await insertFn(db, 'person_dmht_nhso_screen', {
      person_dmht_nhso_screen_id: nhsoId,
      person_dmht_screen_summary_id: summaryId,
      hos_guid: guidFn(),
      ...payload.nhsoFields,
    });
  }

  for (const bp of payload.bpReadings || []) {
    const bpId = await serialFn(db, 'person_ht_risk_bp_screen_id');
    await insertFn(db, 'person_ht_risk_bp_screen', {
      person_ht_risk_bp_screen_id: bpId,
      person_dmht_risk_screen_head_id: headId,
      screen_no: bp.screen_no,
      bps: bp.bps,
      bpd: bp.bpd,
      hos_guid: guidFn(),
    });
  }

  if (payload.fgcReading) {
    const fgcId = await serialFn(db, 'person_dm_fgc_screen_id');
    await insertFn(db, 'person_dm_fgc_screen', {
      person_dm_fgc_screen_id: fgcId,
      person_dmht_risk_screen_head_id: headId,
      screen_datetime: payload.fgcReading.screen_datetime,
      fgc_result: payload.fgcReading.fgc_result,
      food_limit: payload.fgcReading.food_limit,
      hos_guid: guidFn(),
    });
  }

  const [savedHead] = await db.execute(
    'SELECT person_dmht_risk_screen_head_id,person_dmht_screen_summary_id FROM person_dmht_risk_screen_head WHERE person_dmht_risk_screen_head_id=? AND person_dmht_screen_summary_id=?',
    [headId, summaryId]
  );
  if (savedHead.length !== 1) {
    throw new Error('DMHT_READBACK_MISMATCH');
  }

  return {
    dmhtStatus: 'written',
    dmhtSummaryId: summaryId,
    dmhtHeadId: headId,
  };
}

module.exports = {
  SYMPTOM_NHSO_COLUMNS,
  EXERCISE_TYPE_MAP,
  buildDmhtPayload,
  writeDmhtInTransaction,
};
