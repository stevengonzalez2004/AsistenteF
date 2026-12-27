'use strict';
const crypto = require('node:crypto');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const HKDF_SALT = 'asistente-financiero-mfa-salt-v1';
const HKDF_INFO_ENC = 'mfa-totp-aes-256-gcm';
const HKDF_INFO_RECOVERY = 'mfa-recovery-hmac-sha256';
const DEFAULT_ISSUER = 'AsistenteFinanciero';
const DEFAULT_PERIOD = 30;
const DEFAULT_DIGITS = 6;
const ENCRYPTED_PREFIX = 'v1';

/**
 * Codifica un Buffer en Base32 RFC 4648 (sin padding '=').
 * @param {Buffer|Uint8Array} input
 * @returns {string}
 */
function base32Encode(input) {
    const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
    if (buffer.length === 0) return '';
    let bits = 0;
    let value = 0;
    let output = '';
    for (let i = 0; i < buffer.length; i += 1) {
        value = (value << 8) | buffer[i];
        bits += 8;
        while (bits >= 5) {
            output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) {
        output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }
    return output;
}

/**
 * Decodifica una cadena Base32 RFC 4648 a Buffer.
 * @param {string} input
 * @returns {Buffer}
 */
function base32Decode(input) {
    if (typeof input !== 'string') {
        throw new Error('Secreto Base32 inválido.');
    }
    const cleaned = input.replace(/\s+/g, '').replace(/=+$/g, '').toUpperCase();
    if (!cleaned.length) {
        throw new Error('Secreto Base32 vacío.');
    }
    let bits = 0;
    let value = 0;
    const bytes = [];
    for (let i = 0; i < cleaned.length; i += 1) {
        const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
        if (idx === -1) {
            throw new Error(`Carácter Base32 inválido: ${cleaned[i]}`);
        }
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 0xff);
            bits -= 8;
        }
    }
    return Buffer.from(bytes);
}

/**
 * Genera un secreto aleatorio criptográficamente seguro en Base32.
 * 20 bytes = 160 bits recomendados por RFC 4226/6238 para HMAC-SHA1.
 * @param {number} [numBytes=20]
 * @returns {string}
 */
function generateBase32Secret(numBytes = 20) {
    return base32Encode(crypto.randomBytes(numBytes));
}

/**
 * Calcula el paso de tiempo (counter) para TOTP.
 * @param {number} [timestampMs=Date.now()]
 * @param {number} [period=30]
 * @returns {number}
 */
function getCounter(timestampMs = Date.now(), period = DEFAULT_PERIOD) {
    return Math.floor(timestampMs / 1000 / period);
}

/**
 * Genera un código TOTP HMAC-SHA1 (RFC 6238).
 * @param {string} secretBase32
 * @param {object} [options]
 * @param {number} [options.step]
 * @param {number} [options.timestampMs]
 * @param {number} [options.period=30]
 * @param {number} [options.digits=6]
 * @returns {string}
 */
function generateTotp(secretBase32, options = {}) {
    const period = options.period ?? DEFAULT_PERIOD;
    const digits = options.digits ?? DEFAULT_DIGITS;
    const step = options.step !== undefined ? options.step : getCounter(options.timestampMs ?? Date.now(), period);
    const key = base32Decode(secretBase32);

    const counterBuf = Buffer.alloc(8);
    counterBuf.writeBigUInt64BE(BigInt(step));

    const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const binary =
        ((hmac[offset] & 0x7f) << 24) |
        ((hmac[offset + 1] & 0xff) << 16) |
        ((hmac[offset + 2] & 0xff) << 8) |
        (hmac[offset + 3] & 0xff);

    const mod = 10 ** digits;
    return String(binary % mod).padStart(digits, '0');
}

/**
 * Compara dos cadenas en tiempo constante cuando tienen la misma longitud.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function safeEqualString(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifica un código TOTP de 6 dígitos con tolerancia ±window y protección anti-replay opcional.
 * @param {string} secretBase32
 * @param {string} code
 * @param {object} [options]
 * @param {number} [options.window=1]
 * @param {number} [options.timestampMs=Date.now()]
 * @param {number} [options.period=30]
 * @param {number} [options.digits=6]
 * @param {number|string|null} [options.lastStep=null]
 * @returns {{ valid: boolean, step: number | null, replayed: boolean }}
 */
