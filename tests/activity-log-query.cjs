const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  // Babel JSX parse check on modified components
  for (const file of ['components/ActivityLogPanel.jsx', 'app/admin/page.js']) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  const { logFilters, activityLogQuery, resolveRoleUsernames } = await import(
    '../lib/activity-log-query.mjs'
  );

  // Existing assertions
  const f = logFilters({ start: '2026-11-16', end: '2026-11-16', username: 'user_1', action: 'LOGIN' });
  assert.equal(f.from, '2026-11-15T17:00:00.000Z');
  assert.equal(f.until, '2026-11-16T17:00:00.000Z');
  assert.equal(f.username, 'user\\_1');
  assert.throws(() => logFilters({ start: '2026-11-17', end: '2026-11-16' }));
  assert.throws(() => logFilters({ start: '2026-02-30' }));
  assert.equal(logFilters({}).from, undefined);

  const calls = [];
  const q = new Proxy(
    {},
    {
      get: (_, name) => (...args) => {
        calls.push([name, ...args]);
        return q;
      },
    }
  );
  activityLogQuery(q, f, 7);
  assert.deepEqual(calls.find((c) => c[0] === 'range'), ['range', 300, 349]);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'order').map((c) => c[1]),
    ['created_at', 'id']
  );
  assert(calls.some((c) => c[0] === 'lt' && c[2] === f.until));

  // Role & specific user resolution tests
  const sampleUsers = [
    { username: 'staff01', role: 'staff', display_name: 'จนท. เอ' },
    { username: 'staff02', role: 'staff', display_name: 'จนท. บี' },
    { username: 'admin', role: 'admin', display_name: 'แอดมิน' },
    { username: 'vhv123456', role: 'vhv', display_name: 'อสม. สมศรี' },
  ];

  assert.deepEqual(resolveRoleUsernames(sampleUsers, '', ''), { usernames: null, impossible: false });
  assert.deepEqual(resolveRoleUsernames(sampleUsers, 'staff', ''), {
    usernames: ['staff01', 'staff02'],
    impossible: false,
  });
  assert.deepEqual(resolveRoleUsernames(sampleUsers, 'staff_admin', ''), {
    usernames: ['staff01', 'staff02', 'admin'],
    impossible: false,
  });
  assert.deepEqual(resolveRoleUsernames(sampleUsers, 'vhv', ''), {
    usernames: ['vhv123456'],
    impossible: false,
  });
  assert.deepEqual(resolveRoleUsernames(sampleUsers, 'manager', ''), {
    usernames: [],
    impossible: true,
  });
  assert.deepEqual(resolveRoleUsernames(sampleUsers, 'staff', 'staff02'), {
    usernames: ['staff02'],
    impossible: false,
  });

  // activityLogQuery applies .in('username', ...) when usernames is populated
  const staffResolved = resolveRoleUsernames(sampleUsers, 'staff', '');
  const staffFilters = logFilters({ ...staffResolved });
  const staffCalls = [];
  const staffQ = new Proxy(
    {},
    {
      get: (_, name) => (...args) => {
        staffCalls.push([name, ...args]);
        return staffQ;
      },
    }
  );
  activityLogQuery(staffQ, staffFilters, 1);
  assert.deepEqual(
    staffCalls.find((c) => c[0] === 'in'),
    ['in', 'username', ['staff01', 'staff02']]
  );

  console.log(
    'PASS Thai date boundaries, invalid dates, literal search, stable ordering, pagination beyond 300, role/staff username filtering, JSX parse'
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
