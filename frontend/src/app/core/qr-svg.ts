/**
 * Generador local de códigos QR SVG conforme a ISO/IEC 18004 (Modo Byte UTF-8, nivel ECC L).
 * Diseñado para renderizar URIs otpauth:// 100% en el navegador sin enviar secretos a servicios externos.
 */

export interface QrSvgModel {
  version: number;
  size: number;
  quietZone: number;
  totalSize: number;
  viewBox: string;
  path: string;
  modules: boolean[][];
}

const MIN_VERSION = 1;
const MAX_VERSION = 15;
const QUIET_ZONE = 4;
const ECC_FORMAT_BITS_L = 0b01;

// Tablas ISO/IEC 18004 para nivel de corrección de errores L (versiones 1..15)
const EC_CODEWORDS_PER_BLOCK = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22];
const NUM_EC_BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6];

const PENALTY_N1 = 3;
const PENALTY_N2 = 3;
const PENALTY_N3 = 40;
const PENALTY_N4 = 10;

function getBit(value: number, bitIndex: number): boolean {
  return ((value >>> bitIndex) & 1) !== 0;
}

function appendBits(target: number[], value: number, bitLength: number): void {
  for (let i = bitLength - 1; i >= 0; i--) {
    target.push((value >>> i) & 1);
  }
}

function rsMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsComputeDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = rsMultiply(result[j], root);
      if (j + 1 < result.length) {
        result[j] ^= result[j + 1];
      }
    }
    root = rsMultiply(root, 0x02);
  }
  return result;
}

function rsComputeRemainder(data: number[], divisor: number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= rsMultiply(divisor[i], factor);
    }
  }
  return result;
}

function getAlignmentPatternPositions(version: number): number[] {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
  const result = [6];
  for (let pos = version * 4 + 10; result.length < numAlign; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

function getNumRawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) {
      result -= 36;
    }
  }
  return result;
}

function getDataCodewordCount(version: number): number {
  const totalCodewords = Math.floor(getNumRawDataModules(version) / 8);
  return totalCodewords - EC_CODEWORDS_PER_BLOCK[version] * NUM_EC_BLOCKS[version];
}

function getCharCountBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

function encodeUtf8Bytes(text: string): number[] {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(text));
  }
  const encoded = unescape(encodeURIComponent(text));
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    bytes.push(encoded.charCodeAt(i));
  }
  return bytes;
}

function selectVersion(byteLength: number): number {
  for (let version = MIN_VERSION; version <= MAX_VERSION; version++) {
    const capacityBits = getDataCodewordCount(version) * 8;
    const requiredBits = 4 + getCharCountBits(version) + byteLength * 8;
    if (requiredBits <= capacityBits) {
      return version;
    }
  }
  throw new Error('El contenido excede la capacidad máxima soportada por el generador QR local.');
}

function encodeDataCodewords(bytes: number[], version: number): number[] {
  const dataCapacity = getDataCodewordCount(version);
  const bits: number[] = [];
  appendBits(bits, 0b0100, 4); // Modo Byte
  appendBits(bits, bytes.length, getCharCountBits(version));
  for (const b of bytes) {
    appendBits(bits, b, 8);
  }

  const capacityBits = dataCapacity * 8;
  appendBits(bits, 0, Math.min(4, capacityBits - bits.length));
  appendBits(bits, 0, (8 - (bits.length % 8)) % 8);

  for (let padByte = 0xec; bits.length < capacityBits; padByte ^= 0xec ^ 0x11) {
    appendBits(bits, padByte, 8);
  }

  const codewords = new Array<number>(dataCapacity).fill(0);
  for (let i = 0; i < bits.length; i++) {
    codewords[i >>> 3] |= bits[i] << (7 - (i & 7));
  }
  return codewords;
}

