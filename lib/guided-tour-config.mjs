export const TOUR_STORAGE_PREFIX = 'vhv_guided_tour_seen_v1_';

export function tourStorageKey(tourId) {
  return `${TOUR_STORAGE_PREFIX}${String(tourId ?? '').trim()}`;
}

export function shouldAutoStartTour(tourId, storage) {
  const id = String(tourId ?? '').trim();
  if (!id || !storage || typeof storage.getItem !== 'function') return false;
  try {
    return storage.getItem(tourStorageKey(id)) !== '1';
  } catch {
    return false;
  }
}

export function markTourSeen(tourId, storage) {
  const id = String(tourId ?? '').trim();
  if (!id || !storage || typeof storage.setItem !== 'function') return;
  try {
    storage.setItem(tourStorageKey(id), '1');
  } catch {
    // Ignore storage quota/privacy errors
  }
}

export function computeSpotlightTooltipPosition({
  targetRect,
  viewportWidth,
  viewportHeight,
  tooltipWidth = 310,
  tooltipHeight = 185,
  gap = 14,
} = {}) {
  const margin = 12;
  const vw = Math.max(240, Number(viewportWidth) || 360);
  const vh = Math.max(240, Number(viewportHeight) || 640);
  const effectiveWidth = Math.min(tooltipWidth, vw - margin * 2);

  if (
    !targetRect ||
    !(Number(targetRect.width) > 0 && Number(targetRect.height) > 0)
  ) {
    return {
      top: Math.max(margin, Math.round((vh - tooltipHeight) / 2)),
      left: Math.max(margin, Math.round((vw - effectiveWidth) / 2)),
      width: effectiveWidth,
      placement: 'center',
    };
  }

  const left = Math.max(
    margin,
    Math.min(Math.round(targetRect.left), Math.max(margin, vw - effectiveWidth - margin))
  );

  const belowTop = Math.round(targetRect.bottom + gap);
  if (belowTop + tooltipHeight <= vh - margin) {
    return { top: belowTop, left, width: effectiveWidth, placement: 'bottom' };
  }

  const aboveTop = Math.round(targetRect.top - tooltipHeight - gap);
  if (aboveTop >= margin) {
    return { top: aboveTop, left, width: effectiveWidth, placement: 'top' };
  }

  const clampedTop = Math.max(
    margin,
    Math.min(Math.round((vh - tooltipHeight) / 2), vh - tooltipHeight - margin)
  );
  return { top: clampedTop, left, width: effectiveWidth, placement: 'center' };
}

export const GUIDED_TOURS = {
  'my-houses': [
    {
      selector: '[data-tour="my-houses-summary"]',
      title: '1. ดูยอดสรุปบ้านที่รับผิดชอบ',
      description: 'ดูภาพรวมว่าบ้านที่ดูแลทั้งหมด กี่หลังสำรวจครบแล้ว และเหลือกี่หลังที่ต้องลงพื้นที่',
    },
    {
      selector: '[data-tour="my-houses-pending"]',
      title: '2. แตะปุ่ม "ยังไม่ครบ" เพื่อหางานค้าง',
      description: 'กดปุ่มนี้เพื่อคัดเฉพาะบ้านที่ยังสำรวจหรือคัดกรองไม่ครบ ขึ้นมาทำงานได้ไวที่สุด',
    },
    {
      selector: '[data-tour="my-houses-card"]',
      title: '3. แตะการ์ดบ้านเลขที่เพื่อเปิดสำรวจ',
      description: 'แตะตรงการ์ดบ้านเพื่อเข้าไปปักพิกัด บันทึกโรคประจำตัว และคัดกรองคนในบ้าน',
    },
    {
      selector: '[data-tour="vhv-bottom-nav"]',
      title: '4. แถบ 4 ปุ่มหลักด้านล่าง',
      description: 'สลับไป "บ้านของฉัน", "สำรวจครัวเรือน" (ค้นหาบ้านอื่น), "คัดกรอง" และ "แผนที่" ได้จากแถบนี้ตลอดเวลา',
    },
  ],
  'survey-house': [
    {
      selector: '[data-tour="survey-gps-btn"]',
      title: '1. ปักพิกัดบ้านหน้าบ้านจริง (GPS)',
      description: 'ยืนหน้าบ้านในที่โล่งแล้วกดปุ่มนี้เพื่อจับพิกัด ≤ 100 ม. (บ้านใหม่จะเก็บเป็นพิกัดชั่วคราวให้อัตโนมัติ)',
    },
    {
      selector: '[data-tour="survey-add-person"]',
      title: '2. เพิ่มสมาชิก / คนใหม่เข้าบ้าน',
      description: 'หากมีผู้อาศัยเพิ่มหรือตั้งบ้านใหม่ กดปุ่มนี้แล้วเช็กแถบเตือนชื่อซ้ำก่อนบันทึกคนใหม่',
    },
    {
      selector: '[data-tour="person-card-tabs"]',
      title: '3. การ์ดสมาชิกแบ่ง 2 แท็บอ่านง่าย',
      description: 'แท็บ "ข้อมูล/โรค" ใช้เลือกโรคประจำตัว และแท็บ "อยู่อาศัย/ย้ายบ้าน" ใช้เลือก Type 1–4 หรือแจ้งย้ายบ้าน',
    },
  ],
  screening: [
    {
      selector: '[data-tour="screening-search"]',
      title: '1. ค้นหาหรือกรองกลุ่มเป้าหมาย 2570',
      description: 'พิมพ์ชื่อ/เลขบ้าน หรือแตะปุ่มลัด "ยังไม่คัดกรอง" เพื่อแสดงรายชื่อคนในความรับผิดชอบ',
    },
    {
      selector: '[data-tour="screening-open-2570"]',
      title: '2. แตะเปิดแบบคัดกรองภาวะสุขภาพ 2570',
      description: 'อสม. ใช้แบบคัดกรองประจำปี 2570 นี้เป็นหลัก แตะปุ่มเพื่อเปิดแบบฟอร์มเต็มจอมือถือ',
    },
    {
      selector: '[data-tour="screening-2570-stepper"]',
      title: '3. กด "← ก่อนหน้า / ถัดไป →" ในแบบฟอร์ม',
      description: 'เมื่อเปิดแบบฟอร์ม 2570 จะมีปุ่มเลื่อนหมวดด้านล่าง และซ่อนหมวดผู้สูงอายุให้อัตโนมัติเมื่ออายุ < 60 ปี',
    },
  ],
  'screening-2570-modal': [
    {
      selector: '[data-tour="screening-2570-stepper"]',
      title: '1. ใช้ปุ่ม "← ก่อนหน้า / ถัดไป →" เลื่อนทีละหมวด',
      description: 'กรอกผลตามหมวดบนมือถือแล้วกดถัดไป (ระบบซ่อนหมวดผู้สูงอายุให้อัตโนมัติเมื่ออายุ < 60 ปี)',
    },
    {
      selector: '[data-tour="screening-2570-save"]',
      title: '2. กดปุ่มบันทึกเมื่อกรอกครบ',
      description: 'กดปุ่ม "💾 บันทึกคัดกรอง 2570" เพื่อส่งผลคัดกรองเข้าสู่ระบบ',
    },
  ],
};