function verifyTotp(secretBase32, code, options = {}) {
    const window = options.window ?? 1;
    const period = options.period ?? DEFAULT_PERIOD;
    const digits = options.digits ?? DEFAULT_DIGITS;
    const lastStepRaw = options.lastStep;
    const hasLastStep = lastStepRaw !== null && lastStepRaw !== undefined && String(lastStepRaw).trim() !== '';
    const lastStep = hasLastStep ? Number(lastStepRaw) : null;

    if (typeof code !== 'string') {
        return { valid: false, step: null, replayed: false };
    }
    const normalized = code.trim();
    const pattern = new RegExp(`^\\d{${digits}}$`);
    if (!pattern.test(normalized)) {
        return { valid: false, step: null, replayed: false };
    }

    const currentStep = getCounter(options.timestampMs ?? Date.now(), period);
    let matchedStep = null;
    let replayed = false;

    for (let delta = -window; delta <= window; delta += 1) {
        const candidateStep = currentStep + delta;
        if (candidateStep < 0) continue;
        const expected = generateTotp(secretBase32, { step: candidateStep, period, digits });
        if (safeEqualString(expected, normalized)) {
            if (hasLastStep && Number.isFinite(lastStep) && candidateStep <= lastStep) {
                replayed = true;
            } else {
                matchedStep = candidateStep;
            }
        }
    }

    if (matchedStep !== null) {
        return { valid: true, step: matchedStep, replayed: false };
    }
    return { valid: false, step: null, replayed };
}

/**
 * Construye la URI estándar otpauth:// para aplicaciones autenticadoras.
 * @param {string} correo
 * @param {string} secretBase32
 * @param {string} [issuer='AsistenteFinanciero']
 * @returns {string}
 */
function buildOtpAuthUri(correo, secretBase32, issuer = DEFAULT_ISSUER) {
    const safeIssuer = encodeURIComponent(issuer);
    const label = `${safeIssuer}:${encodeURIComponent(String(correo || '').trim())}`;
    const params = new URLSearchParams({
        secret: secretBase32,
        issuer,
        algorithm: 'SHA1',
        digits: String(DEFAULT_DIGITS),
        period: String(DEFAULT_PERIOD),
    });
    return `otpauth://totp/${label}?${params.toString()}`;
}

/**
 * Deriva una clave simétrica de 32 bytes con HKDF-SHA256 a partir de
 * MFA_ENCRYPTION_KEY o JWT_SECRET.
 * @param {string} info
 * @returns {Buffer}
 */
function deriveKey(info) {
    const master = process.env.MFA_ENCRYPTION_KEY || process.env.JWT_SECRET;
    if (!master) {
        throw new Error('Configura MFA_ENCRYPTION_KEY o JWT_SECRET antes de operar con MFA.');
    }
    const derived = crypto.hkdfSync('sha256', Buffer.from(master, 'utf8'), Buffer.from(HKDF_SALT, 'utf8'), Buffer.from(info, 'utf8'), 32);
    return Buffer.from(derived);
}

/**
 * Cifra un secreto TOTP en Base32 con AES-256-GCM.
 * Formato persistido: v1:<iv_base64>:<authTag_base64>:<ciphertext_base64>
 * @param {string} plaintext
 * @returns {string}
 */