function addEccAndInterleave(data: number[], version: number): number[] {
  const numBlocks = NUM_EC_BLOCKS[version];
  const blockEccLen = EC_CODEWORDS_PER_BLOCK[version];
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);

  const divisor = rsComputeDivisor(blockEccLen);
  const blocks: number[][] = [];
  let offset = 0;
  for (let i = 0; i < numBlocks; i++) {
    const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
    const dat = data.slice(offset, offset + datLen);
    offset += datLen;
    const ecc = rsComputeRemainder(dat, divisor);
    if (i < numShortBlocks) {
      dat.push(0); // Centinela temporal para simplificar intercalado
    }
    blocks.push(dat.concat(ecc));
  }

  const result: number[] = [];
  const maxBlockLen = blocks[0].length;
  for (let i = 0; i < maxBlockLen; i++) {
    for (let j = 0; j < blocks.length; j++) {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) {
        result.push(blocks[j][i]);
      }
    }
  }
  return result;
}

function createMatrix(size: number): boolean[][] {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
}

function drawFunctionPatterns(modules: boolean[][], isFunction: boolean[][], version: number): void {
  const size = modules.length;
  const setFunc = (x: number, y: number, isDark: boolean): void => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = isDark;
    isFunction[y][x] = true;
  };

  // Patrones de sincronización (fila 6 y columna 6)
  for (let i = 0; i < size; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Tres patrones buscadores (7x7) con separador blanco de 1 módulo
  const drawFinder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && y >= 0 && x < size && y < size) {
          setFunc(x, y, dist !== 2 && dist !== 4);
        }
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Patrones de alineación (5x5)
  const alignPos = getAlignmentPatternPositions(version);
  const numAlign = alignPos.length;
  for (let i = 0; i < numAlign; i++) {
    for (let j = 0; j < numAlign; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) {
        continue;
      }
      const cx = alignPos[i];
      const cy = alignPos[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserva de bits de formato (se escriben con la máscara seleccionada)
  for (let i = 0; i <= 5; i++) setFunc(8, i, false);
  setFunc(8, 7, false);
  setFunc(8, 8, false);
  setFunc(7, 8, false);
  for (let i = 9; i < 15; i++) setFunc(14 - i, 8, false);
  for (let i = 0; i < 8; i++) setFunc(size - 1 - i, 8, false);
  for (let i = 8; i < 15; i++) setFunc(8, size - 15 + i, false);
  // Módulo oscuro fijo
  setFunc(8, size - 8, true);

  // Información de versión (versiones >= 7)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const color = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, color);
      setFunc(b, a, color);
    }
  }
}

function drawFormatBits(modules: boolean[][], mask: number): void {
  const size = modules.length;
  const data = (ECC_FORMAT_BITS_L << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  // Copia 1 (alrededor del buscador superior izquierdo)
  for (let i = 0; i <= 5; i++) modules[i][8] = getBit(bits, i);
  modules[7][8] = getBit(bits, 6);
  modules[8][8] = getBit(bits, 7);
  modules[8][7] = getBit(bits, 8);
  for (let i = 9; i < 15; i++) modules[8][14 - i] = getBit(bits, i);

  // Copia 2 (esquinas inferior izquierda y superior derecha)
  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = getBit(bits, i);
  for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = getBit(bits, i);
  modules[size - 8][8] = true;
}

function drawCodewords(modules: boolean[][], isFunction: boolean[][], allCodewords: number[]): void {
  const size = modules.length;
  let bitIndex = 0;
  const totalBits = allCodewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bitIndex < totalBits) {
          modules[y][x] = getBit(allCodewords[bitIndex >>> 3], 7 - (bitIndex & 7));
          bitIndex++;
        }
      }
    }
  }
}

function shouldInvertMask(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return false;
  }
}

function applyMask(modules: boolean[][], isFunction: boolean[][], mask: number): void {
  const size = modules.length;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!isFunction[y][x] && shouldInvertMask(mask, x, y)) {
        modules[y][x] = !modules[y][x];
      }
    }
  }
}

