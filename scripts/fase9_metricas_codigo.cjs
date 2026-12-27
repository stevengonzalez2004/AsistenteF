'use strict';

/**
 * Fase 9 — Análisis Estático Real de Métricas de Producto (v2.1.0-BL2)
 * Responsable: Pablo Fernando Jara Vinueza (pjara9@utmachala.edu.ec)
 *
 * Recorre el código fuente real de:
 *   - backend/src/ (*.js)
 *   - frontend/src/app/ (*.ts, excluyendo *.spec.ts, *.test.ts, *.d.ts)
 *   - mobile/lib/ (*.dart, excluyendo *.g.dart, *.freezed.dart, *.mocks.dart, *_test.dart)
 *
 * Calcula medidas directas (LOC físicas, líneas en blanco, comentarios, LOC lógicas, KLOC,
 * funciones, puntos de decisión) e indirectas (Complejidad Ciclomática de McCabe CC,
 * Volumen de Halstead V, Índice de Mantenibilidad IM 0-100, tasa de bloques duplicados K=6
 * y densidad de defectos defectos/KLOC basada en las evidencias reales de Fases 1-8).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REPO_ROOT = path.resolve(__dirname, '..');
const EVIDENCIAS_DIR = path.join(REPO_ROOT, 'evidencias', 'BL2');

const HERRAMIENTA = {
  nombre: 'scripts/fase9_metricas_codigo.cjs',
  version: '1.0.0',
  runtime: `Node.js ${process.version}`,
  dependencias_externas: 'Ninguna (módulos nativos node:fs, node:path, node:crypto)',
};

const REGLAS_ALCANCE = {
  inclusion: [
    { subsistema: 'Backend', patron: 'backend/src/**/*.js', lenguaje: 'JavaScript (Node.js / Express)' },
    { subsistema: 'Frontend', patron: 'frontend/src/app/**/*.ts', lenguaje: 'TypeScript (Angular 20)' },
    { subsistema: 'Mobile', patron: 'mobile/lib/**/*.dart', lenguaje: 'Dart (Flutter)' },
  ],
  exclusion_global_directorios: [
    'node_modules/', 'dist/', 'build/', '.angular/', '.dart_tool/', 'coverage/',
    'tests/', 'backend/tests/', 'mobile/test/', 'mobile/integration_test/', 'scripts/',
  ],
  exclusion_archivos: [
    '*.spec.ts', '*.test.ts', '*.d.ts', '*.spec.js', '*.test.js',
    '*.g.dart', '*.freezed.dart', '*.mocks.dart', '*_test.dart',
  ],
  nota_activos_no_codigo: 'Plantillas Angular (.html) y hojas de estilo (.css/.scss) se contabilizan de forma informativa por separado y NO se suman al KLOC ni a la Complejidad Ciclomática de código fuente.',
};

const CONTROL_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'catch', 'try', 'finally',
  'return', 'throw', 'new', 'typeof', 'instanceof', 'void', 'delete', 'await', 'yield',
  'assert', 'with', 'super', 'this', 'class', 'interface', 'enum', 'extends', 'implements',
  'export', 'import', 'default', 'break', 'continue', 'var', 'let', 'const', 'final',
]);

const HALSTEAD_OPERATOR_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue',
  'return', 'throw', 'try', 'catch', 'finally', 'new', 'typeof', 'instanceof', 'in', 'of',
  'await', 'async', 'yield', 'void', 'delete', 'function', 'class', 'extends', 'implements',
  'const', 'let', 'var', 'final', 'export', 'import', 'require', 'assert', 'is', 'as',
]);

const REGEX_PREV_KEYWORDS = new Set([
  'return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'of', 'new', 'yield', 'await',
]);

function round(n, decimals = 4) {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function csvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function relPosix(absPath) {
  return path.relative(REPO_ROOT, absPath).replace(/\\/g, '/');
}

function shouldSkipDir(name) {
  return new Set([
    'node_modules', 'dist', 'build', '.angular', '.dart_tool', 'coverage',
    '__tests__', 'tests', 'test', 'integration_test',
  ]).has(name);
}

function collectFiles(rootDir, predicate, out = []) {
  if (!fs.existsSync(rootDir)) return out;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (shouldSkipDir(entry.name)) continue;
      collectFiles(full, predicate, out);
    } else if (entry.isFile() && predicate(entry.name, full)) {
      out.push(full);
    }
  }
  return out.sort();
}

function isPrevTokenAllowingRegex(sanitizedCode) {
  const trimmed = sanitizedCode.trimEnd();
  if (!trimmed) return true;
  const last = trimmed[trimmed.length - 1];
  if ('=(,[{!&|?:;~^%+-*<>'.includes(last)) return true;
  const m = /([A-Za-z_$][\w$]*)$/.exec(trimmed);
  if (m && REGEX_PREV_KEYWORDS.has(m[1])) return true;
  return false;
}

/**
 * Escáner léxico carácter a carácter para JS/TS/Dart.
 * Devuelve por cada línea: texto original, código sanitizado (comentarios -> espacios,
 * literales de cadena/regex -> "" o /R/), flags hasCode/hasComment, y array stringLiterals.
 */