function encryptSecret(plaintext) {
    if (typeof plaintext !== 'string' || !plaintext.length) {
        throw new Error('El secreto MFA a cifrar es inválido.');
    }
    const key = deriveKey(HKDF_INFO_ENC);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${ENCRYPTED_PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

/**
 * Descifra un secreto TOTP cifrado previamente con encryptSecret.
 * @param {string} payload
 * @returns {string}
 */
function decryptSecret(payload) {
    if (typeof payload !== 'string' || !payload.length) {
        throw new Error('Secreto MFA cifrado inválido.');
    }
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== ENCRYPTED_PREFIX) {
        throw new Error('Formato de secreto MFA cifrado no reconocido.');
    }
    const key = deriveKey(HKDF_INFO_ENC);
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString('utf8');
}

/**
 * Genera códigos de respaldo de un solo uso con formato XXXX-XXXX.
 * @param {number} [count=8]
 * @returns {string[]}
 */
function generateRecoveryCodes(count = 8) {
    const codes = [];
    for (let i = 0; i < count; i += 1) {
        let raw = '';
        for (let j = 0; j < 8; j += 1) {
            raw += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
        }
        codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
    }
    return codes;
}

/**
 * Normaliza un código de respaldo eliminando guiones y espacios.
 * @param {string} code
 * @returns {string|null}
 */
function normalizeRecoveryCode(code) {
    if (typeof code !== 'string') return null;
    const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return cleaned.length === 8 ? cleaned : null;
}

/**
 * Calcula el hash HMAC-SHA256 de un código de respaldo normalizado.
 * @param {string} code
 * @returns {string}
 */
function hashRecoveryCode(code) {
    const normalized = normalizeRecoveryCode(code);
    if (!normalized) {
        throw new Error('Código de respaldo inválido.');
    }
    const key = deriveKey(HKDF_INFO_RECOVERY);
    return crypto.createHmac('sha256', key).update(normalized, 'utf8').digest('hex');
}

/**
 * Genera el arreglo de hashes HMAC-SHA256 para almacenamiento seguro.
 * @param {string[]} codes
 * @returns {string[]}
 */
function hashRecoveryCodes(codes) {
    return codes.map((c) => hashRecoveryCode(c));
}

/**
 * Verifica y consume (un solo uso) un código de respaldo usando timingSafeEqual.
 * @param {string|string[]|null} storedHashes
 * @param {string} candidateCode
 * @returns {{ valid: boolean, remainingHashes: string[], remainingJson: string, remainingCount: number }}
 */
function consumeRecoveryCode(storedHashes, candidateCode) {
    let hashes = [];
    if (Array.isArray(storedHashes)) {
        hashes = storedHashes.filter((h) => typeof h === 'string' && /^[a-f0-9]{64}$/i.test(h));
    } else if (typeof storedHashes === 'string' && storedHashes.trim()) {
        try {
            const parsed = JSON.parse(storedHashes);
            if (Array.isArray(parsed)) {
                hashes = parsed.filter((h) => typeof h === 'string' && /^[a-f0-9]{64}$/i.test(h));
            }
        } catch {
            hashes = [];
        }
    }

    const normalized = normalizeRecoveryCode(candidateCode);
    if (!normalized || hashes.length === 0) {
        return {
            valid: false,
            remainingHashes: hashes,
            remainingJson: JSON.stringify(hashes),
            remainingCount: hashes.length,
        };
    }

    const candidateHashBuf = Buffer.from(hashRecoveryCode(normalized), 'hex');
    let matchedIndex = -1;

    for (let i = 0; i < hashes.length; i += 1) {
        const storedBuf = Buffer.from(hashes[i], 'hex');
        if (storedBuf.length === candidateHashBuf.length && crypto.timingSafeEqual(storedBuf, candidateHashBuf)) {
            matchedIndex = i;
        }
    }

    if (matchedIndex === -1) {
        return {
            valid: false,
            remainingHashes: hashes,
            remainingJson: JSON.stringify(hashes),
            remainingCount: hashes.length,
        };
    }

    const remainingHashes = hashes.filter((_, idx) => idx !== matchedIndex);
    return {
        valid: true,
        remainingHashes,
        remainingJson: JSON.stringify(remainingHashes),
        remainingCount: remainingHashes.length,
    };
}

module.exports = {
    DEFAULT_ISSUER,
    DEFAULT_PERIOD,
    DEFAULT_DIGITS,
    base32Encode,
    base32Decode,
    generateBase32Secret,
    getCounter,
    generateTotp,
    verifyTotp,
    buildOtpAuthUri,
    encryptSecret,
    decryptSecret,
    generateRecoveryCodes,
    normalizeRecoveryCode,
    hashRecoveryCode,
    hashRecoveryCodes,
    consumeRecoveryCode,
};
