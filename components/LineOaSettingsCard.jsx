'use client';
import { useCallback, useEffect, useState } from 'react';
import { VALID_MOOS } from '@/lib/utils';

const MESSAGE_TYPE_LABELS = {
  survey_overview: 'สรุปทุกหมู่',
  survey_village: 'สรุปรายหมู่',
  survey_partial: 'เก็บตกบ้านบางส่วน',
  survey_vhv: 'แจ้งงานราย อสม.',
  missing_cid: 'ตามเลขบัตร 13 หลัก',
  test: 'ทดสอบการส่ง',
  general: 'ข้อความทั่วไป',
};

export default function LineOaSettingsCard() {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState({
    configured: false,
    hasAccessToken: false,
    hasChannelSecret: false,
    quota: null,
    groups: [],
    history: [],
  });
  const [botInfo, setBotInfo] = useState(null);
  const [testing, setTesting] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Manual group form
  const [manualOpen, setManualOpen] = useState(false);
  const [manualId, setManualId] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualMoo, setManualMoo] = useState('');
  const [editDrafts, setEditDrafts] = useState({});

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/line/webhook`
      : 'https://population-survey-nonsawang.vercel.app/api/line/webhook';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/line/groups?includeQuota=1', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'โหลดข้อมูล LINE OA ไม่สำเร็จ');
      }
      setStatus(json);
      const drafts = {};
      for (const g of json.groups || []) {
        drafts[g.groupId] = { groupName: g.groupName, moo: g.moo || '' };
      }
      setEditDrafts(drafts);
    } catch (err) {
      setError(err?.message || 'โหลดข้อมูล LINE OA ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const copyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      if (typeof window !== 'undefined') window.prompt('คัดลอก Webhook URL:', webhookUrl);
    }
  };

  const testBot = async () => {
    setTesting(true);
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/line/groups', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test_bot' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'ทดสอบเชื่อมต่อไม่สำเร็จ');
      setBotInfo(json.bot);
      if (json.quota) setStatus((prev) => ({ ...prev, quota: json.quota }));
      setNotice(`✅ เชื่อมต่อ Bot สำเร็จ: ${json.bot?.displayName || '-'} (${json.bot?.basicId || ''})`);
    } catch (err) {
      setError(err?.message || 'ทดสอบเชื่อมต่อไม่สำเร็จ');
    } finally {
      setTesting(false);
    }
  };

  const upsertGroup = async ({ groupId, groupName, moo }) => {
    setBusyId(`save:${groupId}`);
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/line/groups', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upsert', groupId, groupName, moo }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'บันทึกกลุ่มไม่สำเร็จ');
      setNotice(`✅ บันทึกกลุ่ม "${json.group.groupName}" เรียบร้อยแล้ว`);
      setManualId('');
      setManualName('');
      setManualMoo('');
      setManualOpen(false);
      await load();
    } catch (err) {
      setError(err?.message || 'บันทึกกลุ่มไม่สำเร็จ');
    } finally {
      setBusyId('');
    }
  };

  const removeGroup = async (group) => {
    if (!window.confirm(`ต้องการนำกลุ่ม "${group.groupName}" ออกจากรายการส่งหรือไม่?`)) return;
    setBusyId(`del:${group.groupId}`);
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/line/groups', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove', groupId: group.groupId, groupName: group.groupName }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'ลบกลุ่มไม่สำเร็จ');
      setNotice(`นำกลุ่ม "${group.groupName}" ออกจากรายการแล้ว`);
      await load();
    } catch (err) {
      setError(err?.message || 'ลบกลุ่มไม่สำเร็จ');
    } finally {
      setBusyId('');
    }
  };

  const sendTestPush = async (group) => {
    setBusyId(`test:${group.groupId}`);
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/line/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          groupId: group.groupId,
          groupName: group.groupName,
          moo: group.moo || '',
          messageType: 'test',
          message: `✅ ทดสอบส่งข้อความจากระบบสุขภาพโนนสว่างไปยังกลุ่ม "${group.groupName}" สำเร็จครับ`,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'ส่งข้อความทดสอบไม่สำเร็จ');
      setNotice(`📨 ส่งข้อความทดสอบเข้ากลุ่ม "${group.groupName}" สำเร็จแล้ว`);
      await load();
    } catch (err) {
      setError(err?.message || 'ส่งข้อความทดสอบไม่สำเร็จ');
    } finally {
      setBusyId('');
    }
  };

  const quota = status.quota;
  const quotaPct =
    quota && Number.isFinite(quota.limit) && quota.limit > 0
      ? Math.min(100, Math.round(((quota.used || 0) / quota.limit) * 100))
      : null;

  return (
    <section className="card border-0 shadow-sm mb-4" style={{ borderRadius: 16 }}>
      <div
        className="card-header text-white py-3 px-4 d-flex flex-wrap justify-content-between align-items-center gap-2"
        style={{ background: '#06c755', borderRadius: '16px 16px 0 0' }}
      >
        <div>
          <h5 className="fw-bold mb-0">💬 เชื่อมต่อ LINE Official Account (Messaging API)</h5>
          <small className="opacity-75">ส่งข้อความสรุปงานสำรวจและตามเลขบัตรเข้ากลุ่ม LINE อสม. จากหน้าเว็บโดยตรง</small>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-light rounded-pill px-3 fw-bold"
          disabled={loading}
          onClick={load}
        >
          {loading ? 'กำลังโหลด…' : '🔄 รีเฟรช'}
        </button>
      </div>

      <div className="card-body p-3 p-md-4">
        {notice && <div className="alert alert-success small py-2 mb-3" role="status">{notice}</div>}
        {error && <div className="alert alert-danger small py-2 mb-3" role="alert">{error}</div>}

        {/* Env Status & Quota */}
        <div className="row g-3 mb-3">
          <div className="col-12 col-md-7">
            <div className="border rounded-3 p-3 h-100 bg-light">
              <div className="fw-bold small mb-2">สถานะการตั้งค่าบนเซิร์ฟเวอร์ (Vercel Environment Variables)</div>
              <div className="d-flex flex-wrap gap-2 mb-2">
                <span className={`badge px-2 py-1 ${status.hasAccessToken ? 'bg-success' : 'bg-danger'}`}>
                  {status.hasAccessToken ? '✅' : '❌'} LINE_CHANNEL_ACCESS_TOKEN
                </span>
                <span className={`badge px-2 py-1 ${status.hasChannelSecret ? 'bg-success' : 'bg-warning text-dark'}`}>
                  {status.hasChannelSecret ? '✅' : '⚠️'} LINE_CHANNEL_SECRET (Webhook)
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline-success bg-white fw-bold rounded-pill px-3"
                disabled={testing || !status.hasAccessToken}
                onClick={testBot}
              >
                {testing ? 'กำลังทดสอบ…' : '🔌 ทดสอบเชื่อมต่อ Bot (ไม่เสียโควตา)'}
              </button>
              {botInfo && (
                <div className="small text-success fw-semibold mt-2">
                  Bot: {botInfo.displayName} {botInfo.basicId && `(${botInfo.basicId})`}
                </div>
              )}
            </div>
          </div>

          <div className="col-12 col-md-5">
            <div className="border rounded-3 p-3 h-100 bg-light">
              <div className="fw-bold small mb-2">โควตาข้อความ Push เดือนนี้</div>
              {quota ? (
                <>
                  <div className="fs-5 fw-bold text-dark">
                    {Number(quota.used || 0).toLocaleString('th-TH')}
                    {quota.limit !== null && (
                      <span className="fs-6 fw-normal text-muted"> / {quota.limit.toLocaleString('th-TH')} ข้อความ</span>
                    )}
                  </div>
                  {quotaPct !== null && (
                    <div className="progress mt-2" style={{ height: 8 }}>
                      <div
                        className={`progress-bar ${quotaPct >= 85 ? 'bg-danger' : quotaPct >= 60 ? 'bg-warning' : 'bg-success'}`}
                        style={{ width: `${quotaPct}%` }}
                      />
                    </div>
                  )}
                </>
              ) : (
                <div className="small text-muted">
                  {status.hasAccessToken ? 'กด "รีเฟรช" หรือ "ทดสอบเชื่อมต่อ Bot" เพื่อดูโควตา' : 'ตั้งค่า Access Token ก่อนใช้งาน (แพ็กเกจฟรี 300 ข้อความ/เดือน)'}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Webhook URL & Setup Guide */}
        <div className="border rounded-3 p-3 mb-4 bg-white">
          <div className="fw-bold small mb-1">Webhook URL สำหรับตั้งค่าใน LINE Developers Console</div>
          <div className="input-group input-group-sm mb-2">
            <input type="text" readOnly className="form-control font-monospace bg-light" value={webhookUrl} />
            <button type="button" className="btn btn-outline-primary fw-semibold" onClick={copyWebhook}>
              {copiedWebhook ? '✓ คัดลอกแล้ว' : '📋 คัดลอก URL'}
            </button>
          </div>
          <details className="small text-muted">
            <summary className="fw-semibold text-primary" style={{ cursor: 'pointer' }}>
              📖 ขั้นตอนเปิดใช้งานครั้งแรก (4 ขั้นตอน)
            </summary>
            <ol className="mb-0 mt-2 ps-3">
              <li>ไปที่ LINE Developers Console → Messaging API Channel → ตั้งค่า <code>LINE_CHANNEL_ACCESS_TOKEN</code> และ <code>LINE_CHANNEL_SECRET</code> ใน Vercel Environment Variables แล้ว Redeploy</li>
              <li>นำ Webhook URL ด้านบนไปใส่ในช่อง Webhook URL แล้วกด Verify + เปิด <strong>Use webhook</strong> และเปิด <strong>Allow bot to join group chats</strong></li>
              <li>เชิญ Bot เข้ากลุ่ม LINE อสม. (เช่น กลุ่มรวม หรือกลุ่มประจำหมู่)</li>
              <li>พิมพ์คำว่า <code>/ผูกกลุ่ม</code> ในกลุ่มนั้น ระบบจะผูกกลุ่มให้อัตโนมัติ (ไม่เสียโควตาข้อความ Push) แล้วกลับมากำหนดหมู่บ้านด้านล่าง</li>
            </ol>
          </details>
        </div>

        {/* Registered Groups */}
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <h6 className="fw-bold mb-0">กลุ่ม LINE ที่ผูกแล้ว ({status.groups.length} กลุ่ม)</h6>
          <button
            type="button"
            className="btn btn-sm btn-outline-primary rounded-pill px-3"
            onClick={() => setManualOpen((v) => !v)}
          >
            {manualOpen ? 'ปิดฟอร์มเพิ่มเอง' : '➕ เพิ่ม Group ID เอง'}
          </button>
        </div>

        {manualOpen && (
          <form
            className="border rounded-3 p-3 bg-light mb-3"
            onSubmit={(e) => {
              e.preventDefault();
              upsertGroup({ groupId: manualId, groupName: manualName, moo: manualMoo });
            }}
          >
            <div className="row g-2 align-items-end">
              <div className="col-12 col-md-5">
                <label className="form-label small fw-semibold mb-1">Group ID (ขึ้นต้น C หรือ R + 32 ตัว)</label>
                <input
                  type="text"
                  required
                  className="form-control form-control-sm font-monospace"
                  placeholder="C1234567890abcdef1234567890abcdef"
                  value={manualId}
                  onChange={(e) => setManualId(e.target.value)}
                />
              </div>
              <div className="col-7 col-md-3">
                <label className="form-label small fw-semibold mb-1">ชื่อกลุ่ม (สำหรับจำ)</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="เช่น กลุ่ม อสม. หมู่ 4"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                />
              </div>
              <div className="col-5 col-md-2">
                <label className="form-label small fw-semibold mb-1">หมู่บ้าน</label>
                <select
                  className="form-select form-select-sm"
                  value={manualMoo}
                  onChange={(e) => setManualMoo(e.target.value)}
                >
                  <option value="">ทุกหมู่ (รวม)</option>
                  {VALID_MOOS.map((m) => (
                    <option key={m} value={m}>หมู่ {m}</option>
                  ))}
                </select>
              </div>
              <div className="col-12 col-md-2">
                <button type="submit" className="btn btn-sm btn-primary w-100 fw-bold" disabled={busyId.startsWith('save:')}>
                  💾 บันทึก
                </button>
              </div>
            </div>
          </form>
        )}

        {status.groups.length === 0 ? (
          <div className="border rounded-3 p-4 text-center text-muted small mb-4">
            ยังไม่มีกลุ่ม LINE ที่ผูกไว้ — เชิญ Bot เข้ากลุ่มแล้วพิมพ์ <code>/ผูกกลุ่ม</code> หรือกด &ldquo;เพิ่ม Group ID เอง&rdquo;
          </div>
        ) : (
          <div className="table-responsive mb-4">
            <table className="table table-sm align-middle small">
              <thead className="table-light">
                <tr>
                  <th>ชื่อกลุ่ม</th>
                  <th>หมู่บ้านที่รับผิดชอบ</th>
                  <th>Group ID</th>
                  <th className="text-end">จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {status.groups.map((g) => {
                  const d = editDrafts[g.groupId] || { groupName: g.groupName, moo: g.moo || '' };
                  return (
                    <tr key={g.groupId}>
                      <td style={{ minWidth: 160 }}>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          value={d.groupName}
                          onChange={(e) =>
                            setEditDrafts((prev) => ({
                              ...prev,
                              [g.groupId]: { ...d, groupName: e.target.value },
                            }))
                          }
                        />
                      </td>
                      <td style={{ minWidth: 120 }}>
                        <select
                          className="form-select form-select-sm"
                          value={d.moo}
                          onChange={(e) =>
                            setEditDrafts((prev) => ({
                              ...prev,
                              [g.groupId]: { ...d, moo: e.target.value },
                            }))
                          }
                        >
                          <option value="">ทุกหมู่ (รวม)</option>
                          {VALID_MOOS.map((m) => (
                            <option key={m} value={m}>หมู่ {m}</option>
                          ))}
                        </select>
                      </td>
                      <td className="font-monospace text-muted" style={{ fontSize: '.72rem' }}>
                        {g.groupId.slice(0, 8)}…{g.groupId.slice(-4)}
                      </td>
                      <td className="text-end text-nowrap">
                        <div className="d-inline-flex gap-1">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary"
                            disabled={busyId === `save:${g.groupId}`}
                            onClick={() => upsertGroup({ groupId: g.groupId, groupName: d.groupName, moo: d.moo })}
                          >
                            บันทึก
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-success"
                            disabled={busyId === `test:${g.groupId}` || !status.hasAccessToken}
                            onClick={() => sendTestPush(g)}
                          >
                            📨 ทดสอบ
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            disabled={busyId === `del:${g.groupId}`}
                            onClick={() => removeGroup(g)}
                          >
                            ลบ
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Recent History */}
        <h6 className="fw-bold mb-2">ประวัติการส่งเข้ากลุ่มล่าสุด</h6>
        {status.history.length === 0 ? (
          <div className="text-muted small">ยังไม่มีประวัติการส่งข้อความเข้ากลุ่ม LINE</div>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm small mb-0">
              <thead className="table-light">
                <tr>
                  <th>เวลา</th>
                  <th>กลุ่ม</th>
                  <th>ประเภท</th>
                  <th>ผู้ส่ง</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {status.history.slice(0, 10).map((h) => (
                  <tr key={h.id}>
                    <td>{h.sentAt ? new Date(h.sentAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '-'}</td>
                    <td>{h.groupName}{h.moo ? ` (ม.${h.moo})` : ''}</td>
                    <td>{MESSAGE_TYPE_LABELS[h.messageType] || h.messageType}</td>
                    <td>{h.sentBy}</td>
                    <td>
                      <span className={`badge ${h.ok ? 'bg-success-subtle text-success' : 'bg-danger-subtle text-danger'}`}>
                        {h.ok ? 'สำเร็จ' : 'ล้มเหลว'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