function lexSource(source, lang) {
  const rawLines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const text = rawLines.join('\n');
  const n = text.length;

  const cleanChars = [];
  const noCommentChars = [];
  const lineHasCode = new Array(rawLines.length).fill(false);
  const lineHasComment = new Array(rawLines.length).fill(false);
  const stringTokens = []; // { line, token }

  let line = 0;
  let i = 0;
  let currentLineClean = '';

  const pushChar = (ch, isCode = false, isComment = false, origChar = ch) => {
    cleanChars.push(ch);
    noCommentChars.push(isComment && origChar !== '\n' ? ' ' : origChar);
    if (ch === '\n') {
      line += 1;
      currentLineClean = '';
    } else {
      currentLineClean += ch;
      if (isCode && ch.trim() !== '') lineHasCode[line] = true;
      if (isComment && origChar.trim() !== '') lineHasComment[line] = true;
    }
  };

  while (i < n) {
    const ch = text[i];
    const next = i + 1 < n ? text[i + 1] : '';

    // Comentario de línea // o ///
    if (ch === '/' && next === '/') {
      while (i < n && text[i] !== '\n') {
        pushChar(' ', false, true, text[i]);
        i += 1;
      }
      continue;
    }

    // Comentario de bloque /* ... */
    if (ch === '/' && next === '*') {
      pushChar(' ', false, true, '/');
      pushChar(' ', false, true, '*');
      i += 2;
      while (i < n) {
        if (text[i] === '*' && i + 1 < n && text[i + 1] === '/') {
          pushChar(' ', false, true, '*');
          pushChar(' ', false, true, '/');
          i += 2;
          break;
        }
        if (text[i] === '\n') {
          pushChar('\n', false, false, '\n');
        } else {
          pushChar(' ', false, true, text[i]);
        }
        i += 1;
      }
      continue;
    }

    // Triple comilla en Dart (''' o """)
    if (lang === 'dart' && ((ch === "'" && text.slice(i, i + 3) === "'''") || (ch === '"' && text.slice(i, i + 3) === '"""'))) {
      const delim = text.slice(i, i + 3);
      const isRaw = i > 0 && text[i - 1] === 'r';
      const startLine = line;
      let lit = '';
      pushChar('"', true, false, '"');
      lineHasCode[line] = true;
      i += 3;
      while (i < n) {
        if (text.slice(i, i + 3) === delim) {
          i += 3;
          break;
        }
        if (!isRaw && text[i] === '\\' && i + 1 < n) {
          lit += text[i] + text[i + 1];
          if (text[i + 1] === '\n') pushChar('\n', false, false, '\n');
          else noCommentChars.push(text[i], text[i + 1]);
          i += 2;
          continue;
        }
        if (text[i] === '\n') {
          pushChar('\n', false, false, '\n');
          lineHasCode[line] = true;
        } else {
          noCommentChars.push(text[i]);
        }
        lit += text[i];
        i += 1;
      }
      pushChar('"', true, false, '"');
      stringTokens.push({ line: startLine, token: `"${lit.slice(0, 48)}"` });
      continue;
    }

    // Cadena simple o doble
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const isDartRaw = lang === 'dart' && i > 0 && text[i - 1] === 'r';
      const startLine = line;
      let lit = '';
      pushChar('"', true, false, quote);
      i += 1;
      while (i < n) {
        if (!isDartRaw && text[i] === '\\' && i + 1 < n) {
          lit += text[i] + text[i + 1];
          if (text[i + 1] === '\n') pushChar('\n', false, false, '\n');
          else noCommentChars.push(text[i], text[i + 1]);
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          i += 1;
          break;
        }
        if (text[i] === '\n') {
          // Termina por seguridad en cadenas mal cerradas (o multilínea Dart)
          if (lang === 'dart') {
            pushChar('\n', false, false, '\n');
            lineHasCode[line] = true;
            lit += '\n';
            i += 1;
            continue;
          }
          break;
        }
        noCommentChars.push(text[i]);
        lit += text[i];
        i += 1;
      }
      pushChar('"', true, false, quote);
      stringTokens.push({ line: startLine, token: `"${lit.slice(0, 48)}"` });
      continue;
    }

    // Template literal en JS/TS `...`
    if (lang !== 'dart' && ch === '`') {
      const startLine = line;
      let lit = '';
      pushChar('"', true, false, '`');
      i += 1;
      let exprDepth = 0;
      while (i < n) {
        if (text[i] === '\\' && i + 1 < n) {
          lit += text[i] + text[i + 1];
          if (text[i + 1] === '\n') pushChar('\n', false, false, '\n');
          else noCommentChars.push(text[i], text[i + 1]);
          i += 2;
          continue;
        }
        if (exprDepth === 0 && text[i] === '`') {
          i += 1;
          break;
        }
        if (exprDepth === 0 && text[i] === '$' && i + 1 < n && text[i + 1] === '{') {
          exprDepth = 1;
          pushChar(' ', true, false, '${');
          i += 2;
          continue;
        }
        if (exprDepth > 0) {
          if (text[i] === '{') exprDepth += 1;
          else if (text[i] === '}') exprDepth -= 1;
          if (exprDepth === 0) {
            pushChar(' ', true, false, '}');
          } else {
            pushChar(text[i], text[i].trim() !== '', false, text[i]);
          }
          i += 1;
          continue;
        }
        if (text[i] === '\n') {
          pushChar('\n', false, false, '\n');
          lineHasCode[line] = true;
        } else {
          noCommentChars.push(text[i]);
        }
        lit += text[i];
        i += 1;
      }
      pushChar('"', true, false, '`');
      stringTokens.push({ line: startLine, token: `\`${lit.slice(0, 48)}\`` });
      continue;
    }

    // Literal RegExp en JS/TS
    if (lang !== 'dart' && ch === '/' && next !== '/' && next !== '*' && isPrevTokenAllowingRegex(currentLineClean)) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n && text[j] !== '\n') {
        if (text[j] === '\\' && j + 1 < n) {
          j += 2;
          continue;
        }
        if (text[j] === '[') inClass = true;
        else if (text[j] === ']') inClass = false;
        else if (text[j] === '/' && !inClass) {
          closed = true;
          break;
        }
        j += 1;
      }
      if (closed) {
        let k = j + 1;
        while (k < n && /[a-z]/i.test(text[k])) k += 1;
        const regexText = text.slice(i, k);
        pushChar('R', true, false, regexText);
        stringTokens.push({ line, token: regexText.slice(0, 48) });
        i = k;
        continue;
      }
    }

    if (ch === '\n') {
      pushChar('\n', false, false, '\n');
    } else {
      pushChar(ch, ch.trim() !== '', false, ch);
    }
    i += 1;
  }

  const cleanLines = cleanChars.join('').split('\n');
  const noCommentLines = noCommentChars.join('').split('\n');
  const lines = rawLines.map((raw, idx) => ({
    index: idx,
    lineNo: idx + 1,
    raw,
    clean: cleanLines[idx] ?? '',
    noComment: noCommentLines[idx] ?? '',
    hasCode: lineHasCode[idx],
    hasComment: lineHasComment[idx],
  }));

  return { lines, cleanText: cleanLines.join('\n'), stringTokens };
}

