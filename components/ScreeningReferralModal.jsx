'use client';
import { useEffect, useState } from 'react';
import ModalShell from './survey/ModalShell';
import {
  buildFitReferralPrintHtml,
  buildHepReferralPrintHtml,
  buildReferralCopyText,
  FIT_MEDICATION_PRESETS,
  FIT_REFERRAL_DEFAULTS,
  formatThaiShortDateBE,
  formatThaiWeekdayDateBE,
  HEP_PREVIOUS_DOCTOR_PRESETS,
  HEP_REFERRAL_DEFAULTS,
  nextTuesdayIso,
} from '@/lib/screening-referral.mjs';

export default function ScreeningReferralModal({
  type = 'FIT',
  person = {},
  onClose,
  onIssued,
}) {
  const isHep = String(type).toUpperCase() === 'HEP';
  const initialName = String(person.fullname || person.name || '').trim();
  const initialChronic =
    person.chronic && String(person.chronic).trim() !== '-'
      ? String(person.chronic).trim()
      : FIT_REFERRAL_DEFAULTS.defaultChronic;

  const [form, setForm] = useState(() => ({
    fullname: initialName,
    age: person.age ?? '',
    house: person.house && person.house !== '-' ? String(person.house) : '',
    moo: person.moo && person.moo !== '-' ? String(person.moo) : '',
    patientPhone: '',
    chronic: initialChronic,
    medications: FIT_REFERRAL_DEFAULTS.defaultMedications,
    appointmentDate: isHep ? nextTuesdayIso() : '',
    genericTuesday: false,
    appointmentTime: isHep
      ? HEP_REFERRAL_DEFAULTS.appointmentTime
      : FIT_REFERRAL_DEFAULTS.appointmentTime,
    clinicLocation: isHep
      ? HEP_REFERRAL_DEFAULTS.clinicLocation
      : FIT_REFERRAL_DEFAULTS.clinicLocation,
    registrationNote: FIT_REFERRAL_DEFAULTS.registrationNote,
    reason: FIT_REFERRAL_DEFAULTS.reason,
    contactPhone: FIT_REFERRAL_DEFAULTS.contactPhone,
    hbvPositive: person.hbvResult === 'positive' || person.hbvResult === 'ผิดปกติ',
    hcvPositive: person.hcvResult === 'positive' || person.hcvResult === 'ผิดปกติ',
    responsibleName: HEP_REFERRAL_DEFAULTS.responsibleName,
    responsiblePhone: HEP_REFERRAL_DEFAULTS.responsiblePhone,
    previousDoctor: HEP_REFERRAL_DEFAULTS.defaultPreviousDoctor,
  }));

  const [history, setHistory] = useState([]);
  const [printing, setPrinting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    const pid = person?.personId;
    if (!pid) return;
    let active = true;
    fetch(
      `/api/screening-referral?personId=${encodeURIComponent(pid)}&type=${encodeURIComponent(
        isHep ? 'HEP' : 'FIT'
      )}`,
      { cache: 'no-store', credentials: 'same-origin' }
    )
      .then((res) => res.json().catch(() => null))
      .then((data) => {
        if (!active || !data?.ok) return;
        if (Array.isArray(data.history)) {
          setHistory(data.history);
        }
        if (
          !isHep &&
          data.person?.chronic &&
          String(data.person.chronic).trim() &&
          String(data.person.chronic).trim() !== '-'
        ) {
          setForm((prev) =>
            prev.chronic === FIT_REFERRAL_DEFAULTS.defaultChronic
              ? { ...prev, chronic: String(data.person.chronic).trim() }
              : prev
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [person?.personId, isHep]);

  const setField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const appendMedicationPreset = (preset) => {
    if (preset === 'ไม่มี') {
      setField('medications', 'ไม่มี');
      return;
    }
    setForm((prev) => {
      const cur = String(prev.medications || '').trim();
      if (!cur || cur === 'ไม่มี') return { ...prev, medications: preset };
      if (cur.includes(preset)) return prev;
      return { ...prev, medications: `${cur}, ${preset}` };
    });
  };

  const buildPayload = (refNo = '') => ({
    type: isHep ? 'HEP' : 'FIT',
    refNo,
    cid: person?.cid || '',
    ...form,
  });

  const handleCopy = async () => {
    const text = buildReferralCopyText(buildPayload(history[0]?.refNo || ''));
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2200);
        return;
      }
    } catch {
      // fallback below
    }
    window.prompt('คัดลอกข้อความส่งต่อ:', text);
  };

  const handleSaveAndPrint = async () => {
    if (printing) return;
    setPrinting(true);
    setStatusMsg('');

    // Open blank popup synchronously inside click gesture so mobile Safari/Chrome never block it
    const printWin = window.open('', '_blank');
    if (printWin) {
      printWin.document.open();
      printWin.document.write(
        '<!doctype html><html lang="th"><head><meta charset="utf-8"><title>กำลังเตรียมใบนัด...</title></head><body style="font-family:sans-serif;padding:24px;">กำลังเตรียมเอกสาร A4...</body></html>'
      );
      printWin.document.close();
    }

    let refNo = '';
    try {
      const res = await fetch('/api/screening-referral', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'issue',
          personId: person?.personId,
          type: isHep ? 'HEP' : 'FIT',
          screenDate: person?.screenDate || '',
          appointmentDate: isHep && form.genericTuesday ? '' : form.appointmentDate,
          appointmentTime: form.appointmentTime,
          hbvPositive: form.hbvPositive,
          hcvPositive: form.hcvPositive,
          hasChronic: Boolean(form.chronic && form.chronic !== 'ปฏิเสธ' && form.chronic !== 'ไม่มี'),
          hasMedications: Boolean(form.medications && form.medications !== 'ไม่มี'),
          previousDoctor: form.previousDoctor,
        }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.refNo) {
        refNo = json.refNo;
        setHistory((prev) => [
          {
            id: Date.now(),
            refNo,
            type: isHep ? 'HEP' : 'FIT',
            appointmentDate: isHep && form.genericTuesday ? '' : form.appointmentDate,
            createdAt: json.issuedAt || new Date().toISOString(),
          },
          ...prev,
        ]);
        onIssued?.({ refNo, type: isHep ? 'HEP' : 'FIT' });
      }
    } catch {
      // still allow printing even if logging request fails offline
    }

    const html = isHep
      ? buildHepReferralPrintHtml(buildPayload(refNo))
      : buildFitReferralPrintHtml(buildPayload(refNo));

    if (printWin) {
      printWin.opener = null;
      printWin.document.open();
      printWin.document.write(html);
      printWin.document.close();
      setStatusMsg(refNo ? `บันทึกประวัติและเปิดใบนัดแล้ว (${refNo})` : 'เปิดหน้าพิมพ์ใบนัด A4 แล้ว');
    } else {
      setStatusMsg('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต Pop-up แล้วลองอีกครั้ง');
    }

    setPrinting(false);
  };

  return (
    <ModalShell
      title={
        isHep
          ? 'ออกใบนัดคลินิกไวรัสตับอักเสบบี/ซี (A4)'
          : 'ออกบัตรนัดส่องกล้องลำไส้ FIT Test Positive (A4)'
      }
      icon="fa-file-medical"
      onClose={() => {
        if (!printing) onClose?.();
      }}
      scrollable
      footer={
        <div className="d-flex flex-wrap gap-2 w-100 justify-content-end">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={printing}
            onClick={onClose}
          >
            ปิด
          </button>
          <button
            type="button"
            className="btn btn-outline-primary fw-semibold"
            onClick={handleCopy}
          >
            {copied ? '✓ คัดลอกแล้ว' : '📋 คัดลอกข้อความส่งต่อ'}
          </button>
          <button
            type="button"
            className="btn btn-danger fw-bold px-3"
            disabled={printing}
            onClick={handleSaveAndPrint}
          >
            {printing ? 'กำลังเตรียมใบนัด…' : '🖨️ บันทึก & พิมพ์ใบนัด A4'}
          </button>
        </div>
      }
    >
      <div className="row g-2 small">
        <div className="col-12 col-sm-8">
          <label className="form-label fw-bold mb-1">ชื่อ-นามสกุล</label>
          <input
            className="form-control form-control-sm"
            value={form.fullname}
            onChange={(e) => setField('fullname', e.target.value)}
          />
        </div>
        {!isHep && (
          <div className="col-4 col-sm-4">
            <label className="form-label fw-bold mb-1">อายุ (ปี)</label>
            <input
              type="number"
              className="form-control form-control-sm"
              value={form.age}
              onChange={(e) => setField('age', e.target.value)}
            />
          </div>
        )}
        <div className={isHep ? 'col-6 col-sm-4' : 'col-4 col-sm-4'}>
          <label className="form-label fw-bold mb-1">บ้านเลขที่</label>
          <input
            className="form-control form-control-sm"
            value={form.house}
            onChange={(e) => setField('house', e.target.value)}
          />
        </div>
        <div className={isHep ? 'col-6 col-sm-4' : 'col-4 col-sm-4'}>
          <label className="form-label fw-bold mb-1">หมู่ที่</label>
          <input
            className="form-control form-control-sm"
            value={form.moo}
            onChange={(e) => setField('moo', e.target.value)}
          />
        </div>
        {isHep && (
          <div className="col-12 col-sm-4">
            <label className="form-label fw-bold mb-1">เบอร์โทรผู้ป่วย</label>
            <input
              className="form-control form-control-sm"
              placeholder="เช่น 096-xxxxxxx"
              value={form.patientPhone}
              onChange={(e) => setField('patientPhone', e.target.value)}
            />
          </div>
        )}

        {!isHep ? (
          <>
            <div className="col-12">
              <label className="form-label fw-bold mb-1">โรคประจำตัว</label>
              <input
                className="form-control form-control-sm"
                placeholder="ปฏิเสธ หรือระบุโรคประจำตัว"
                value={form.chronic}
                onChange={(e) => setField('chronic', e.target.value)}
              />
            </div>
            <div className="col-12">
              <label className="form-label fw-bold mb-1">ยาที่ได้รับ</label>
              <div className="d-flex flex-wrap gap-1 mb-1">
                {FIT_MEDICATION_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="btn btn-sm btn-light border py-0 px-2"
                    style={{ fontSize: '.72rem', borderRadius: 999 }}
                    onClick={() => appendMedicationPreset(preset)}
                  >
                    + {preset}
                  </button>
                ))}
              </div>
              <input
                className="form-control form-control-sm"
                placeholder="ไม่มี หรือระบุยาที่ทานประจำ"
                value={form.medications}
                onChange={(e) => setField('medications', e.target.value)}
              />
            </div>
            <div className="col-6">
              <label className="form-label fw-bold mb-1">วันที่นัดให้มา</label>
              <input
                type="date"
                className="form-control form-control-sm"
                value={form.appointmentDate}
                onChange={(e) => setField('appointmentDate', e.target.value)}
              />
              {form.appointmentDate && (
                <div className="text-muted mt-1" style={{ fontSize: '.72rem' }}>
                  แสดงในใบ: {formatThaiShortDateBE(form.appointmentDate)}
                </div>
              )}
            </div>
            <div className="col-6">
              <label className="form-label fw-bold mb-1">เวลา</label>
              <input
                className="form-control form-control-sm"
                value={form.appointmentTime}
                onChange={(e) => setField('appointmentTime', e.target.value)}
              />
            </div>
            <div className="col-12">
              <label className="form-label fw-bold mb-1">ห้องตรวจ</label>
              <input
                className="form-control form-control-sm"
                value={form.clinicLocation}
                onChange={(e) => setField('clinicLocation', e.target.value)}
              />
            </div>
            <div className="col-12 col-sm-7">
              <label className="form-label fw-bold mb-1">หมายเหตุเวชระเบียน</label>
              <input
                className="form-control form-control-sm"
                value={form.registrationNote}
                onChange={(e) => setField('registrationNote', e.target.value)}
              />
            </div>
            <div className="col-12 col-sm-5">
              <label className="form-label fw-bold mb-1">เบอร์ติดต่อ รพ.</label>
              <input
                className="form-control form-control-sm"
                value={form.contactPhone}
                onChange={(e) => setField('contactPhone', e.target.value)}
              />
            </div>
          </>
        ) : (
          <>
            <div className="col-12">
              <div className="border rounded-3 p-2 bg-light">
                <div className="fw-bold mb-1">ผลตรวจที่จะติ๊กในใบนัด:</div>
                <div className="d-flex flex-column gap-1">
                  <label className="d-flex align-items-center gap-2" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      className="form-check-input mt-0"
                      checked={form.hbvPositive}
                      onChange={(e) => setField('hbvPositive', e.target.checked)}
                    />
                    <span>๑. เจาะปลายนิ้วคัดกรองไวรัสตับอักเสบบี (+)</span>
                  </label>
                  <label className="d-flex align-items-center gap-2" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      className="form-check-input mt-0"
                      checked={form.hcvPositive}
                      onChange={(e) => setField('hcvPositive', e.target.checked)}
                    />
                    <span>๒. เจาะปลายนิ้วคัดกรองไวรัสตับอักเสบซี (+)</span>
                  </label>
                </div>
              </div>
            </div>
            <div className="col-6">
              <label className="form-label fw-bold mb-1">วันที่นัด (วันอังคาร)</label>
              <input
                type="date"
                className="form-control form-control-sm"
                disabled={form.genericTuesday}
                value={form.appointmentDate}
                onChange={(e) => setField('appointmentDate', e.target.value)}
              />
              <label className="d-flex align-items-center gap-1 mt-1" style={{ fontSize: '.72rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  className="form-check-input mt-0"
                  checked={form.genericTuesday}
                  onChange={(e) => setField('genericTuesday', e.target.checked)}
                />
                <span>ไม่ระบุวันที่เฉพาะ (พิมพ์แค่ &ldquo;วันอังคาร&rdquo;)</span>
              </label>
              {!form.genericTuesday && form.appointmentDate && (
                <div className="text-muted" style={{ fontSize: '.72rem' }}>
                  แสดงในใบ: {formatThaiWeekdayDateBE(form.appointmentDate)}
                </div>
              )}
            </div>
            <div className="col-6">
              <label className="form-label fw-bold mb-1">เวลา</label>
              <input
                className="form-control form-control-sm"
                value={form.appointmentTime}
                onChange={(e) => setField('appointmentTime', e.target.value)}
              />
            </div>
            <div className="col-12">
              <label className="form-label fw-bold mb-1">สถานที่นัด</label>
              <input
                className="form-control form-control-sm"
                value={form.clinicLocation}
                onChange={(e) => setField('clinicLocation', e.target.value)}
              />
            </div>
            <div className="col-7">
              <label className="form-label fw-bold mb-1">ผู้รับผิดชอบงาน</label>
              <input
                className="form-control form-control-sm"
                value={form.responsibleName}
                onChange={(e) => setField('responsibleName', e.target.value)}
              />
            </div>
            <div className="col-5">
              <label className="form-label fw-bold mb-1">โทร. ผู้รับผิดชอบ</label>
              <input
                className="form-control form-control-sm"
                value={form.responsiblePhone}
                onChange={(e) => setField('responsiblePhone', e.target.value)}
              />
            </div>
            <div className="col-12">
              <label className="form-label fw-bold mb-1">เคสเดิม (ถ้ามี)</label>
              <div className="d-flex flex-wrap gap-1 mb-1">
                {HEP_PREVIOUS_DOCTOR_PRESETS.map((doc) => (
                  <button
                    key={doc}
                    type="button"
                    className="btn btn-sm btn-light border py-0 px-2"
                    style={{ fontSize: '.72rem', borderRadius: 999 }}
                    onClick={() => setField('previousDoctor', doc)}
                  >
                    + {doc}
                  </button>
                ))}
                {form.previousDoctor && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary py-0 px-2"
                    style={{ fontSize: '.72rem', borderRadius: 999 }}
                    onClick={() => setField('previousDoctor', '')}
                  >
                    ล้าง
                  </button>
                )}
              </div>
              <input
                className="form-control form-control-sm"
                placeholder="เว้นว่างหากไม่ใช่เคสเดิม (เช่น อ.วิจัก)"
                value={form.previousDoctor}
                onChange={(e) => setField('previousDoctor', e.target.value)}
              />
            </div>
          </>
        )}

        {statusMsg && (
          <div className="col-12">
            <div className="alert alert-success py-1 px-2 mb-0 small" role="status">
              {statusMsg}
            </div>
          </div>
        )}

        {history.length > 0 && (
          <div className="col-12 mt-2">
            <div className="border-top pt-2">
              <div className="fw-bold text-muted mb-1" style={{ fontSize: '.76rem' }}>
                ประวัติการออกใบนัดล่าสุด ({history.length} ครั้ง)
              </div>
              <div className="d-flex flex-column gap-1">
                {history.slice(0, 3).map((h) => (
                  <div
                    key={h.id || h.refNo}
                    className="d-flex justify-content-between align-items-center bg-light border rounded px-2 py-1"
                    style={{ fontSize: '.74rem' }}
                  >
                    <span className="fw-semibold text-dark">{h.refNo}</span>
                    <span className="text-muted">
                      {h.appointmentDate
                        ? `นัด ${formatThaiShortDateBE(h.appointmentDate, { thaiDigits: false })}`
                        : h.createdAt
                        ? new Date(h.createdAt).toLocaleDateString('th-TH')
                        : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
