export const GPS_MAX_ACCURACY_METERS = 100;
export const GPS_TARGET_ACCURACY_METERS = 25;
export const GPS_WATCH_TIMEOUT_MS = 15000;
export const GPS_REFINE_WINDOW_MS = 4500;

function createGpsError(code, extra = {}) {
  const err = new Error(code);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/** Round a GPS coordinate to 7 decimal places (~1.1 cm) so PostgREST serialization preserves exact equality. */
export function normalizeGpsCoord(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1e7) / 1e7 : NaN;
}

/**
 * Watch GPS readings until a target precision is locked or the best sample within timeout is chosen.
 */
export function acquireAccurateGpsPosition(options = {}) {
  const {
    geolocation = typeof navigator !== 'undefined' ? navigator.geolocation : null,
    maxAccuracy = GPS_MAX_ACCURACY_METERS,
    targetAccuracy = GPS_TARGET_ACCURACY_METERS,
    timeoutMs = GPS_WATCH_TIMEOUT_MS,
    refineMs = GPS_REFINE_WINDOW_MS,
    tickMs = 1000,
    signal = null,
    onProgress = null,
    now = () => Date.now(),
  } = options;

  if (!geolocation || (typeof geolocation.watchPosition !== 'function' && typeof geolocation.getCurrentPosition !== 'function')) {
    return Promise.reject(createGpsError('GPS_UNSUPPORTED'));
  }
  if (signal?.aborted) {
    return Promise.reject(createGpsError('GPS_ABORTED'));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let watchId = null;
    let best = null;
    let latest = null;
    let sampleCount = 0;
    const startedAt = now();
    let totalTimer = null;
    let refineTimer = null;
    let tickTimer = null;
    let onAbort = null;

    function cleanup() {
      if (totalTimer !== null) {
        clearTimeout(totalTimer);
        totalTimer = null;
      }
      if (refineTimer !== null) {
        clearTimeout(refineTimer);
        refineTimer = null;
      }
      if (tickTimer !== null) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      if (watchId !== null && watchId !== undefined && typeof geolocation.clearWatch === 'function') {
        geolocation.clearWatch(watchId);
        watchId = null;
      }
      if (signal && onAbort && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    }

    function finishResolve(value) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    }

    function finishReject(err) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    }

    function emitProgress() {
      if (settled || typeof onProgress !== 'function') return;
      const elapsedMs = Math.max(0, now() - startedAt);
      const remainingMs = Math.max(0, timeoutMs - elapsedMs);
      const remainingSec = Math.max(1, Math.ceil(remainingMs / 1000));
      onProgress({
        best,
        latest,
        sampleCount,
        elapsedMs,
        remainingMs,
        remainingSec,
        targetAccuracy,
        maxAccuracy,
      });
    }

    function finishWithBestOrFail(fallbackCode, geoCode) {
      if (best && best.accuracy <= maxAccuracy) {
        finishResolve(best);
        return;
      }
      if (best) {
        finishReject(createGpsError('GPS_ACCURACY', {
          accuracy: best.accuracy,
          bestCoords: best,
          sampleCount,
        }));
        return;
      }
      finishReject(createGpsError(fallbackCode, { geoCode, sampleCount }));
    }

    function handlePosition(position) {
      if (settled) return;
      const latitude = normalizeGpsCoord(position?.coords?.latitude);
      const longitude = normalizeGpsCoord(position?.coords?.longitude);
      const accuracy = Number(position?.coords?.accuracy);
      if (
        ![latitude, longitude, accuracy].every(Number.isFinite) ||
        accuracy < 0 ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) {
        return;
      }

      sampleCount += 1;
      latest = { latitude, longitude, accuracy };
      if (!best || latest.accuracy <= best.accuracy) {
        best = latest;
      }
      emitProgress();

      if (best.accuracy <= targetAccuracy) {
        finishResolve(best);
        return;
      }
      if (best.accuracy <= maxAccuracy && refineTimer === null) {
        const waitMs = Math.min(refineMs, Math.max(0, timeoutMs - (now() - startedAt)));
        if (waitMs <= 0) {
          finishResolve(best);
          return;
        }
        refineTimer = setTimeout(() => {
          if (best) finishResolve(best);
        }, waitMs);
      }
    }

    function handleError(err) {
      if (settled) return;
      const code = Number(err?.code);
      if (code === 1) {
        finishReject(createGpsError('GPS_PERMISSION_DENIED', { geoCode: 1, sampleCount }));
        return;
      }
      if (code === 2) {
        if (best && best.accuracy <= maxAccuracy) {
          finishResolve(best);
        } else if (!best) {
          finishReject(createGpsError('GPS_UNAVAILABLE', { geoCode: 2, sampleCount }));
        }
        return;
      }
      if (code === 3) {
        finishWithBestOrFail('GPS_TIMEOUT', 3);
        return;
      }
      finishWithBestOrFail('GPS_UNAVAILABLE', Number.isFinite(code) ? code : 0);
    }

    totalTimer = setTimeout(() => finishWithBestOrFail('GPS_TIMEOUT', 3), timeoutMs);

    if (tickMs > 0 && typeof onProgress === 'function') {
      emitProgress();
      tickTimer = setInterval(emitProgress, tickMs);
    }

    if (signal && typeof signal.addEventListener === 'function') {
      onAbort = () => finishReject(createGpsError('GPS_ABORTED', { bestCoords: best, sampleCount }));
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) {
        onAbort();
        return;
      }
    }

    const geoOpts = { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs };
    if (typeof geolocation.watchPosition === 'function') {
      const id = geolocation.watchPosition(handlePosition, handleError, geoOpts);
      if (settled) {
        if (id !== undefined && id !== null && typeof geolocation.clearWatch === 'function') {
          geolocation.clearWatch(id);
        }
      } else {
        watchId = id;
      }
    } else {
      geolocation.getCurrentPosition(
        (pos) => {
          handlePosition(pos);
          if (!settled) finishWithBestOrFail('GPS_TIMEOUT', 3);
        },
        handleError,
        geoOpts
      );
    }
  });
}

