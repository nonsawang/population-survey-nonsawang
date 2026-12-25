// Bounded automatic LAN reconcile cycle for approved HOSxP referout records (43-Files REFER_HISTORY).
const { fetchApprovedCandidates, runImport } = require('./hosxp-referout-import.cjs');

async function reconcile({
  source,
  config,
  held = new Set(),
  limit = 5,
  fetchCandidatesFn = fetchApprovedCandidates,
  runImportFn = runImport,
} = {}) {
  const maxItems = Math.min(10, Math.max(1, Number(limit) || 5));
  const { candidates = [] } = await fetchCandidatesFn(source, { limit: maxItems });
  const heldSet = held instanceof Set ? held : new Set(Array.isArray(held) ? held : []);

  const eligible = candidates
    .filter((c) => c?.personId && c?.type && !heldSet.has(c.personId))
    .slice(0, maxItems);

  if (eligible.length === 0) {
    return { referout_imported: 0, referout_conflicts: 0 };
  }

  let referout_imported = 0;
  let referout_conflicts = 0;
  let referout_errors = 0;

  for (const c of eligible) {
    try {
      const res = await runImportFn(
        { ...config, HOSXP_IMPORT_ENABLED: 'true' },
        ['--person=' + c.personId, '--type=' + c.type, '--write', '--confirm-referout-write']
      );
      if (res?.mode === 'blocked') {
        return {
          referout_imported,
          referout_conflicts,
          ...(referout_errors ? { referout_errors } : {}),
          referout_blocked: res.reason || 'BLOCKED',
        };
      }
      referout_imported += Number(res?.importedCount || 0);
      referout_conflicts += Number(res?.conflictCount || 0);
    } catch {
      referout_errors += 1;
    }
  }

  return {
    referout_imported,
    referout_conflicts,
    ...(referout_errors ? { referout_errors } : {}),
  };
}

module.exports = { reconcile };
