'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  buildThaiMedAppointmentSlipHtml,
  buildThaiMedPrintHtml,
  computeThaiMedSummary,
  THAI_MED_PROVIDERS,
} from '@/lib/thai-med-service.mjs';

const STATUS_META = {
  draft: { cls: 'bg-secondary-subtle text-secondary-emphasis border', label: 'ฉบับร่าง' },
  approved: { cls: 'bg-primary-subtle text-primary border border-primary-subtle', label: 'อนุมัติแล้ว • รอ LAN ส่ง' },
  synced: { cls: 'bg-success-subtle text-success border border-success-subtle', label: 'เขียนเข้า HOSxP แล้ว' },
  failed: { cls: 'bg-danger-subtle text-danger border border-danger-subtle', label: 'ส่งไม่สำเร็จ / ตรวจแก้' },
};

export default function ThaiMedHosxpQueue({ user }) {
  const [counts, setCounts] = useState({ total: 0, draft: 0, approved: 0, synced: 0, failed: 0, outreach: 0 });
  const [villages, setVillages] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyKey, setBusyKey] = useState('');

  const [statusFilter, setStatusFilter] = useState('all');
  const [placeFilter, setPlaceFilter] = useState('all');
  const [mooFilter, setMooFilter] = useState('');
  const [search, setSearch] = useState('');

  const canMutate = user && ['admin', 'staff'].includes(user.role);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        action: 'queue',
        status: statusFilter,
        place: placeFilter,
        moo: mooFilter,
        q: search.trim(),
      });
      const res = await fetch(`/api/thai-med?${qs.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || 'โหลดคิวแพทย์แผนไทยไม่สำเร็จ');
      }
      setCounts(json.counts || {});
      setVillages(Array.isArray(json.villages) ? json.villages : []);
      setItems(Array.isArray(json.items) ? json.items : []);
    } catch (err) {
      setError(err?.message || 'โหลดคิวแพทย์แผนไทยไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, placeFilter, mooFilter, search]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const openPrintWindow = (html) => {
    const win = window.open('', '_blank', 'width=820,height=900');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  };

  const printSummary = (item) => {
    const person = {
      name: item.fullname,
      age: item.age,
      house: item.house,
      moo: item.moo,
      maskedCid: item.maskedCid,
    };
    const summary = computeThaiMedSummary(item);
    openPrintWindow(buildThaiMedPrintHtml({ person, record: item, summary }));
  };

  const printAppointmentSlip = (item) => {
    const person = {
      name: item.fullname,
      age: item.age,
      house: item.house,
      moo: item.moo,
      maskedCid: item.maskedCid,
    };
    const summary = computeThaiMedSummary(item);
    openPrintWindow(buildThaiMedAppointmentSlipHtml({ person, record: item, summary }));
  };

  const submitAction = async (item, action) => {
    if (!canMutate || busyKey) return;
    setBusyKey(item.key);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/thai-med', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          personId: item.personId,
          screenDate: item.screenDate,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'ดำเนินการไม่สำเร็จ');
      setNotice(
        action === 'approve'
          ? `อนุมัติ ${item.fullname} เข้าคิว LAN แพทย์แผนไทยเรียบร้อยแล้ว`
          : `คืนสถานะ ${item.fullname} เป็นฉบับร่างแล้ว`
      );
      await loadQueue();
    } catch (err) {
      setError(err?.message || 'ดำเนินการไม่สำเร็จ');
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="card shadow-sm border" style={{ borderRadius: 16, borderColor: '#e2e8f0' }}>
      <div
        className="card-header text-white py-2 px-3 d-flex justify-content-between align-items-center flex-wrap gap-2"
        style={{ background: '#0f766e', borderRadius: '15px 15px 0 0' }}
      >
        <div>
          <h6 className="mb-0 fw-bold">
            🌿 คิวตรวจ &amp; ส่งออกแพทย์แผนไทยนอกพื้นที่ลง HOSxP (HN 0020117)
          </h6>
          <small className="opacity-75">
            เขียนครบทั้ง ovst + opdscreen + ovstdiag (Type 1 &amp; 4) + health_med_* + opitemrece (รวมยาสมุนไพร) + vn_stat
          </small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <a href="/thai-med" className="btn btn-sm btn-light fw-bold rounded-pill px-3">
            ➕ บันทึกบริการใหม่
          </a>
          <button
            type="button"
            className="btn btn-sm btn-outline-light fw-bold rounded-pill px-3"
            disabled={loading}
            onClick={loadQueue}
          >
            {loading ? 'กำลังโหลด…' : '🔄 รีเฟรช'}
          </button>
        </div>
      </div>

      <div className="card-body p-3">
        {error && <div className="alert alert-danger small py-2 mb-3" role="alert">{error}</div>}
        {notice && <div className="alert alert-success small py-2 mb-3" role="status">{notice}</div>}

        <div className="row g-2 mb-3">
          {[
            { label: 'ทั้งหมด', val: counts.total, color: '#0f172a', onClick: () => setStatusFilter('all') },
            { label: 'ออกหน่วยนอกพื้นที่', val: counts.outreach, color: '#d97706', onClick: () => setPlaceFilter((p) => (p === 'N' ? 'all' : 'N')) },
            { label: 'ฉบับร่าง', val: counts.draft, color: '#64748b', onClick: () => setStatusFilter('draft') },
            { label: 'รอ LAN ส่ง HOSxP', val: counts.approved, color: '#2563eb', onClick: () => setStatusFilter('approved') },
            { label: 'เขียน HOSxP แล้ว', val: counts.synced, color: '#16a34a', onClick: () => setStatusFilter('synced') },
            { label: 'ส่งไม่สำเร็จ', val: counts.failed, color: '#dc2626', onClick: () => setStatusFilter('failed') },
          ].map((c) => (
            <div className="col-6 col-md-4 col-lg-2" key={c.label}>
              <button
                type="button"
                onClick={c.onClick}
                className="btn w-100 text-start bg-white border shadow-sm p-2 h-100"
                style={{ borderRadius: 12, borderLeft: `4px solid ${c.color}` }}
              >
                <div className="small text-muted" style={{ fontSize: '.72rem' }}>{c.label}</div>
                <div className="h5 fw-bold mb-0" style={{ color: c.color }}>{c.val || 0}</div>
              </button>
            </div>
          ))}
        </div>

        <form
          className="row g-2 mb-3 align-items-end"
          onSubmit={(e) => { e.preventDefault(); loadQueue(); }}
        >
          <div className="col-6 col-md-2">
            <label className="form-label small fw-bold mb-1">สถานะ</label>
            <select className="form-select form-select-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">ทั้งหมด</option>
              <option value="draft">ฉบับร่าง</option>
              <option value="approved">รอ LAN ส่ง</option>
              <option value="synced">เขียน HOSxP แล้ว</option>
              <option value="failed">ส่งไม่สำเร็จ</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small fw-bold mb-1">สถานที่</label>
            <select className="form-select form-select-sm" value={placeFilter} onChange={(e) => setPlaceFilter(e.target.value)}>
              <option value="all">ทั้งหมด</option>
              <option value="N">นอกสถานบริการ</option>
              <option value="Y">ใน รพ.สต.</option>
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small fw-bold mb-1">หมู่บ้าน</label>
            <select className="form-select form-select-sm" value={mooFilter} onChange={(e) => setMooFilter(e.target.value)}>
              <option value="">ทุกหมู่</option>
              {villages.map((m) => (
                <option key={m} value={m}>หมู่ {m}</option>
              ))}
            </select>
          </div>
          <div className="col-6 col-md-6">
            <label className="form-label small fw-bold mb-1">ค้นหา</label>
            <div className="input-group input-group-sm">
              <input
                type="search"
                className="form-control"
                placeholder="ชื่อ / บ้านเลขที่ / อาการ / รหัส ICD-10"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">ค้นหา</button>
            </div>
          </div>
        </form>

        {loading ? (
          <div className="text-center py-4 text-muted" role="status">
            <span className="spinner-border spinner-border-sm me-2" /> กำลังโหลดคิวแพทย์แผนไทย…
          </div>
        ) : items.length === 0 ? (
          <div className="border rounded-3 p-4 text-center text-muted small">
            ไม่พบรายการบริการแพทย์แผนไทยตามเงื่อนไขที่เลือก
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover align-middle small mb-0">
              <thead className="table-light">
                <tr>
                  <th>ผู้รับบริการ / วันที่</th>
                  <th>อาการ &amp; หัตถการ / ยาสมุนไพร</th>
                  <th>ยอดรวม / รหัส</th>
                  <th>สถานะคิว</th>
                  <th className="text-end" style={{ minWidth: 145 }}>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const meta = STATUS_META[item.queueStatus] || STATUS_META.draft;
                  const provName = THAI_MED_PROVIDERS.find((p) => p.id === item.providerId)?.short || '-';
                  return (
                    <tr key={item.key}>
                      <td>
                        <div className="fw-bold text-dark">
                          {item.fullname} {item.age !== null && <span className="fw-normal text-muted">({item.age} ปี)</span>}
                        </div>
                        <div className="text-muted">
                          บ้าน {item.house} ม.{item.moo} • {item.maskedCid}
                        </div>
                        <div className="d-flex flex-wrap gap-1 mt-1">
                          <span className="badge bg-light text-dark border" style={{ fontSize: '.68rem' }}>
                            {item.screenDate}
                          </span>
                          <span
                            className={`badge ${item.inHospcodeService === 'Y' ? 'bg-primary-subtle text-primary' : 'bg-warning-subtle text-warning-emphasis'}`}
                            style={{ fontSize: '.68rem' }}
                          >
                            {item.inHospcodeService === 'Y' ? '🏥 ใน รพ.สต.' : '🚐 นอกสถานที่'}
                          </span>
                          <span className="badge bg-light text-secondary border" style={{ fontSize: '.68rem' }}>
                            ผู้ทำ: {provName}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="fw-semibold text-dark">{item.cc || '-'}</div>
                        <div className="text-muted">{item.serviceText || '-'}</div>
                        {item.drugCount > 0 && (
                          <span className="badge bg-success-subtle text-success border border-success-subtle mt-1" style={{ fontSize: '.68rem' }}>
                            🌿 ยาสมุนไพร {item.drugCount} รายการ
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="d-flex flex-wrap gap-1 mb-1">
                          {item.icd10Primary && <span className="badge bg-light text-dark border">{item.icd10Primary}</span>}
                          {item.icd10ThaiMed && <span className="badge bg-info-subtle text-info-emphasis border">{item.icd10ThaiMed}</span>}
                        </div>
                        <div className="fw-bold text-success">{item.grandTotal.toFixed(2)} บาท</div>
                      </td>
                      <td>
                        <span className={`badge ${meta.cls}`}>{meta.label}</span>
                        {item.hosxpVn && (
                          <div className="text-success fw-bold mt-1">VN: {item.hosxpVn}</div>
                        )}
                        {item.closeInfo?.authenCode ? (
                          <div className="mt-1">
                            <span className="badge bg-success-subtle text-success border border-success-subtle" style={{ fontSize: '.68rem' }}>
                              🔐 ปิดสิทธิ์แล้ว: {item.closeInfo.authenCode}
                            </span>
                          </div>
                        ) : item.closeInfo?.state === 'pending' || item.closeInfo?.state === 'reserved' ? (
                          <div className="mt-1">
                            <span className="badge bg-info-subtle text-info-emphasis border" style={{ fontSize: '.68rem' }}>
                              ⏳ รอปิดสิทธิ์ สปสช.
                            </span>
                          </div>
                        ) : item.closeInfo?.state === 'reconcile' ? (
                          <div className="mt-1">
                            <span className="badge bg-warning-subtle text-warning-emphasis border" style={{ fontSize: '.68rem' }}>
                              ⚠️ รอตรวจสอบปิดสิทธิ์
                            </span>
                          </div>
                        ) : item.queueStatus === 'synced' ? (
                          <div className="mt-1">
                            <span className="badge bg-light text-secondary border" style={{ fontSize: '.68rem' }}>
                              ⏳ รอปิดสิทธิ์
                            </span>
                          </div>
                        ) : null}
                        {item.queueStatus === 'failed' && item.lastError && (
                          <div className="text-danger mt-1" style={{ fontSize: '.72rem' }}>{item.lastError}</div>
                        )}
                        {item.queueStatus === 'approved' && item.approvedBy && (
                          <div className="text-muted mt-1" style={{ fontSize: '.72rem' }}>โดย {item.approvedBy}</div>
                        )}
                      </td>
                      <td className="text-end">
                        <div className="d-inline-flex flex-column gap-1">
                          {canMutate && ['draft', 'failed'].includes(item.queueStatus) && (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary rounded-pill fw-bold"
                              disabled={busyKey === item.key || item.personId.startsWith('P-')}
                              onClick={() => submitAction(item, 'approve')}
                            >
                              {busyKey === item.key ? 'กำลังส่ง…' : '🚀 อนุมัติส่ง LAN'}
                            </button>
                          )}
                          {canMutate && item.queueStatus === 'approved' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary rounded-pill"
                              disabled={busyKey === item.key}
                              onClick={() => submitAction(item, 'cancel_approval')}
                            >
                              ↩ ยกเลิกคิว
                            </button>
                          )}
                          {(Number(item.resultId) === 1 || item.nextAppointmentDate) && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-success rounded-pill"
                              onClick={() => printAppointmentSlip(item)}
                            >
                              📅 ใบนัด (A4)
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-dark rounded-pill"
                            onClick={() => printSummary(item)}
                          >
                            🖨️ ใบสรุป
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

        <details className="mt-3 border rounded-3 bg-light px-3 py-2 small">
          <summary className="fw-bold text-primary" style={{ cursor: 'pointer' }}>
            💻 คำสั่งตรวจความพร้อมตัวเชื่อม LAN แพทย์แผนไทย (Read-Only Preflight)
          </summary>
          <div className="mt-2 text-dark">
            <p className="mb-2 text-muted">
              ต้องติดตั้งตาราง <code>survey_thai_med_import_ledger</code> และ <code>survey_thai_med_close_ledger</code> ใน HOSxP ก่อนครั้งแรก หลังจากนั้นตัวรันอัตโนมัติบน LAN จะเขียน Visit + ยาสมุนไพร + ปิดสิทธิ์ สปสช. ให้อัตโนมัติทุก 1 นาที
            </p>
            <pre className="bg-white border rounded p-2 mb-0" style={{ fontSize: '.75rem' }}>
              node scripts/hosxp-thai-med-preflight.cjs
            </pre>
          </div>
        </details>
      </div>
    </div>
  );
}