/**
 * Cuenta puntos de decisión de McCabe sobre código sanitizado.
 * Incluye: if, for, while, case, catch, &&, ||, ??, y ternario ? ... : ...
 */
function countDecisionPoints(cleanCode) {
  let count = 0;
  const kwRe = /\b(if|for|while|case|catch)\b/g;
  const kwMatches = cleanCode.match(kwRe);
  if (kwMatches) count += kwMatches.length;

  // Operadores lógicos binarios (excluyendo asignaciones compuestas duplicadas)
  const logRe = /&&|\|\||\?\?/g;
  const logMatches = cleanCode.match(logRe);
  if (logMatches) count += logMatches.length;

  // Operador ternario ? ... : ... (descarta ?., ?.., ?[, ??, ?:)
  const len = cleanCode.length;
  for (let i = 0; i < len; i += 1) {
    if (cleanCode[i] !== '?') continue;
    const prev = i > 0 ? cleanCode[i - 1] : '';
    const next = i + 1 < len ? cleanCode[i + 1] : '';
    if (prev === '?' || next === '?' || next === '.' || next === '[') continue;

    // Si tras ? solo hay espacios y luego :, es parámetro/propiedad opcional TS (foo?: T)
    let p = i + 1;
    while (p < len && /\s/.test(cleanCode[p])) p += 1;
    if (p < len && cleanCode[p] === ':') continue;

    // Busca ':' al mismo nivel de paréntesis/corchetes/llaves antes de ';' o cierre exterior
    let depth = 0;
    let foundColon = false;
    for (let j = i + 1; j < len; j += 1) {
      const c = cleanCode[j];
      if (c === '(' || c === '[' || c === '{') depth += 1;
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) break;
        depth -= 1;
      } else if (depth === 0) {
        if (c === ';') break;
        if (c === ':') {
          // Descarta caso donde el ? estaba en tipo anulable dentro de un mapa literal
          const segment = cleanCode.slice(i + 1, j).trim();
          if (segment.length > 0 && !/^[A-Za-z_]\w*$/.test(segment)) {
            foundColon = true;
          } else if (segment.length > 0) {
            // Identificador simple: distinguir "cond ? a : b" vs "Tipo? campo:"
            const afterColon = cleanCode.slice(j + 1, j + 16).trim();
            if (afterColon.length > 0 && !/^[,);}]/.test(afterColon)) {
              foundColon = true;
            }
          }
          break;
        }
      }
    }
    if (foundColon) count += 1;
  }

  return count;
}

/**
 * Calcula operadores y operandos de Halstead sobre código sanitizado.
 */
function computeHalstead(cleanCode, stringCount = 0) {
  const operators = new Map();
  const operands = new Map();
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  const tokenRe = /===|!==|==|!=|<=|>=|=>|&&|\|\||\?\?|\?\.|\+\+|--|\+=|-=|\*=|\/=|\.\.\.|[=+\-*/%<>!&|^~?:.,;()[\]{}]|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?/g;
  let m;
  while ((m = tokenRe.exec(cleanCode)) !== null) {
    const tok = m[0];
    if (/^[A-Za-z_$]/.test(tok)) {
      if (HALSTEAD_OPERATOR_KEYWORDS.has(tok)) bump(operators, tok);
      else bump(operands, tok);
    } else if (/^\d/.test(tok)) {
      bump(operands, tok);
    } else {
      bump(operators, tok);
    }
  }

  if (stringCount > 0) {
    // Cada literal de cadena cuenta como operando real
    operators.set('<literal_str>', (operators.get('<literal_str>') || 0) + 0);
    operands.set('"<STR>"', (operands.get('"<STR>"') || 0) + stringCount);
  }
  operators.delete('<literal_str>');

  let N1 = 0;
  for (const v of operators.values()) N1 += v;
  let N2 = 0;
  for (const v of operands.values()) N2 += v;
  const n1 = operators.size;
  const n2 = operands.size;
  const N = N1 + N2;
  const n = n1 + n2;
  const V = N > 0 && n > 0 ? N * Math.log2(Math.max(n, 2)) : 0;

  return { n1, N1, n2, N2, n, N, volume: round(V, 2) };
}

/**
 * Fórmula oficial SEI / Microsoft Visual Studio normalizada a escala 0-100.
 */
function computeMaintainabilityIndex(volume, cc, sloc) {
  const safeV = Math.max(volume, 1);
  const safeSloc = Math.max(sloc, 1);
  const raw = 171 - 5.2 * Math.log(safeV) - 0.23 * cc - 16.2 * Math.log(safeSloc);
  const norm = Math.max(0, Math.min(100, (raw * 100) / 171));
  return round(norm, 2);
}

/**
 * Encuentra la línea donde se cierra el bloque '{ ... }' iniciado en openOffset.
 */