function finderPenaltyCountPatterns(runHistory: number[], size: number): number {
  const n = runHistory[1];
  const core = n > 0 && runHistory[2] === n && runHistory[3] === n * 3 && runHistory[4] === n && runHistory[5] === n;
  let count = 0;
  if (core && runHistory[0] >= n * 4 && runHistory[6] >= n) count++;
  if (core && runHistory[6] >= n * 4 && runHistory[0] >= n) count++;
  return count * (size > 0 ? 1 : 0);
}

function finderPenaltyAddHistory(runLength: number, runHistory: number[], size: number): void {
  if (runHistory[0] === 0) runLength += size;
  runHistory.pop();
  runHistory.unshift(runLength);
}

function getPenaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let result = 0;

  // Regla 1 + 3 por filas
  for (let y = 0; y < size; y++) {
    let runColor = false;
    let runX = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];
    for (let x = 0; x < size; x++) {
      if (modules[y][x] === runColor) {
        runX++;
        if (runX === 5) result += PENALTY_N1;
        else if (runX > 5) result++;
      } else {
        finderPenaltyAddHistory(runX, runHistory, size);
        if (!runColor) result += finderPenaltyCountPatterns(runHistory, size) * PENALTY_N3;
        runColor = modules[y][x];
        runX = 1;
      }
    }
    if (runColor) finderPenaltyAddHistory(runX, runHistory, size);
    result += finderPenaltyCountPatterns(runHistory, size) * PENALTY_N3;
  }

  // Regla 1 + 3 por columnas
  for (let x = 0; x < size; x++) {
    let runColor = false;
    let runY = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];
    for (let y = 0; y < size; y++) {
      if (modules[y][x] === runColor) {
        runY++;
        if (runY === 5) result += PENALTY_N1;
        else if (runY > 5) result++;
      } else {
        finderPenaltyAddHistory(runY, runHistory, size);
        if (!runColor) result += finderPenaltyCountPatterns(runHistory, size) * PENALTY_N3;
        runColor = modules[y][x];
        runY = 1;
      }
    }
    if (runColor) finderPenaltyAddHistory(runY, runHistory, size);
    result += finderPenaltyCountPatterns(runHistory, size) * PENALTY_N3;
  }

  // Regla 2: bloques 2x2 del mismo color
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = modules[y][x];
      if (color === modules[y][x + 1] && color === modules[y + 1][x] && color === modules[y + 1][x + 1]) {
        result += PENALTY_N2;
      }
    }
  }

  // Regla 4: proporción global de módulos oscuros
  let dark = 0;
  for (const row of modules) {
    for (const cell of row) {
      if (cell) dark++;
    }
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  result += Math.max(0, k) * PENALTY_N4;
  return result;
}

export function buildQrSvgModel(text: string): QrSvgModel {
  const bytes = encodeUtf8Bytes(text);
  const version = selectVersion(bytes.length);
  const size = 17 + 4 * version;

  const dataCodewords = encodeDataCodewords(bytes, version);
  const allCodewords = addEccAndInterleave(dataCodewords, version);

  const modules = createMatrix(size);
  const isFunction = createMatrix(size);
  drawFunctionPatterns(modules, isFunction, version);
  drawCodewords(modules, isFunction, allCodewords);

  let bestMask = 0;
  let minPenalty = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(modules, isFunction, mask);
    drawFormatBits(modules, mask);
    const penalty = getPenaltyScore(modules);
    if (penalty < minPenalty) {
      minPenalty = penalty;
      bestMask = mask;
    }
    applyMask(modules, isFunction, mask);
  }
  applyMask(modules, isFunction, bestMask);
  drawFormatBits(modules, bestMask);

  const pathParts: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) {
        pathParts.push(`M${x + QUIET_ZONE},${y + QUIET_ZONE}h1v1h-1z`);
      }
    }
  }

  const totalSize = size + QUIET_ZONE * 2;
  return {
    version,
    size,
    quietZone: QUIET_ZONE,
    totalSize,
    viewBox: `0 0 ${totalSize} ${totalSize}`,
    path: pathParts.join(''),
    modules,
  };
}
