'use client';
import { useEffect, useState } from 'react';
import ModalShell from '@/components/survey/ModalShell';
import { LINE_MAX_TEXT_LEN, pickDefaultLineGroup } from '@/lib/line-oa.mjs';

export default function LineGroupSendModal({
  title = 'ส่งข้อความเข้ากลุ่ม LINE',
  initialMessage = '',
  defaultMoo = '',
  messageType = 'general',
  onClose,
  onSent,
}) {
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [groups, setGroups] = useState([]);
  const [quota, setQuota] = useState(null);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [message, setMessage] = useState(initialMessage);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/line/groups?includeQuota=1', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => res.json().catch(() => ({})))
      .then((json) => {
        if (!active) return;
        if (!json?.ok) {
          setError(json?.error || 'โหลดรายชื่อกลุ่ม LINE ไม่สำเร็จ');
          return;
        }
        setConfigured(Boolean(json.configured));
        const list = Array.isArray(json.groups) ? json.groups : [];
        setGroups(list);
        setQuota(json.quota || null);
        const picked = pickDefaultLineGroup(list, defaultMoo);
        if (picked) setSelectedGroupId(picked.groupId);
      })
      .catch(() => {
        if (active) setError('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [defaultMoo]);

  const copyFallback = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      if (typeof window !== 'undefined') window.prompt('คัดลอกข้อความ:', message);
    }
  };

  const handleSend = async () => {
    if (sending || !selectedGroupId || !message.trim()) return;
    const grp = groups.find((g) => g.groupId === selectedGroupId);
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/line/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          groupId: selectedGroupId,
          groupName: grp?.groupName || selectedGroupId,
          moo: grp?.moo || defaultMoo || '',
          messageType,
          message,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'ส่งข้อความเข้ากลุ่ม LINE ไม่สำเร็จ');
      }
      onSent?.(`🚀 ส่งข้อความเข้ากลุ่ม "${grp?.groupName || 'LINE'}" เรียบร้อยแล้ว`);
      onClose?.();
    } catch (err) {
      setError(err?.message || 'ส่งข้อความเข้ากลุ่ม LINE ไม่สำเร็จ');
    } finally {
      setSending(false);
    }
  };

  const readyToSend = configured && groups.length > 0 && Boolean(selectedGroupId) && message.trim().length > 0;

  return (
    <ModalShell
      title={title}
      icon="fa-paper-plane"
      onClose={() => {
        if (!sending) onClose?.();
      }}
      scrollable
      footer={
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={copyFallback}>
            {copied ? '✓ คัดลอกแล้ว' : '📋 คัดลอกแทน'}
          </button>
          <button type="button" className="btn btn-secondary" disabled={sending} onClick={onClose}>
            ปิด
          </button>
          {readyToSend && (
            <button
              type="button"
              className="btn btn-success fw-bold"
              disabled={sending}
              onClick={handleSend}
            >
              {sending ? 'กำลังส่ง…' : '🚀 ส่งเข้ากลุ่ม LINE ทันที'}
            </button>
          )}
        </>
      }
    >
      {loading ? (
        <div className="text-center py-4 text-muted" role="status">
          <span className="spinner-border spinner-border-sm me-2" /> กำลังโหลดรายชื่อกลุ่ม LINE…
        </div>
      ) : (
        <>
          {!configured && (
            <div className="alert alert-warning small">
              <strong>ยังไม่ได้เชื่อมต่อ LINE Official Account:</strong> กรุณาตั้งค่า <code>LINE_CHANNEL_ACCESS_TOKEN</code> และผูกกลุ่ม LINE ก่อน — หรือกดปุ่ม &ldquo;คัดลอกแทน&rdquo; ด้านล่างไปวางใน LINE ได้ทันที
              <div className="mt-2">
                <a href="/hosxp-review#line-oa" className="btn btn-sm btn-outline-primary fw-bold">
                  ⚙️ ไปตั้งค่า LINE OA →
                </a>
              </div>
            </div>
          )}

          {configured && groups.length === 0 && (
            <div className="alert alert-info small">
              เชื่อมต่อ Token แล้ว แต่ยังไม่มีกลุ่ม LINE ที่ผูกไว้ — เชิญ Bot เข้ากลุ่มแล้วพิมพ์ <code>/ผูกกลุ่ม</code> หรือเพิ่ม Group ID ที่{' '}
              <a href="/hosxp-review#line-oa" className="fw-bold">ตั้งค่า LINE OA</a>
            </div>
          )}

          {groups.length > 0 && (
            <div className="mb-3">
              <label htmlFor="line-target-group" className="form-label small fw-bold mb-1">
                กลุ่ม LINE ปลายทาง
              </label>
              <select
                id="line-target-group"
                className="form-select form-select-sm"
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
              >
                {groups.map((g) => (
                  <option key={g.groupId} value={g.groupId}>
                    {g.groupName} {g.moo ? `(หมู่ ${g.moo})` : '(ทุกหมู่)'}
                  </option>
                ))}
              </select>
              {quota && quota.limit !== null && (
                <div className="small text-muted mt-1">
                  โควตาเดือนนี้: ใช้ไปแล้ว {Number(quota.used || 0).toLocaleString('th-TH')} / {quota.limit.toLocaleString('th-TH')} ข้อความ
                </div>
              )}
            </div>
          )}

          <div className="mb-2">
            <div className="d-flex justify-content-between align-items-center mb-1">
              <label htmlFor="line-push-message" className="form-label small fw-bold mb-0">
                ข้อความที่จะส่ง (แก้ไขก่อนส่งได้ • ระบบปิดบังเลขบัตร 13 หลักให้อัตโนมัติ)
              </label>
              <small className={message.length > LINE_MAX_TEXT_LEN ? 'text-danger fw-bold' : 'text-muted'}>
                {message.length.toLocaleString('th-TH')} / {LINE_MAX_TEXT_LEN.toLocaleString('th-TH')}
              </small>
            </div>
            <textarea
              id="line-push-message"
              rows={10}
              className="form-control form-control-sm"
              style={{ fontSize: '.86rem', lineHeight: 1.5 }}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>

          {error && <div className="alert alert-danger small py-2 mb-0" role="alert">{error}</div>}
        </>
      )}
    </ModalShell>
  );
}
