const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');

(async () => {
  const oa = await import(pathToFileURL(path.join(root, 'lib/line-oa.mjs')).href);
  const sigMod = await import(pathToFileURL(path.join(root, 'lib/line-oa-signature.mjs')).href);

  // 1. Group ID validation
  const validGroupId = 'C' + 'a1b2c3d4'.repeat(4);
  const validRoomId = 'R' + '01234567'.repeat(4);
  assert.equal(oa.isValidLineGroupId(validGroupId), true);
  assert.equal(oa.isValidLineGroupId(validRoomId), true);
  assert.equal(oa.isValidLineGroupId('U' + 'a'.repeat(32)), false);
  assert.equal(oa.isValidLineGroupId('C123'), false);
  assert.equal(oa.isValidLineGroupId('C' + 'z'.repeat(32)), false);

  // 2. HMAC-SHA256 webhook signature verification
  const secret = 'test-channel-secret-123';
  const rawBody = JSON.stringify({ events: [{ type: 'join' }] });
  const goodSig = createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
  assert.equal(sigMod.verifyLineSignature(rawBody, goodSig, secret), true);
  assert.equal(sigMod.verifyLineSignature(rawBody + ' ', goodSig, secret), false);
  assert.equal(sigMod.verifyLineSignature(rawBody, 'bad-sig', secret), false);
  assert.equal(sigMod.verifyLineSignature(rawBody, goodSig, 'wrong-secret'), false);
  assert.equal(sigMod.verifyLineSignature(rawBody, '', secret), false);

  // 3. Message sanitization (strip raw 13-digit CID + length cap)
  const rawCid = '1459900344108';
  const sanitized = oa.sanitizeLinePushText(`ทดสอบ ${rawCid} เสร็จ`);
  assert.ok(!sanitized.includes(rawCid));
  assert.ok(sanitized.includes('[ปกปิดเลขบัตร]'));
  assert.equal(oa.sanitizeLinePushText('ก'.repeat(6000)).length, oa.LINE_MAX_TEXT_LEN);

  // 4. Register command detection
  assert.equal(oa.isGroupRegisterCommand('/ผูกกลุ่ม'), true);
  assert.equal(oa.isGroupRegisterCommand('  /GROUPID  '), true);
  assert.equal(oa.isGroupRegisterCommand('รหัสกลุ่ม'), true);
  assert.equal(oa.isGroupRegisterCommand('สวัสดีครับ'), false);

  // 5. Reconstruct groups from newest-first logs & default picking
  const gAll = 'C' + '0'.repeat(32);
  const gM4 = 'C' + '4'.repeat(32);
  const gRemoved = 'C' + '9'.repeat(32);
  const groups = oa.reconstructLineGroupsFromLogs([
    { target_id: gRemoved, details: JSON.stringify({ groupId: gRemoved, groupName: 'เก่า', active: false }) },
    { target_id: gRemoved, details: JSON.stringify({ groupId: gRemoved, groupName: 'เก่า', active: true }) },
    { target_id: gM4, details: JSON.stringify({ groupId: gM4, groupName: 'กลุ่ม อสม. หมู่ 4', moo: '4', active: true }) },
    { target_id: gAll, details: JSON.stringify({ groupId: gAll, groupName: 'กลุ่มใหญ่ รพ.สต.', moo: '', active: true }) },
    { target_id: gM4, details: JSON.stringify({ groupId: gM4, groupName: 'ชื่อเดิม', moo: '', active: true }) },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].groupId, gAll);
  assert.equal(groups[1].groupId, gM4);
  assert.equal(groups[1].groupName, 'กลุ่ม อสม. หมู่ 4');
  assert.equal(oa.pickDefaultLineGroup(groups, '4').groupId, gM4);
  assert.equal(oa.pickDefaultLineGroup(groups, '2').groupId, gAll);
  assert.equal(oa.pickDefaultLineGroup(groups, '').groupId, gAll);

  // 6. Client module must never reference node:crypto or LINE_CHANNEL_* secrets
  const clientOa = fs.readFileSync(path.join(root, 'lib/line-oa.mjs'), 'utf8');
  assert.ok(!clientOa.includes('node:crypto'));
  for (const rel of ['components/LineOaSettingsCard.jsx', 'components/LineGroupSendModal.jsx']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(!src.includes('process.env.LINE_CHANNEL_'), `${rel} must not read server LINE secrets`);
  }

  // 7. Babel parse checks on all 9 files
  for (const rel of [
    'lib/line-oa.mjs',
    'lib/line-oa-signature.mjs',
    'app/api/line/webhook/route.js',
    'app/api/line/groups/route.js',
    'app/api/line/push/route.js',
    'components/LineOaSettingsCard.jsx',
    'components/LineGroupSendModal.jsx',
    'app/hosxp-review/page.js',
    'components/StaffSurveyOverview.jsx',
    'components/NewPeopleTracker.jsx',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotThrow(
      () => babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: line-oa-push');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
