'use client';
import { useMemo, useState, useEffect } from 'react';
import { summarizeStaffSurvey } from '@/lib/survey-work';
import {
  buildSurveyFieldWorkPerVhvHtml,
  buildSurveyLineOverviewMessage,
  buildSurveyLinePartialQuickWinMessage,
  buildSurveyLineVhvMessage,
  buildSurveyLineVillageMessage,
  renderSurveyProgressPngDataUrl,
} from '@/lib/survey-notify.mjs';
import LineGroupSendModal from '@/components/LineGroupSendModal';

const OWNER_PAGE_SIZE = 10;
const number = value => value.toLocaleString('th-TH');

export default function StaffSurveyOverview({
  rows,
  moo,
  vhv,
  onSelect,
  pinnedSet,
  announcement = null,
  onAnnouncementSaved,
  canEditAnnouncement = false,
}) {
  const summary = useMemo(() => summarizeStaffSurvey(rows), [rows]);
  const [pendingOnly, setPendingOnly] = useState(true);
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState('');
  const [noticeError, setNoticeError] = useState('');
  const [lineModal, setLineModal] = useState(null);

  // Announcement editor state
  const [annOpen, setAnnOpen] = useState(false);
  const [annActive, setAnnActive] = useState(Boolean(announcement?.active));
  const [annTitle, setAnnTitle] = useState(announcement?.title || '');
  const [annMessage, setAnnMessage] = useState(announcement?.message || '');
  const [annTargetPct, setAnnTargetPct] = useState(announcement?.targetPct || 80);
  const [annDeadline, setAnnDeadline] = useState(announcement?.deadlineDate || '');
  const [annSaving, setAnnSaving] = useState(false);

  useEffect(() => {
    setAnnActive(Boolean(announcement?.active));
    setAnnTitle(announcement?.title || '');
    setAnnMessage(announcement?.message || '');
    setAnnTargetPct(announcement?.targetPct || 80);
    setAnnDeadline(announcement?.deadlineDate || '');
  }, [announcement]);

  useEffect(() => { setPage(1); }, [moo, pendingOnly]);
  const ownerRows = summary.owners.filter(o => (!moo || o.moo === moo) && (!pendingOnly || o.pendingPeople > 0));
  const totalPages = Math.max(1, Math.ceil(ownerRows.length / OWNER_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const total = summary.villages.reduce((s, v) => ({ houses: s.houses + v.houses, incomplete: s.incomplete + v.incomplete, notStarted: s.notStarted + v.notStarted, partial: s.partial + v.partial, missing: s.missing + v.missingHousePeople }), { houses: 0, incomplete: 0, notStarted: 0, partial: 0, missing: 0 });
  const ownerCount = new Set(summary.owners.filter(o => o.pendingPeople > 0 && o.owner !== 'ไม่ระบุ').map(o => o.owner)).size;

  const copyText = async (text, label) => {
    setNoticeError('');
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setNotice(`✅ คัดลอก "${label}" เรียบร้อยแล้ว — นำไปวางในกลุ่ม LINE ได้เลย`);
        return;
      }
    } catch {
      // Fallback prompt below
    }
    if (typeof window !== 'undefined') {
      window.prompt(`คัดลอก ${label}:`, text);
    }
  };

  const downloadProgressPng = () => {
    setNoticeError('');
    try {
      const dataUrl = renderSurveyProgressPngDataUrl({
        staffSummary: summary,
        moo,
        announcement,
        generatedAt: new Date(),
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `survey-progress-${moo ? `moo-${moo}` : 'all-villages'}-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      setNotice(`📸 บันทึกภาพสรุปความก้าวหน้า PNG${moo ? ` (หมู่ ${moo})` : ' (ทุกหมู่)'} เรียบร้อยแล้ว — ส่งเข้ากลุ่ม LINE ได้เลย`);
    } catch {
      setNoticeError('สร้างภาพสรุป PNG ไม่สำเร็จบนเบราว์เซอร์นี้ กรุณาลองคัดลอกข้อความ LINE แทน');
    }
  };

  const printPerVhvWithQr = () => {
    setNoticeError('');
    const html = buildSurveyFieldWorkPerVhvHtml({
      rows,
      moo,
      vhv,
      pinnedSet: pinnedSet || new Set(),
      generatedAt: new Date(),
    });
    const w = window.open('', '_blank', 'width=860,height=920');
    if (!w) {
      setNoticeError('กรุณาอนุญาตให้เปิดหน้าต่างใหม่เพื่อพิมพ์ใบงาน');
      return;
    }
    w.opener = null;
    w.document.open();
    w.document.write(html);
    w.document.close();
  };

  const saveAnnouncement = async (e) => {
    e.preventDefault();
    if (annSaving) return;
    setAnnSaving(true);
    setNotice('');
    setNoticeError('');
    try {
      const res = await fetch('/api/survey-announcement', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          active: annActive,
          title: annTitle,
          message: annMessage,
          targetPct: Number(annTargetPct || 80),
          deadlineDate: annDeadline,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || 'บันทึกประกาศไม่สำเร็จ');
      onAnnouncementSaved?.(json.announcement);
      setNotice(
        json.announcement.active
          ? '📢 บันทึกและเปิดแสดงประกาศเป้าหมายบนหน้า /my-houses เรียบร้อยแล้ว'
          : '🔕 บันทึกและปิดการแสดงประกาศบนหน้า /my-houses แล้ว'
      );
      setAnnOpen(false);
    } catch (err) {
      setNoticeError(err?.message || 'บันทึกประกาศไม่สำเร็จ');
    } finally {
      setAnnSaving(false);
    }
  };

  return <div className="staff-overview">
    <div className="staff-overview-heading"><div><span className="staff-eyebrow">มุมมองเจ้าหน้าที่</span><h3 className="h5 fw-bold mt-1 mb-2">ภาพรวมงานสำรวจทุกหมู่</h3></div><span className="small text-muted">เรียงงานคงค้างมากก่อน</span></div>
    <div className="staff-summary" aria-live="polite">
      {[
        ['บ้านที่ยังไม่ครบ', total.incomplete, 'หลัง', `จากทั้งหมด ${number(total.houses)} หลัง`],
        ['ยังไม่เริ่มสำรวจ', total.notStarted, 'หลัง', 'ทุกคนในบ้านยังไม่มี Type'],
        ['สำรวจบางส่วน', total.partial, 'หลัง', 'ยังมีคนในบ้านรอระบุ Type'],
        ['อสม. ที่มีงานค้าง', ownerCount, 'ชื่อ', 'นับตามชื่อผู้รับผิดชอบในข้อมูล']
      ].map(([label, value, unit, detail]) => <div className="staff-summary-item" key={label}><div className="small">{label}</div><div className="staff-summary-number">{number(value)} <small>{unit}</small></div><div className="small text-muted">{detail}</div></div>)}
    </div>

    {/* แถบเครื่องมือแจ้งเตือน & ส่งงานให้ อสม. */}
    <div className="card border border-primary-subtle bg-light mt-3" style={{ borderRadius: 14 }}>
      <div className="card-body p-3">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <div className="small fw-bold text-primary">📢 แจ้งเตือน &amp; ส่งงานให้ อสม. (LINE / PNG / ใบงาน A4 พร้อม QR)</div>
          {canEditAnnouncement && (
            <button
              type="button"
              className={`btn btn-sm rounded-pill px-3 fw-semibold ${announcement?.active ? 'btn-primary' : 'btn-outline-primary bg-white'}`}
              onClick={() => setAnnOpen((v) => !v)}
            >
              {announcement?.active ? '📢 แก้ไขประกาศหน้า /my-houses' : '➕ ตั้งประกาศเป้าหมายหน้า /my-houses'}
            </button>
          )}
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-sm btn-success rounded-pill px-3 fw-bold"
            onClick={() =>
              setLineModal({
                title: moo ? `ส่งสรุปหมู่ ${moo} เข้ากลุ่ม LINE` : 'ส่งสรุปงานสำรวจทุกหมู่เข้ากลุ่ม LINE',
                message: moo
                  ? buildSurveyLineVillageMessage({ staffSummary: summary, moo, announcement })
                  : buildSurveyLineOverviewMessage({ staffSummary: summary, announcement }),
                defaultMoo: moo || '',
                messageType: moo ? 'survey_village' : 'survey_overview',
              })
            }
          >
            🚀 ส่งเข้ากลุ่ม LINE{moo ? ` (หมู่ ${moo})` : ''}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-success rounded-pill px-3 fw-bold bg-white"
            onClick={() =>
              copyText(
                buildSurveyLineOverviewMessage({ staffSummary: summary, announcement }),
                'สรุปทุกหมู่ (LINE)'
              )
            }
          >
            💬 คัดลอกสรุปทุกหมู่
          </button>
          {moo && (
            <button
              type="button"
              className="btn btn-sm btn-outline-success rounded-pill px-3 fw-bold bg-white"
              onClick={() =>
                copyText(
                  buildSurveyLineVillageMessage({ staffSummary: summary, moo, announcement }),
                  `สรุปหมู่ ${moo} (LINE)`
                )
              }
            >
              💬 คัดลอกแจ้งหมู่ {moo} (LINE)
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-warning rounded-pill px-3 fw-bold text-dark"
            disabled={!total.partial}
            onClick={() =>
              copyText(
                buildSurveyLinePartialQuickWinMessage({ rows, moo, vhv }),
                'เก็บตกบ้านเกือบครบ (LINE)'
              )
            }
          >
            🎯 เก็บตก &ldquo;สำรวจบางส่วน&rdquo; ({number(total.partial)} หลัง)
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary rounded-pill px-3 fw-bold"
            onClick={downloadProgressPng}
          >
            📸 บันทึกภาพสรุป PNG{moo ? ` (หมู่ ${moo})` : ' (ทุกหมู่)'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-dark rounded-pill px-3 fw-bold bg-white"
            onClick={printPerVhvWithQr}
          >
            🖨️ ใบงาน A4 แยกหน้า อสม. (พร้อม QR)
          </button>
        </div>

        {notice && <div className="alert alert-success py-1 px-2 small mt-2 mb-0" role="status">{notice}</div>}
        {noticeError && <div className="alert alert-danger py-1 px-2 small mt-2 mb-0" role="alert">{noticeError}</div>}

        {canEditAnnouncement && annOpen && (
          <form onSubmit={saveAnnouncement} className="border rounded-3 bg-white p-3 mt-3">
            <div className="form-check form-switch mb-2">
              <input
                id="ann-active"
                type="checkbox"
                className="form-check-input"
                checked={annActive}
                onChange={(e) => setAnnActive(e.target.checked)}
              />
              <label htmlFor="ann-active" className="form-check-label small fw-bold">
                เปิดแสดงประกาศนี้บนหน้า /my-houses ของ อสม.
              </label>
            </div>
            <div className="row g-2">
              <div className="col-12 col-md-6">
                <label htmlFor="ann-title" className="form-label small fw-semibold mb-1">หัวข้อประกาศ</label>
                <input
                  id="ann-title"
                  type="text"
                  maxLength={120}
                  className="form-control form-control-sm"
                  placeholder="เช่น ขอความร่วมมือสำรวจรอบที่ 1 ให้ครบ 80%"
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                />
              </div>
              <div className="col-6 col-md-3">
                <label htmlFor="ann-target" className="form-label small fw-semibold mb-1">เป้าหมาย (%)</label>
                <input
                  id="ann-target"
                  type="number"
                  min={1}
                  max={100}
                  className="form-control form-control-sm"
                  value={annTargetPct}
                  onChange={(e) => setAnnTargetPct(e.target.value)}
                />
              </div>
              <div className="col-6 col-md-3">
                <label htmlFor="ann-deadline" className="form-label small fw-semibold mb-1">กำหนดส่งรอบ</label>
                <input
                  id="ann-deadline"
                  type="date"
                  className="form-control form-control-sm"
                  value={annDeadline}
                  onChange={(e) => setAnnDeadline(e.target.value)}
                />
              </div>
              <div className="col-12">
                <label htmlFor="ann-msg" className="form-label small fw-semibold mb-1">รายละเอียดเพิ่มเติม (ไม่บังคับ)</label>
                <textarea
                  id="ann-msg"
                  rows={2}
                  maxLength={400}
                  className="form-control form-control-sm"
                  placeholder="เช่น เน้นปิดบ้านที่สำรวจบางส่วนให้ครบก่อนครับ"
                  value={annMessage}
                  onChange={(e) => setAnnMessage(e.target.value)}
                />
              </div>
            </div>
            <div className="d-flex gap-2 justify-content-end mt-2">
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setAnnOpen(false)}>ยกเลิก</button>
              <button type="submit" className="btn btn-sm btn-primary fw-bold" disabled={annSaving}>
                {annSaving ? 'กำลังบันทึก…' : '💾 บันทึกประกาศ'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>

    {total.missing > 0 && <p className="alert alert-warning small mt-3 mb-0">มีข้อมูลไม่ระบุเลขที่บ้าน {number(total.missing)} คน แสดงงานคงค้างราย อสม. ได้ แต่ไม่นับเป็นจำนวนหลัง</p>}

    <section className="mt-4" aria-labelledby="staff-villages-title">
      <h4 className="h6 fw-bold" id="staff-villages-title">1. หมู่ไหนเหลือกี่หลัง</h4>
      <p className="small text-muted">ยอดทุกหมู่ในข้อมูลประชากร • เลือกหมู่เพื่อดู อสม. และบ้านคงค้างด้านล่าง</p>
      {!summary.villages.length ? <p className="text-muted">ยังไม่มีประชากรที่อยู่ในขอบเขตการสำรวจ</p> : <div className="staff-village-grid">
        {summary.villages.map(v => <button type="button" className="staff-village" key={v.key} aria-pressed={moo === v.moo && !vhv} onClick={() => onSelect(v.moo, '', 'pending', false)}>
          <span className="d-flex justify-content-between gap-2"><strong>หมู่ {v.moo || 'ไม่ระบุ'}</strong><span className={v.incomplete ? 'text-danger fw-bold' : 'text-success fw-bold'}>เหลือ {number(v.incomplete)} หลัง</span></span>
          <span className="small text-muted">ยังไม่เริ่ม {number(v.notStarted)} · บางส่วน {number(v.partial)}</span>
          <span className="small">ครบ {number(v.complete)} / {number(v.houses)} หลัง</span>
          {v.missingHousePending > 0 && <span className="small text-danger">ค้างไม่ระบุบ้าน {number(v.missingHousePending)} คน</span>}
        </button>)}
      </div>}
    </section>

    <section className="mt-4" aria-labelledby="staff-owners-title">
      <div className="staff-overview-heading"><h4 className="h6 fw-bold mb-0" id="staff-owners-title">2. อสม. คนไหนยังมีงานค้าง{moo ? ` — หมู่ ${moo}` : ' — ทุกหมู่'}</h4><label className="staff-pending-toggle"><input type="checkbox" checked={pendingOnly} onChange={e => setPendingOnly(e.target.checked)} /> เฉพาะที่มีงานค้าง</label></div>
      <p className="small text-muted mt-2">เฉพาะผู้รับผิดชอบที่มีประชากรมอบหมาย แยกชื่อเดียวกันตามหมู่ • บ้านที่มีหลาย อสม. นับตามคนที่แต่ละคนรับผิดชอบ จึงไม่ควรบวกยอดหลังราย อสม. เป็นยอดหมู่</p>
      {!ownerRows.length ? <p className="bg-light rounded p-3" role="status">ไม่พบ อสม. ตามเงื่อนไขที่เลือก</p> : <>
        <div className="table-responsive survey-work-table staff-owner-table"><table className="table align-middle"><caption>พบ {number(ownerRows.length)} รายการผู้รับผิดชอบตามหมู่</caption><thead><tr><th scope="col">อสม. / หมู่</th><th scope="col">ยังไม่เริ่ม</th><th scope="col">บางส่วน</th><th scope="col">เหลือ / ทั้งหมด</th><th scope="col">คนคงค้าง</th><th scope="col">ดำเนินการ</th></tr></thead><tbody>
          {ownerRows.slice((currentPage - 1) * OWNER_PAGE_SIZE, currentPage * OWNER_PAGE_SIZE).map(o => <tr key={o.key} className={moo === o.moo && vhv === o.owner ? 'staff-owner-selected' : ''}>
            <td data-label="อสม. / หมู่"><div><strong>{o.owner === 'ไม่ระบุ' ? 'ยังไม่ระบุ อสม.' : o.owner}</strong><div className="small text-muted">หมู่ {o.moo || 'ไม่ระบุ'}</div></div></td>
            <td data-label="ยังไม่เริ่ม">{number(o.notStarted)} หลัง</td><td data-label="บางส่วน">{number(o.partial)} หลัง</td><td data-label="เหลือ / ทั้งหมด"><span><strong>{number(o.incomplete)}</strong> / {number(o.houses)} หลัง</span></td>
            <td data-label="คนคงค้าง"><div>{number(o.pendingPeople)} คน{o.missingHousePending > 0 && <div className="small text-danger">ไม่ระบุบ้าน {number(o.missingHousePending)} คน</div>}</div></td>
            <td className="survey-work-action">
              <div className="d-flex gap-1 justify-content-end flex-wrap">
                {o.pendingPeople > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-success"
                    onClick={() =>
                      copyText(
                        buildSurveyLineVhvMessage({ ownerRow: o, rows }),
                        `แจ้งงาน ${o.owner} ม.${o.moo}`
                      )
                    }
                    aria-label={`คัดลอกข้อความแจ้ง LINE สำหรับ ${o.owner} หมู่ ${o.moo}`}
                  >
                    💬 LINE
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => onSelect(o.moo, o.owner, o.pendingPeople ? 'pending' : 'all', true)} aria-label={`ดูบ้านของ ${o.owner} หมู่ ${o.moo}`}>{o.pendingPeople ? 'ดูงานค้าง' : 'ดูบ้าน'}</button>
              </div>
            </td>
          </tr>)}
        </tbody></table></div>
        {totalPages > 1 && <div className="d-flex justify-content-between align-items-center gap-2"><button type="button" className="btn btn-sm btn-outline-secondary" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>อสม. ก่อนหน้า</button><span className="small" aria-live="polite">{currentPage} / {totalPages}</span><button type="button" className="btn btn-sm btn-outline-secondary" disabled={currentPage === totalPages} onClick={() => setPage(currentPage + 1)}>อสม. ถัดไป</button></div>}
      </>}
    </section>
    {lineModal && (
      <LineGroupSendModal
        title={lineModal.title}
        initialMessage={lineModal.message}
        defaultMoo={lineModal.defaultMoo}
        messageType={lineModal.messageType}
        onClose={() => setLineModal(null)}
        onSent={(msg) => setNotice(msg)}
      />
    )}
  </div>;
}
