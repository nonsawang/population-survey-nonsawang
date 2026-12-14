// Bounded automatic LAN reconcile cycle for approved Screening 2570 records.
const { fetchApprovedCandidates, runImport } = require('./hosxp-screening2570-import.cjs');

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
    .filter((c) => c?.personId && !heldSet.has(c.personId))
    .slice(0, maxItems);

  if (eligible.length === 0) {
    return { s2570_imported: 0, s2570_conflicts: 0 };
  }

  let s2570_imported = 0;
  let s2570_conflicts = 0;
  let s2570_errors = 0;

  for (const c of eligible) {
    try {
      const res = await runImportFn(
        { ...config, HOSXP_IMPORT_ENABLED: 'true' },
        ['--person=' + c.personId, '--write', '--confirm-screening2570-write']
      );
      if (res?.mode === 'blocked') {
        return {
          s2570_imported,
          s2570_conflicts,
          ...(s2570_errors ? { s2570_errors } : {}),
          s2570_blocked: res.reason || 'BLOCKED',
        };
      }
      s2570_imported += Number(res?.importedCount || 0);
      s2570_conflicts += Number(res?.conflictCount || 0);
    } catch {
      s2570_errors += 1;
    }
  }

  return {
    s2570_imported,
    s2570_conflicts,
    ...(s2570_errors ? { s2570_errors } : {}),
  };
}

module.exports = { reconcile };
