'use client';
import { acquireAccurateGpsPosition, formatGpsError, formatGpsProgress, queueHouseGps } from '@/lib/house-gps.mjs';
import { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { calculateAge, sanitizeInput, validateCID, VALID_MOOS, CHRONIC_LIST } from '@/lib/utils';
import TopBar from '@/components/TopBar';
import { writeLog } from '@/lib/logger';
import { populationStatus, statusUpdate, isSurveyExemptComplete, RESIDENCY_TYPES, DISCHARGE_TYPES } from '@/lib/population-status';

import { getSavedCardSource, readCardWithSource } from '@/lib/eform-card.mjs';
import CardReaderSourceBar from '@/components/CardReaderSourceBar';
import PersonCard from '@/components/survey/PersonCard';
import PersonSearch from '@/components/survey/PersonSearch';
import ModalShell from '@/components/survey/ModalShell';
import PendingTransfersBanner from '@/components/PendingTransfersBanner';
import { getSwal, swal, Toast, showLoading, closeLoading } from '@/lib/survey-feedback';
import { surveyErrorMessage } from '@/lib/survey-errors.mjs';
import { loadSurveyProgress, inProgressScope } from '@/lib/survey-progress.mjs';
import { mapHouseDuplicatesByDupId } from '@/lib/person-duplicate-merge.mjs';
import GuidedTour from '@/components/GuidedTour';
import { GUIDED_TOURS } from '@/lib/guided-tour-config.mjs';

export default function SurveyPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [moo, setMoo] = useState('');
  const [house, setHouse] = useState('');
  const [results, setResults] = useState(null);
  const [surveyProgress, setSurveyProgress] = useState({});
  const [progressError, setProgressError] = useState('');
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressRetry, setProgressRetry] = useState(0);
  const [targetPerson, setTargetPerson] = useState('');
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    if (results !== null) {
      const target = targetPerson ? document.getElementById('person-card-' + targetPerson) : null;
      (target || document.getElementById('survey-house-results'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target?.focus({ preventScroll: true });
    }
  }, [results, targetPerson]);
  useEffect(() => {
    let active = true;
    setSurveyProgress({}); setProgressError('');
    if (!results?.length) return;
    setProgressLoading(true);
    loadSurveyProgress(supabase, moo, house.trim()).then(rows => {
      if (active) setSurveyProgress(Object.fromEntries(rows.map(r => [r.person_id,r])));
    }).catch(e => { if (active) setProgressError(e.message); })
      .finally(() => { if (active) setProgressLoading(false); });
    return () => { active = false; };
  }, [results, progressRetry]);
  const [showGuide, setShowGuide] = useState(false);
  const [showSearchPanel, setShowSearchPanel] = useState(false);
  const [houseMenuOpen, setHouseMenuOpen] = useState(false);
  const houseMenuRef = useRef(null);
  const [searchTab, setSearchTab] = useState('house');
  const [vhvData, setVhvData] = useState({});
  const [moveTarget, setMoveTarget] = useState(null);
  const [moveMoo, setMoveMoo] = useState('');
  const [moveHouse, setMoveHouse] = useState('');
  const [moveVhv, setMoveVhv] = useState('');
  const [moveRelation, setMoveRelation] = useState('ผู้อาศัย');
  const [movePreview, setMovePreview] = useState(null);
  const [movePreviewLoading, setMovePreviewLoading] = useState(false);
  const [pendingTransfersMap, setPendingTransfersMap] = useState({});
  const [pendingRefreshKey, setPendingRefreshKey] = useState(0);
  // ✅ VHV change modal
  const [showVhvModal, setShowVhvModal] = useState(false);
  const [selectedVhv, setSelectedVhv] = useState('');
  const [vhvHouse, setVhvHouse] = useState('');
  const [vhvMoo, setVhvMoo] = useState('');
  // ✅ Add person modal
  const cardLock = useRef(false);
  const [readingCard, setReadingCard] = useState(false);
  const [cardNotice, setCardNotice] = useState('');
  const [cardSource, setCardSource] = useState(() => getSavedCardSource() || { mode: 'local', stationId: '', stationLabel: '', autoListen: false });
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({ cid:'', title:'นาย', fname:'', lname:'', birth_day:'', birth_month:'', birth_year:'', relation:'ผู้อาศัย', type:'3', chronic:'ปกติ (ไม่มีโรค)', chronicOther:'', vhv:'' });
  const [nameMatches, setNameMatches] = useState([]);
  const [checkingName, setCheckingName] = useState(false);
  const [similarHouses, setSimilarHouses] = useState([]);
  const [checkingSimilarHouses, setCheckingSimilarHouses] = useState(false);

  // 🟢 เพิ่ม State สำหรับสถานะปุ่มดึงพิกัด GPS
  const [savingGps, setSavingGps] = useState(false);
  const gpsAbortRef = useRef(null);
  const autoSearchedRef = useRef(false);
  useEffect(() => () => gpsAbortRef.current?.abort(), []);

  // ✅ จำกัดหมู่สำหรับ vhv
  const allowedMoos = user?.role === 'vhv' ? String(user.moo || '').split(',').map(m => m.trim()).filter(Boolean) : null;
  const visibleMoos = allowedMoos ? VALID_MOOS.filter(m => allowedMoos.includes(m)) : VALID_MOOS;
  const isStaff = ['admin', 'staff'].includes(user?.role);
  const houseDupMap = useMemo(() => {
    if (!isStaff || !results?.length) return {};
    return mapHouseDuplicatesByDupId(results);
  }, [isStaff, results]);
  const houseDupList = useMemo(() => Object.values(houseDupMap), [houseDupMap]);

  useEffect(() => { if (!loading && !user) router.push('/login'); }, [user, loading, router]);
  useEffect(() => {
    if (!loading && user?.role === 'vhv' && !window.location.search) router.replace('/my-houses');
  }, [user, loading, router]);

  useEffect(() => {
    const onOpenSearch = () => {
      setResults(null);
      setTargetPerson('');
      setShowSearchPanel(true);
      setHouseMenuOpen(false);
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('survey:open-search', onOpenSearch);
    return () => window.removeEventListener('survey:open-search', onOpenSearch);
  }, []);

  useEffect(() => {
    if (!houseMenuOpen) return undefined;
    const onPointerDown = (event) => {
      if (!houseMenuRef.current?.contains(event.target)) setHouseMenuOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setHouseMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [houseMenuOpen]);

  useEffect(() => {
    if (user) {
      supabase.from('vhv_data').select('name,moo').limit(1000).then(({ data }) => {
        const map = {};
        (data || []).forEach(r => { const m = String(r.moo).trim(); if (!map[m]) map[m] = []; map[m].push(String(r.name).trim()); });
        Object.keys(map).forEach(m => map[m].sort());
        setVhvData(map);
      });
      // ✅ Auto-select first moo for vhv role
      if (allowedMoos && allowedMoos[0]) setMoo(allowedMoos[0]);
      // ✅ รองรับการเปิดหน้าสำรวจจากลิงก์ Drill-down ใน Dashboard / แผนที่ (?moo=...&house=...)
      if (!autoSearchedRef.current && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const qMoo = (params.get('moo') || '').trim();
        const qHouse = (params.get('house') || '').trim();
        setTargetPerson(params.get('person') || '');
        if (qMoo && qHouse) {
          autoSearchedRef.current = true;
          setTimeout(() => { searchData(qMoo, qHouse); }, 100);
        }
      }
    }
  }, [user]);

  const mapPopulationRow = (r) => {
    let fa = {}; try { if (r.fagerstrom_answers) fa = JSON.parse(r.fagerstrom_answers); } catch(e) {}
    let aa = {}; try { if (r.assist_answers) aa = JSON.parse(r.assist_answers); } catch(e) {}

    // 🎯 สิ่งที่เพิ่มเข้ามา: ดึงข้อมูล OV จากฐานข้อมูล (ถ้าเป็น null ให้แปลงเป็นค่าว่าง)
    const ov = {
      q1: r.ov_q1 || '',
      q2: r.ov_q2 || '',
      q3: r.ov_q3 || '',
      q4: r.ov_q4 || '',
      q5: r.ov_q5 || ''
    };

    const lat = r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null;
    const lng = r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null;
    const status = populationStatus(r);

    return {
      personId: r.person_id,
      surveyExpected: Object.fromEntries(['moo','house','vhv','relation','chronic','residency_type','person_discharge_id','status_model_version'].map(key => [key,r[key] ?? null])),
      cid: r.cid||'-',
      birthDate: r.birth_date||'',
      title: r.title||'',
      fname: r.fname||'',
      lname: r.lname||'',
      moo: r.moo ? String(r.moo).trim() : '',
      house: r.house ? String(r.house).trim() : '',
      fullname: (r.title||'')+(r.fname||'')+' '+(r.lname||''),
      age: calculateAge(r.birth_date),
      relation: r.relation||'ไม่ระบุ',
      residencyType: status.residencyType,
      dischargeCode: status.dischargeCode,
      deceased: status.deceased,
      statusModelVersion: r.status_model_version ?? null,
      needsStatusReview: status.needsReview,
      legacyDischarge: status.legacyDischarge,
      statusSchemaReady: Object.prototype.hasOwnProperty.call(r, 'status_model_version'),
      chronic: r.chronic||'-',
      vhv: r.vhv||'ไม่ระบุ',
      latitude: Number.isFinite(lat) ? lat : null,
      longitude: Number.isFinite(lng) ? lng : null,
      smokingStatus: r.smoking_status||'',
      alcoholStatus: r.alcohol_status||'',
      fagerstromScore: r.fagerstrom_score,
      assistScore: r.assist_score,
      fagerstromAnswers: fa,
      assistAnswers: aa,
      // 🎯 สิ่งที่เพิ่มเข้ามา: ส่งข้อมูล OV ที่จัดแล้วเข้าไปใน prop ของ PersonCard
      ovAnswers: ov
    };
  };

 const searchData = async (targetMoo = moo, targetHouse = house) => {
    if (!targetMoo || !targetHouse.trim()) { swal({icon:'warning',title:'กรุณาระบุข้อมูลให้ครบ'}); return; }
    if (allowedMoos && !allowedMoos.includes(targetMoo)) { swal({icon:'error',title:'ไม่มีสิทธิ์เข้าถึงหมู่ ' + targetMoo}); return; }
    setMoo(targetMoo); setHouse(targetHouse.trim()); setResults(null);
    setSearching(true); showLoading('กำลังค้นหา...');

    const { data, error } = await supabase.from('population').select('*').eq('house', targetHouse.trim()).eq('moo', targetMoo).order('fname');

    closeLoading(); setSearching(false);
    if (error) { swal({icon:'error',title:'ค้นหาไม่สำเร็จ',text:surveyErrorMessage(error)}); return; }

    const mapped = (data || []).map(mapPopulationRow);
    setResults(mapped);
    setShowGuide(false);
    setShowSearchPanel(false);
    setHouseMenuOpen(false);
  };
  // ✅ Refresh เงียบๆ — ไม่แสดง Swal loading (ใช้หลังบันทึก Type)
const searchDataSilent = async () => {
    if (!moo || !house.trim()) return;
    const { data, error } = await supabase.from('population').select('*').eq('house', house.trim()).eq('moo', moo).order('fname');
    if (error) return; // Keep the visible household when a background refresh fails.

    const mapped = (data || []).map(mapPopulationRow);
    setResults(mapped);
  };

const handleSave = async (personId, newType, relation, chronic, dischargeCode) => {
    const { error } = await supabase
      .from('population')
      .update({
        ...statusUpdate(newType, dischargeCode),
        relation: sanitizeInput(relation),
        chronic: chronic || '-',
        updated_at: new Date().toISOString()
      })
      .eq('person_id', personId);

    if (error) {
      swal({icon:'error',title:'บันทึกไม่สำเร็จ',text:surveyErrorMessage(error)});
      return false;
    } else {
      // 🎯 [เพิ่มใหม่] บันทึก Activity Log: UPDATE_STATUS
      const detailStr = `ประเภทอยู่อาศัย->${newType || 'ไม่ระบุ'} | สถานะจำหน่าย->${dischargeCode} | ${relation}`;
      await writeLog(user?.userId, user?.username, 'UPDATE_STATUS', detailStr, personId);
    }

    // The update is already committed; a refresh failure must not undo its UI result.
    setResults(previous => previous?.map(person => person.personId === personId ? {
      ...person, residencyType: newType || '', dischargeCode: String(dischargeCode),
      deceased: String(dischargeCode) === '1',
      statusModelVersion: 1,
      relation: sanitizeInput(relation), chronic: chronic || '-',
      needsStatusReview: !newType, legacyDischarge: false,
      surveyExpected: { ...person.surveyExpected, ...statusUpdate(newType,dischargeCode), relation: sanitizeInput(relation), chronic: chronic || '-' },
    } : person));
    try { await searchDataSilent(); } catch { /* Preserve the confirmed saved values. */ }
    return true;
  };

  // ✅ เปลี่ยน อสม. — เปิด modal เลือกจาก vhv_data
  const openVhvModal = () => {
    const list = vhvData[moo] || [];
    if (list.length === 0) { swal({icon:'warning',title:'ไม่พบรายชื่อ อสม.',text:'ไม่พบ อสม. ในหมู่ ' + moo}); return; }
    // ✅ จับค่า house/moo ตอนเปิด modal — ไม่เปลี่ยนตามช่องค้นหา
    setVhvHouse(house.trim());
    setVhvMoo(moo);
    setSelectedVhv(results?.[0]?.vhv || '');
    setShowVhvModal(true);
  };
const submitVhvChange = async () => {
    if (!selectedVhv) { swal({icon:'warning',title:'กรุณาเลือก อสม.'}); return; }
    showLoading('กำลังอัปเดต...');

    const { error } = await supabase.from('population').update({
      vhv: selectedVhv,
      updated_at: new Date().toISOString()
    }).eq('house', vhvHouse).eq('moo', vhvMoo);

    closeLoading(); setShowVhvModal(false);

    if (!error) {
      // 🎯 [เพิ่มใหม่] บันทึก Activity Log: CHANGE_VHV
      const detailStr = `เปลี่ยน อสม. บ้านเลขที่ ${vhvHouse} ม.${vhvMoo} เป็น ${selectedVhv}`;
      await writeLog(user?.userId, user?.username, 'CHANGE_VHV', detailStr, `${vhvMoo}-${vhvHouse}`);

      Toast('success','อัปเดต อสม. เรียบร้อย');
      searchDataSilent();
    } else {
      swal({icon:'error',title:'ไม่สำเร็จ',text:surveyErrorMessage(error)});
    }
  };

  // ✅ เปิด Modal ย้ายบ้าน / ย้ายข้ามหมู่
  const openMoveModal = (p) => {
    const existingReq = pendingTransfersMap[p.personId];
    setMoveTarget(p);
    setMoveMoo(existingReq?.toMoo || moo || '');
    setMoveHouse(existingReq?.toHouse || '');
    setMoveRelation(existingReq?.relation || p.relation || 'ผู้อาศัย');
    setMoveVhv(existingReq?.toVhv && existingReq.toVhv !== 'ไม่ระบุ' ? existingReq.toVhv : '');
    setMovePreview(null);
  };

  useEffect(() => {
    if (!moveTarget || !moveMoo || !moveHouse.trim()) {
      setMovePreview(null);
      return;
    }
    const timer = setTimeout(async () => {
      setMovePreviewLoading(true);
      try {
        const res = await fetch('/api/house-transfer', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'preview',
            targetMoo: moveMoo,
            targetHouse: moveHouse.trim(),
            personId: moveTarget.personId,
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok) {
          setMovePreview(data);
          if (data.houseVhv) setMoveVhv(data.houseVhv);
        } else {
          setMovePreview(null);
        }
      } catch {
        setMovePreview(null);
      } finally {
        setMovePreviewLoading(false);
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [moveTarget, moveMoo, moveHouse]);

  // ✅ ย้ายบ้าน (แบบที่ B: เจ้าหน้าที่/ย้ายในหมู่เดิม -> ย้ายทันที | อสม. ย้ายข้ามหมู่ -> คิวรอยืนยันย้ายเข้า)
  const handleMove = async () => {
    if (!moveMoo || !moveHouse.trim()) {
      swal({ icon: 'warning', title: 'ข้อมูลไม่ครบ', text: 'กรุณาระบุหมู่และบ้านเลขที่ใหม่' });
      return;
    }
    if (String(moveMoo) === String(moo) && moveHouse.trim() === house.trim()) {
      swal({ icon: 'warning', title: 'ที่อยู่เดิม', text: 'กรุณาระบุบ้านเลขที่หรือหมู่ใหม่ที่ต้องการย้ายไป' });
      return;
    }
    if (movePreview && movePreview.exists === false) {
      swal({
        icon: 'warning',
        title: 'ไม่พบบ้านเลขที่ปลายทางในระบบ',
        text: 'ไม่อนุญาตให้ย้ายเข้าบ้านเลขที่ที่ยังไม่มีในทะเบียนสำรวจ กรุณาตรวจสอบบ้านเลขที่และหมู่ปลายทาง',
      });
      return;
    }
    const dupCount =
      movePreview?.duplicateNewPeople?.length || movePreview?.duplicateNewPersonCount || 0;
    if (dupCount > 0) {
      const dupNames = movePreview?.duplicateNewPeople?.length
        ? movePreview.duplicateNewPeople
            .map((d) => `• ${d.fullname} (${d.person_id} — ${d.matchReason})`)
            .join('\n')
        : `พบรายการคนเพิ่มใหม่ (P-...) ที่มีข้อมูลคล้ายกันจำนวน ${dupCount} รายการในบ้านปลายทาง`;
      const confirmDup = await swal({
        icon: 'warning',
        title: 'พบชื่อคนเพิ่มใหม่ (P-...) ซ้ำในบ้านปลายทาง',
        text: `${dupNames}\n\nหากย้ายเข้าไปตอนนี้จะมีชื่อซ้ำ 2 รายการในบ้าน ${moveHouse.trim()} ม.${moveMoo} (สามารถให้เจ้าหน้าที่กด "รวมและลบคนเพิ่มใหม่ (P-...)" ภายหลังได้)\nต้องการดำเนินการย้ายต่อหรือไม่?`,
        showCancelButton: true,
        confirmButtonText: 'ยืนยันย้ายเข้าบ้านนี้',
        cancelButtonText: 'กลับไปตรวจสอบก่อน',
      });
      if (!confirmDup?.isConfirmed) return;
    }
    showLoading('กำลังดำเนินการย้ายบ้าน...');
    try {
      const res = await fetch('/api/house-transfer', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'request_or_move',
          personId: moveTarget.personId,
          expectedMoo: moo,
          expectedHouse: house.trim(),
          targetMoo: moveMoo,
          targetHouse: moveHouse.trim(),
          targetVhv: moveVhv,
          relation: moveRelation,
        }),
      });
      const data = await res.json().catch(() => ({}));
      closeLoading();

      if (!res.ok || !data.ok) {
        swal({ icon: 'error', title: 'ย้ายไม่สำเร็จ', text: data.error || 'กรุณาลองใหม่อีกครั้ง' });
        return;
      }

      setMoveTarget(null);
      setPendingRefreshKey((k) => k + 1);

      if (data.status === 'pending_approval') {
        swal({
          icon: 'info',
          title: 'ส่งคำขอย้ายข้ามหมู่แล้ว',
          text:
            data.message ||
            `ขึ้นป้าย "รอยืนยันย้ายเข้า" เรียบร้อย รอ อสม.หมู่ ${moveMoo} หรือเจ้าหน้าที่กดรับเข้าบ้าน`,
        }).then(() => {
          searchDataSilent();
        });
      } else {
        swal({
          icon: 'success',
          title: 'ย้ายที่อยู่เรียบร้อย',
          text: data.message || '',
          showConfirmButton: false,
          timer: 1600,
        }).then(() => {
          searchDataSilent();
        });
      }
    } catch {
      closeLoading();
      swal({ icon: 'error', title: 'เชื่อมต่อไม่สำเร็จ', text: 'กรุณาลองใหม่อีกครั้ง' });
    }
  };

  // 🟢 ฟังก์ชันดึงพิกัด GPS จากมือถือและบันทึกลงฐานข้อมูล Supabase
  const handleClearGPS = async () => {
    if (savingGps || !results?.length) return;
    setSavingGps(true);
    try {
      const confirmation = await swal({ icon: 'warning', title: 'ลบพิกัดบนเว็บเพื่อปักใหม่', text: 'ยกเลิกคิวที่ยังรอส่ง และล้างหมุดบนเว็บของบ้านนี้ พิกัดใน HOSxP จะยังอยู่ตามเดิม พร้อมเก็บประวัติการล้าง', input: 'textarea', inputPlaceholder: 'เหตุผลที่ต้องปักใหม่ (อย่างน้อย 3 ตัวอักษร)', inputValidator: value => !value || value.trim().length < 3 || value.trim().length > 500 ? 'กรุณาระบุเหตุผล 3–500 ตัวอักษร' : undefined, showCancelButton: true, confirmButtonText: 'ยืนยันลบพิกัดบนเว็บ', cancelButtonText: 'ยกเลิก' });
      if (!confirmation?.isConfirmed) return;
      const { error } = await supabase.rpc('house_gps_clear_web', { p_id: crypto.randomUUID(), p_moo: String(moo), p_house: house.trim(), p_expected: results.map(p => ({ person_id: String(p.personId), latitude: p.latitude, longitude: p.longitude })), p_reason: confirmation.value.trim() });
      if (error) throw error;
      setResults(previous => previous?.map(p => ({ ...p, latitude: null, longitude: null })));
      await swal({ icon: 'success', title: 'ล้างพิกัดบนเว็บแล้ว', text: 'กดบันทึกพิกัดบ้านเพื่อปักใหม่ จากนั้นให้เจ้าหน้าที่ตรวจและอนุมัติส่ง พิกัด HOSxP เดิมยังไม่ถูกลบ' });
    } catch (error) {
      const detail = String(error?.message || '');
      const text = detail.includes('GPS_PROCESSING') ? 'คิวกำลังส่ง ต้องตรวจผลใน HOSxP ก่อนล้างพิกัด' : detail.includes('GPS_SNAPSHOT_AFTER_RESULT_REQUIRED') ? 'ต้องอ่านข้อมูลอ้างอิง HOSxP ใหม่หลังผลส่งล่าสุดก่อนล้างพิกัด' : detail.includes('GPS_REFERENCE_CHANGED') ? 'ข้อมูลบ้านหรือพิกัดเปลี่ยน กรุณาค้นหาบ้านใหม่แล้วตรวจอีกครั้ง' : ['PGRST202','42883'].includes(error?.code) ? 'ต้องติดตั้ง migration 20261114_house_gps_clear.sql ก่อนใช้ปุ่มนี้' : detail.includes('FORBIDDEN') ? 'ล้างได้เฉพาะบ้านที่รับผิดชอบ กรุณาให้เจ้าหน้าที่ตรวจผู้รับผิดชอบบ้าน' : 'ล้างพิกัดไม่สำเร็จ กรุณาโหลดบ้านและตรวจคิวก่อนลองใหม่';
      await swal({ icon: 'error', title: 'ยังล้างพิกัดไม่ได้', text });
    } finally { setSavingGps(false); }
  };

  const handleSaveGPS = async () => {
    if (savingGps) return;
    if (!navigator.geolocation) {
      const errInfo = formatGpsError({ code: 'GPS_UNSUPPORTED' });
      swal({ icon: 'error', ...errInfo });
      return;
    }

    setSavingGps(true);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    gpsAbortRef.current = controller;
    let gpsSettled = false;

    const S = getSwal();
    const updateWatchModal = (progress) => {
      const container = S?.getHtmlContainer?.()?.querySelector('#gps-watch-status');
      if (!container) return;
      const toneColors = { success: '#047857', warning: '#b45309', muted: '#334155' };
      const headEl = container.children[0];
      const detailEl = container.children[1];
      if (headEl) {
        headEl.textContent = progress.headline;
        headEl.style.color = toneColors[progress.tone] || '#334155';
      }
      if (detailEl) {
        detailEl.textContent = progress.detail;
      }
    };

    if (S) {
      S.fire({
        title: 'กำลังค้นหาสัญญาณ GPS...',
        html: '<div id="gps-watch-status" style="font-size:0.95rem;line-height:1.6;"><div style="font-weight:700;color:#334155;">กำลังค้นหาสัญญาณดาวเทียม GPS...</div><div style="color:#64748b;font-size:0.85rem;margin-top:4px;">กรุณายืนนิ่งในที่โล่ง (สูงสุด 15 วินาที)</div></div>',
        allowOutsideClick: false,
        showConfirmButton: false,
        showCancelButton: true,
        cancelButtonText: 'ยกเลิก',
        didOpen: () => {
          S.showLoading();
          S.getCancelButton?.()?.removeAttribute?.('disabled');
        },
      }).then((res) => {
        if (!gpsSettled && (res?.dismiss === S.DismissReason?.cancel || res?.dismiss === S.DismissReason?.esc)) {
          controller?.abort();
        }
      });
    }

    try {
      const coords = await acquireAccurateGpsPosition({
        signal: controller?.signal,
        onProgress: (state) => updateWatchModal(formatGpsProgress(state)),
      });
      gpsSettled = true;
      closeLoading();
      if (await queueHouseGps({ supabase, swal, moo, house, coords })) {
        await searchDataSilent();
      }
    } catch (error) {
      gpsSettled = true;
      closeLoading();
      if (error?.code === 'GPS_ABORTED') return;
      const { title, text } = formatGpsError(error);
      await swal({ icon: 'error', title, text });
    } finally {
      if (gpsAbortRef.current === controller) gpsAbortRef.current = null;
      setSavingGps(false);
    }
  };

  // ✅ เพิ่มผู้อาศัยใหม่
  useEffect(() => {
    if (!user || !moo || !house.trim() || results === null || results.length > 0) {
      setSimilarHouses([]);
      setCheckingSimilarHouses(false);
      return undefined;
    }
    let active = true;
    setCheckingSimilarHouses(true);
    fetch('/api/new-people', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'check_similar_houses', moo, house: house.trim() }),
    })
      .then((r) => r.json().catch(() => null))
      .then((data) => {
        if (active && data?.ok) setSimilarHouses(data.matches || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckingSimilarHouses(false);
      });
    return () => { active = false; };
  }, [user, results, moo, house]);

  useEffect(() => {
    if (!showAddModal || addForm.existingPersonId) {
      setNameMatches([]);
      setCheckingName(false);
      return undefined;
    }
    const fn = (addForm.fname || '').trim();
    const ln = (addForm.lname || '').trim();
    if (fn.length < 2) {
      setNameMatches([]);
      setCheckingName(false);
      return undefined;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setCheckingName(true);
      try {
        const res = await fetch('/api/new-people', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'check_name',
            fname: fn,
            lname: ln,
            currentMoo: moo,
            currentHouse: house.trim(),
          }),
        });
        const data = await res.json().catch(() => null);
        if (active && res.ok && data?.ok) setNameMatches(data.matches || []);
      } catch {
        if (active) setNameMatches([]);
      } finally {
        if (active) setCheckingName(false);
      }
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [showAddModal, addForm.existingPersonId, addForm.fname, addForm.lname, moo, house]);

  const openAddModal = (h, m, vhvName) => {
    setNameMatches([]);
    setAddForm({ cid:'', title:'นาย', fname:'', lname:'', birth_day:'', birth_month:'', birth_year:'', relation:'ผู้อาศัย', type:'3', chronic:'ปกติ (ไม่มีโรค)', chronicOther:'', vhv: vhvName || '' });
    setShowAddModal(true);
  };
  const selectExistingNameMatch = (match) => {
    const bd = match.birth_date ? new Date(match.birth_date) : null;
    setAddForm((prev) => ({
      ...prev,
      existingPersonId: match.person_id,
      cid: match.cid || prev.cid || '',
      title: match.title || prev.title,
      fname: match.fname || prev.fname,
      lname: match.lname || prev.lname,
      birth_day: bd ? String(bd.getDate()).padStart(2, '0') : prev.birth_day,
      birth_month: bd ? String(bd.getMonth() + 1).padStart(2, '0') : prev.birth_month,
      birth_year: bd ? String(bd.getFullYear() + 543) : prev.birth_year,
      chronic: match.chronic || prev.chronic,
    }));
    setNameMatches([]);
    Toast('success', 'เลือกรายชื่อเดิมแล้ว — กดบันทึกเพื่อย้ายเข้าบ้านนี้แทนการสร้างซ้ำ');
  };
  const submitNewPerson = async () => {
    const f = addForm;
    if (!f.fname?.trim()) { swal({icon:'warning',title:'กรุณากรอกชื่อจริง'}); return; }
    if (!f.lname?.trim()) { swal({icon:'warning',title:'กรุณากรอกนามสกุล'}); return; }
    if (!f.vhv) { swal({icon:'warning',title:'กรุณาเลือก อสม.'}); return; }

    // CID validation
    let cleanCid = null;
    if (f.cid && f.cid.trim() && f.cid.trim() !== '-') {
      const cidResult = validateCID(f.cid);
      if (!cidResult.valid) { swal({icon:'error',title:'เลขบัตรประชาชนไม่ถูกต้อง',text:'ตรวจสอบ 13 หลักและ checksum'}); return; }
      cleanCid = cidResult.clean;
    }

    // Build birth ISO
    let birthISO = null;
    if (f.birth_day && f.birth_month && f.birth_year) {
      const y = parseInt(f.birth_year) - 543;
      birthISO = `${y}-${f.birth_month}-${f.birth_day}`;
    }

    // Chronic
    let chronicVal = f.chronic === '__OTHER__' ? (f.chronicOther?.trim() || '-') : f.chronic;

    if (readingCard) return;
    if (cleanCid && !f.existingPersonId) {
      const { data: duplicates, error: duplicateError } = await supabase.from('population').select('person_id').eq('cid', cleanCid).limit(1);
      if (duplicateError) { swal({icon:'error',title:'ตรวจรายชื่อเดิมไม่สำเร็จ',text:surveyErrorMessage(duplicateError)}); return; }
      if (duplicates?.length) { swal({icon:'warning',title:'มีรายชื่อนี้แล้ว',text:'กรุณาค้นหาข้อมูลเดิมก่อน เพื่อไม่ให้เกิดรายชื่อซ้ำ'}); return; }
    }
    const existingId = f.existingPersonId || null;
    const recordId = existingId || ('P-' + Date.now());
    const isUpdate = !!existingId;
    if (existingId) {
      const { data: current, error: lookupError } = await supabase.from('population').select('*').eq('person_id', existingId).single();
      if (lookupError || !current || !populationStatus(current).active) { swal({ icon:'warning', title:'กรุณาตรวจสถานะบุคคลเดิมก่อนย้ายเข้า', text:'ต้องตรวจสอบสถานะจำหน่ายของบุคคลเดิมในหน้าบ้านเดิมก่อน' }); return; }
    }

    const houseCoord = (results || []).find(p => p.latitude !== null && p.latitude !== undefined && p.longitude !== null && p.longitude !== undefined && Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude)));

    showLoading(isUpdate ? 'กำลังย้ายมาบ้านนี้...' : 'กำลังบันทึก...');
    const { error } = await supabase.from('population').upsert({
      person_id: recordId, cid: cleanCid, title: sanitizeInput(f.title) || 'นาย',
      fname: sanitizeInput(f.fname), lname: sanitizeInput(f.lname || ''),
      birth_date: birthISO, house: house.trim(), moo, relation: sanitizeInput(f.relation) || 'ผู้อาศัย',
      ...statusUpdate(f.type || '3', '9'), chronic: chronicVal || '-', vhv: sanitizeInput(f.vhv),
      latitude: houseCoord ? Number(houseCoord.latitude) : null,
      longitude: houseCoord ? Number(houseCoord.longitude) : null,
      updated_at: new Date().toISOString(), status: 'Active'
    });

    closeLoading();
    if (!error) setShowAddModal(false);

    if (!error) {
      // 🎯 [เพิ่มใหม่] บันทึก Activity Log: ADD_PERSON / MOVE_HOUSE
      const actionType = isUpdate ? 'MOVE_HOUSE' : 'ADD_PERSON';
      const detailStr = isUpdate ? `ย้าย ${f.fname} เข้าบ้านเลขที่ ${house.trim()} ม.${moo}` : `เพิ่มผู้อาศัยใหม่ (${f.fname}) บ้านเลขที่ ${house.trim()} ม.${moo}`;
      await writeLog(user?.userId, user?.username, actionType, detailStr, recordId);

      const msg = isUpdate ? 'ย้ายมาบ้านนี้เรียบร้อย' : 'เพิ่มผู้อาศัยใหม่เรียบร้อย';
      swal({icon:'success',title:'สำเร็จ!',text:msg,showConfirmButton:false,timer:1500}).then(() => searchDataSilent());
    } else swal({icon:'error',title:'ไม่สำเร็จ',text:surveyErrorMessage(error)});
  };
  const processReadCardData = async (card) => {
    if (!validateCID(card?.cid).valid) { setCardNotice('เลขบัตรที่อ่านได้ไม่ผ่านการตรวจสอบ กรุณาลองใหม่'); return; }
    const { data, error } = await supabase.from('population').select('person_id,house,moo').eq('cid', card.cid).limit(2);
    if (error) { setCardNotice(surveyErrorMessage(error)); return; }
    if (data?.length > 1) { setCardNotice('พบเลขบัตรซ้ำหลายรายการ กรุณาให้เจ้าหน้าที่ตรวจสอบก่อนบันทึก'); return; }
    if (data?.length === 1) {
      const found = data[0];
      if (!found.house || !found.moo || (allowedMoos && !allowedMoos.includes(String(found.moo)))) {
        setCardNotice('พบข้อมูลเดิม แต่ไม่สามารถเปิดบ้านนี้ได้ กรุณาติดต่อเจ้าหน้าที่'); return;
      }
      setShowAddModal(false); setMoo(String(found.moo)); setHouse(String(found.house));
      await searchData(String(found.moo), String(found.house));
      setCardNotice('พบรายชื่อเดิมแล้ว เปิดบ้านของบุคคลนี้ให้ตรวจสอบเรียบร้อย');
      return;
    }
    if (!moo || !house.trim()) {
      const notice='ไม่พบรายชื่อในข้อมูลที่บัญชีนี้เข้าถึง กรุณาเลือกหมู่และบ้านที่จะเพิ่ม แล้วกดอ่านบัตรอีกครั้ง หากบุคคลอาจอยู่ต่างพื้นที่ ให้เจ้าหน้าที่ตรวจทะเบียนก่อนเพิ่ม';
      setCardNotice(notice);
      await swal({icon:'info',title:'อ่านบัตรสำเร็จ แต่ไม่พบรายชื่อ',text:notice,confirmButtonText:'เลือกหมู่และบ้าน'});
      document.getElementById('survey-house-search')?.scrollIntoView({behavior:'smooth',block:'start'});
      return;
    }
    await swal({icon:'info',title:'อ่านบัตรสำเร็จ แต่ไม่พบรายชื่อ',text:'ไม่พบในข้อมูลที่บัญชีนี้เข้าถึง จะเปิดแบบฟอร์มพร้อมข้อมูลบัตร กรุณาตรวจสอบก่อนบันทึก',confirmButtonText:'ตรวจข้อมูลเพื่อเพิ่มบุคคล'});
    setAddForm({ ...card, existingPersonId: null, relation:'ผู้อาศัย', type:'3', chronic:'ปกติ (ไม่มีโรค)', chronicOther:'', vhv:'' });
    setShowAddModal(true);
    setCardNotice('เติมข้อมูลจากบัตรแล้ว กรุณาตรวจสอบบ้าน หมู่ และเลือก อสม. ก่อนบันทึก ที่อยู่บนบัตรอาจต่างจากที่อยู่จริง');
  };
  const handleAutoCard = async (card) => {
    if (cardLock.current) return;
    cardLock.current = true; setReadingCard(true); setCardNotice('รับข้อมูลบัตรจากจุดอ่านกลางแล้ว กำลังค้นหา…');
    try { await processReadCardData(card); }
    catch { setCardNotice('ค้นหาข้อมูลไม่สำเร็จ กรุณาลองใหม่ ยังไม่ได้บันทึกข้อมูล'); }
    finally { cardLock.current = false; setReadingCard(false); }
  };
  const handleReadCard = async () => {
    if (cardLock.current) return;
    const usingRemote = cardSource?.mode === 'remote' && Boolean(cardSource?.stationId);
    cardLock.current = true; setReadingCard(true);
    setCardNotice(usingRemote ? `กำลังส่งคำขอไปยังจุดอ่าน "${cardSource.stationLabel || cardSource.stationId}"…` : 'กำลังอ่านบัตร…');
    try {
      let card;
      try { card = await readCardWithSource(cardSource); }
      catch (error) { setCardNotice(error instanceof SyntaxError ? 'ข้อมูลจากเครื่องอ่านไม่สมบูรณ์ กรุณาลองใหม่' : error.message); return; }
      await processReadCardData(card);
    } catch { setCardNotice('ค้นหาข้อมูลไม่สำเร็จ กรุณาลองใหม่ ยังไม่ได้บันทึกข้อมูล'); }
    finally { cardLock.current = false; setReadingCard(false); }
  };

  const searchCidAuto = async () => {
    const cid = (addForm.cid || '')
      .replace(/[๐-๙]/g, c => String(c.charCodeAt(0) - 3664))
      .replace(/\D/g, '');
    if (cid.length !== 13) { swal({icon:'warning',title:'เลขบัตรต้องครบ 13 หลัก'}); return; }
    showLoading('กำลังตรวจเลขบัตรในระบบ...');
    let foundPerson = null;
    try {
      const res = await fetch('/api/new-people', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check_cid', cid }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.exists && json.person) {
        foundPerson = json.person;
      }
    } catch {
      const { data } = await supabase.from('population').select('*').eq('cid', cid);
      if (data && data.length > 0) foundPerson = data[0];
    }
    closeLoading();
    if (foundPerson) {
      const r = foundPerson;
      const bd = r.birth_date ? new Date(r.birth_date) : null;
      // ✅ เก็บ person_id เดิมไว้ — เมื่อบันทึกจะ update แทน insert ใหม่
      setAddForm(prev => ({...prev,
        cid,
        existingPersonId: r.person_id,
        title: r.title||prev.title, fname: r.fname||'', lname: r.lname||'',
        birth_day: bd ? String(bd.getDate()).padStart(2,'0') : '',
        birth_month: bd ? String(bd.getMonth()+1).padStart(2,'0') : '',
        birth_year: bd ? String(bd.getFullYear()+543) : '',
        chronic: r.chronic||'ปกติ (ไม่มีโรค)'
      }));
      swal({icon:'success',title:'พบรายชื่อเดิมในระบบ',text:`${r.title||''}${r.fname||''} ${r.lname||''} เคยอยู่บ้าน ${r.house} ม.${r.moo}\nกดปุ่มบันทึกเพื่อย้ายเข้าบ้านนี้โดยไม่สร้างชื่อซ้ำ`,timer:3500,showConfirmButton:false});
    } else {
      // ✅ ไม่พบ → ล้าง existingPersonId
      setAddForm(prev => ({...prev, cid, existingPersonId: null}));
      swal({icon:'info',title:'ไม่พบรายชื่อเดิม',text:'เป็นรายชื่อใหม่ในระบบ กรุณากรอกชื่อ-นามสกุลและวันเกิดด้านล่าง',timer:2000,showConfirmButton:false});
    }
  };

  const openedHouse = useRef(false);
  useEffect(() => {
    if (!user || openedHouse.current) return;
    openedHouse.current = true;
    const params = new URLSearchParams(window.location.search);
    const targetMoo = params.get('moo'), targetHouse = params.get('house');
    if (targetMoo && targetHouse && VALID_MOOS.map(String).includes(targetMoo) && targetHouse.length <= 100) {
      searchData(targetMoo, targetHouse);
    }
  }, [user]);

  if (loading) return <div className="text-center py-5"><span className="spinner-border text-primary" /></div>;
  if (!user) return null;

  const isVhv = user.role === 'vhv';
  const validRelations = ['เจ้าบ้าน', 'ผู้อาศัย', 'บุตร/หลาน', 'บิดา/มารดา', 'เขย/สะใภ้', 'เช่าอาศัย', 'อื่นๆ'];
  const isMemberComplete = (p) => {
    if (isSurveyExemptComplete(p)) return true;
    return (
      validRelations.includes(String(p.relation || '').trim()) &&
      p.chronic &&
      !['-', 'ไม่ระบุ', 'ยังไม่ระบุ'].includes(String(p.chronic).trim()) &&
      p.residencyType &&
      !p.needsStatusReview
    );
  };

  const completedCount = (results || []).filter(isMemberComplete).length;
  const remainingCount = (results || []).length - completedCount;

  const isMemberConfirmedDone = (p) => {
    if (isSurveyExemptComplete(p)) return true;
    if (!isMemberComplete(p)) return false;
    const sp = surveyProgress[p.personId];
    return !sp || sp.status === 'complete';
  };
  const vhvDoneCount = (results || []).filter(isMemberConfirmedDone).length;
  const vhvPendingMembers = (results || []).filter((p) => !isMemberConfirmedDone(p));
  const vhvCompletedMembers = (results || []).filter(isMemberConfirmedDone);

  const findNextPendingId = (currentPersonId) => {
    const fromProgress = Object.values(surveyProgress).find(
      (r) => String(r.person_id) !== String(currentPersonId) && inProgressScope(r) && r.status !== 'complete'
    );
    if (fromProgress) return String(fromProgress.person_id);
    const fromList = (results || []).find(
      (item) => String(item.personId) !== String(currentPersonId) && !isMemberComplete(item)
    );
    return fromList ? String(fromList.personId) : null;
  };

  const renderPersonCardItem = (p, extraProps = {}) => {
    const nextId = findNextPendingId(p.personId);
    return (
      <PersonCard
        key={p.personId}
        person={p}
        pendingTransfer={pendingTransfersMap[p.personId]}
        duplicateHosxpMatch={houseDupMap[p.personId] || null}
        onSave={handleSave}
        onMove={openMoveModal}
        onRefresh={searchDataSilent}
        user={user}
        surveyProgress={surveyProgress[p.personId]}
        progressError={progressError}
        progressLoading={progressLoading}
        focused={String(p.personId) === targetPerson}
        onSurveyConfirmed={() => setProgressRetry((v) => v + 1)}
        onNextPending={nextId ? () => setTargetPerson(nextId) : null}
        {...extraProps}
      />
    );
  };

  const renderHouseSearchBox = () => (
    <div id="survey-house-search" className="card survey-search border-0 shadow-sm mb-4 fade-in" style={{ borderRadius: 16 }}>
      <div className="card-body p-3 p-md-4">
        <div className="d-flex justify-content-between align-items-start gap-2">
          <div>
            <h2 className="h5 fw-bold mb-1">🏠 ค้นหาตามเลขที่บ้าน</h2>
            <p className="text-muted small mb-3">เลือกหมู่บ้านและพิมพ์เลขที่บ้านที่ต้องการสำรวจ</p>
          </div>
          {isVhv && results !== null && (
            <button
              type="button"
              onClick={() => setShowSearchPanel(false)}
              className="btn btn-sm btn-light border rounded-pill px-3 fw-semibold"
              style={{ minHeight: 34 }}
            >
              ปิด
            </button>
          )}
        </div>
        <div className="row g-2 align-items-end">
          <div className="col-5">
            <label htmlFor="survey-moo" className="form-label fw-bold">หมู่ที่</label>
            <select
              id="survey-moo"
              className="form-select text-center fw-bold"
              style={{ minHeight: 52, fontSize: '1.1rem', borderRadius: 12 }}
              value={moo}
              onChange={e => setMoo(e.target.value)}
            >
              <option value="" disabled>เลือก</option>
              {visibleMoos.map(m => <option key={m} value={m}>หมู่ {m}</option>)}
            </select>
          </div>
          <div className="col-7">
            <label htmlFor="survey-house" className="form-label fw-bold">เลขที่บ้าน</label>
            <input
              id="survey-house"
              type="text"
              inputMode="tel"
              className="form-control fw-bold text-center"
              style={{ minHeight: 52, fontSize: '1.25rem', borderRadius: 12 }}
              placeholder="เช่น 24/1"
              value={house}
              onChange={e => setHouse(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && searchData()}
            />
          </div>
          <div className="col-12 mt-3">
            <button
              onClick={() => searchData()}
              className="btn w-100 rounded-pill text-white fw-bold shadow-sm"
              style={{ background: 'var(--primary)', minHeight: 52, fontSize: '1.08rem' }}
              disabled={searching}
            >
              {searching ? (
                <><span className="spinner-border spinner-border-sm me-2" />กำลังค้นหา...</>
              ) : (
                <><i className="fa-solid fa-magnifying-glass me-2" />เปิดดูบ้านเลขที่นี้</>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <TopBar showAdmin />
      {isVhv && results !== null && (
        <div className="vhv-house-sticky">
          <div
            className="container py-2 px-3 d-flex align-items-center justify-content-between gap-2"
            style={{ maxWidth: 1080 }}
          >
            <Link
              href="/my-houses"
              className="btn btn-sm btn-light border fw-bold d-inline-flex align-items-center gap-1 px-2"
              style={{ minHeight: 38, borderRadius: 10, flexShrink: 0, textDecoration: 'none', color: '#1e293b' }}
            >
              <i className="fa-solid fa-chevron-left" aria-hidden="true" />
              <span>กลับ</span>
            </Link>

            <div className="text-center" style={{ minWidth: 0, flex: '1 1 auto' }}>
              <div className="fw-bold text-dark text-truncate" style={{ fontSize: '1rem' }}>
                บ้าน {house} ม.{moo}
              </div>
              <div
                className="fw-semibold text-truncate"
                style={{
                  fontSize: '.78rem',
                  color:
                    results.length === 0
                      ? '#64748b'
                      : vhvPendingMembers.length === 0
                      ? '#047857'
                      : '#b45309',
                }}
              >
                {results.length === 0
                  ? 'ไม่พบสมาชิกในบ้าน'
                  : `สำรวจแล้ว ${vhvDoneCount}/${results.length} คน`}
              </div>
            </div>

            <div className="d-flex align-items-center gap-1" style={{ flexShrink: 0 }}>
              <GuidedTour
                tourId="survey-house"
                steps={GUIDED_TOURS['survey-house']}
                enabled={isVhv && Array.isArray(results) && results.length > 0}
                triggerLabel="❓ สอนกด"
              />
              <div ref={houseMenuRef} className="position-relative" style={{ flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setHouseMenuOpen((v) => !v)}
                aria-expanded={houseMenuOpen}
                aria-label="ตัวเลือกเพิ่มเติมของบ้าน"
                className="btn btn-sm btn-light border d-inline-flex align-items-center justify-content-center"
                style={{ width: 38, height: 38, borderRadius: 10 }}
              >
                <i className="fa-solid fa-ellipsis-vertical" aria-hidden="true" />
              </button>
              {houseMenuOpen && (
                <div
                  role="menu"
                  className="position-absolute end-0 mt-1 bg-white border rounded-3 shadow-lg p-1"
                  style={{ width: 228, zIndex: 1050 }}
                >
                  {results.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      className="btn btn-sm btn-light bg-white w-100 text-start px-3 py-2 rounded-2"
                      onClick={() => {
                        setHouseMenuOpen(false);
                        openVhvModal();
                      }}
                    >
                      <div className="fw-semibold text-dark">✏️ เปลี่ยนชื่อ อสม.</div>
                      <div className="text-muted text-truncate" style={{ fontSize: '.75rem' }}>
                        ปัจจุบัน: {results[0]?.vhv || 'ไม่ระบุ'}
                      </div>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="btn btn-sm btn-light bg-white w-100 text-start px-3 py-2 rounded-2 fw-semibold text-dark"
                    onClick={() => {
                      setHouseMenuOpen(false);
                      setShowSearchPanel((v) => !v);
                    }}
                  >
                    🔍 {showSearchPanel ? 'ซ่อนช่องค้นหา' : 'ค้นหาบ้านอื่น'}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="btn btn-sm btn-light bg-white w-100 text-start px-3 py-2 rounded-2 fw-semibold text-dark"
                    onClick={() => {
                      setHouseMenuOpen(false);
                      openAddModal(house, moo, results[0]?.vhv || 'ไม่ระบุ');
                    }}
                  >
                    ➕ เพิ่มคนเข้าบ้านนี้
                  </button>
                </div>
              )}
            </div>
            </div>
          </div>
        </div>
      )}

      <div className={`container survey-page py-3 py-md-4${isVhv ? ' is-vhv-clean' : ''}`}>
        {/* สำหรับเจ้าหน้าที่ (staff / admin): แสดงหัวข้อ ปุ่มอ่านบัตรประชาชน และลิงก์ติดตามงานครบเหมือนเดิม */}
        {!isVhv && (
          <>
            <header className="survey-heading">
              <div>
                <p className="survey-eyebrow">รพ.สต.บ้านโนนสว่าง</p>
                <h1>ระบบสุขภาพโนนสว่าง</h1>
                <p>สำรวจรายครัวเรือน • คัดกรองสุขภาพ • เชื่อมโยง HOSxP</p>
              </div>
              <a className="btn btn-primary" href="#survey-house-search">
                <i className="fa-solid fa-magnifying-glass me-2" aria-hidden="true" />ค้นหาบ้าน
              </a>
            </header>

            <div className="card p-3 mb-3">
              <CardReaderSourceBar
                value={cardSource}
                onChange={setCardSource}
                onAutoCard={handleAutoCard}
                disabled={readingCard}
                compact
              />
              <button type="button" className="btn btn-outline-primary" disabled={readingCard} onClick={handleReadCard}>
                <i className="fa-solid fa-id-card me-2" />
                {readingCard
                  ? 'กำลังอ่านและค้นหา…'
                  : cardSource?.mode === 'remote' && cardSource?.stationId
                  ? `อ่านบัตรจากจุดกลาง (${cardSource.stationLabel || cardSource.stationId})`
                  : 'อ่านบัตรประชาชน'}
              </button>
              <small className="text-muted mt-2">
                {cardSource?.mode === 'remote'
                  ? 'เสียบบัตรที่ PC จุดอ่านกลาง แล้วกดปุ่มด้านบนหรือเปิด Auto-listen เพื่อรับข้อมูลผ่าน HTTPS (รองรับมือถือ/แท็บเล็ต/iPad)'
                  : 'เสียบบัตร เปิด E-Form Agent แล้วกดปุ่ม “อ่านบัตรประชาชน” — หรือเลือกจุดอ่านบัตรกลางด้านบนเพื่อใช้บนมือถือ'}
              </small>
              {cardNotice && <p className="alert alert-info mb-0 mt-2" role="status" aria-live="polite">{cardNotice}</p>}
            </div>

            <nav className="survey-navigation" aria-label="งานติดตาม">
              <a href="/tracking" className="survey-nav-link">
                <i className="fa-solid fa-list-check" aria-hidden="true" /> ติดตามงานสำรวจ
              </a>
            </nav>
          </>
        )}

        {/* คิวยืนยันย้ายบ้านข้ามหมู่ */}
        <PendingTransfersBanner
          user={user}
          refreshTrigger={pendingRefreshKey}
          onPendingMapChange={setPendingTransfersMap}
          onResolved={() => searchDataSilent()}
          onOpenHouse={(targetMoo, targetHouse) => searchData(targetMoo, targetHouse)}
        />

        {/* ส่วนค้นหา: เจ้าหน้าที่แสดงครบ / อสม. เปิดผ่านเมนู "สำรวจครัวเรือน" หรือเปิดสลับจาก Sticky Header */}
        {!isVhv ? (
          <>
            <PersonSearch onOpenHouse={searchData} busy={searching || readingCard} />
            {renderHouseSearchBox()}
          </>
        ) : (
          (showSearchPanel || results === null) && (
            <div className="mb-3 fade-in">
              <div
                className="d-grid gap-1 p-1 rounded-3 mb-2"
                style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', background: '#e2e8f0' }}
              >
                <button
                  type="button"
                  onClick={() => setSearchTab('house')}
                  className={`btn btn-sm fw-bold border-0 ${
                    searchTab === 'house' ? 'bg-white text-primary shadow-sm' : 'bg-transparent text-secondary'
                  }`}
                  style={{ minHeight: 42, borderRadius: 10, fontSize: '.92rem' }}
                >
                  🏠 ค้นตามเลขที่บ้าน
                </button>
                <button
                  type="button"
                  onClick={() => setSearchTab('person')}
                  className={`btn btn-sm fw-bold border-0 ${
                    searchTab === 'person' ? 'bg-white text-primary shadow-sm' : 'bg-transparent text-secondary'
                  }`}
                  style={{ minHeight: 42, borderRadius: 10, fontSize: '.92rem' }}
                >
                  👤 ค้นตามชื่อคน
                </button>
              </div>
              {searchTab === 'house' ? (
                renderHouseSearchBox()
              ) : (
                <PersonSearch onOpenHouse={searchData} busy={searching || readingCard} />
              )}
            </div>
          )
        )}

        {/* ✅ คู่มือการใช้งาน — ครบ 4 ขั้นตอน + ปุ่มซ่อน/แสดง */}
        {showGuide && (
          <div className="card border-0 shadow-sm mt-3 fade-in" style={{borderRadius:16,background:'linear-gradient(135deg,#3949ab 0%,#7c4dff 100%)',overflow:'hidden'}}>
            <div className="card-body p-4">
              <h5 className="fw-bold text-white mb-4"><i className="fa-solid fa-book-open me-2"/> คู่มือการใช้งาน</h5>

              <div className="bg-white rounded-3 p-3 mb-3" style={{transition:'transform .2s'}}>
                <div className="d-flex align-items-start gap-3">
                  <div className="bg-primary text-white rounded-circle d-flex align-items-center justify-content-center" style={{width:30,height:30,fontSize:'.85rem',fontWeight:'bold',flexShrink:0}}>1</div>
                  <div>
                    <h6 className="fw-bold text-primary mb-1"><i className="fa-solid fa-magnifying-glass me-1"/> ค้นหาข้อมูลบ้าน</h6>
                    <small className="text-muted">เลือกหมู่ → ระบุบ้านเลขที่ → กดค้นหา → ระบบแสดงรายชื่อผู้อาศัย</small>
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-3 p-3 mb-3">
                <div className="d-flex align-items-start gap-3">
                  <div className="bg-success text-white rounded-circle d-flex align-items-center justify-content-center" style={{width:30,height:30,fontSize:'.85rem',fontWeight:'bold',flexShrink:0}}>2</div>
                  <div>
                    <h6 className="fw-bold text-success mb-1"><i className="fa-solid fa-user-check me-1"/> ปรับปรุงสถานะ (Type)</h6>
                    <div className="d-flex flex-wrap gap-1 mt-1">
                      <span className="badge bg-secondary">Type 0 ในเขตไม่ตามทะเบียน</span><span className="badge bg-success">Type 1 มีชื่อ+อยู่จริง</span>
                      <span className="badge bg-warning text-dark">Type 2 มีชื่อ+ไม่อยู่</span>
                      <span className="badge bg-danger">Type 3 ไม่มีชื่อ+มาอยู่</span><span className="badge bg-secondary">Type 4 บุคคลนอกเขต</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-3 p-3 mb-3">
                <div className="d-flex align-items-start gap-3">
                  <div className="bg-info text-white rounded-circle d-flex align-items-center justify-content-center" style={{width:30,height:30,fontSize:'.85rem',fontWeight:'bold',flexShrink:0}}>3</div>
                  <div>
                    <h6 className="fw-bold text-info mb-1"><i className="fa-solid fa-user-plus me-1"/> เพิ่มผู้อาศัยใหม่</h6>
                    <small className="text-muted">กดปุ่ม "เพิ่มผู้อาศัย" ด้านล่าง → กรอกข้อมูล → เลือก อสม.</small>
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-3 p-3 mb-0">
                <div className="d-flex align-items-start gap-3">
                  <div className="bg-warning text-dark rounded-circle d-flex align-items-center justify-content-center" style={{width:30,height:30,fontSize:'.85rem',fontWeight:'bold',flexShrink:0}}>4</div>
                  <div>
                    <h6 className="fw-bold mb-1" style={{color:'#f59e0b'}}><i className="fa-solid fa-truck-moving me-1"/> ย้ายที่อยู่ / กรณีพิเศษ</h6>
                    <small className="text-muted">ย้ายบ้าน, เสียชีวิต, จำหน่าย, เปลี่ยน อสม. — กดปุ่มบนการ์ดแต่ละคน</small>
                  </div>
                </div>
              </div>

              <div className="text-center mt-3"><small className="text-white-50"><i className="fa-solid fa-headset me-1"/> พบปัญหา ติดต่อเจ้าหน้าที่ รพ.สต.</small></div>
            </div>
          </div>
        )}
        {!isVhv && (
          <div className="text-center mt-3 mb-3">
            <button aria-expanded={showGuide} onClick={() => setShowGuide(!showGuide)} className={`btn btn-sm ${showGuide ? 'btn-outline-primary' : 'btn-primary'} rounded-pill px-4`}>
              <i className={`fa-solid fa-eye${showGuide ? '-slash' : ''} me-1`}/> {showGuide ? 'ซ่อนคู่มือ' : 'แสดงคู่มือ'}
            </button>
          </div>
        )}

        {/* Results */}
        {results !== null && (
          <div id="survey-house-results">
            {results.length === 0 ? (
              <div className="card bg-white border mt-3 text-center py-4 px-3 fade-in" style={{borderRadius:16}}>
                <i className="fa-solid fa-house-chimney-crack fa-3x text-secondary mb-2"/>
                <h5 className="fw-bold">ไม่พบบ้านเลขที่ {house} หมู่ {moo} ในระบบ</h5>
                <p className="text-muted small mb-3">หากเป็นบ้านเลขที่ใหม่ กดปุ่มด้านล่างเพื่อเพิ่มคนเข้าบ้านนี้</p>

                {checkingSimilarHouses && (
                  <div className="small text-muted mb-3">
                    <span className="spinner-border spinner-border-sm me-1" /> กำลังตรวจสอบบ้านเลขที่ใกล้เคียงในหมู่ {moo}...
                  </div>
                )}

                {similarHouses.length > 0 && (
                  <div className="alert alert-warning text-start mx-auto w-100 mb-3" style={{ maxWidth: 560, borderRadius: 12 }}>
                    <div className="fw-bold mb-2">
                      ⚠️ พบบ้านเลขที่ใกล้เคียงในหมู่ {moo} — ตรวจสอบก่อนสร้างบ้านใหม่
                    </div>
                    <div className="d-flex flex-column gap-2">
                      {similarHouses.map((h) => (
                        <div
                          key={h.house}
                          className="bg-white border rounded-3 p-2 px-3 d-flex align-items-center justify-content-between gap-2"
                        >
                          <div style={{ minWidth: 0 }}>
                            <div className="fw-bold text-dark">
                              🏡 บ้านเลขที่ <span className="text-primary">{h.house}</span>{' '}
                              <span className="badge bg-light text-dark border">{h.memberCount} คน</span>
                            </div>
                            <div className="small text-muted text-truncate">
                              {h.matchReason} {h.headName ? `• เจ้าบ้าน/สมาชิก: ${h.headName}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary fw-bold flex-shrink-0"
                            style={{ minHeight: 36, borderRadius: 10, whiteSpace: 'nowrap' }}
                            onClick={() => searchData(moo, h.house)}
                          >
                            เปิดบ้านนี้แทน
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <button onClick={() => openAddModal(house, moo, 'ไม่ระบุ')} className="btn btn-primary mt-1 rounded-pill px-4 align-self-center" style={{ minHeight: 46 }}>
                  <i className="fa-solid fa-plus-circle me-1"/> {similarHouses.length > 0 ? `ยืนยันสร้างบ้านใหม่เลขที่ ${house}` : 'เพิ่มคนเข้าบ้านใหม่หลังนี้'}
                </button>
              </div>
            ) : isVhv ? (
              <>
                {/* แถวพิกัด GPS แบบกะทัดรัด 1 บรรทัดสำหรับ อสม. */}
                {results.some((p) => p.latitude !== null && p.longitude !== null) ? (
                  <div
                    data-tour="survey-gps-btn"
                    className="card bg-white mb-3"
                    style={{ borderRadius: 14, border: '1px solid #e2e8f0' }}
                  >
                    <div className="card-body py-2 px-3 d-flex align-items-center justify-content-between gap-2 flex-wrap">
                      <div className="d-flex align-items-center gap-2 fw-semibold" style={{ fontSize: '.88rem', color: '#047857' }}>
                        <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#10b981', display: 'inline-block' }} />
                        <span>ปักพิกัด GPS บ้านนี้แล้ว</span>
                      </div>
                      <div className="d-flex align-items-center gap-2">
                        <button
                          type="button"
                          onClick={handleSaveGPS}
                          disabled={savingGps}
                          className="btn btn-sm btn-light border fw-semibold px-3"
                          style={{ minHeight: 34, borderRadius: 10, fontSize: '.8rem' }}
                        >
                          {savingGps ? 'กำลังหาพิกัด...' : 'อัปเดตพิกัด'}
                        </button>
                        <button
                          type="button"
                          onClick={handleClearGPS}
                          disabled={savingGps}
                          className="btn btn-sm btn-outline-danger px-2"
                          style={{ minHeight: 34, borderRadius: 10, fontSize: '.78rem' }}
                          title="ล้างพิกัดเดิมบนเว็บเพื่อปักใหม่"
                        >
                          ล้าง
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-tour="survey-gps-btn"
                    onClick={handleSaveGPS}
                    disabled={savingGps}
                    className="btn btn-primary w-100 fw-bold d-flex align-items-center justify-content-center shadow-sm mb-3"
                    style={{ borderRadius: 14, minHeight: 48, fontSize: '.96rem' }}
                  >
                    {savingGps ? (
                      <><span className="spinner-border spinner-border-sm me-2"/> กำลังค้นหาสัญญาณ GPS...</>
                    ) : (
                      <>📍 ปักหมุดพิกัดบ้านนี้ (ยืนที่ตัวบ้านแล้วกด)</>
                    )}
                  </button>
                )}

                {/* กลุ่มที่ 1: ยังสำรวจไม่ครบ / รอยืนยัน */}
                <div className="fw-bold mb-2 px-1" style={{ fontSize: '.88rem', color: '#b45309' }}>
                  ยังสำรวจไม่ครบ ({vhvPendingMembers.length} คน)
                </div>
                {vhvPendingMembers.length > 0 ? (
                  vhvPendingMembers.map((p) => renderPersonCardItem(p, { cleanUi: true }))
                ) : (
                  <div
                    className="card bg-white p-3 text-center fw-bold mb-3"
                    style={{ borderRadius: 14, border: '1px solid #a7f3d0', color: '#047857', fontSize: '.94rem' }}
                  >
                    🎉 สำรวจครบทุกคนในบ้านนี้แล้ว
                  </div>
                )}

                {/* กลุ่มที่ 2: สำรวจครบแล้ว (แสดงแถวกระชับ กดเปิดดู/คัดกรองปี 70 ได้ทุกเมื่อ) */}
                {vhvCompletedMembers.length > 0 && (
                  <>
                    <div className="fw-bold mt-3 mb-2 px-1" style={{ fontSize: '.88rem', color: '#047857' }}>
                      สำรวจครบแล้ว ({vhvCompletedMembers.length} คน)
                    </div>
                    {vhvCompletedMembers.map((p) =>
                      renderPersonCardItem(p, { cleanUi: true, compactDone: true })
                    )}
                  </>
                )}

                <div className="mt-3 pt-2">
                  <button
                    type="button"
                    data-tour="survey-add-person"
                    onClick={() => openAddModal(house, moo, results[0]?.vhv || 'ไม่ระบุ')}
                    className="btn btn-outline-primary bg-white w-100 dashed-border fw-bold"
                    style={{ minHeight: 46, fontSize: '.95rem', borderRadius: 14 }}
                  >
                    ➕ เพิ่มคนเข้าบ้านนี้
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* ป้ายหน้าบ้านสำหรับเจ้าหน้าที่ / ผู้ดูแลระบบ */}
                <div className="card border-0 shadow-sm mb-3" style={{ background: 'white', borderRadius: 16 }}>
                  <div className="card-body p-3">
                    <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
                      <div>
                        <div className="fw-bold text-dark" style={{ fontSize: '1.25rem' }}>
                          🏡 บ้านเลขที่ <span className="text-primary">{house}</span>{' '}
                          <span className="badge bg-primary-subtle text-primary border border-primary-subtle" style={{ fontSize: '.9rem' }}>
                            หมู่ที่ {moo}
                          </span>
                        </div>
                        <div className="mt-1 text-muted" style={{ fontSize: '.95rem' }}>
                          👩‍⚕️ อสม.ผู้รับผิดชอบ: <strong className="text-dark">{results[0]?.vhv || 'ไม่ระบุ'}</strong>
                        </div>
                      </div>
                      <button
                        onClick={openVhvModal}
                        className="btn btn-sm btn-light border rounded-pill px-3 fw-semibold"
                        style={{ minHeight: 38, fontSize: '.85rem' }}
                      >
                        ✏️ เปลี่ยนชื่อ อสม.
                      </button>
                    </div>

                    <div
                      className={`p-2 px-3 rounded-3 border mb-2 ${
                        remainingCount === 0
                          ? 'bg-success-subtle text-success border-success-subtle'
                          : 'bg-warning-subtle text-warning-emphasis border-warning-subtle'
                      }`}
                    >
                      {remainingCount === 0 ? (
                        <div className="fw-bold" style={{ fontSize: '.96rem' }}>
                          ✅ บ้านนี้กรอกข้อมูลสำรวจครบทุกคนแล้ว ({results.length}/{results.length} คน)
                        </div>
                      ) : (
                        <>
                          <div className="fw-bold" style={{ fontSize: '.96rem' }}>
                            ⏳ สมาชิกในบ้าน {results.length} คน — ข้อมูลครบแล้ว {completedCount} คน • เหลืออีก{' '}
                            <span className="text-danger">{remainingCount} คน</span>
                          </div>
                          <div className="small mt-1">
                            👆 แตะปุ่ม <strong>“เปิดดู ▾”</strong> ที่รายชื่อด้านล่างเพื่อตรวจและบันทึกข้อมูลทีละคน
                          </div>
                        </>
                      )}
                    </div>

                    {results.some(p => p.latitude !== null && p.longitude !== null) ? (
                      <div className="px-3 py-2 rounded-3" style={{ background: '#ecfdf5', border: '1px solid #a7f3d0' }}>
                        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                          <span className="fw-bold text-success" style={{ fontSize: '.95rem' }}>
                            📍 บ้านหลังนี้ปักหมุดพิกัดแผนที่แล้ว
                          </span>
                          <div className="d-flex gap-2 flex-wrap">
                            <button
                              onClick={handleSaveGPS}
                              disabled={savingGps}
                              className="btn btn-sm btn-outline-success rounded-pill px-3 fw-semibold"
                            >
                              {savingGps ? 'กำลังหาพิกัด...' : 'อัปเดตพิกัด'}
                            </button>
                            <button
                              type="button"
                              onClick={handleClearGPS}
                              disabled={savingGps}
                              className="btn btn-sm btn-outline-danger rounded-pill"
                            >
                              ลบพิกัดบนเว็บเพื่อปักใหม่
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={handleSaveGPS}
                        disabled={savingGps}
                        className="btn w-100 rounded-pill fw-bold d-flex align-items-center justify-content-center shadow-sm"
                        style={{
                          background: '#0284c7',
                          color: 'white',
                          minHeight: 52,
                          fontSize: '1.02rem',
                        }}
                      >
                        {savingGps ? (
                          <><span className="spinner-border spinner-border-sm me-2"/> กำลังค้นหาสัญญาณดาวเทียม GPS...</>
                        ) : (
                          <><i className="fa-solid fa-location-crosshairs fa-lg me-2"/> 📍 บันทึกพิกัดบ้าน / เข้าคิว HOSxP</>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {isStaff && houseDupList.length > 0 && (
                  <div className="alert alert-warning border-warning shadow-sm mb-3 small" style={{ borderRadius: 12 }}>
                    <div className="fw-bold text-dark">
                      <i className="fa-solid fa-code-merge me-1" />
                      พบรายชื่อคนเพิ่มใหม่ (P-...) ที่ซ้ำกับรหัส HOSxP ในบ้านนี้ {houseDupList.length} คู่
                    </div>
                    <div className="text-muted mt-1">
                      กด <strong>เปิดดู</strong> ที่การ์ดคนเพิ่มใหม่ แล้วกดปุ่ม{' '}
                      <strong>🔗 รวมและลบคนเพิ่มใหม่ (P-...)</strong> เพื่อโอนข้อมูลสำรวจเข้าสู่รหัส HOSxP ตัวจริงและลบชื่อซ้ำออกได้ทันที
                    </div>
                  </div>
                )}

                <div className="mb-2 fw-bold text-dark" style={{ fontSize: '1rem' }}>
                  👨‍👩‍👧‍👦 รายชื่อสมาชิกในบ้าน ({results.length} คน)
                </div>

                {results.map((p) => renderPersonCardItem(p))}

                <div className="mt-4 border-top pt-3 fade-in d-flex flex-column gap-2">
                  <button
                    onClick={() => openAddModal(house, moo, results[0]?.vhv || 'ไม่ระบุ')}
                    className="btn btn-outline-primary w-100 dashed-border rounded-pill fw-bold"
                    style={{ minHeight: 50, fontSize: '1rem' }}
                  >
                    ➕ เพิ่มคนเข้าบ้านนี้ (กรณีตกหล่น / ย้ายมาอยู่ใหม่)
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* ✅ Move Modal (แบบที่ B: ย้ายในหมู่/เจ้าหน้าที่ย้ายทันที | อสม.ย้ายข้ามหมู่เข้าคิวรอยืนยัน) */}
      {moveTarget && (() => {
        const isImmediateMove =
          user?.role === 'admin' ||
          user?.role === 'staff' ||
          !moveMoo ||
          String(moveMoo) === String(moo) ||
          (allowedMoos && allowedMoos.includes(String(moveMoo)));
        const vhvChoices = movePreview?.vhvList?.length
          ? movePreview.vhvList
          : vhvData[moveMoo] || [];

        return (
          <ModalShell
            title="ย้ายบ้านในทะเบียนสำรวจ (ในหมู่ / ข้ามหมู่)"
            icon="fa-truck-moving"
            onClose={() => setMoveTarget(null)}
            variant="warning"
            footer={
              <>
                <button className="btn btn-secondary rounded-pill" onClick={() => setMoveTarget(null)}>
                  ยกเลิก
                </button>
                <button
                  className="btn btn-warning rounded-pill fw-bold"
                  disabled={movePreviewLoading || (movePreview && movePreview.exists === false)}
                  onClick={handleMove}
                >
                  <i className={`fa-solid ${isImmediateMove ? 'fa-check' : 'fa-paper-plane'} me-1`} />
                  {isImmediateMove ? 'ยืนยันย้ายทันที' : 'ส่งคำขอย้ายข้ามหมู่'}
                </button>
              </>
            }
          >
            <div className="mb-2">
              กำลังย้าย: <strong className="text-primary">{moveTarget.fullname}</strong>
              <div className="small text-muted">
                บ้านต้นทาง: บ้านเลขที่ <strong>{house}</strong> หมู่ <strong>{moo}</strong>
              </div>
            </div>

            <div className="row g-2 mb-3">
              <div className="col-5">
                <label className="small fw-bold">ย้ายไปหมู่ที่</label>
                <select
                  className="form-select text-center"
                  value={moveMoo}
                  onChange={(e) => {
                    setMoveMoo(e.target.value);
                    setMoveVhv('');
                  }}
                >
                  <option value="" disabled>
                    เลือกหมู่
                  </option>
                  {VALID_MOOS.map((m) => (
                    <option key={m} value={m}>
                      หมู่ {m} {String(m) === String(moo) ? '(หมู่เดิม)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-7">
                <label className="small fw-bold">เลขที่บ้านใหม่</label>
                <input
                  type="text"
                  className="form-control"
                  value={moveHouse}
                  onChange={(e) => setMoveHouse(e.target.value)}
                  placeholder="เช่น 45 หรือ 12/1"
                />
              </div>
            </div>

            <div className="row g-2 mb-3">
              <div className="col-12 col-sm-6">
                <label className="small fw-bold">สถานะในบ้านใหม่</label>
                <select
                  className="form-select form-select-sm"
                  value={moveRelation}
                  onChange={(e) => setMoveRelation(e.target.value)}
                >
                  {['เจ้าบ้าน', 'ผู้อาศัย', 'บิดา/มารดา', 'เขย/สะใภ้', 'บุตร/หลาน', 'เช่าอาศัย', 'อื่นๆ'].map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-12 col-sm-6">
                <label className="small fw-bold">อสม. บ้านปลายทาง (ม.{moveMoo || '-'})</label>
                <select
                  className="form-select form-select-sm"
                  value={moveVhv}
                  onChange={(e) => setMoveVhv(e.target.value)}
                >
                  <option value="">-- ใช้ค่าอัตโนมัติของบ้านปลายทาง --</option>
                  {vhvChoices.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {moveMoo && moveHouse.trim() && (
              <div className="p-2 px-3 rounded-3 border bg-light mb-2 small">
                {movePreviewLoading ? (
                  <span className="text-muted">
                    <span className="spinner-border spinner-border-sm me-2" />
                    กำลังตรวจสอบข้อมูลบ้านปลายทาง...
                  </span>
                ) : movePreview ? (
                  movePreview.exists ? (
                    <div>
                      <div className="fw-bold text-success">
                        <i className="fa-solid fa-house-circle-check me-1" />
                        พบบ้านเลขที่ {movePreview.targetHouse} ม.{movePreview.targetMoo} ในทะเบียนสำรวจ
                        {movePreview.inScope && typeof movePreview.memberCount === 'number'
                          ? ` (สมาชิกเดิม ${movePreview.memberCount} คน)`
                          : ''}
                      </div>
                      {movePreview.inScope ? (
                        <div className="text-muted mt-1">
                          อสม. ประจำบ้าน: <strong>{movePreview.houseVhv || 'ยังไม่ระบุ'}</strong>
                          {movePreview.hasGps ? ' • มีพิกัด GPS แล้ว' : ' • ยังไม่มีพิกัด GPS'}
                        </div>
                      ) : (
                        <div className="text-muted mt-1">
                          ข้อมูลรายละเอียดบ้านปลายทางจะตรวจสอบและยืนยันโดย อสม.หมู่ {movePreview.targetMoo} หรือเจ้าหน้าที่
                        </div>
                      )}
                      {(movePreview.duplicateNewPeople?.length > 0 ||
                        movePreview.duplicateNewPersonCount > 0) && (
                        <div
                          className="alert alert-danger py-2 px-3 mt-2 mb-0 small"
                          style={{ borderRadius: 10 }}
                        >
                          <div className="fw-bold">
                            ⚠️ พบบุคคลเพิ่มใหม่ (P-...) ในบ้านปลายทางที่อาจเป็นคนเดียวกัน (
                            {movePreview.duplicateNewPeople?.length ||
                              movePreview.duplicateNewPersonCount}{' '}
                            รายการ)
                          </div>
                          {movePreview.duplicateNewPeople?.length ? (
                            <ul className="mb-1 mt-1 ps-3">
                              {movePreview.duplicateNewPeople.map((d) => (
                                <li key={d.person_id}>
                                  <strong>{d.fullname}</strong> ({d.person_id}) — {d.matchReason}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <div className="mt-1">
                              บ้าน {movePreview.targetHouse} ม.{movePreview.targetMoo} มีรายการคนเพิ่มใหม่
                              (P-...) ที่มีข้อมูลคล้ายกันอยู่แล้ว
                            </div>
                          )}
                          <div className="text-muted">
                            แนะนำให้เจ้าหน้าที่ตรวจหรือกดรวม/ลบชื่อซ้ำ (P-...) หลังย้ายเข้า
                            เพื่อไม่ให้แสดงชื่อซ้ำ 2 คนในบ้านเดียวกัน
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-danger fw-semibold">
                      <i className="fa-solid fa-circle-exclamation me-1" />
                      ไม่พบบ้านเลขที่ {moveHouse.trim()} ม.{moveMoo} ในทะเบียนสำรวจ (ต้องย้ายเข้าบ้านที่มีอยู่ในระบบเท่านั้น)
                    </div>
                  )
                ) : null}
              </div>
            )}

            {moveMoo && (
              <div
                className={`alert py-2 px-3 mb-0 small ${
                  isImmediateMove ? 'alert-success' : 'alert-warning'
                }`}
                style={{ borderRadius: 10 }}
              >
                {isImmediateMove ? (
                  <>
                    <i className="fa-solid fa-bolt me-1" />
                    <strong>ย้ายเข้าบ้านปลายทางทันที (เฉพาะทะเบียนสำรวจ):</strong> ระบบจะอัปเดตหมู่ บ้านเลขที่ อสม. และพิกัดในระบบสำรวจให้ทันที (ยังไม่ได้เปลี่ยนที่อยู่ใน HOSxP)
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-clock me-1" />
                    <strong>คิวยืนยันข้ามหมู่ (เฉพาะทะเบียนสำรวจ):</strong> ระบบจะติดป้าย{' '}
                    <strong>&ldquo;รอยืนยันย้ายเข้า&rdquo;</strong> เพื่อให้{' '}
                    <strong>อสม. หมู่ {moveMoo}</strong> หรือ <strong>เจ้าหน้าที่</strong> กดยืนยันรับเข้าบ้าน (ยังไม่ได้เปลี่ยนที่อยู่ใน HOSxP)
                  </>
                )}
              </div>
            )}
          </ModalShell>
        );
      })()}
      {/* ✅ Add Person Modal */}
      {showAddModal && (
        <ModalShell title="เพิ่มผู้อาศัยใหม่" icon="fa-user-plus" onClose={() => setShowAddModal(false)} scrollable zIndex={1055} bodyClassName="p-4" footer={<>
                <button className="btn btn-outline-secondary rounded-pill px-4" onClick={()=>setShowAddModal(false)}>ยกเลิก</button>
                <button className="btn rounded-pill px-4 text-white" style={{background:'var(--primary)'}} onClick={submitNewPerson} disabled={readingCard}><i className="fa-solid fa-save me-1"/> บันทึก</button>
              </>}>

                <div className="alert alert-light py-2 mb-3 text-center border" style={{borderRadius:10}}><span className="fw-bold text-primary small"><i className="fa-solid fa-location-dot"/> บ้านเลขที่ {house} ม.{moo}</span></div>

                <button type="button" className="btn btn-outline-primary w-100 mb-2" disabled={readingCard} onClick={handleReadCard}>{readingCard ? 'กำลังอ่านและค้นหา…' : 'อ่านบัตรประชาชน'}</button>
                <p className="small text-muted" role="status">{cardNotice}</p>
                {/* อสม. */}
                <div className="mb-3 p-3 rounded-3" style={{background:'#e8eaf6'}}>
                  <label className="small fw-bold mb-2" style={{color:'var(--primary)'}}><i className="fa-solid fa-user-nurse"/> อสม. ผู้รับผิดชอบ</label>
                  <select className="form-select shadow-sm" value={addForm.vhv} onChange={e=>setAddForm({...addForm,vhv:e.target.value})} style={{borderColor:'var(--primary-light)'}}>
                    <option value="">-- เลือก อสม. --</option>
                    {(vhvData[moo]||[]).map(n=><option key={n} value={n}>{n}</option>)}
                  </select>
                </div>

                {/* CID */}
                <div className="mb-3"><label className="small fw-bold text-muted">เลขบัตรประชาชน (13 หลัก)</label>
                  <div className="input-group shadow-sm">
                    <input type="text" className="form-control" placeholder="ระบุเพื่อดึงข้อมูลเก่า" maxLength={13} inputMode="numeric" value={addForm.cid} onChange={e=>setAddForm({...addForm,cid:e.target.value})} />
                    <button className="btn btn-primary" onClick={searchCidAuto}><i className="fa-solid fa-magnifying-glass"/></button>
                  </div>
                </div>

                {/* Name */}
                <div className="row g-2 mb-3">
                  <div className="col-4"><label className="small fw-bold text-muted">คำนำหน้า</label>
                    <select className="form-select" value={addForm.title} onChange={e=>setAddForm({...addForm,title:e.target.value})}>
                      {Array.from(new Set(['นาย','นาง','น.ส.','ด.ช.','ด.ญ.',addForm.title].filter(Boolean))).map(t=><option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                  <div className="col-8"><label className="small fw-bold text-muted">ชื่อจริง <span className="text-danger">*</span></label>
                    <input type="text" className="form-control" placeholder="ชื่อ" value={addForm.fname} onChange={e=>setAddForm({...addForm,fname:e.target.value})} />
                  </div>
                </div>
                <div className="mb-3"><label className="small fw-bold text-muted">นามสกุล <span className="text-danger">*</span></label>
                  <input type="text" className="form-control" placeholder="นามสกุล" value={addForm.lname} onChange={e=>setAddForm({...addForm,lname:e.target.value})} />
                </div>

                {addForm.existingPersonId ? (
                  <div className="alert alert-success py-2 px-3 small d-flex justify-content-between align-items-center gap-2 mb-3" style={{ borderRadius: 10 }}>
                    <span>
                      ✅ กำลังย้ายรายชื่อเดิม (<strong>#{addForm.existingPersonId}</strong>) เข้าบ้านนี้แทนการสร้างชื่อซ้ำ
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary py-0 px-2"
                      onClick={() => setAddForm((prev) => ({ ...prev, existingPersonId: null }))}
                    >
                      ยกเลิกเลือก
                    </button>
                  </div>
                ) : checkingName ? (
                  <div className="small text-muted mb-3">
                    <span className="spinner-border spinner-border-sm me-1" /> กำลังตรวจสอบชื่อ–นามสกุลซ้ำในระบบ...
                  </div>
                ) : nameMatches.length > 0 && (
                  <div className="alert alert-warning p-2 px-3 small mb-3" style={{ borderRadius: 12 }}>
                    <div className="fw-bold mb-2">
                      ⚠️ พบรายชื่อคล้ายกันในระบบ ({nameMatches.length} รายการ) — ตรวจก่อนสร้างชื่อใหม่
                    </div>
                    <div className="d-flex flex-column gap-2">
                      {nameMatches.map((m) => (
                        <div key={m.person_id} className="bg-white border rounded-3 p-2 d-flex align-items-center justify-content-between gap-2">
                          <div style={{ minWidth: 0 }}>
                            <div className="fw-bold text-dark text-truncate">
                              {m.fullname}{' '}
                              <span className={`badge ${m.isTemp ? 'bg-warning-subtle text-warning-emphasis border' : 'bg-info-subtle text-info-emphasis border'}`} style={{ fontSize: '.7rem' }}>
                                {m.isTemp ? 'เพิ่มใหม่ P-...' : 'รหัส HOSxP'}
                              </span>
                            </div>
                            <div className="text-muted" style={{ fontSize: '.76rem' }}>
                              อยู่ที่: บ้านเลขที่ {m.house} หมู่ {m.moo}
                            </div>
                          </div>
                          {m.inScope ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary fw-bold flex-shrink-0"
                              style={{ borderRadius: 8, whiteSpace: 'nowrap' }}
                              onClick={() => selectExistingNameMatch(m)}
                            >
                              ใช้คนนี้ย้ายเข้าบ้านแทน
                            </button>
                          ) : (
                            <span className="badge bg-light text-secondary border text-wrap" style={{ fontSize: '.7rem' }}>
                              ต่างหมู่ (แจ้งย้ายข้ามหมู่/เจ้าหน้าที่)
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Birth Date (พ.ศ.) */}
                <div className="mb-3"><label className="small fw-bold text-muted">วันเกิด (พ.ศ.)</label>
                  <div className="row g-2">
                    <div className="col-3"><select className="form-select" value={addForm.birth_day} onChange={e=>setAddForm({...addForm,birth_day:e.target.value})}>
                      <option value="">วัน</option>{Array.from({length:31},(_,i)=>{const d=String(i+1).padStart(2,'0');return <option key={d} value={d}>{i+1}</option>;})}
                    </select></div>
                    <div className="col-5"><select className="form-select" value={addForm.birth_month} onChange={e=>setAddForm({...addForm,birth_month:e.target.value})}>
                      <option value="">เดือน</option>{[['01','ม.ค.'],['02','ก.พ.'],['03','มี.ค.'],['04','เม.ย.'],['05','พ.ค.'],['06','มิ.ย.'],['07','ก.ค.'],['08','ส.ค.'],['09','ก.ย.'],['10','ต.ค.'],['11','พ.ย.'],['12','ธ.ค.']].map(([v,l])=><option key={v} value={v}>{l}</option>)}
                    </select></div>
                    <div className="col-4"><select className="form-select" value={addForm.birth_year} onChange={e=>setAddForm({...addForm,birth_year:e.target.value})}>
                      <option value="">พ.ศ.</option>{Array.from({length:120},(_,i)=>{const y=new Date().getFullYear()+543-i;return <option key={y} value={y}>{y}</option>;})}
                    </select></div>
                  </div>
                </div>

                {/* Relation + Type */}
                <div className="row g-2 mb-3">
                  <div className="col-6"><label className="small fw-bold text-muted">สถานะในบ้าน</label>
                    <select className="form-select" value={addForm.relation} onChange={e=>setAddForm({...addForm,relation:e.target.value})}>
                      {['ผู้อาศัย','เจ้าบ้าน','เขย/สะใภ้','หลาน','เช่าอาศัย','อื่นๆ'].map(r=><option key={r} value={r}>{r}</option>)}
                    </select>
                  </div>
                  <div className="col-6"><label className="small fw-bold" style={{color:'var(--primary)'}}>ประเภทประชากร</label>
                    <select className="form-select fw-bold" value={addForm.type} onChange={e=>setAddForm({...addForm,type:e.target.value})} style={{borderColor:'var(--primary-light)'}}>
                      {RESIDENCY_TYPES.map(item => <option key={item.code} value={item.code}>Type {item.code} — {item.label}</option>)}
                    </select>
                  </div>
                </div>

                {/* Chronic */}
                <div className="mb-1"><label className="small fw-bold text-muted">โรคประจำตัว</label>
                  <select className="form-select" value={addForm.chronic} onChange={e=>setAddForm({...addForm,chronic:e.target.value})}>
                    {CHRONIC_LIST.map(c=><option key={c} value={c}>{c}</option>)}
                    <option value="__OTHER__">อื่นๆ (ระบุ)</option>
                  </select>
                  {addForm.chronic==='__OTHER__' && <input type="text" className="form-control mt-1" placeholder="ระบุโรคประจำตัว..." value={addForm.chronicOther} onChange={e=>setAddForm({...addForm,chronicOther:e.target.value})} />}
                </div>

        </ModalShell>
      )}

      {/* ✅ VHV Change Modal — เลือกจาก vhv_data ใน Supabase */}
      {showVhvModal && (
        <ModalShell title="เปลี่ยน อสม." icon="fa-user-nurse" onClose={() => setShowVhvModal(false)} zIndex={1060} footer={<>
                <button className="btn btn-outline-secondary rounded-pill px-4" onClick={() => setShowVhvModal(false)}>ยกเลิก</button>
                <button className="btn rounded-pill px-4 text-white fw-bold" style={{background:'var(--primary)'}} onClick={submitVhvChange} disabled={!selectedVhv}>
                  <i className="fa-solid fa-save me-1"/> บันทึก
                </button>
              </>}>

                <div className="alert alert-light border py-2 mb-3 text-center" style={{borderRadius:10}}>
                  <small className="text-primary fw-bold"><i className="fa-solid fa-location-dot me-1"/> บ้านเลขที่ {vhvHouse} ม.{vhvMoo}</small>
                </div>
                <label className="small fw-bold text-muted mb-2"><i className="fa-solid fa-user-nurse text-success me-1"/> เลือก อสม. ใหม่</label>
                <select className="form-select form-select-lg" value={selectedVhv} onChange={e => setSelectedVhv(e.target.value)} style={{borderColor:'var(--primary-light)'}}>
                  <option value="">-- เลือก อสม. --</option>
                  {(vhvData[vhvMoo] || []).map(name => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
                <div className="alert alert-info border-0 mt-3 small mb-0" style={{borderRadius:10}}>
                  <i className="fa-solid fa-info-circle me-1"/> ระบบจะเปลี่ยน อสม. ให้ทุกคนในบ้านนี้
                </div>

        </ModalShell>
      )}
    </>
  );
}
