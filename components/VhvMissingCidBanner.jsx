'use client';
import { useCallback, useEffect, useState } from 'react';
import { validateCID } from '@/lib/utils';
import {
  MISSING_CID_REASONS,
  getMissingCidReasonMeta,
} from '@/lib/missing-cid-followup.mjs';

function cleanDigits(raw) {
  return String(raw || '')
    .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
    .replace(/\D/g, '')
    .slice(0, 13);
}

export default function VhvMissingCidBanner({
  user,
  refreshKey = 0,
  onResolved,
  onOpenHouse,
}) {
  const [rows, setRows] = useState([]);
  const [expanded, setExpanded] = useState(false);
  const [inputs, setInputs] = useState({});
  const [reasons, setReasons] = useState({});
  const [busyId, setBusyId] = useState('');
  const [rowFeedback, setRowFeedback] = useState({});

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/new-people', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) return;
      const missing = (Array.isArray(json.rows) ? json.rows : []).filter(
        (r) => r.category === 'missing_cid' && !r.is_hn_issued
      );
      setRows(missing);
      setExpanded((prev) => (missing.length <= 5 ? true : prev));
    } catch {
      // silent fail-safe on secondary banner
    }
  }, []);

  useEffect(() => {
    if (user?.role === 'vhv') {
      load();
    }
  }, [user?.role, refreshKey, load]);

  if (!rows.length) return null;

  const setCidField = (pid, value) => {
    setInputs((prev) => ({
      ...prev,
      [pid]: { ...(prev[pid] || {}), cid: cleanDigits(value) },
    }));
  };

  const setBirthField = (pid, value) => {
    setInputs((prev) => ({
      ...prev,
      [pid]: { ...(prev[pid] || {}), birthDate: value },
    }));
  };

  const saveCid = async (row) => {
    const pid = row.person_id;
    const entry = inputs[pid] || {};
    const cid = cleanDigits(entry.cid || '');
    const birthDate = String(entry.birthDate || (row.birth_date ? String(row.birth_date).slice(0, 10) : '')).trim();
    if (!validateCID(cid).valid) {
      setRowFeedback((prev) => ({
        ...prev,
        [pid]: { type: 'danger', text: 'เลขบัตร 13 หลักไม่ถูกต้อง กรุณาตรวจอีกครั้ง' },
      }));
      return;
    }
    setBusyId(pid);
    setRowFeedback((prev) => ({ ...prev, [pid]: null }));
    try {
      const res = await fetch('/api/new-people', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_identity',
          personId: pid,
          cid,
          birthDate: birthDate || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setRowFeedback((prev) => ({
          ...prev,
          [pid]: { type: 'danger', text: json?.error || 'บันทึกไม่สำเร็จ' },
        }));
        return;
      }
      setRowFeedback((prev) => ({
        ...prev,
        [pid]: { type: 'success', text: `✅ บันทึกเลขบัตรของ ${row.fullname} เรียบร้อยแล้ว` },
      }));
      await load();
      onResolved?.();
    } catch {
      setRowFeedback((prev) => ({
        ...prev,
        [pid]: { type: 'danger', text: 'เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่' },
      }));
    } finally {
      setBusyId('');
    }
  };

  const reportReason = async (row) => {
    const pid = row.person_id;
    const reasonCode = String(reasons[pid] ?? row?.followup_note?.reasonCode ?? '').trim();
    if (!reasonCode) {
      setRowFeedback((prev) => ({
        ...prev,
        [pid]: { type: 'warning', text: 'กรุณาเลือกเหตุผลก่อนกดแจ้งเจ้าหน้าที่' },
      }));
      return;
    }
    setBusyId(`reason:${pid}`);
    setRowFeedback((prev) => ({ ...prev, [pid]: null }));
    try {
      const res = await fetch('/api/new-people', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'report_missing_cid_reason',
          personId: pid,
          reasonCode,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setRowFeedback((prev) => ({
          ...prev,
          [pid]: { type: 'danger', text: json?.error || 'ส่งสถานะไม่สำเร็จ' },
        }));
        return;
      }
      const meta = getMissingCidReasonMeta(reasonCode);
      setRowFeedback((prev) => ({
        ...prev,
        [pid]: { type: 'success', text: `📨 แจ้งเจ้าหน้าที่แล้ว: ${meta?.label || reasonCode}` },
      }));
      await load();
      onResolved?.();
    } catch {
      setRowFeedback((prev) => ({
        ...prev,
        [pid]: { type: 'danger', text: 'เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่' },
      }));
    } finally {
      setBusyId('');
    }
  };

  return (
    <section
      className="card border-danger shadow-sm mb-3"
      style={{ borderRadius: 16, borderWidth: 1.5, background: '#fff5f5' }}
      aria-labelledby="vhv-missing-cid-title"
    >
      <div className="card-body p-3">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div>
            <h2 id="vhv-missing-cid-title" className="h6 fw-bold text-danger mb-0">
              🚨 งานด่วน: ลูกบ้านเพิ่มใหม่ยังขาดเลขบัตร 13 หลัก ({rows.length} คน)
            </h2>
            <small className="text-muted">
              กรอกเลขบัตรได้ที่นี่โดยตรง หรือเลือกแจ้งเหตุผลหากยังตามไม่ได้ (ไม่ต้องส่งรูปบัตรใน LINE)
            </small>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-danger rounded-pill px-3 fw-bold"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? 'ซ่อนรายการ ▴' : `เปิดกรอกเลขบัตร (${rows.length}) ▾`}
          </button>
        </div>

        {expanded && (
          <div className="d-flex flex-column gap-2 mt-3">
            {rows.map((row) => {
              const pid = row.person_id;
              const entry = inputs[pid] || {};
              const cidVal = entry.cid || '';
              const birthVal =
                entry.birthDate !== undefined
                  ? entry.birthDate
                  : row.birth_date
                  ? String(row.birth_date).slice(0, 10)
                  : '';
              const cidValid = cidVal.length === 13 && validateCID(cidVal).valid;
              const fb = rowFeedback[pid];
              const existingReason = getMissingCidReasonMeta(row?.followup_note?.reasonCode);
              const selectedReason = reasons[pid] ?? row?.followup_note?.reasonCode ?? '';

              return (
                <div key={pid} className="bg-white border rounded-3 p-2 p-md-3">
                  <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
                    <div>
                      <div className="fw-bold text-dark">{row.fullname}</div>
                      <div className="small text-muted">
                        บ้านเลขที่ <strong>{row.house || '-'}</strong> หมู่ <strong>{row.moo || '-'}</strong>
                        {!row.birth_date && (
                          <span className="badge bg-warning-subtle text-warning-emphasis border ms-1">
                            ขาดวันเกิด
                          </span>
                        )}
                        {existingReason && (
                          <span className={`badge border ms-1 ${existingReason.badgeClass}`}>
                            แจ้งไว้: {existingReason.label}
                          </span>
                        )}
                      </div>
                    </div>
                    {onOpenHouse && row.house && row.moo && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary rounded-pill px-2"
                        onClick={() => onOpenHouse(row.moo, row.house)}
                      >
                        🏠 เปิดบ้าน
                      </button>
                    )}
                  </div>

                  <div className="row g-2 align-items-end">
                    <div className="col-12 col-sm-5">
                      <label className="form-label small fw-semibold mb-1" htmlFor={`cid-${pid}`}>
                        เลขบัตรประชาชน 13 หลัก
                      </label>
                      <input
                        id={`cid-${pid}`}
                        type="text"
                        inputMode="numeric"
                        maxLength={17}
                        placeholder="กรอก 13 หลัก"
                        className={`form-control form-control-sm fw-bold ${
                          cidVal.length === 13
                            ? cidValid
                              ? 'is-valid'
                              : 'is-invalid'
                            : ''
                        }`}
                        style={{ minHeight: 40, letterSpacing: '0.05em' }}
                        value={cidVal}
                        onChange={(e) => setCidField(pid, e.target.value)}
                      />
                    </div>
                    <div className="col-7 col-sm-4">
                      <label className="form-label small fw-semibold mb-1" htmlFor={`dob-${pid}`}>
                        วันเกิด (ถ้ามี)
                      </label>
                      <input
                        id={`dob-${pid}`}
                        type="date"
                        className="form-control form-control-sm"
                        style={{ minHeight: 40 }}
                        value={birthVal}
                        onChange={(e) => setBirthField(pid, e.target.value)}
                      />
                    </div>
                    <div className="col-5 col-sm-3">
                      <button
                        type="button"
                        className="btn btn-sm btn-success w-100 fw-bold"
                        style={{ minHeight: 40 }}
                        disabled={busyId === pid || !cidValid}
                        onClick={() => saveCid(row)}
                      >
                        {busyId === pid ? 'บันทึก…' : '💾 บันทึก'}
                      </button>
                    </div>
                  </div>

                  <div className="d-flex flex-wrap gap-2 align-items-center mt-2 pt-2 border-top">
                    <select
                      aria-label={`เหตุผลที่ยังไม่พบเลขบัตรของ ${row.fullname}`}
                      className="form-select form-select-sm flex-grow-1"
                      style={{ maxWidth: 260 }}
                      value={selectedReason}
                      onChange={(e) =>
                        setReasons((prev) => ({ ...prev, [pid]: e.target.value }))
                      }
                    >
                      <option value="">-- หากยังตามไม่ได้ เลือกเหตุผล --</option>
                      {MISSING_CID_REASONS.map((opt) => (
                        <option key={opt.code} value={opt.code}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      disabled={busyId === `reason:${pid}` || !selectedReason}
                      onClick={() => reportReason(row)}
                    >
                      {busyId === `reason:${pid}` ? 'กำลังส่ง…' : 'แจ้งเจ้าหน้าที่'}
                    </button>
                  </div>

                  {fb && (
                    <div className={`alert alert-${fb.type} py-1 px-2 small mb-0 mt-2`} role="status">
                      {fb.text}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
