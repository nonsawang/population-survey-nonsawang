const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

(async () => {
  const mod = await import(pathToFileURL(path.resolve(__dirname, '../lib/house-gps.mjs')).href);
  const {
    GPS_MAX_ACCURACY_METERS,
    GPS_TARGET_ACCURACY_METERS,
    normalizeGpsCoord,
    acquireAccurateGpsPosition,
    formatGpsProgress,
    formatGpsError,
    queueHouseGps,
  } = mod;

  assert.equal(GPS_MAX_ACCURACY_METERS, 100);
  assert.equal(GPS_TARGET_ACCURACY_METERS, 25);

  // 1. normalizeGpsCoord + queueHouseGps validation
  assert.equal(normalizeGpsCoord(16.123456789), 16.1234568);
  assert.ok(Number.isNaN(normalizeGpsCoord('bad')));

  await assert.rejects(
    queueHouseGps({
      coords: { latitude: 16.1, longitude: 103.1, accuracy: 150 },
    }),
    (err) => err.code === 'GPS_ACCURACY' && err.message === 'GPS_ACCURACY' && err.accuracy === 150
  );
  await assert.rejects(
    queueHouseGps({
      coords: { latitude: 16.1, longitude: 103.1, accuracy: 'bad' },
    }),
    (err) => err.code === 'GPS_ACCURACY' && err.accuracy === null
  );

  // 2a. Fast async lock (<= 25 m) resolves immediately and clears watch
  {
    let clearedId = null;
    const timers = [];
    const geo = {
      watchPosition(onSuccess) {
        const id = 7;
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.12345678, longitude: 103.23456789, accuracy: 12 } }), 10));
        return id;
      },
      clearWatch(id) {
        clearedId = id;
      },
    };
    const res = await acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 200, refineMs: 50, tickMs: 0 });
    assert.deepEqual(res, { latitude: 16.1234568, longitude: 103.2345679, accuracy: 12 });
    assert.equal(clearedId, 7);
    timers.forEach(clearTimeout);
  }

  // 2b. Synchronous lock inside watchPosition (including watchId === 0) clears watch cleanly
  {
    let clearedId = null;
    const geo = {
      watchPosition(onSuccess) {
        onSuccess({ coords: { latitude: 16.5, longitude: 103.5, accuracy: 15 } });
        return 0;
      },
      clearWatch(id) {
        clearedId = id;
      },
    };
    const res = await acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 120, refineMs: 40, tickMs: 0 });
    assert.deepEqual(res, { latitude: 16.5, longitude: 103.5, accuracy: 15 });
    assert.equal(clearedId, 0);
  }

  // 3. Coarse-to-sharp progression emits live progress and resolves target
  {
    const progressEvents = [];
    let cleared = false;
    const timers = [];
    const geo = {
      watchPosition(onSuccess) {
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.01, longitude: 103.01, accuracy: 850 } }), 10));
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.02, longitude: 103.02, accuracy: 140 } }), 25));
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.03, longitude: 103.03, accuracy: 18 } }), 40));
        return 11;
      },
      clearWatch() {
        cleared = true;
      },
    };
    const res = await acquireAccurateGpsPosition({
      geolocation: geo,
      timeoutMs: 300,
      refineMs: 60,
      tickMs: 0,
      onProgress: (state) => progressEvents.push(formatGpsProgress(state)),
    });
    timers.forEach(clearTimeout);
    assert.equal(cleared, true);
    assert.equal(res.accuracy, 18);
    assert.equal(progressEvents.length, 3);
    assert.equal(progressEvents[0].tone, 'warning');
    assert.ok(progressEvents[0].headline.includes('±850'));
    assert.ok(progressEvents[0].detail.includes('ค่าคลาดเคลื่อนสูง'));
    assert.equal(progressEvents[1].tone, 'warning');
    assert.ok(progressEvents[1].headline.includes('±140'));
    assert.equal(progressEvents[2].tone, 'success');
    assert.ok(progressEvents[2].headline.includes('±18'));
  }

  // 4. Refine window (65 m -> 42 m, no <= 25 m) resolves best around refineMs without waiting full timeoutMs
  {
    const timers = [];
    const started = Date.now();
    const geo = {
      watchPosition(onSuccess) {
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.1, longitude: 103.1, accuracy: 65 } }), 10));
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.2, longitude: 103.2, accuracy: 42 } }), 25));
        return 22;
      },
      clearWatch() {},
    };
    const res = await acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 400, refineMs: 45, tickMs: 0 });
    const elapsed = Date.now() - started;
    timers.forEach(clearTimeout);
    assert.equal(res.accuracy, 42);
    assert.ok(elapsed < 250, `Expected refine window resolution before timeoutMs, took ${elapsed}ms`);
  }

  // 5. Equal accuracy prefers fresher sample
  {
    const timers = [];
    const geo = {
      watchPosition(onSuccess) {
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.111, longitude: 103.111, accuracy: 50 } }), 5));
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.222, longitude: 103.222, accuracy: 50 } }), 15));
        return 33;
      },
      clearWatch() {},
    };
    const res = await acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 250, refineMs: 45, tickMs: 0 });
    timers.forEach(clearTimeout);
    assert.deepEqual(res, { latitude: 16.222, longitude: 103.222, accuracy: 50 });
  }

  // 6. Timeout with coarse fixes rejects with GPS_ACCURACY + best measured accuracy (> 300 m Precise guidance)
  {
    const timers = [];
    const geo = {
      watchPosition(onSuccess) {
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.1, longitude: 103.1, accuracy: 1250 } }), 10));
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.1, longitude: 103.1, accuracy: 480 } }), 25));
        return 44;
      },
      clearWatch() {},
    };
    let caught = null;
    await assert.rejects(
      acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 80, refineMs: 30, tickMs: 0 }),
      (err) => {
        caught = err;
        return err.code === 'GPS_ACCURACY' && err.accuracy === 480;
      }
    );
    timers.forEach(clearTimeout);
    const formatted = formatGpsError(caught);
    assert.ok(formatted.text.includes('±480'));
    assert.ok(formatted.text.includes('ตำแหน่งที่แม่นยำ (Precise)'));
  }

  // 7. Borderline timeout (145 m) reports open-sky guidance without Precise-location warning
  {
    const timers = [];
    const geo = {
      watchPosition(onSuccess) {
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.1, longitude: 103.1, accuracy: 145 } }), 10));
        return 45;
      },
      clearWatch() {},
    };
    let caught = null;
    await assert.rejects(
      acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 70, refineMs: 30, tickMs: 0 }),
      (err) => {
        caught = err;
        return err.code === 'GPS_ACCURACY' && err.accuracy === 145;
      }
    );
    timers.forEach(clearTimeout);
    const formatted = formatGpsError(caught);
    assert.ok(formatted.text.includes('±145'));
    assert.ok(!formatted.text.includes('ตำแหน่งที่แม่นยำ (Precise)'));
  }

  // 8. Permission denied (code: 1) rejects immediately and clears watch
  {
    let clearedId = null;
    const timers = [];
    const geo = {
      watchPosition(_onSuccess, onError) {
        timers.push(setTimeout(() => onError({ code: 1 }), 10));
        return 55;
      },
      clearWatch(id) {
        clearedId = id;
      },
    };
    await assert.rejects(
      acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 200, refineMs: 40, tickMs: 0 }),
      (err) => err.code === 'GPS_PERMISSION_DENIED'
    );
    timers.forEach(clearTimeout);
    assert.equal(clearedId, 55);
  }

  // 9a. Unavailable (code: 2) rejects when no fix yet
  {
    const timers = [];
    const geo = {
      watchPosition(_onSuccess, onError) {
        timers.push(setTimeout(() => onError({ code: 2 }), 10));
        return 66;
      },
      clearWatch() {},
    };
    await assert.rejects(
      acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 200, refineMs: 40, tickMs: 0 }),
      (err) => err.code === 'GPS_UNAVAILABLE'
    );
    timers.forEach(clearTimeout);
  }

  // 9b. Unavailable (code: 2) resolves best when acceptable fix already recorded
  {
    const timers = [];
    const geo = {
      watchPosition(onSuccess, onError) {
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.4, longitude: 103.4, accuracy: 55 } }), 10));
        timers.push(setTimeout(() => onError({ code: 2 }), 20));
        return 67;
      },
      clearWatch() {},
    };
    const res = await acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 200, refineMs: 80, tickMs: 0 });
    timers.forEach(clearTimeout);
    assert.equal(res.accuracy, 55);
  }

  // 10. Abort via AbortController rejects with GPS_ABORTED and clears watch
  {
    let clearedId = null;
    const ac = new AbortController();
    const geo = {
      watchPosition() {
        setTimeout(() => ac.abort(), 15);
        return 77;
      },
      clearWatch(id) {
        clearedId = id;
      },
    };
    await assert.rejects(
      acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 300, refineMs: 50, tickMs: 25, signal: ac.signal }),
      (err) => err.code === 'GPS_ABORTED'
    );
    assert.equal(clearedId, 77);

    // Pre-aborted signal
    const preAborted = new AbortController();
    preAborted.abort();
    await assert.rejects(
      acquireAccurateGpsPosition({ geolocation: geo, signal: preAborted.signal }),
      (err) => err.code === 'GPS_ABORTED'
    );
  }

  // 11. Ignores invalid samples + fallback to getCurrentPosition + unsupported geolocation
  {
    const timers = [];
    const geo = {
      watchPosition(onSuccess) {
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: NaN, longitude: 103, accuracy: 10 } }), 5));
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16, longitude: 103, accuracy: -5 } }), 10));
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 95, longitude: 103, accuracy: 10 } }), 15));
        timers.push(setTimeout(() => onSuccess({ coords: { latitude: 16.77, longitude: 103.77, accuracy: 20 } }), 25));
        return 88;
      },
      clearWatch() {},
    };
    const res = await acquireAccurateGpsPosition({ geolocation: geo, timeoutMs: 200, refineMs: 40, tickMs: 0 });
    timers.forEach(clearTimeout);
    assert.deepEqual(res, { latitude: 16.77, longitude: 103.77, accuracy: 20 });

    // getCurrentPosition fallback (success)
    const fallbackOk = {
      getCurrentPosition(onSuccess) {
        setTimeout(() => onSuccess({ coords: { latitude: 16.8, longitude: 103.8, accuracy: 60 } }), 10);
      },
    };
    const fbRes = await acquireAccurateGpsPosition({ geolocation: fallbackOk, timeoutMs: 200, refineMs: 40, tickMs: 0 });
    assert.equal(fbRes.accuracy, 60);

    // getCurrentPosition fallback (accuracy > 100)
    const fallbackCoarse = {
      getCurrentPosition(onSuccess) {
        setTimeout(() => onSuccess({ coords: { latitude: 16.8, longitude: 103.8, accuracy: 500 } }), 10);
      },
    };
    await assert.rejects(
      acquireAccurateGpsPosition({ geolocation: fallbackCoarse, timeoutMs: 200, refineMs: 40, tickMs: 0 }),
      (err) => err.code === 'GPS_ACCURACY' && err.accuracy === 500
    );

    // Unsupported
    await assert.rejects(
      acquireAccurateGpsPosition({ geolocation: null }),
      (err) => err.code === 'GPS_UNSUPPORTED'
    );
  }

  // 12. formatGpsProgress and formatGpsError coverage
  {
    const idle = formatGpsProgress({ best: null, remainingSec: 12 });
    assert.equal(idle.tone, 'muted');
    assert.ok(idle.detail.includes('12'));

    assert.equal(formatGpsError({ code: 'GPS_UNSUPPORTED' }).title, 'ไม่รองรับ GPS');
    assert.equal(formatGpsError({ code: 'GPS_PERMISSION_DENIED' }).title, 'ไม่อนุญาตเข้าถึงตำแหน่ง');
    assert.equal(formatGpsError({ code: 'GPS_UNAVAILABLE' }).title, 'ไม่สามารถระบุตำแหน่งได้');
    assert.equal(formatGpsError({ code: 'GPS_TIMEOUT' }).title, 'หมดเวลาค้นหาสัญญาณ GPS');
    assert.ok(formatGpsError({ code: 'GPS_ACCURACY', accuracy: null }).text.includes('ไม่สามารถยืนยันความแม่นยำ'));
    assert.ok(formatGpsError({ message: 'GPS_SNAPSHOT_REQUIRED' }).text.includes('HOSxP'));
    assert.ok(formatGpsError({ message: 'HOUSE_NOT_UNIQUE' }).text.includes('เพียงหลังเดียว'));
    assert.ok(formatGpsError({ message: 'duplicate key value violates unique constraint "house_gps_pending"' }).text.includes('คิวรอส่ง'));
    assert.ok(formatGpsError({ message: 'FORBIDDEN' }).text.includes('ไม่มีสิทธิ์'));
    assert.ok(formatGpsError({ message: 'UNKNOWN' }).text.includes('migration'));
  }

  console.log('PASS GPS acquire: watchPosition, live progress, refine window, error formatting, fallback, abort');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
