// Compact pure-JS ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level M, Versions 1–6).
// Zero external dependencies and zero network calls.

const VERSION_SPECS_M = [
  null,
  { version: 1, size: 21, ecPerBlock: 10, blocks: [[1, 16]], align: [], byteCap: 14 },
  { version: 2, size: 25, ecPerBlock: 16, blocks: [[1, 28]], align: [6, 18], byteCap: 26 },
  { version: 3, size: 29, ecPerBlock: 26, blocks: [[1, 44]], align: [6, 22], byteCap: 42 },
  { version: 4, size: 33, ecPerBlock: 18, blocks: [[2, 32]], align: [6, 26], byteCap: 62 },
  { version: 5, size: 37, ecPerBlock: 24, blocks: [[2, 43]], align: [6, 30], byteCap: 84 },
  { version: 6, size: 41, ecPerBlock: 16, blocks: [[4, 27]], align: [6, 34], byteCap: 106 },
];

// GF(256) log/exp tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return Array.from(res.slice(data.length));
}

function encodeUtf8Bytes(text) {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(String(text || '')));
  }
  const s = unescape(encodeURIComponent(String(text || '')));
  const out = [];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
  return out;
}

function pickSpec(byteLen) {
  for (let v = 1; v < VERSION_SPECS_M.length; v++) {
    if (byteLen <= VERSION_SPECS_M[v].byteCap) return VERSION_SPECS_M[v];
  }
  return null;
}

function buildCodewords(bytes, spec) {
  const totalData = spec.blocks.reduce((sum, [count, len]) => sum + count * len, 0);
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Mode indicator: Byte (0100), 8-bit character count (versions 1–9)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  // Terminator (up to 4 zero bits)
  const maxBits = totalData * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    data.push(byte);
  }

  // Pad codewords 0xEC / 0x11
  let padToggle = true;
  while (data.length < totalData) {
    data.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }

  // Split into RS blocks & interleave
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const [count, len] of spec.blocks) {
    for (let i = 0; i < count; i++) {
      const slice = data.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(slice);
      ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
    }
  }

  const out = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const blk of ecBlocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  return out;
}

function createMatrix(size) {
  return Array.from({ length: size }, () => new Int8Array(size).fill(-1));
}

function drawFinder(m, isFn, row, col) {
  const n = m.length;
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= n || c < 0 || c >= n) continue;
      const on =
        (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
        (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6)) ||
        (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
      m[r][c] = on ? 1 : 0;
      isFn[r][c] = 1;
    }
  }
}

function drawAlignment(m, isFn, row, col) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = row + dr;
      const c = col + dc;
      const on = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      m[r][c] = on ? 1 : 0;
      isFn[r][c] = 1;
    }
  }
}

function reserveFormatArea(isFn, n) {
  for (let i = 0; i < 9; i++) {
    if (i < n) {
      isFn[8][i] = 1;
      isFn[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFn[8][n - 1 - i] = 1;
    isFn[n - 1 - i][8] = 1;
  }
}

function formatBitsForMaskM(mask) {
  // ECC Level M indicator = 00
  const data = (0b00 << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function writeFormatBits(m, mask) {
  const n = m.length;
  const bits = formatBitsForMaskM(mask);
  const getBit = (i) => (bits >>> i) & 1;

  for (let i = 0; i <= 5; i++) m[8][i] = getBit(i);
  m[8][7] = getBit(6);
  m[8][8] = getBit(7);
  m[7][8] = getBit(8);
  for (let i = 9; i < 15; i++) m[14 - i][8] = getBit(i);

  for (let i = 0; i < 8; i++) m[n - 1 - i][8] = getBit(i);
  for (let i = 8; i < 15; i++) m[8][n - 15 + i] = getBit(i);
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penaltyScore(m) {
  const n = m.length;
  let score = 0;
  // Rule 1: runs of 5+
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (m[r][c] === m[r][c - 1]) {
        run++;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (m[r][c] === m[r - 1][c]) {
        run++;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 4: dark ratio balance
  let dark = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (m[r][c] === 1) dark++;
  }
  const pct = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function encodeQrMatrix(text) {
  const bytes = encodeUtf8Bytes(text);
  const spec = pickSpec(bytes.length);
  if (!spec) {
    throw new Error(`QR_TEXT_TOO_LONG:${bytes.length}`);
  }

  const n = spec.size;
  const base = createMatrix(n);
  const isFn = createMatrix(n);
  for (let r = 0; r < n; r++) isFn[r].fill(0);

  // Finder patterns & separators
  drawFinder(base, isFn, 0, 0);
  drawFinder(base, isFn, 0, n - 7);
  drawFinder(base, isFn, n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    base[6][i] = i % 2 === 0 ? 1 : 0;
    isFn[6][i] = 1;
    base[i][6] = i % 2 === 0 ? 1 : 0;
    isFn[i][6] = 1;
  }

  // Alignment patterns (skip corners overlapping finder patterns)
  for (const r of spec.align) {
    for (const c of spec.align) {
      if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) continue;
      drawAlignment(base, isFn, r, c);
    }
  }

  // Dark module
  base[4 * spec.version + 9][8] = 1;
  isFn[4 * spec.version + 9][8] = 1;

  reserveFormatArea(isFn, n);

  // Place data & EC bits in zigzag columns
  const codewords = buildCodewords(bytes, spec);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFn[r][c]) {
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          base[r][c] = bit;
        }
      }
    }
    upward = !upward;
  }

  // Pick lowest-penalty mask pattern
  let bestMask = 0;
  let bestScore = Infinity;
  let bestMatrix = null;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row) => new Int8Array(row));
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isFn[r][c] && maskBit(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormatBits(candidate, mask);
    const sc = penaltyScore(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  void bestMask;
  return bestMatrix.map((row) => Array.from(row, (v) => v === 1));
}

export function buildQrSvg(text, { size = 84, margin = 2 } = {}) {
  const matrix = encodeQrMatrix(text);
  const n = matrix.length;
  const dim = n + margin * 2;
  const rects = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        rects.push(`<rect x="${c + margin}" y="${r + margin}" width="1" height="1"/>`);
      }
    }
  }
  const px = Math.max(48, Math.round(Number(size) || 84));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${dim}" height="${dim}" fill="#ffffff"/><g fill="#0f172a">${rects.join('')}</g></svg>`;
}