/**
 * Format live GPS watch state into concise Thai UI copy and tone.
 */
export function formatGpsProgress({
  best = null,
  remainingSec = Math.ceil(GPS_WATCH_TIMEOUT_MS / 1000),
  targetAccuracy = GPS_TARGET_ACCURACY_METERS,
  maxAccuracy = GPS_MAX_ACCURACY_METERS,
} = {}) {
  if (!best) {
    return {
      headline: 'กำลังค้นหาสัญญาณดาวเทียม GPS...',
      detail: `กรุณายืนนิ่งในที่โล่ง (เหลือเวลาอีก ${remainingSec} วินาที)`,
      tone: 'muted',
    };
  }
  const meters = Math.round(best.accuracy).toLocaleString('th-TH');
  if (best.accuracy <= maxAccuracy) {
    return {
      headline: `จับสัญญาณได้แล้ว ±${meters} เมตร`,
      detail: `กำลังปรับให้แม่นยำยิ่งขึ้น (เป้าหมาย ≤ ${targetAccuracy} ม.) อีกสักครู่...`,
      tone: 'success',
    };
  }
  return {
    headline: `ความแม่นยำตอนนี้ ±${meters} เมตร`,
    detail: best.accuracy > 300
      ? `รอให้คลาดเคลื่อนไม่เกิน ${maxAccuracy} ม. (เหลือ ${remainingSec} วินาที) • ค่าคลาดเคลื่อนสูง ลองขยับออกที่โล่ง`
      : `กำลังรอให้คลาดเคลื่อนไม่เกิน ${maxAccuracy} เมตร... (เหลือ ${remainingSec} วินาที)`,
    tone: 'warning',
  };
}

/**
 * Map geolocation, accuracy, and RPC errors to user-facing Thai guidance.
 */
