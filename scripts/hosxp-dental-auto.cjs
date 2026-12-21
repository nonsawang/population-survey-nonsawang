// Bounded automatic LAN reconcile cycle for approved Dental Screening records.
const { fetchApprovedCandidates, runImport } = require('./hosxp-dental-import.cjs');

async function reconcile({
  source,
  config,
  held = new Set(),
  limit = 5,
  fetchCandidatesFn = fetchApprovedCandidates,
  runImportFn = runImport,
} = {}) {
  const maxItems = Math.min(10, Math.max(1, Number(limit) || 5));
  const { candidates = [], tableMissing = false } = await fetchCandidatesFn(source, { limit: maxItems });
  if (tableMissing) {
    return { dental_imported: 0, dental_conflicts: 0 };
  }
  const heldSet = held instanceof Set ? held : new Set(Array.isArray(held) ? held : []);

  const eligible = candidates
    .filter((c) => c?.personId && !heldSet.has(c.personId))
    .slice(0, maxItems);

  if (eligible.length === 0) {
    return { dental_imported: 0, dental_conflicts: 0 };
  }

  let dental_imported = 0;
  let dental_conflicts = 0;
  let dental_errors = 0;

  for (const c of eligible) {
    try {
      const res = await runImportFn(
        { ...config, HOSXP_IMPORT_ENABLED: 'true' },
        ['--person=' + c.personId, '--write', '--confirm-dental-write']
      );
      if (res?.mode === 'blocked') {
        return {
          dental_imported,
          dental_conflicts,
          ...(dental_errors ? { dental_errors } : {}),
          dental_blocked: res.reason || 'BLOCKED',
        };
      }
      dental_imported += Number(res?.importedCount || 0);
      dental_conflicts += Number(res?.conflictCount || 0);
    } catch {
      dental_errors += 1;
    }
  }

  return {
    dental_imported,
    dental_conflicts,
    ...(dental_errors ? { dental_errors } : {}),
  };
}

module.exports = { reconcile };