function findMatchingBraceLine(cleanText, openOffset, lineStarts) {
  let depth = 0;
  for (let i = openOffset; i < cleanText.length; i += 1) {
    if (cleanText[i] === '{') depth += 1;
    else if (cleanText[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return offsetToLine(i, lineStarts);
      }
    }
  }
  return lineStarts.length - 1;
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(offset, lineStarts) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

function detectFunctionNameOnLine(trimmed, lang) {
  if (!trimmed) return null;
  if (/^(?:if|for|while|switch|catch|try|else|do|finally|return|throw|new|case|default)\b/.test(trimmed)) {
    return null;
  }
  // Evita objetos/imports/export default sueltos sin función
  if (/^(?:import|package|part|library|interface|type|enum)\b/.test(trimmed)) return null;

  let m;
  if (lang === 'dart') {
    // Método/función Dart con llave de apertura
    m = /^(?:@[A-Za-z_]\w*(?:\([^)]*\))?\s+)*(?:static\s+|external\s+|abstract\s+|factory\s+|const\s+|late\s+)*(?:[A-Za-z_][\w<>?,\s]*\s+)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*\([^;]*\)\s*(?:async\*?|sync\*)?\s*(?::\s*[^{]+)?\{/.exec(trimmed);
    if (m && !CONTROL_KEYWORDS.has(m[1])) return m[1];
    // Getter Dart
    m = /^(?:[A-Za-z_][\w<>?,\s]*\s+)?get\s+([A-Za-z_]\w*)\s*(?:=>|\{)/.exec(trimmed);
    if (m) return `get ${m[1]}`;
    return null;
  }

  // JS / TS: export/function declaration
  m = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(trimmed);
  if (m && trimmed.includes('{')) return m[1];

  // JS / TS: exports.foo = async (req, res) => { / function(...) {
  m = /^(?:module\.)?exports(?:\.([A-Za-z_$][\w$]*))?\s*=\s*(?:async\s+)?(?:function\*?\s*(?:[A-Za-z_$][\w$]*)?\s*\([^;]*\)|\([^;]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)\s*\{/.exec(trimmed);
  if (m) return m[1] || 'default_export';

  // JS / TS: const/let/var foo = async (...) => { / function(...) {
  m = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\*?\s*\([^;]*\)|\([^;]*\)\s*(?::[^=>]+)?=>|[A-Za-z_$][\w$]*\s*=>)\s*\{/.exec(trimmed);
  if (m) return m[1];

  // JS / TS: router.get('/ruta', ..., async (req, res) => {
  m = /^(?:router|app)\.(get|post|put|patch|delete|use)\s*\(\s*"[^"]*"/.exec(trimmed);
  if (m && trimmed.includes('{')) return `route_${m[1]}`;

  // JS / TS: método de clase/objeto (incluyendo async/static/private/public/protected/override/get/set)
  m = /^(?:(?:public|private|protected|static|async|override|readonly|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^;]*\)\s*(?::[^{=]+)?\{/.exec(trimmed);
  if (m && !CONTROL_KEYWORDS.has(m[1])) {
    // Evita confundir llamadas tipo foo(...) { o expresiones de asignación
    if (!trimmed.startsWith('(') && !trimmed.includes('===') && !trimmed.includes('!==')) {
      return m[1];
    }
  }

  return null;
}

/**
 * Extrae funciones por archivo usando balance de llaves; calcula métricas propias
 * (excluyendo cuerpos de funciones anidadas para evitar doble conteo de CC).
 */
function analyzeFile(absPath, subsistema, lang) {
  const source = fs.readFileSync(absPath, 'utf8');
  const { lines, cleanText, stringTokens } = lexSource(source, lang);
  const lineStarts = buildLineStarts(cleanText);

  const locFisicas = lines.length;
  const lineasBlanco = lines.filter(l => !l.hasCode && !l.hasComment && l.raw.trim() === '').length;
  const lineasComentario = lines.filter(l => !l.hasCode && l.hasComment).length;
  const locLogicas = lines.filter(l => l.hasCode).length;

  const strByLine = new Map();
  for (const st of stringTokens) {
    strByLine.set(st.line, (strByLine.get(st.line) || 0) + 1);
  }

  // Detecta funciones/métodos con cuerpo '{ ... }'
  const rawFuncs = [];
  for (const l of lines) {
    if (!l.hasCode) continue;
    const trimmed = l.clean.trim();
    const fnName = detectFunctionNameOnLine(trimmed, lang);
    if (!fnName) continue;
    const bracePos = l.clean.lastIndexOf('{');
    if (bracePos === -1) continue;
    const openOffset = lineStarts[l.index] + bracePos;
    const endIdx = findMatchingBraceLine(cleanText, openOffset, lineStarts);
    rawFuncs.push({
      nombre: fnName,
      startIdx: l.index,
      endIdx: Math.max(l.index, endIdx),
    });
  }

  // Asigna cada línea a la función más interna que la contiene (para evitar doble conteo)
  const ownerFuncIdx = new Array(lines.length).fill(-1);
  const sortedBySpan = rawFuncs
    .map((f, idx) => ({ ...f, idx, span: f.endIdx - f.startIdx }))
    .sort((a, b) => a.span - b.span); // más corta primero

  for (const f of sortedBySpan) {
    for (let li = f.startIdx; li <= f.endIdx; li += 1) {
      if (ownerFuncIdx[li] === -1) ownerFuncIdx[li] = f.idx;
    }
  }

  const funciones = rawFuncs.map((f, idx) => {
    const ownLines = lines.filter(l => ownerFuncIdx[l.index] === idx);
    const ownCode = ownLines.map(l => l.clean).join('\n');
    const ownSloc = ownLines.filter(l => l.hasCode).length || 1;
    const ownDecisions = countDecisionPoints(ownCode);
    const ownCc = ownDecisions + 1;
    const ownStrCount = ownLines.reduce((acc, l) => acc + (strByLine.get(l.index) || 0), 0);
    const ownHalstead = computeHalstead(ownCode, ownStrCount);
    const ownIm = computeMaintainabilityIndex(ownHalstead.volume, ownCc, ownSloc);
    return {
      subsistema,
      archivo: relPosix(absPath),
      nombre: f.nombre,
      linea_inicio: f.startIdx + 1,
      linea_fin: f.endIdx + 1,
      loc_logicas: ownSloc,
      puntos_decision: ownDecisions,
      cc: ownCc,
      halstead_volumen: ownHalstead.volume,
      im_0_100: ownIm,
    };
  });

  // Métricas a nivel archivo completo
  const puntosDecisionArchivo = countDecisionPoints(cleanText);
  const ccArchivo = puntosDecisionArchivo + 1;
  const halsteadArchivo = computeHalstead(cleanText, stringTokens.length);
  const imArchivoDirecto = computeMaintainabilityIndex(halsteadArchivo.volume, ccArchivo, Math.max(locLogicas, 1));

  // Promedio ponderado por SLOC de funciones (estándar práctico cuando existen funciones)
  let imPonderado = imArchivoDirecto;
  if (funciones.length > 0) {
    const sumSloc = funciones.reduce((s, f) => s + f.loc_logicas, 0);
    if (sumSloc > 0) {
      imPonderado = round(funciones.reduce((s, f) => s + f.im_0_100 * f.loc_logicas, 0) / sumSloc, 2);
    }
  }

  const ccPromedioFunc = funciones.length > 0
    ? round(funciones.reduce((s, f) => s + f.cc, 0) / funciones.length, 2)
    : ccArchivo;
  const ccMaxFunc = funciones.length > 0
    ? Math.max(...funciones.map(f => f.cc))
    : ccArchivo;
  const funcionesCriticas = funciones.filter(f => f.cc > 15).length;

  // Líneas lógicas normalizadas para detección de duplicados (conservando literales reales, sin comentarios)
  const normLinesForDup = [];
  for (const l of lines) {
    if (!l.hasCode) continue;
    const norm = l.noComment.replace(/\s+/g, ' ').trim();
    if (!norm || norm.length < 4) continue;
    if (/^[\s{}()[\],;]+$/.test(norm)) continue;
    if (/^(?:import|export|package|part)\b/.test(norm)) continue;
    if (/\brequire\s*\(/.test(norm) && !norm.includes('{')) continue;
    normLinesForDup.push({ lineNo: l.lineNo, text: norm });
  }

  return {
    subsistema,
    archivo: relPosix(absPath),
    lenguaje: lang,
    loc_fisicas: locFisicas,
    lineas_blanco: lineasBlanco,
    lineas_comentario: lineasComentario,
    loc_logicas: locLogicas,
    kloc: round(locLogicas / 1000, 4),
    kloc_fisicas: round(locFisicas / 1000, 4),
    sentencias_logicas: (cleanText.match(/;/g) || []).length + (cleanText.match(/\b(if|for|while|switch|catch)\b/g) || []).length,
    cantidad_funciones: funciones.length,
    puntos_decision: puntosDecisionArchivo,
    cc_archivo: ccArchivo,
    cc_promedio_func: ccPromedioFunc,
    cc_max_func: ccMaxFunc,
    funciones_cc_mayor_15: funcionesCriticas,
    halstead: halsteadArchivo,
    im_archivo_directo_0_100: imArchivoDirecto,
    im_ponderado_func_0_100: imPonderado,
    lineas_duplicadas: 0,
    tasa_duplicacion_pct: 0,
    _normLinesForDup: normLinesForDup,
    _funciones: funciones,
  };
}

/**
 * Detección real de bloques duplicados con ventana deslizante K=6 líneas lógicas normalizadas.
 */
function detectDuplicates(fileRecords, windowSize = 6) {
  const hashMap = new Map(); // sha256 -> Array<{ fileIdx, lineNos, sample }>

  fileRecords.forEach((rec, fileIdx) => {
    const arr = rec._normLinesForDup;
    for (let i = 0; i <= arr.length - windowSize; i += 1) {
      const slice = arr.slice(i, i + windowSize);
      const joined = slice.map(s => s.text).join('\n');
      const hash = crypto.createHash('sha256').update(joined).digest('hex');
      if (!hashMap.has(hash)) hashMap.set(hash, []);
      hashMap.get(hash).push({
        fileIdx,
        lineNos: slice.map(s => s.lineNo),
        sample: slice.map(s => s.text).join(' | ').slice(0, 140),
      });
    }
  });

  const dupLineSets = fileRecords.map(() => new Set());
  const repeatedGroups = [];

  for (const [hash, occurrences] of hashMap.entries()) {
    if (occurrences.length < 2) continue;
    for (const occ of occurrences) {
      const s = dupLineSets[occ.fileIdx];
      for (const ln of occ.lineNos) s.add(ln);
    }
    const archivosInvolucrados = [...new Set(occurrences.map(o => fileRecords[o.fileIdx].archivo))];
    repeatedGroups.push({
      hash_corto: hash.slice(0, 12),
      ocurrencias: occurrences.length,
      archivos: archivosInvolucrados,
      muestra: occurrences[0].sample,
    });
  }

  let totalDupLines = 0;
  fileRecords.forEach((rec, idx) => {
    const dupCount = Math.min(dupLineSets[idx].size, rec.loc_logicas);
    rec.lineas_duplicadas = dupCount;
    rec.tasa_duplicacion_pct = rec.loc_logicas > 0 ? round((dupCount / rec.loc_logicas) * 100, 2) : 0;
    totalDupLines += dupCount;
  });

  repeatedGroups.sort((a, b) => b.ocurrencias - a.ocurrencias);

  return {
    ventana_lineas_logicas: windowSize,
    bloques_unicos_repetidos: repeatedGroups.length,
    lineas_duplicadas_totales: totalDupLines,
    principales_grupos: repeatedGroups.slice(0, 10),
  };
}

/**
 * Lee dinámicamente los artefactos de Fases 1-8 para calcular la densidad real de defectos.
 */
function loadDefectDensity(totalKloc) {
  const f4Path = path.join(REPO_ROOT, 'docs', 'formal', 'fase4_especificacion_formal.json');
  const f5Path = path.join(REPO_ROOT, 'evidencias', 'BL1', 'fase5_matriz_verificacion.json');
  const f7Path = path.join(REPO_ROOT, 'evidencias', 'BL1', 'fase7_trazabilidad_cambios.json');
  const f1Path = path.join(REPO_ROOT, 'evidencias', 'BL1', 'fase1_seguridad_matrices.json');
  const f3Path = path.join(REPO_ROOT, 'evidencias', 'BL1', 'fase3_cleanroom_certificacion.json');
  const f8Path = path.join(REPO_ROOT, 'docs', 'proyecto-final', 'fase8_control_cambios_ccb.json');

  const f4 = JSON.parse(fs.readFileSync(f4Path, 'utf8'));
  const f5 = JSON.parse(fs.readFileSync(f5Path, 'utf8'));
  const f7 = JSON.parse(fs.readFileSync(f7Path, 'utf8'));
  const f1 = JSON.parse(fs.readFileSync(f1Path, 'utf8'));
  const f3 = JSON.parse(fs.readFileSync(f3Path, 'utf8'));
  const f8 = JSON.parse(fs.readFileSync(f8Path, 'utf8'));

  const ambiguedades = f4.ambiguedades_e_inconsistencias?.ambiguedades_resueltas || [];
  const inconsistencias = f4.ambiguedades_e_inconsistencias?.inconsistencias_resueltas || [];
  const violacionesV1 = (f5.propiedades || []).filter(p => p.dictamen_v1 === 'NO CUMPLE');
  const defectosGit = (f7.cambios || []).filter(c => ['CHG-007', 'CHG-012'].includes(c.Cambio_ID));

  const registroDefectosTecnicos = [
    ...inconsistencias.map(x => ({
      id: x.id,
      fase: 'Fase 4',
      categoria: 'Inconsistencia formal de especificación',
      descripcion: `Conflicto de quórum de administradores (${(x.requisitos || []).join(', ')})`,
      estado: 'RESUELTO_EN_BL1',
      fuente: 'docs/formal/fase4_especificacion_formal.json',
    })),
    ...violacionesV1.map(x => ({
      id: x.id,
      fase: 'Fase 5',
      categoria: 'Incidente contradictorio / Safety-Invariante',
      descripcion: `${x.propiedad} (${x.requisito}) — ${x.resultado_v1}`,
      estado: 'RESUELTO_EN_BL1',
      fuente: 'evidencias/BL1/fase5_matriz_verificacion.json',
    })),
    ...defectosGit.map(x => ({
      id: x.Cambio_ID,
      fase: 'Fases 6-7',
      categoria: x.Cambio_ID === 'CHG-007' ? 'Defecto CI / OOM concurrencia PGlite' : 'Conflicto sintáctico/semántico de integración Git',
      descripcion: `${x.Revision} — commit ${x.Commit_SHA_Real} (${x.Artefacto})`,
      estado: 'RESUELTO_EN_BL1',
      fuente: 'evidencias/BL1/fase7_trazabilidad_cambios.json',
    })),
  ];

  const defectosTecnicosCount = registroDefectosTecnicos.length;
  const ambiguedadesCount = ambiguedades.length;
  const totalAnomaliasCiclo = defectosTecnicosCount + ambiguedadesCount;
  const defectosResidualesBl2 =
    (f1.metadatos?.resumen_ejecucion?.fallidos || 0) +
    (f3.resultados_estadisticos?.global?.fallos || 0) +
    (f5.resumen_exploracion?.v2_corregido?.violaciones_totales || 0);

  return {
    nota_metodologica: 'Calculada dinámicamente desde artefactos reales de Fases 1-8 sobre el KLOC lógico total medido en v2.1.0-BL2. No incluye defectos históricos de auditoría V0 previos al repositorio actual.',
    defectos_tecnicos_corregidos: defectosTecnicosCount,
    ambiguedades_requisitos_eliminadas: ambiguedadesCount,
    total_anomalias_ciclo_pre_liberacion: totalAnomaliasCiclo,
    defectos_residuales_abiertos_bl2: defectosResidualesBl2,
    dre_eficiencia_eliminacion_pct: totalAnomaliasCiclo > 0
      ? round(((totalAnomaliasCiclo - defectosResidualesBl2) / totalAnomaliasCiclo) * 100, 2)
      : 100,
    densidad_defectos_tecnicos_por_kloc: totalKloc > 0 ? round(defectosTecnicosCount / totalKloc, 4) : 0,
    densidad_anomalias_totales_por_kloc: totalKloc > 0 ? round(totalAnomaliasCiclo / totalKloc, 4) : 0,
    densidad_defectos_residuales_por_kloc: totalKloc > 0 ? round(defectosResidualesBl2 / totalKloc, 4) : 0,
    cambios_evolutivos_ccb_bl2: (f8.matriz_cambios || []).length,
    registro_defectos_tecnicos: registroDefectosTecnicos,
    registro_ambiguedades_fase4: ambiguedades.map(a => ({ id: a.id, requisito: a.requisito, enunciado_original: a.enunciado_original })),
  };
}

function summarizeSubsystem(name, records, funcs) {
  const archivos = records.length;
  const locFisicas = records.reduce((s, r) => s + r.loc_fisicas, 0);
  const lineasBlanco = records.reduce((s, r) => s + r.lineas_blanco, 0);
  const lineasComentario = records.reduce((s, r) => s + r.lineas_comentario, 0);
  const locLogicas = records.reduce((s, r) => s + r.loc_logicas, 0);
  const kloc = round(locLogicas / 1000, 4);
  const puntosDecision = records.reduce((s, r) => s + r.puntos_decision, 0);
  const totalFunciones = funcs.length;
  const ccPromedioFunc = totalFunciones > 0
    ? round(funcs.reduce((s, f) => s + f.cc, 0) / totalFunciones, 2)
    : 0;
  const ccPromedioArchivo = archivos > 0
    ? round(records.reduce((s, r) => s + r.cc_archivo, 0) / archivos, 2)
    : 0;
  const ccMaximaFunc = totalFunciones > 0 ? Math.max(...funcs.map(f => f.cc)) : 0;
  const ccMaximaArchivo = archivos > 0 ? Math.max(...records.map(r => r.cc_archivo)) : 0;
  const funcionesCriticas = funcs.filter(f => f.cc > 15).length;
  const archivosConFuncCritica = records.filter(r => r.funciones_cc_mayor_15 > 0).length;
  const archivosCcTotalMayor15 = records.filter(r => r.cc_archivo > 15).length;
  const imPromedioArchivos = archivos > 0
    ? round(records.reduce((s, r) => s + r.im_archivo_directo_0_100, 0) / archivos, 2)
    : 0;
  const imPonderadoFunc = totalFunciones > 0
    ? round(
      funcs.reduce((s, f) => s + f.im_0_100 * f.loc_logicas, 0) /
      funcs.reduce((s, f) => s + f.loc_logicas, 0),
      2
    )
    : imPromedioArchivos;
  const imPonderadoArchivo = locLogicas > 0
    ? round(records.reduce((s, r) => s + r.im_archivo_directo_0_100 * r.loc_logicas, 0) / locLogicas, 2)
    : 0;
  const lineasDuplicadas = records.reduce((s, r) => s + r.lineas_duplicadas, 0);

  return {
    subsistema: name,
    archivos,
    loc_fisicas: locFisicas,
    lineas_blanco: lineasBlanco,
    lineas_comentario: lineasComentario,
    loc_logicas: locLogicas,
    kloc,
    kloc_fisicas: round(locFisicas / 1000, 4),
    funciones: totalFunciones,
    puntos_decision: puntosDecision,
    cc_promedio_por_funcion: ccPromedioFunc,
    cc_promedio_por_archivo: ccPromedioArchivo,
    cc_maxima_funcion: ccMaximaFunc,
    cc_maxima_archivo: ccMaximaArchivo,
    funciones_criticas_cc_mayor_15: funcionesCriticas,
    pct_funciones_criticas: totalFunciones > 0 ? round((funcionesCriticas / totalFunciones) * 100, 2) : 0,
    archivos_con_funcion_critica_cc_mayor_15: archivosConFuncCritica,
    pct_modulos_criticos_funcion_cc_mayor_15: archivos > 0 ? round((archivosConFuncCritica / archivos) * 100, 2) : 0,
    archivos_cc_total_mayor_15: archivosCcTotalMayor15,
    pct_archivos_cc_total_mayor_15: archivos > 0 ? round((archivosCcTotalMayor15 / archivos) * 100, 2) : 0,
    im_promedio_archivos_0_100: imPromedioArchivos,
    im_ponderado_sloc_archivo_0_100: imPonderadoArchivo,
    im_ponderado_funciones_0_100: imPonderadoFunc,
    lineas_duplicadas: lineasDuplicadas,
    tasa_duplicacion_pct: locLogicas > 0 ? round((lineasDuplicadas / locLogicas) * 100, 2) : 0,
  };
}

function main() {
  fs.mkdirSync(EVIDENCIAS_DIR, { recursive: true });

  const backendFiles = collectFiles(
    path.join(REPO_ROOT, 'backend', 'src'),
    name => name.endsWith('.js') && !name.endsWith('.test.js') && !name.endsWith('.spec.js')
  );
  const frontendFiles = collectFiles(
    path.join(REPO_ROOT, 'frontend', 'src', 'app'),
    name => name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')
  );
  const mobileFiles = collectFiles(
    path.join(REPO_ROOT, 'mobile', 'lib'),
    name => name.endsWith('.dart') && !name.endsWith('.g.dart') && !name.endsWith('.freezed.dart') && !name.endsWith('.mocks.dart') && !name.endsWith('_test.dart')
  );

  // Conteo informativo aparte de plantillas/estilos Angular (NO mezclado en KLOC de código)
  const htmlFiles = collectFiles(path.join(REPO_ROOT, 'frontend', 'src', 'app'), name => name.endsWith('.html'));
  const cssFiles = collectFiles(path.join(REPO_ROOT, 'frontend', 'src', 'app'), name => name.endsWith('.css') || name.endsWith('.scss'));
  const countLinesQuick = files => files.reduce((s, f) => s + fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').split('\n').length, 0);

  const records = [
    ...backendFiles.map(f => analyzeFile(f, 'Backend', 'js')),
    ...frontendFiles.map(f => analyzeFile(f, 'Frontend', 'ts')),
    ...mobileFiles.map(f => analyzeFile(f, 'Mobile', 'dart')),
  ];

  const dupInfo = detectDuplicates(records, 6);
  const allFuncs = records.flatMap(r => r._funciones);

  const subsistemas = [
    summarizeSubsystem('Backend', records.filter(r => r.subsistema === 'Backend'), allFuncs.filter(f => f.subsistema === 'Backend')),
    summarizeSubsystem('Frontend', records.filter(r => r.subsistema === 'Frontend'), allFuncs.filter(f => f.subsistema === 'Frontend')),
    summarizeSubsystem('Mobile', records.filter(r => r.subsistema === 'Mobile'), allFuncs.filter(f => f.subsistema === 'Mobile')),
  ];

  const globalSummary = summarizeSubsystem('TOTAL', records, allFuncs);
  const densidadDefectos = loadDefectDensity(globalSummary.kloc);

  const top10Funciones = [...allFuncs]
    .sort((a, b) => b.cc - a.cc || b.loc_logicas - a.loc_logicas)
    .slice(0, 10);

  const top10Archivos = [...records]
    .sort((a, b) => b.cc_archivo - a.cc_archivo || b.loc_logicas - a.loc_logicas)
    .slice(0, 10)
    .map(r => ({
      subsistema: r.subsistema,
      archivo: r.archivo,
      loc_logicas: r.loc_logicas,
      funciones: r.cantidad_funciones,
      puntos_decision: r.puntos_decision,
      cc_archivo: r.cc_archivo,
      cc_max_func: r.cc_max_func,
      funciones_cc_mayor_15: r.funciones_cc_mayor_15,
      im_ponderado_func_0_100: r.im_ponderado_func_0_100,
      im_archivo_directo_0_100: r.im_archivo_directo_0_100,
    }));

  const detalleArchivos = records.map(r => ({
    subsistema: r.subsistema,
    archivo: r.archivo,
    lenguaje: r.lenguaje,
    loc_fisicas: r.loc_fisicas,
    lineas_blanco: r.lineas_blanco,
    lineas_comentario: r.lineas_comentario,
    loc_logicas: r.loc_logicas,
    kloc: r.kloc,
    funciones: r.cantidad_funciones,
    puntos_decision: r.puntos_decision,
    cc_archivo: r.cc_archivo,
    cc_promedio_func: r.cc_promedio_func,
    cc_max_func: r.cc_max_func,
    funciones_cc_mayor_15: r.funciones_cc_mayor_15,
    halstead_volumen: r.halstead.volume,
    im_archivo_directo_0_100: r.im_archivo_directo_0_100,
    im_ponderado_func_0_100: r.im_ponderado_func_0_100,
    lineas_duplicadas: r.lineas_duplicadas,
    tasa_duplicacion_pct: r.tasa_duplicacion_pct,
  }));

  const output = {
    metadatos: {
      linea_base: 'v2.1.0-BL2',
      fase: 'Fase 9 — Métricas de Producto y Análisis Estático',
      responsable: 'Pablo Fernando Jara Vinueza',
      correo: 'pjara9@utmachala.edu.ec',
      fecha_iso: new Date().toISOString(),
      herramienta: HERRAMIENTA,
    },
    reglas_alcance: REGLAS_ALCANCE,
    activos_no_codigo_informativo: {
      angular_templates_html: { archivos: htmlFiles.length, lineas_fisicas: countLinesQuick(htmlFiles) },
      angular_styles_css_scss: { archivos: cssFiles.length, lineas_fisicas: countLinesQuick(cssFiles) },
    },
    definicion_im: {
      nombre: 'Índice de Mantenibilidad (SEI / Microsoft Visual Studio normalizado)',
      escala: '0–100 (mayor es mejor)',
      formula: 'IM = max(0, min(100, ((171 - 5.2 * ln(max(V, 1)) - 0.23 * CC - 16.2 * ln(max(SLOC, 1))) * 100) / 171))',
      variables: {
        V: 'Volumen de Halstead = (N1 + N2) * log2(max(n1 + n2, 2))',
        CC: 'Complejidad Ciclomática de McCabe = puntos_decision + 1',
        SLOC: 'Líneas lógicas de código (excluyendo blanco y comentarios puros)',
      },
      umbrales: {
        alta_mantenibilidad: '>= 65',
        moderada_aceptable: '40–64.99',
        refactorizacion_prioritaria: '< 40',
        referencia_critica_vs: '< 20 (umbral rojo Microsoft Visual Studio)',
      },
      herramienta: `${HERRAMIENTA.nombre} v${HERRAMIENTA.version} (${HERRAMIENTA.runtime})`,
    },
    resumen_global: globalSummary,
    resumen_por_subsistema: subsistemas,
    duplicacion: dupInfo,
    densidad_defectos: densidadDefectos,
    top_10_funciones_mas_complejas: top10Funciones,
    top_10_archivos_mas_complejos: top10Archivos,
    archivos: detalleArchivos,
  };

  const jsonPath = path.join(EVIDENCIAS_DIR, 'fase9_metricas_codigo.json');
  fs.writeFileSync(jsonPath, JSON.stringify(output, null, 2), 'utf8');

  // CSV limpio: una fila por archivo analizado
  const csvHeader = [
    'Subsistema', 'Archivo', 'LOC_Fisicas', 'Lineas_Blanco', 'Lineas_Comentario',
    'LOC_Logicas', 'KLOC', 'Funciones', 'Puntos_Decision', 'CC_Archivo',
    'CC_Promedio_Func', 'CC_Max_Func', 'Funciones_CC_Mayor_15', 'Halstead_Volumen',
    'Indice_Mantenibilidad_0_100', 'Lineas_Duplicadas', 'Tasa_Duplicacion_Pct',
  ];
  const csvRows = detalleArchivos.map(r => [
    r.subsistema, r.archivo, r.loc_fisicas, r.lineas_blanco, r.lineas_comentario,
    r.loc_logicas, r.kloc, r.funciones, r.puntos_decision, r.cc_archivo,
    r.cc_promedio_func, r.cc_max_func, r.funciones_cc_mayor_15, r.halstead_volumen,
    r.im_ponderado_func_0_100, r.lineas_duplicadas, r.tasa_duplicacion_pct,
  ].map(csvCell).join(','));
  const csvPath = path.join(EVIDENCIAS_DIR, 'fase9_metricas_modulos.csv');
  fs.writeFileSync(csvPath, [csvHeader.join(','), ...csvRows].join('\n') + '\n', 'utf8');

  console.log('=== FASE 9 — MÉTRICAS DE PRODUCTO COMPLETADAS ===');
  console.log(`Archivos analizados : ${globalSummary.archivos} (Backend=${subsistemas[0].archivos}, Frontend=${subsistemas[1].archivos}, Mobile=${subsistemas[2].archivos})`);
  console.log(`LOC físicas / lógicas: ${globalSummary.loc_fisicas} / ${globalSummary.loc_logicas} (KLOC=${globalSummary.kloc})`);
  console.log(`Funciones / CC prom : ${globalSummary.funciones} / ${globalSummary.cc_promedio_por_funcion} (CC máx func=${globalSummary.cc_maxima_funcion}, CC>15=${globalSummary.funciones_criticas_cc_mayor_15} [${globalSummary.pct_funciones_criticas}%])`);
  console.log(`Módulos con CC>15   : ${globalSummary.archivos_con_funcion_critica_cc_mayor_15}/${globalSummary.archivos} (${globalSummary.pct_modulos_criticos_funcion_cc_mayor_15}%)`);
  console.log(`IM ponderado func   : ${globalSummary.im_ponderado_funciones_0_100}/100 | Duplicación (K=6): ${globalSummary.tasa_duplicacion_pct}% (${globalSummary.lineas_duplicadas} líneas)`);
  console.log(`Densidad defectos   : técnicos=${densidadDefectos.densidad_defectos_tecnicos_por_kloc} def/KLOC (${densidadDefectos.defectos_tecnicos_corregidos}), residuales BL2=${densidadDefectos.densidad_defectos_residuales_por_kloc} def/KLOC`);
  console.log(`Salidas generadas   : ${relPosix(jsonPath)}, ${relPosix(csvPath)}`);
}

main();