export function formatGpsError(error, maxAccuracy = GPS_MAX_ACCURACY_METERS) {
  const code = String(error?.code || '');
  const detail = String(error?.message || '');

  if (code === 'GPS_UNSUPPORTED') {
    return {
      title: 'ไม่รองรับ GPS',
      text: 'เบราว์เซอร์หรือมือถือของคุณไม่รองรับการดึงพิกัด',
    };
  }
  if (code === 'GPS_PERMISSION_DENIED' || error?.geoCode === 1) {
    return {
      title: 'ไม่อนุญาตเข้าถึงตำแหน่ง',
      text: 'กรุณาเปิด GPS และอนุญาตสิทธิ์ตำแหน่ง (เลือก "ใช้ตำแหน่งที่แม่นยำ") ให้เบราว์เซอร์ แล้วลองอีกครั้ง',
    };
  }
  if (code === 'GPS_UNAVAILABLE' || error?.geoCode === 2) {
    return {
      title: 'ไม่สามารถระบุตำแหน่งได้',
      text: 'กรุณาตรวจว่าเปิด GPS / บริการตำแหน่งบนมือถือแล้ว และลองใหม่อีกครั้งในที่โล่ง',
    };
  }
  if (code === 'GPS_TIMEOUT' || error?.geoCode === 3) {
    return {
      title: 'หมดเวลาค้นหาสัญญาณ GPS',
      text: 'ไม่พบสัญญาณ GPS ภายในเวลาที่กำหนด กรุณาออกมายืนในที่โล่ง เปิด Google Maps เพื่อกระตุ้น GPS สักครู่ แล้วลองใหม่อีกครั้ง',
    };
  }
  if (code === 'GPS_ACCURACY' || detail.includes('GPS_ACCURACY')) {
    const rawAcc = error?.accuracy;
    const acc = rawAcc !== null && rawAcc !== undefined && rawAcc !== '' ? Number(rawAcc) : NaN;
    if (Number.isFinite(acc) && acc > 300) {
      return {
        title: 'บันทึกพิกัดไม่สำเร็จ',
        text: `วัดค่าคลาดเคลื่อนได้ประมาณ ±${Math.round(acc).toLocaleString('th-TH')} เมตร (ระบบกำหนดไม่เกิน ${maxAccuracy} เมตร) — ค่าที่สูงมากมักเกิดจากปิด "ตำแหน่งที่แม่นยำ (Precise)" ในการตั้งค่าแอป หรือเปิดผ่าน LINE แนะนำให้เปิดผ่าน Google Chrome และเปิด "ใช้ตำแหน่งที่แม่นยำ" ในสิทธิ์ตำแหน่งของแอป แล้วลองใหม่ในที่โล่ง`,
      };
    }
    if (Number.isFinite(acc) && acc > maxAccuracy) {
      return {
        title: 'บันทึกพิกัดไม่สำเร็จ',
        text: `วัดค่าคลาดเคลื่อนได้ประมาณ ±${Math.round(acc).toLocaleString('th-TH')} เมตร (ระบบกำหนดไม่เกิน ${maxAccuracy} เมตร) กรุณาเดินออกมายืนหน้าบ้านหรือที่โล่งห่างหลังคา/ต้นไม้ รอสักครู่แล้วกดลองใหม่อีกครั้ง`,
      };
    }
    return {
      title: 'บันทึกพิกัดไม่สำเร็จ',
      text: `ไม่สามารถยืนยันความแม่นยำพิกัดได้ (ต้องคลาดเคลื่อนไม่เกิน ${maxAccuracy} เมตร) กรุณาลองใหม่ในที่โล่ง`,
    };
  }
  if (detail.includes('GPS_SNAPSHOT_REQUIRED')) {
    return { title: 'บันทึกพิกัดไม่สำเร็จ', text: 'ต้องอ่านข้อมูลอ้างอิงบ้านจาก HOSxP ใหม่ก่อน' };
  }
  if (detail.includes('HOUSE_NOT_UNIQUE')) {
    return { title: 'บันทึกพิกัดไม่สำเร็จ', text: 'ไม่พบบ้านที่ตรงกันเพียงหลังเดียวใน HOSxP' };
  }
  if (detail.includes('house_gps_pending')) {
    return { title: 'บันทึกพิกัดไม่สำเร็จ', text: 'บ้านนี้มีคิวรอส่งอยู่แล้ว' };
  }
  if (detail.includes('FORBIDDEN')) {
    return { title: 'บันทึกพิกัดไม่สำเร็จ', text: 'ไม่มีสิทธิ์บันทึกพิกัดบ้านนี้ กรุณาตรวจสิทธิ์หมู่ที่รับผิดชอบ' };
  }
  return { title: 'บันทึกพิกัดไม่สำเร็จ', text: 'กรุณาตรวจสิทธิ์ การติดตั้ง migration และคิวพิกัดบ้าน' };
}

