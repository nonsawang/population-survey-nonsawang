'use client';
import { useState, useEffect } from 'react';
import ChronicEditor from './ChronicEditor';
import { DISCHARGE_TYPES, surveyOutcomeStatus } from '@/lib/population-status';
import { swal } from '@/lib/survey-feedback';
import HosxpStatusSection from './HosxpStatusSection';
import RiskScreeningSection from './RiskScreeningSection';
import OvScreeningSection from './OvScreeningSection';
import AnnualHealthScreening2570Modal from './AnnualHealthScreening2570Modal';
import MergeNewPersonModal from './MergeNewPersonModal';
import { supabase } from '@/lib/supabase';

const RELATIONS = [
  'เจ้าบ้าน',
  'ผู้อาศัย',
  'บุตร/หลาน',
  'บิดา/มารดา',
  'เขย/สะใภ้',
  'เช่าอาศัย',
  'อื่นๆ',
];

export default function PersonCard({
  person,
  onSave,
  onMove,
  onRefresh,
  user,
  pendingTransfer,
  surveyProgress,
  progressError,
  progressLoading,
  focused = false,
  onSurveyConfirmed,
  onNextPending,
  defaultExpanded = false,
  duplicateHosxpMatch = null,
  cleanUi = false,
  compactDone = false,
}) {
  const [relValue, setRelValue] = useState(person.relation);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded || focused);
  const [activeTab, setActiveTab] = useState('survey');
  const [highlight, setHighlight] = useState(false);
  const [editingIdentity, setEditingIdentity] = useState(false);
  const [cidDraft, setCidDraft] = useState(person.cid && person.cid !== '-' ? person.cid : '');
  const [birthDraft, setBirthDraft] = useState(person.birthDate ? String(person.birthDate).slice(0, 10) : '');
  const [identityError, setIdentityError] = useState('');
  const [showScreening2570, setShowScreening2570] = useState(false);
  const [screening2570Summary, setScreening2570Summary] = useState(null);
  const [loadingScreening2570, setLoadingScreening2570] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);

  const isStaff = user && ['admin', 'staff'].includes(user.role);
  const isNewWebPerson = String(person.personId || '').startsWith('P-');
  const hasValidCid = /^\d{13}$/.test(String(person.cid || '').trim());

  useEffect(() => {
    setScreening2570Summary(null);
    setActiveTab('survey');
  }, [person.personId]);

  useEffect(() => {
    if (!expanded || !person.personId || !user) return;
    let active = true;
    setLoadingScreening2570(true);
    fetch(`/api/health-screening-2570?personIds=${encodeURIComponent(person.personId)}`, {
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json?.ok) return;
        setScreening2570Summary(json.statuses?.[person.personId] || null);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingScreening2570(false);
      });
    return () => {
      active = false;
    };
  }, [expanded, person.personId, user]);

  useEffect(() => {
    if (!focused) {
      setHighlight(false);
      return;
    }
    setExpanded(true);
    setActiveTab('survey');
    setHighlight(true);
    const timer = setTimeout(() => setHighlight(false), 4500);
    return () => clearTimeout(timer);
  }, [focused]);

  useEffect(() => {
    setRelValue(person.relation);
    setCidDraft(person.cid && person.cid !== '-' ? person.cid : '');
    setBirthDraft(person.birthDate ? String(person.birthDate).slice(0, 10) : '');
  }, [person.personId, person.relation, person.cid, person.birthDate]);

  const saveNewPersonIdentity = async () => {
    if (saving) return;
    setIdentityError('');
    const cleanCid = String(cidDraft || '')
      .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
      .replace(/\D/g, '');
    if (cleanCid.length !== 13) {
      setIdentityError('กรุณากรอกเลขบัตรประชาชนให้ครบ 13 หลัก');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/new-people', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_identity',
          personId: person.personId,
          cid: cleanCid,
          birthDate: birthDraft || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        setIdentityError(json.error || 'บันทึกเลขบัตรไม่สำเร็จ');
        return;
      }
      setEditingIdentity(false);
      await onRefresh?.();
      swal({
        icon: 'success',
        title: 'บันทึกเลขบัตรเรียบร้อย',
        text: 'บันทึกเลขบัตร 13 หลักและวันเกิดเข้าสู่คิวขึ้นทะเบียน HOSxP แล้ว',
        timer: 1600,
        showConfirmButton: false,
      });
    } catch {
      setIdentityError('เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setSaving(false);
    }
  };

  const doSave = async (type, discharge = person.dischargeCode, changes = {}) => {
    if (!person.statusSchemaReady) {
      swal({
        icon: 'info',
        title: 'ต้องปรับตารางฐานข้อมูลก่อน',
        text: 'กรุณาแจ้งเจ้าหน้าที่ รพ.สต. ให้ตรวจสอบการตั้งค่าระบบ',
      });
      return false;
    }
    if (!DISCHARGE_TYPES.some((item) => item.code === discharge)) {
      swal({
        icon: 'warning',
        title: 'กรุณาระบุสถานะบุคคลก่อน',
        text: 'กรุณาเลือกสถานะการอยู่อาศัยและสถานะบุคคลในข้อที่ 3 ก่อนบันทึก',
      });
      return false;
    }
    setSaving(true);
    try {
      return await onSave(
        person.personId,
        type,
        changes.relation ?? relValue,
        changes.chronic ?? person.chronic ?? '-',
        discharge
      );
    } catch {
      swal({
        icon: 'error',
        title: 'บันทึกไม่สำเร็จ',
        text: 'กรุณาลองใหม่อีกครั้ง',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const confirmSurvey = async () => {
    if (!surveyProgress || saving) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc('survey_confirm_person', {
        p_person_id: String(person.personId),
        p_expected: person.surveyExpected,
      });
      if (error) {
        const message = String(error.message || '');
        throw new Error(
          message.includes('SURVEY_CHANGED')
            ? 'ข้อมูลเพิ่งเปลี่ยนแปลง กรุณากดยืนยันอีกครั้ง'
            : message.includes('SURVEY_INCOMPLETE')
            ? 'ข้อมูลยังไม่ครบทั้ง 3 ข้อ กรุณาตรวจสอบช่องที่ยังขาด'
            : 'ยืนยันสำรวจไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
        );
      }
      onSurveyConfirmed?.();
      setExpanded(false);
      swal({
        icon: 'success',
        title: 'ยืนยันสำรวจเรียบร้อย',
        text: `บันทึกการตรวจข้อมูลของ ${person.fullname} แล้ว`,
        timer: 1500,
        showConfirmButton: false,
      });
    } catch (e) {
      swal({ icon: 'error', title: 'ยังไม่ได้ยืนยันสำรวจ', text: e.message });
    } finally {
      setSaving(false);
    }
  };

  const activeTransfer = pendingTransfer || person.pendingTransfer || null;
  const exemptOutcome = surveyOutcomeStatus(person);

  // เช็กเฉพาะ 3 หัวข้อหลักที่เปิดให้ อสม. สำรวจจริง (ไม่นำ บุหรี่/สุรา และ OV ที่ปิดรับข้อมูลแล้วมาฟ้องว่าขาด)
  // ผู้ที่อยู่นอกเขต (Type 4) หรือเสียชีวิต/จำหน่ายแล้ว ให้ถือว่าสำรวจแล้วโดยไม่ต้องฟ้องว่าขาดข้อมูล
  const missingItems = [];
  if (!exemptOutcome) {
    if (!RELATIONS.includes(String(relValue || '').trim())) {
      missingItems.push('สถานะในบ้าน');
    }
    if (
      !person.chronic ||
      ['-', 'ไม่ระบุ', 'ยังไม่ระบุ'].includes(String(person.chronic).trim())
    ) {
      missingItems.push('โรคประจำตัว');
    }
    if (!person.residencyType || person.needsStatusReview) {
      missingItems.push('การอยู่อาศัย');
    }
  }

  const hasRiskHistory = Boolean(
    (person.smokingStatus && person.smokingStatus !== '-') ||
      (person.alcoholStatus && person.alcoholStatus !== '-')
  );
  const hasOvHistory = Boolean(
    person.age >= 15 &&
      person.ovAnswers &&
      Object.values(person.ovAnswers).some((v) => v && v !== '-')
  );

  const isSlimDone = compactDone && !expanded;

  return (
    <div
      id={'person-card-' + person.personId}
      tabIndex={-1}
      className={`card card-person border-type${person.residencyType} fade-in ${
        isSlimDone ? 'mb-2' : 'mb-3'
      } ${highlight ? 'border-primary border-3 shadow' : 'shadow-sm'}`}
      style={{
        scrollMarginTop: 90,
        opacity: saving ? 0.65 : 1,
        pointerEvents: saving ? 'none' : 'auto',
        borderRadius: isSlimDone ? 14 : 16,
      }}
    >
      {saving && (
        <div style={{ position: 'absolute', top: 14, right: 16, zIndex: 5 }}>
          <span className="spinner-border spinner-border-sm text-primary" />
        </div>
      )}

      <div className={isSlimDone ? 'card-body py-2 px-3' : 'card-body p-3'}>
        {/* ส่วนหัวการ์ด (ป้องกันข้อความล้นดันปุ่มเปิดดูตกขอบจอมือถือ) */}
        <div className="d-flex justify-content-between align-items-center gap-2" style={{ minWidth: 0 }}>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="btn btn-link text-start text-decoration-none p-0 flex-grow-1"
            style={{ minWidth: 0, whiteSpace: 'normal', maxWidth: '100%' }}
            aria-expanded={expanded}
          >
            {isSlimDone ? (
              <div style={{ minWidth: 0 }}>
                <div className="d-flex align-items-center gap-2 flex-wrap" style={{ minWidth: 0 }}>
                  <span className="fw-semibold text-dark" style={{ fontSize: '.96rem', overflowWrap: 'anywhere' }}>
                    <span className="text-success me-1 fw-bold">✓</span>
                    {person.fullname}
                  </span>
                  <span className="text-muted" style={{ fontSize: '.84rem' }}>
                    ({person.age} ปี)
                  </span>
                  {exemptOutcome && (
                    <span
                      className={`badge px-2 py-1 ${exemptOutcome.badgeClass}`}
                      style={{ fontSize: '.74rem', borderRadius: 8 }}
                    >
                      {exemptOutcome.icon} {exemptOutcome.shortLabel}
                    </span>
                  )}
                  {activeTransfer && (
                    <span className="badge bg-warning text-dark" style={{ fontSize: '.74rem', borderRadius: 8 }}>
                      🚚 รอย้าย
                    </span>
                  )}
                </div>
                {exemptOutcome && (
                  <div className="text-muted mt-1" style={{ fontSize: '.78rem', overflowWrap: 'anywhere' }}>
                    {exemptOutcome.detailLabel}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="d-flex align-items-baseline gap-2 flex-wrap" style={{ minWidth: 0 }}>
                  <h6
                    className="fw-bold mb-0"
                    style={{
                      color: cleanUi ? '#0f172a' : 'var(--primary)',
                      fontSize: '1.05rem',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {person.fullname}
                  </h6>
                  <span className="text-muted fw-normal" style={{ fontSize: '.86rem' }}>
                    ({person.age} ปี)
                  </span>
                </div>

                <div className="d-flex align-items-center gap-2 flex-wrap mt-1">
                  {exemptOutcome ? (
                    <>
                      <span className="fw-semibold" style={{ fontSize: '.82rem', color: '#047857' }}>
                        ✓ สำรวจแล้ว
                      </span>
                      <span
                        className={`badge px-2 py-1 ${exemptOutcome.badgeClass}`}
                        style={{ fontSize: '.76rem', borderRadius: 8 }}
                      >
                        {exemptOutcome.icon} {exemptOutcome.shortLabel}
                      </span>
                    </>
                  ) : surveyProgress?.status === 'complete' && missingItems.length === 0 ? (
                    <span className="fw-semibold" style={{ fontSize: '.82rem', color: '#047857' }}>
                      ✓ สำรวจครบแล้ว
                    </span>
                  ) : missingItems.length === 0 ? (
                    <span
                      className="badge bg-info-subtle text-info-emphasis border border-info-subtle px-2 py-1"
                      style={{ fontSize: '.78rem', borderRadius: 8 }}
                    >
                      {surveyProgress && surveyProgress.status !== 'complete'
                        ? '👆 ครบ 3 ข้อแล้ว • แตะยืนยันสำรวจ'
                        : '✓ ข้อมูลครบ 3 ข้อ'}
                    </span>
                  ) : (
                    <span className="fw-semibold" style={{ fontSize: '.82rem', color: '#b45309' }}>
                      ขาด: {missingItems.join(', ')}
                    </span>
                  )}

                  {activeTransfer && (
                    <span
                      className="badge bg-warning text-dark px-2 py-1"
                      style={{ fontSize: '.74rem', borderRadius: 8 }}
                    >
                      🚚 รอย้ายเข้า ม.{activeTransfer.toMoo} บ้าน {activeTransfer.toHouse}
                    </span>
                  )}

                  {isNewWebPerson && !hasValidCid && (
                    <span
                      className="badge bg-danger-subtle text-danger border border-danger-subtle px-2 py-1"
                      style={{ fontSize: '.74rem', borderRadius: 8 }}
                    >
                      🪪 รอเลขบัตร 13 หลัก
                    </span>
                  )}

                  {isNewWebPerson && hasValidCid && (
                    <span
                      className="badge bg-primary-subtle text-primary border border-primary-subtle px-2 py-1"
                      style={{ fontSize: '.74rem', borderRadius: 8 }}
                    >
                      🆕 คนเพิ่มใหม่
                    </span>
                  )}

                  {isNewWebPerson && isStaff && duplicateHosxpMatch && (
                    <span
                      className="badge bg-info-subtle text-info-emphasis border border-info-subtle px-2 py-1"
                      style={{ fontSize: '.74rem', borderRadius: 8 }}
                    >
                      🔁 ซ้ำกับ HOSxP (#{duplicateHosxpMatch.target.personId})
                    </span>
                  )}
                </div>
                {exemptOutcome && (
                  <div className="text-muted mt-1" style={{ fontSize: '.78rem', overflowWrap: 'anywhere' }}>
                    {exemptOutcome.detailLabel}
                  </div>
                )}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={`btn btn-sm fw-bold d-inline-flex align-items-center gap-1 ${
              expanded
                ? 'btn-light border text-secondary px-2'
                : isSlimDone
                ? 'btn-light border text-secondary px-2'
                : 'btn-primary text-white px-3'
            }`}
            style={{
              minHeight: isSlimDone ? 34 : 38,
              fontSize: isSlimDone ? '.78rem' : '.84rem',
              borderRadius: 10,
              flexShrink: 0,
              whiteSpace: 'nowrap',
            }}
            aria-label={expanded ? 'พับเก็บข้อมูล' : 'เปิดดูและแก้ไขข้อมูล'}
          >
            <span>
              {expanded
                ? 'ย่อเก็บ'
                : isSlimDone
                ? !exemptOutcome && screening2570Summary?.screened
                  ? 'คัดกรอง 70 ✓'
                  : 'เปิดดู'
                : 'เปิดดู'}
            </span>
            <i className={`fa-solid fa-chevron-${expanded ? 'up' : 'down'}`} aria-hidden="true" />
          </button>
        </div>

        {/* เนื้อหา 2 แท็บเมื่อกางการ์ดออก: แท็บ 1 สำรวจ 3 ข้อ / แท็บ 2 คัดกรองปี 2570 */}
        {expanded && (
          <div className="mt-3 pt-3 border-top fade-in">
            <div
              role="tablist"
              data-tour="person-card-tabs"
              aria-label={`หมวดข้อมูลของ ${person.fullname}`}
              className="d-grid gap-1 p-1 rounded-4 mb-3"
              style={{
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                background: '#eef2f7',
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'survey'}
                onClick={() => setActiveTab('survey')}
                className={`btn btn-sm fw-bold rounded-3 py-2 border-0 ${
                  activeTab === 'survey'
                    ? 'bg-white text-primary shadow-sm'
                    : 'bg-transparent text-secondary'
                }`}
                style={{ minHeight: 40, fontSize: '.88rem' }}
              >
                สำรวจข้อมูล (3 ข้อ)
                {missingItems.length > 0 && (
                  <span
                    className="badge bg-warning-subtle text-warning-emphasis ms-1"
                    style={{ fontSize: '.72rem' }}
                  >
                    {missingItems.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'screen70'}
                onClick={() => setActiveTab('screen70')}
                className={`btn btn-sm fw-bold rounded-3 py-2 border-0 ${
                  activeTab === 'screen70'
                    ? 'bg-white text-primary shadow-sm'
                    : 'bg-transparent text-secondary'
                }`}
                style={{ minHeight: 40, fontSize: '.88rem' }}
              >
                คัดกรองปี 2570
                {screening2570Summary?.screened && (
                  <span className="ms-1 text-success fw-bold">✓</span>
                )}
              </button>
            </div>

            {activeTab === 'survey' ? (
              <div>
                {exemptOutcome && (
                  <div
                    className={`p-3 rounded-3 mb-2 ${exemptOutcome.badgeClass}`}
                    style={{ borderRadius: 14 }}
                  >
                    <div className="fw-bold" style={{ fontSize: '.92rem' }}>
                      {exemptOutcome.icon} {exemptOutcome.detailLabel}
                    </div>
                    <div className="small mt-1 opacity-75">
                      ไม่ต้องกรอกข้อมูลเพิ่มเติมหรือกดยืนยันสำรวจซ้ำ หากบันทึกสถานะผิดพลาดสามารถแก้ไขได้ในข้อ 3 ด้านล่าง
                    </div>
                  </div>
                )}

                {/* กล่องกรอกเลขบัตร 13 หลักและวันเกิด สำหรับผู้ที่ถูกเพิ่มใหม่ (P-...) หรือผู้ที่ยังไม่มีเลขบัตร */}
                {(isNewWebPerson || !hasValidCid) && (
                  <div
                    className={`p-3 rounded-3 mb-2 border ${
                      !hasValidCid
                        ? 'bg-danger-subtle border-danger-subtle'
                        : 'bg-white border-primary-subtle'
                    }`}
                    style={{ borderRadius: 14 }}
                  >
                    <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
                      <div>
                        <div className="fw-bold text-dark" style={{ fontSize: '.94rem' }}>
                          🪪 ข้อมูลขึ้นทะเบียนคนเพิ่มใหม่
                        </div>
                        <div className="small mt-1 text-dark">
                          เลขบัตร 13 หลัก:{' '}
                          {hasValidCid ? (
                            <strong className="text-success">✅ ระบุครบ 13 หลักแล้ว</strong>
                          ) : (
                            <strong className="text-danger">⚠️ ยังไม่ระบุเลขบัตร 13 หลัก</strong>
                          )}
                        </div>
                        {isNewWebPerson && isStaff && duplicateHosxpMatch && (
                          <div className="small mt-1 text-info-emphasis fw-semibold">
                            🔁 พบซ้ำกับรหัส HOSxP ในบ้านนี้:{' '}
                            <strong>{duplicateHosxpMatch.target.fullname}</strong> (
                            {duplicateHosxpMatch.target.personId}) — {duplicateHosxpMatch.matchReason}
                          </div>
                        )}
                      </div>
                      <div className="d-flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={`btn btn-sm fw-bold px-3 ${
                            editingIdentity
                              ? 'btn-secondary'
                              : !hasValidCid
                              ? 'btn-danger text-white'
                              : 'btn-outline-primary bg-white'
                          }`}
                          style={{ minHeight: 40, borderRadius: 10, fontSize: '.86rem' }}
                          onClick={() => {
                            setIdentityError('');
                            setEditingIdentity((v) => !v);
                          }}
                        >
                          {editingIdentity
                            ? 'ปิดช่องแก้ไข ▲'
                            : !hasValidCid
                            ? '✏️ กรอกเลขบัตร 13 หลัก'
                            : '✏️ แก้ไขเลขบัตร / วันเกิด'}
                        </button>
                        {isNewWebPerson && isStaff && (
                          <button
                            type="button"
                            className={`btn btn-sm fw-bold px-3 ${
                              duplicateHosxpMatch
                                ? 'btn-primary text-white'
                                : 'btn-outline-dark bg-white'
                            }`}
                            style={{ minHeight: 40, borderRadius: 10, fontSize: '.86rem' }}
                            onClick={() => setShowMergeModal(true)}
                          >
                            🔗 รวมและลบคนเพิ่มใหม่ (P-...)
                          </button>
                        )}
                      </div>
                    </div>

                    {editingIdentity && (
                      <div className="mt-3 p-3 bg-white rounded-3 border shadow-sm">
                        <label className="fw-bold small d-block mb-1">
                          เลขบัตรประชาชน 13 หลัก *
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={13}
                          className="form-control fw-bold mb-2"
                          style={{ minHeight: 46, fontSize: '1.1rem', borderRadius: 10 }}
                          placeholder="พิมพ์เลขบัตร 13 หลัก..."
                          value={cidDraft}
                          onChange={(e) => {
                            setIdentityError('');
                            setCidDraft(
                              e.target.value
                                .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
                                .replace(/\D/g, '')
                            );
                          }}
                        />
                        <label className="fw-bold small d-block mb-1">
                          วันเดือนปีเกิด (ถ้าทราบ)
                        </label>
                        <input
                          type="date"
                          className="form-control mb-2"
                          style={{ minHeight: 44, borderRadius: 10 }}
                          value={birthDraft}
                          onChange={(e) => setBirthDraft(e.target.value)}
                        />
                        {identityError && (
                          <div className="alert alert-danger py-2 px-3 small fw-semibold mb-2">
                            ⚠️ {identityError}
                          </div>
                        )}
                        <div className="d-flex gap-2 mt-2">
                          <button
                            type="button"
                            className="btn btn-primary fw-bold flex-grow-1"
                            style={{ minHeight: 46, borderRadius: 12 }}
                            disabled={saving}
                            onClick={saveNewPersonIdentity}
                          >
                            {saving ? 'กำลังบันทึก…' : '💾 บันทึกเลขบัตรและวันเกิด'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline-secondary px-3"
                            style={{ minHeight: 46, borderRadius: 12 }}
                            onClick={() => setEditingIdentity(false)}
                          >
                            ยกเลิก
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ขั้นตอนที่ 1: สถานะในบ้าน */}
                <div
                  className="p-3 rounded-3 mb-2 border bg-white"
                  style={{ borderRadius: 14, borderColor: '#e2e8f0' }}
                >
                  <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
                    <div className="d-flex align-items-center gap-2">
                      <span
                        className="badge rounded-circle bg-primary text-white d-inline-flex align-items-center justify-content-center fw-bold"
                        style={{ width: 24, height: 24, fontSize: '.8rem' }}
                      >
                        1
                      </span>
                      <label className="fw-bold text-dark mb-0" style={{ fontSize: '.96rem' }}>
                        สถานะในบ้าน
                      </label>
                    </div>
                    <span
                      className="fw-semibold"
                      style={{
                        fontSize: '.82rem',
                        color: RELATIONS.includes(String(relValue || '').trim()) ? '#047857' : '#b45309',
                      }}
                    >
                      {RELATIONS.includes(String(relValue || '').trim()) ? relValue : 'ยังไม่เลือก'}
                    </span>
                  </div>

                  <div
                    className="d-flex flex-wrap gap-2"
                    role="group"
                    aria-label={'สถานะในบ้านของ ' + person.fullname}
                  >
                    {RELATIONS.map((r) => {
                      const selected = relValue === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          disabled={saving}
                          aria-pressed={selected}
                          onClick={async () => {
                            if (selected) return;
                            const previous = relValue;
                            setRelValue(r);
                            const saved = await doSave(person.residencyType, person.dischargeCode, {
                              relation: r,
                            });
                            if (saved !== true) setRelValue(previous);
                          }}
                          className={`btn fw-semibold px-3 ${
                            selected ? 'btn-primary text-white shadow-sm' : 'btn-white bg-white border text-dark'
                          }`}
                          style={{ minHeight: 40, fontSize: '.9rem', borderRadius: 10 }}
                        >
                          {selected ? '✓ ' : ''}
                          {r}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* ขั้นตอนที่ 2: โรคประจำตัว */}
                <div
                  className="p-3 rounded-3 mb-2 border bg-white"
                  style={{ borderRadius: 14, borderColor: '#e2e8f0' }}
                >
                  <div className="d-flex align-items-center gap-2 mb-1">
                    <span
                      className="badge rounded-circle bg-primary text-white d-inline-flex align-items-center justify-content-center fw-bold"
                      style={{ width: 24, height: 24, fontSize: '.8rem' }}
                    >
                      2
                    </span>
                    <span className="fw-bold text-dark" style={{ fontSize: '.96rem' }}>
                      โรคประจำตัว
                    </span>
                  </div>
                  <ChronicEditor
                    value={person.chronic}
                    disabled={saving}
                    onSave={(chronic) =>
                      doSave(person.residencyType, person.dischargeCode, { chronic })
                    }
                  />
                </div>

                {/* ขั้นตอนที่ 3: การอยู่อาศัยและสถานะบุคคล */}
                <div
                  className="p-3 rounded-3 mb-2 border bg-white"
                  style={{ borderRadius: 14, borderColor: '#e2e8f0' }}
                >
                  <div className="d-flex align-items-center gap-2 mb-2">
                    <span
                      className="badge rounded-circle bg-primary text-white d-inline-flex align-items-center justify-content-center fw-bold"
                      style={{ width: 24, height: 24, fontSize: '.8rem' }}
                    >
                      3
                    </span>
                    <span className="fw-bold text-dark" style={{ fontSize: '.96rem' }}>
                      ปัจจุบันอาศัยอยู่ที่นี่ไหม?
                    </span>
                  </div>
                  <HosxpStatusSection
                    person={person}
                    saving={saving}
                    doSave={doSave}
                    onMove={onMove}
                    pendingTransfer={activeTransfer}
                    user={user}
                    focused={focused}
                  />
                </div>

                {/* กล่องกดยืนยันสำรวจ (ปุ่มสีเขียวเด่นชัดเจน) */}
                {exemptOutcome ? (
                  <div
                    className="p-3 rounded-3 border mt-2"
                    style={{ borderRadius: 14, background: '#ecfdf5', borderColor: '#a7f3d0' }}
                    aria-live="polite"
                  >
                    <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
                      <div>
                        <strong style={{ fontSize: '.92rem', color: '#047857' }}>
                          ✅ ถือว่าสำรวจแล้ว ({exemptOutcome.shortLabel})
                        </strong>
                        <div className="small text-muted mt-1">{exemptOutcome.detailLabel}</div>
                      </div>
                      {onNextPending && (
                        <button
                          type="button"
                          className="btn btn-outline-primary fw-bold px-3 bg-white"
                          style={{ minHeight: 42, fontSize: '.9rem', borderRadius: 12 }}
                          onClick={onNextPending}
                        >
                          คนถัดไป ›
                        </button>
                      )}
                    </div>
                  </div>
                ) : (surveyProgress || isStaff) && (
                  <div
                    className="p-3 rounded-3 border bg-white mt-2"
                    style={{ borderRadius: 14, borderColor: '#d1fae5' }}
                    aria-live="polite"
                  >
                    {progressLoading ? (
                      <div className="text-muted small">กำลังโหลดสถานะการยืนยันสำรวจ…</div>
                    ) : progressError ? (
                      isStaff ? (
                        <div className="small text-warning-emphasis">{progressError}</div>
                      ) : null
                    ) : surveyProgress ? (
                      <>
                        <div className="d-flex justify-content-between align-items-center flex-wrap gap-1 mb-2">
                          <strong
                            style={{
                              fontSize: '.92rem',
                              color: surveyProgress.status === 'complete' ? '#047857' : '#0f172a',
                            }}
                          >
                            {surveyProgress.status === 'complete'
                              ? '✅ ยืนยันสำรวจคนนี้แล้ว'
                              : 'ตรวจครบทั้ง 3 ข้อแล้ว กดปุ่มยืนยันด้านล่าง'}
                          </strong>
                          {surveyProgress.reviewed_at && (
                            <span className="text-muted" style={{ fontSize: '.78rem' }}>
                              ล่าสุด {new Date(surveyProgress.reviewed_at).toLocaleString('th-TH')} •{' '}
                              {surveyProgress.reviewed_by}
                            </span>
                          )}
                        </div>

                        {surveyProgress.missing?.length > 0 && (
                          <div className="text-danger fw-semibold small mb-2">
                            ⚠️ กรุณาเลือกให้ครบก่อนยืนยัน: {surveyProgress.missing.join(', ')}
                          </div>
                        )}

                        <div className="d-flex flex-column flex-sm-row gap-2">
                          <button
                            type="button"
                            className="btn btn-success fw-bold flex-grow-1 shadow-sm"
                            style={{ minHeight: 48, fontSize: '.98rem', borderRadius: 12 }}
                            disabled={
                              saving ||
                              surveyProgress.status === 'complete' ||
                              surveyProgress.missing?.length > 0
                            }
                            onClick={confirmSurvey}
                          >
                            {surveyProgress.status === 'complete'
                              ? '✅ ยืนยันตรวจสอบแล้ว'
                              : '✅ ยืนยันสำรวจคนนี้'}
                          </button>
                          {onNextPending && (
                            <button
                              type="button"
                              className="btn btn-outline-primary fw-bold px-3"
                              style={{ minHeight: 48, fontSize: '.92rem', borderRadius: 12 }}
                              onClick={onNextPending}
                            >
                              คนถัดไป ›
                            </button>
                          )}
                        </div>
                      </>
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <div>
                {exemptOutcome && (
                  <div
                    className={`p-3 rounded-3 mb-2 small ${exemptOutcome.badgeClass}`}
                    style={{ borderRadius: 14 }}
                  >
                    {exemptOutcome.icon} บุคคลนี้มีสถานะ <strong>{exemptOutcome.shortLabel}</strong> ปกติไม่ต้องคัดกรองสุขภาพประจำปี 2570
                  </div>
                )}

                {/* แท็บที่ 2: คัดกรองภาวะสุขภาพประจำปี 2570 + ประวัติคัดกรองเดิม */}
                <div
                  className="p-3 rounded-3 border bg-white mb-2"
                  style={{ borderRadius: 14, borderColor: '#e2e8f0' }}
                >
                  <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                    <span className="fw-bold text-dark" style={{ fontSize: '.98rem' }}>
                      🩺 คัดกรองประจำปี 2570
                    </span>
                    {loadingScreening2570 ? (
                      <span className="badge bg-light text-secondary border">กำลังตรวจสอบ...</span>
                    ) : screening2570Summary?.screened ? (
                      <span className="badge bg-success-subtle text-success border border-success-subtle px-2 py-1">
                        ✓ คัดกรองแล้ว
                      </span>
                    ) : (
                      <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle px-2 py-1">
                        ยังไม่คัดกรอง
                      </span>
                    )}
                  </div>

                  {!loadingScreening2570 && screening2570Summary?.screened ? (
                    <div className="small text-muted mb-3">
                      วันที่ {screening2570Summary.screenDate || '-'} • สถานะ{' '}
                      <strong className="text-dark">
                        {screening2570Summary.overallStatus || 'ปกติ'}
                      </strong>
                      {Array.isArray(screening2570Summary.ppSpecialCodes) &&
                        screening2570Summary.ppSpecialCodes.length > 0 && (
                          <div className="mt-1">
                            <span className="badge bg-light text-dark border">
                              PP Special: {screening2570Summary.ppSpecialCodes.join(', ')}
                            </span>
                          </div>
                        )}
                    </div>
                  ) : (
                    <p className="small text-muted mb-3">
                      {person.age >= 60
                        ? 'เกณฑ์ผู้สูงอายุ 60+ ปี (ตรวจครบ 22 หมวด รวมถึง Mini-Cog วาดนาฬิกา, ตา, หู, ข้อเข่า, หกล้ม, MNA และ ADL)'
                        : `เกณฑ์อายุ ${person.age} ปี (ระบบเลือกหมวดคัดกรองที่เกี่ยวข้องให้อัตโนมัติ)`}
                    </p>
                  )}

                  <button
                    type="button"
                    className={`btn w-100 fw-bold shadow-sm ${
                      screening2570Summary?.screened
                        ? 'btn-outline-primary bg-white'
                        : 'btn-primary text-white'
                    }`}
                    style={{ minHeight: 48, borderRadius: 12, fontSize: '.96rem' }}
                    onClick={() => setShowScreening2570(true)}
                  >
                    {screening2570Summary?.screened
                      ? '✏️ ดู / แก้ไข / พิมพ์ใบคัดกรองปี 70'
                      : '🩺 เริ่มคัดกรองสุขภาพปี 2570'}
                  </button>
                </div>

                {(hasRiskHistory || hasOvHistory) && (
                  <details className="p-3 rounded-3 border bg-white small text-muted" style={{ borderRadius: 14 }}>
                    <summary className="fw-semibold text-dark" style={{ cursor: 'pointer' }}>
                      📋 ประวัติคัดกรองเดิม (บุหรี่ / สุรา / พยาธิใบไม้ตับ)
                    </summary>
                    <div className="mt-2 pt-2 border-top">
                      {hasRiskHistory && (
                        <RiskScreeningSection
                          person={person}
                          user={user}
                          onRefresh={onRefresh}
                          saving={saving}
                          setSaving={setSaving}
                        />
                      )}
                      {hasOvHistory && (
                        <OvScreeningSection
                          person={person}
                          user={user}
                          onRefresh={onRefresh}
                          saving={saving}
                          setSaving={setSaving}
                        />
                      )}
                    </div>
                  </details>
                )}
              </div>
            )}

            {showScreening2570 && (
              <AnnualHealthScreening2570Modal
                person={person}
                user={user}
                onClose={() => setShowScreening2570(false)}
                onSaved={(summary) => {
                  if (summary) setScreening2570Summary(summary);
                }}
              />
            )}

            {showMergeModal && isNewWebPerson && isStaff && (
              <MergeNewPersonModal
                dupPerson={person}
                onClose={() => setShowMergeModal(false)}
                onMerged={(result) => {
                  setShowMergeModal(false);
                  const transferred = result?.transferredFields?.length
                    ? `\n• โอนข้อมูล: ${result.transferredFields.join(', ')}`
                    : '\n• ไม่พบข้อมูลใหม่ที่ต้องโอนเพิ่มเติม';
                  swal({
                    icon: 'success',
                    title: 'รวมและลบรายการซ้ำเรียบร้อย',
                    text: `รวม ${result?.deletedPersonId || person.personId} เข้าสู่รหัส HOSxP ${
                      result?.targetPersonId || ''
                    }${transferred}`,
                  });
                  onRefresh?.();
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
