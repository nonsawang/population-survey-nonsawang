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

async function writeHepAuth(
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
    "SELECT ENGINE FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('visit_pttype','survey_hep_import_ledger','survey_hep_close_ledger')"
  );
  if (engines.length !== 3 || engines.some((r) => (r.ENGINE || r.engine) !== 'InnoDB')) {
    throw Error('TRANSACTION_ENGINE_REQUIRED');
  }

  await db.beginTransaction();
  let committed = false;
  try {
    const [imports] = await db.execute(
      'SELECT vn, person_id FROM survey_hep_import_ledger WHERE vn=? AND person_id=? FOR UPDATE',
      [closure.visit_number, String(personId || '').trim()]
    );
    if (imports.length < 1) throw Error('HEP_VISIT_MISMATCH');

    const [rights] = await db.execute(
      "SELECT auth_code FROM visit_pttype WHERE vn=? AND pttype='PP' FOR UPDATE",
      [closure.visit_number]
    );
    if (rights.length !== 1) throw Error('HEP_RIGHT_ROW_AMBIGUOUS');

    const previous = rights[0].auth_code;
    const replayed = previous === closure.authen_code;
    if (previous !== null && previous !== '' && !replayed) {
      throw Error('EXISTING_AUTH_CODE_CONFLICT');
    }

    if (!replayed) {
      const [result] = await db.execute(
        "UPDATE visit_pttype SET auth_code=? WHERE vn=? AND pttype='PP' AND (auth_code IS NULL OR auth_code='')",
        [closure.authen_code, closure.visit_number]
      );
      if (result.affectedRows !== 1) throw Error('AUTH_WRITE_COUNT_MISMATCH');
    }

    const [saved] = await db.execute(
      "SELECT auth_code FROM visit_pttype WHERE vn=? AND pttype='PP' FOR UPDATE",
      [closure.visit_number]
    );
    if (saved.length !== 1 || saved[0].auth_code !== closure.authen_code) {
      throw Error('AUTH_READBACK_MISMATCH');
    }

    await db.execute(
      "UPDATE survey_hep_close_ledger SET state='written', updated_at=? WHERE id=? AND state IN ('confirmed','written')",
      [bangkokStamp(), closure.id]
    );

    await db.commit();
    committed = true;
    return {
      status: 'written',
      replayed,
      closureId: closure.id,
      vn: closure.visit_number,
      authenCode: closure.authen_code,
      retryCloseAllowed: false,
      exportVerified: false,
    };
  } finally {
    if (!committed) await db.rollback().catch(() => {});
  }
}

module.exports = { writeHepAuth };