export async function queueHouseGps({supabase,swal,moo,house,coords,fetchImpl}) {
 const latitude = normalizeGpsCoord(coords?.latitude);
 const longitude = normalizeGpsCoord(coords?.longitude);
 const accuracy = Number(coords?.accuracy);
 if(![latitude,longitude,accuracy].every(Number.isFinite)||accuracy<0||accuracy>GPS_MAX_ACCURACY_METERS)throw createGpsError('GPS_ACCURACY',{accuracy:Number.isFinite(accuracy)?accuracy:null});
 const result=await swal({icon:'question',title:'ยืนยันพิกัดบ้าน',text:`หมู่ ${moo} บ้านเลขที่ ${house} — ${latitude.toFixed(6)}, ${longitude.toFixed(6)} (คลาดเคลื่อนประมาณ ${Math.round(accuracy)} เมตร) บันทึกบนเว็บและเข้าคิว HOSxP?`,showCancelButton:true,confirmButtonText:'ยืนยันบันทึก',cancelButtonText:'ยกเลิก'});
 if(!result?.isConfirmed)return;
 const {error}=await supabase.rpc('house_gps_request',{p_id:crypto.randomUUID(),p_moo:String(moo),p_house:house.trim(),p_lat:latitude,p_lng:longitude,p_accuracy:accuracy});
 if(error) {
  const detail = String(error?.message || error?.details || '');
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (doFetch && (detail.includes('HOUSE_NOT_UNIQUE') || detail.includes('GPS_SNAPSHOT_REQUIRED'))) {
   try {
    const fbRes = await doFetch('/api/new-people', {
     method: 'POST',
     credentials: 'same-origin',
     headers: { 'Content-Type': 'application/json' },
     body: JSON.stringify({
      action: 'save_temp_house_gps',
      moo: String(moo),
      house: house.trim(),
      latitude,
      longitude,
      accuracy,
     }),
    });
    const fbData = await fbRes.json().catch(() => ({}));
    if (fbRes.ok && fbData?.ok) {
     await swal({
      icon: 'success',
      title: 'บันทึกพิกัดชั่วคราวสำหรับบ้านใหม่แล้ว',
      text: `บ้านเลขที่ ${house.trim()} หมู่ ${moo} ยังไม่มีในฐาน HOSxP ระบบจึงเก็บพิกัด (${latitude.toFixed(6)}, ${longitude.toFixed(6)}) ไว้บนเว็บให้ก่อน เพื่อให้เจ้าหน้าที่นำไปขึ้นทะเบียน HOSxP โดย อสม. ไม่ต้องกลับมาปักหมุดซ้ำ`,
     });
     return true;
    }
   } catch {
    // Fallback failed — rethrow original RPC error below
   }
  }
  throw error;
 }
 await swal({icon:'success',title:'บันทึกพิกัดบนเว็บแล้ว',text:'รอส่ง HOSxP — ยังไม่ใช่หลักฐานว่าเขียนเข้า HOSxP แล้ว'});
 return true;
}
