const { randomUUID } = require('node:crypto');

// Accept closure evidence only from a trusted ledger row, never browser JSON.
function bangkokStamp(now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

async function writeThaiMedAuth(
  db,
  { closure, personId, hcode, isolatedTestDatabase = false, allowProduction = false }
) {
  if (!isolatedTestDatabase && !allowProduction) throw Error('AUTH_WRITEBACK_LIVE_DISABLED');
  const expectedZone = allowProduction ? 'production' : 'test';
  if (
    closure?.state !== 'confirmed' ||
    closure.zone !== expectedZone ||
    closure.hcode !== hcode ||
    !closure.id ||
    !closure.seq ||
    !closure.visit_number ||
    typeof closure.authen_code !== 'string' ||
    !closure.authen_code.trim() ||
    closure.authen_code.length > 20 ||
    /\s/.test(closure.authen_code)
  ) {
    throw Error('CONFIRMED_CLOSURE_REQUIRED');
  }

  const [engines] = await db.execute(
    "SELECT ENGINE FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('visit_pttype','ovst','survey_thai_med_import_ledger','survey_thai_med_close_ledger')"
  );
  if (engines.length !== 4 || engines.some((r) => (r.ENGINE || r.engine) !== 'InnoDB')) {
    throw Error('TRANSACTION_ENGINE_REQUIRED');
  }

  await db.beginTransaction();
  let committed = false;
  try {
    const [imports] = await db.execute(
      'SELECT vn, person_id FROM survey_thai_med_import_ledger WHERE vn=? AND person_id=? FOR UPDATE',
      [closure.visit_number, String(personId || '').trim()]
    );
    if (imports.length < 1) throw Error('THAI_MED_VISIT_MISMATCH');

    const [ovsts] = await db.execute(
      'SELECT pttype, hospmain, hospsub, pttypeno, staff FROM ovst WHERE vn=? FOR UPDATE',
      [closure.visit_number]
    );
    if (ovsts.length !== 1 || !String(ovsts[0].pttype || '').trim()) {
      throw Error('THAI_MED_VISIT_MISMATCH');
    }
    const ovst = ovsts[0];
    const pttype = String(ovst.pttype).trim();

    const [rights] = await db.execute(
      'SELECT auth_code FROM visit_pttype WHERE vn=? AND pttype=? FOR UPDATE',
      [closure.visit_number, pttype]
    );
    if (rights.length > 1) throw Error('THAI_MED_RIGHT_ROW_AMBIGUOUS');

    let replayed = false;
    if (rights.length === 0) {
      await db.execute(
        'INSERT INTO visit_pttype (vn, pttype, staff, hospmain, hospsub, pttypeno, pttype_number, auth_code, hos_guid) VALUES (?,?,?,?,?,?,?,?,?)',
        [
          closure.visit_number,
          pttype,
          ovst.staff || '0020',
          ovst.hospmain || null,
          ovst.hospsub || null,
          ovst.pttypeno || null,
          1,
          closure.authen_code,
          '{' + randomUUID().toUpperCase() + '}',
        ]
      );
    } else {
      const previous = rights[0].auth_code;
      replayed = previous === closure.authen_code;
      if (previous !== null && previous !== '' && !replayed) {
        throw Error('EXISTING_AUTH_CODE_CONFLICT');
      }
      if (!replayed) {
        const [result] = await db.execute(
          "UPDATE visit_pttype SET auth_code=? WHERE vn=? AND pttype=? AND (auth_code IS NULL OR auth_code='')",
          [closure.authen_code, closure.visit_number, pttype]
        );
        if (result.affectedRows !== 1) throw Error('AUTH_WRITE_COUNT_MISMATCH');
      }
    }

    const [saved] = await db.execute(
      'SELECT auth_code FROM visit_pttype WHERE vn=? AND pttype=? FOR UPDATE',
      [closure.visit_number, pttype]
    );
    if (saved.length !== 1 || saved[0].auth_code !== closure.authen_code) {
      throw Error('AUTH_READBACK_MISMATCH');
    }

    await db.execute(
      "UPDATE survey_thai_med_close_ledger SET state='written', updated_at=? WHERE id=? AND state IN ('confirmed','written')",
      [bangkokStamp(), closure.id]
    );

    await db.commit();
    committed = true;
    return {
      status: 'written',
      replayed,
      closureId: closure.id,
      vn: closure.visit_number,
      pttype,
      authenCode: closure.authen_code,
      retryCloseAllowed: false,
      exportVerified: false,
    };
  } finally {
    if (!committed) await db.rollback().catch(() => {});
  }
}

module.exports = { writeThaiMedAuth };
