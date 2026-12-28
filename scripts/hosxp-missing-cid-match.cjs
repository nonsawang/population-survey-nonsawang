#!/usr/bin/env node
// Strictly read-only matcher comparing missing-CID P-... records in Supabase against live HOSxP person/patient.
// Default mode is read-only. Never prints or logs raw 13-digit CIDs.
// Optional flags:
//   --summary-only                                Print aggregate counts only
//   --publish-suggestions                         Insert non-PII HOSXP_MISSING_CID_MATCH logs into activity_logs
//   --apply-high-confidence --confirm-cid-fill    Double-gated fill for exact_name_dob / exact_name_house matches only (checks duplicate CID in Supabase first)

const path = require('node:path');
const mysql = require('mysql2/promise');
const { createClient } = require('@supabase/supabase-js');
const { readEnvFile } = require('./remote-card-station.cjs');
const { requireServiceKey, isAllowedSourceUrl } = require('./lan-service-key.cjs');

function normalizeName(s) {
  return String(s || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeHouse(s) {
  return String(s || '')
    .trim()
    .replace(/\s+/g, '');
}

function normalizeMoo(s) {
  const clean = String(s || '').trim().replace(/^0+/, '');
  return clean || '';
}

function isValidCid(v) {
  const s = String(v || '').trim();
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(s[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(s[12]);
}

function maskCid(v) {
  const s = String(v || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(s)) return '****';
  return `${s[0]}-xxxx-xxxxx-xx-${s[12]}`;
}

function matchMissingCidRows(missingRows = [], hosxpRows = []) {
  const byName = new Map();
  for (const r of hosxpRows) {
    const cid = String(r.cid || '').trim();
    if (!isValidCid(cid)) continue;
    const key = `${normalizeName(r.fname)}|${normalizeName(r.lname)}`;
    if (!key || key === '|') continue;
    if (!byName.has(key)) byName.set(key, []);
    const list = byName.get(key);
    if (!list.some((x) => x.cid === cid)) {
      list.push({
        source: r.source || 'person',
        hosxpPersonId: r.person_id ? String(r.person_id) : '',
        hn: r.hn ? String(r.hn) : '',
        cid,
        maskedCid: maskCid(cid),
        birthdate: String(r.birthdate || '').slice(0, 10),
        house: normalizeHouse(r.house),
        moo: normalizeMoo(r.moo),
        death: r.death || 'N',
      });
    }
  }

  const summary = {
    missingTotal: 0,
    exact_name_dob: 0,
    exact_name_house: 0,
    exact_name_unique: 0,
    exact_name_multi: 0,
    no_match: 0,
    totalMatched: 0,
    byMoo: {},
  };
  const matches = [];

  for (const row of missingRows) {
    summary.missingTotal += 1;
    const mooKey = normalizeMoo(row.moo) || '-';
    if (!summary.byMoo[mooKey]) {
      summary.byMoo[mooKey] = { total: 0, matched: 0, high: 0, remaining: 0 };
    }
    summary.byMoo[mooKey].total += 1;

    const key = `${normalizeName(row.fname)}|${normalizeName(row.lname)}`;
    const cands = byName.get(key) || [];
    if (cands.length === 0) {
      summary.no_match += 1;
      summary.byMoo[mooKey].remaining += 1;
      continue;
    }

    const dob = String(row.birth_date || '').slice(0, 10);
    const house = normalizeHouse(row.house);
    const moo = normalizeMoo(row.moo);

    const dobHit = dob ? cands.find((c) => c.birthdate && c.birthdate === dob) : null;
    const houseHit = house && moo ? cands.find((c) => c.house === house && c.moo === moo) : null;

    let tier = 'exact_name_multi';
    let confidence = 'review';
    let chosen = null;

    if (dobHit) {
      tier = 'exact_name_dob';
      confidence = 'high';
      chosen = dobHit;
    } else if (houseHit) {
      tier = 'exact_name_house';
      confidence = 'high';
      chosen = houseHit;
    } else if (cands.length === 1) {
      tier = 'exact_name_unique';
      confidence = 'medium';
      chosen = cands[0];
    }

    summary[tier] += 1;
    summary.totalMatched += 1;
    summary.byMoo[mooKey].matched += 1;
    if (confidence === 'high') summary.byMoo[mooKey].high += 1;

    matches.push({
      personId: row.person_id,
      moo: mooKey,
      house: normalizeHouse(row.house),
      tier,
      confidence,
      candidateCount: cands.length,
      matchedHn: chosen?.hn || '',
      matchedHosxpPersonId: chosen?.hosxpPersonId || '',
      matchedBirthDate: chosen?.birthdate || '',
      matchedHouse: chosen?.house || '',
      matchedMoo: chosen?.moo || '',
      matchedDeath: chosen?.death || 'N',
      maskedCid: chosen ? chosen.maskedCid : '',
      // Keep raw CID internal-only (never serialized in stdout/logs)
      _rawCidForOptInApply: chosen && confidence === 'high' ? chosen.cid : '',
    });
  }

  return { summary, matches };
}

function sanitizeMatchForOutput(m) {
  const { _rawCidForOptInApply, ...safe } = m;
  return safe;
}

async function runCli(envCfg, args = process.argv.slice(2)) {
  const summaryOnly = args.includes('--summary-only');
  const publishSuggestions = args.includes('--publish-suggestions');
  const applyHighConfidence =
    args.includes('--apply-high-confidence') && args.includes('--confirm-cid-fill');

  const supaUrl = envCfg.SUPABASE_URL || envCfg.NEXT_PUBLIC_SUPABASE_URL;
  const supaKey = envCfg.SUPABASE_SERVICE_ROLE_KEY;
  if (!isAllowedSourceUrl(supaUrl)) throw new Error('INVALID_SUPABASE_URL');
  requireServiceKey(supaKey);

  const supa = createClient(supaUrl, supaKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const [{ data: pRows, error: pErr }, { data: linkRows, error: lErr }] = await Promise.all([
    supa
      .from('population')
      .select(
        'person_id,cid,title,fname,lname,birth_date,moo,house,vhv,residency_type,person_discharge_id,status_model_version'
      )
      .like('person_id', 'P-%')
      .limit(2000),
    supa.from('person_identity_links').select('person_id').like('person_id', 'P-%').limit(2000),
  ]);
  if (pErr || lErr) throw new Error('SUPABASE_READ_FAILED');

  const linkSet = new Set((linkRows || []).map((r) => r.person_id));
  const missingRows = (pRows || []).filter((r) => {
    const d = Number(r.person_discharge_id);
    if ([1, 2, 3].includes(d)) return false;
    if (Number(r.status_model_version) !== 1 && String(r.residency_type) === '4') return false;
    if (linkSet.has(r.person_id)) return false;
    return !isValidCid(r.cid);
  });

  const db = await mysql.createConnection({
    host: envCfg.HOSXP_DB_HOST,
    port: Number(envCfg.HOSXP_DB_PORT || 3306),
    user: envCfg.HOSXP_DB_USER,
    password: envCfg.HOSXP_DB_PASSWORD,
    database: envCfg.HOSXP_DB_NAME,
    dateStrings: true,
    connectTimeout: 8000,
  });

  let hosxpRows = [];
  try {
    await db.query('SET NAMES utf8mb4');
    await db.query('START TRANSACTION READ ONLY');
    const [persons] = await db.query(`
      SELECT 'person' AS source, p.person_id, p.patient_hn AS hn, p.cid, p.fname, p.lname,
             p.birthdate, p.death, h.address AS house, v.village_moo AS moo
      FROM person p
      LEFT JOIN house h ON h.house_id = p.house_id
      LEFT JOIN village v ON v.village_id = h.village_id
      WHERE p.cid IS NOT NULL AND CHAR_LENGTH(p.cid) = 13
    `);
    const [patients] = await db.query(`
      SELECT 'patient' AS source, NULL AS person_id, hn, cid, fname, lname,
             birthday AS birthdate, death, addrpart AS house, moopart AS moo
      FROM patient
      WHERE cid IS NOT NULL AND CHAR_LENGTH(cid) = 13
    `);
    await db.query('COMMIT');
    hosxpRows = [...persons, ...patients];
  } finally {
    await db.end();
  }

  const { summary, matches } = matchMissingCidRows(missingRows, hosxpRows);
  let publishedCount = 0;
  let appliedCount = 0;
  let skippedDuplicateCount = 0;

  if (publishSuggestions && matches.length > 0) {
    const nowIso = new Date().toISOString();
    const logRows = matches
      .filter((m) => m.maskedCid)
      .map((m) => ({
        username: 'lan-missing-cid-matcher',
        action: 'HOSXP_MISSING_CID_MATCH',
        target_id: m.personId,
        details: JSON.stringify({
          tier: m.tier,
          confidence: m.confidence,
          matchedHn: m.matchedHn,
          matchedHosxpPersonId: m.matchedHosxpPersonId,
          maskedCid: m.maskedCid,
          matchedBirthDate: m.matchedBirthDate,
          matchedHouse: m.matchedHouse,
          matchedMoo: m.matchedMoo,
          matchedAt: nowIso,
        }),
      }));
    for (let i = 0; i < logRows.length; i += 100) {
      const { error: insErr } = await supa
        .from('activity_logs')
        .insert(logRows.slice(i, i + 100));
      if (insErr) throw new Error('PUBLISH_SUGGESTIONS_FAILED');
      publishedCount += Math.min(100, logRows.length - i);
    }
  }

  if (applyHighConfidence) {
    for (const m of matches) {
      if (m.confidence !== 'high' || !m._rawCidForOptInApply || m.matchedDeath === 'Y') continue;
      const { data: dups } = await supa
        .from('population')
        .select('person_id')
        .eq('cid', m._rawCidForOptInApply)
        .neq('person_id', m.personId)
        .limit(1);
      if (Array.isArray(dups) && dups.length > 0) {
        skippedDuplicateCount += 1;
        continue;
      }
      const patch = {
        cid: m._rawCidForOptInApply,
        updated_at: new Date().toISOString(),
      };
      const { error: updErr } = await supa
        .from('population')
        .update(patch)
        .eq('person_id', m.personId);
      if (!updErr) {
        appliedCount += 1;
        await supa.from('activity_logs').insert([
          {
            username: 'lan-missing-cid-matcher',
            action: 'MISSING_CID_AUTO_FILLED',
            target_id: m.personId,
            details: JSON.stringify({
              tier: m.tier,
              matchedHn: m.matchedHn,
              maskedCid: m.maskedCid,
              filledAt: new Date().toISOString(),
            }),
          },
        ]);
      }
    }
  }

  const output = {
    mode: applyHighConfidence
      ? 'apply-high-confidence'
      : publishSuggestions
      ? 'publish-suggestions'
      : 'read-only',
    summary,
    publishedCount,
    appliedCount,
    skippedDuplicateCount,
    ...(summaryOnly ? {} : { matches: matches.map(sanitizeMatchForOutput) }),
  };
  return output;
}

if (require.main === module) {
  const envCfg = readEnvFile(path.resolve(__dirname, '../.env.sync'));
  runCli(envCfg)
    .then((out) => {
      console.log(JSON.stringify(out, null, 2));
    })
    .catch((err) => {
      console.error('MISSING_CID_MATCH_FAILED:', err?.message || 'UNKNOWN');
      process.exitCode = 1;
    });
}

module.exports = {
  normalizeName,
  normalizeHouse,
  normalizeMoo,
  isValidCid,
  maskCid,
  matchMissingCidRows,
  sanitizeMatchForOutput,
  runCli,
};
