const { OAuth2Client } = require('google-auth-library');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const validation = require('../utils/validation');
const currency = require('../finance/currency');
const usuariosModel = require('../models/usuariosModel');
// Asumo que tu compañero creó un servicio para enviar los correos
const authService = require('../services/authService');
const logger = require('../utils/logger');
const { registrarAuditoria } = require('../utils/auditoria');
const db = require('../config/db');
const totp = require('../utils/totp');

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

function buildSessionTokens(usuario) {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('ERROR CRÍTICO: La variable JWT_SECRET no está definida en las variables de entorno.');
    }
    const version = usuario.token_version || 0;
    const rol = usuario.rol || 'USUARIO';
    const token = jwt.sign(
        { id: usuario.id, correo: usuario.correo, rol, version, scope: 'session' },
        secret,
        { algorithm: 'HS256', expiresIn: '30m' }
    );
    const refreshToken = jwt.sign(
        { id: usuario.id, version, scope: 'session' },
        process.env.REFRESH_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '30m' }
    );
    return { token, refreshToken };
}

function buildLoginResponse(usuario, token, refreshToken, message = 'Login exitoso') {
    return {
        message,
        token,
        refreshToken,
        usuario: {
            moneda: usuario.moneda,
            id: usuario.id,
            correo: usuario.correo,
            nombre: usuario.nombre,
            rol: usuario.rol || 'USUARIO',
            foto_url: usuario.foto_url || null,
            mfa_enabled: Boolean(usuario.mfa_enabled),
        },
    };
}

// ==========================================
// 1. LOGIN Y REGISTRO
// ==========================================

/**
 * Autentica o registra un usuario autenticado mediante el ID Token oficial de Google.
 * @route POST /api/auth/google
 */
exports.loginConGoogle = async (req, res, next) => {
    if(process.env.GOOGLE_ENABLED !== 'true') return res.status(503).json({message:'El acceso con Google aún no está configurado. Usa correo y contraseña.'});
    try {
        const { credential, idToken } = req.body;
        const tokenGoogle = credential || idToken;

        if (!tokenGoogle) {
            return res.status(400).json({ message: 'El token de autenticación de Google es requerido.' });
        }

        // Verificación criptográfica oficial con el Client ID de Google Cloud Console
        const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
        let ticket;
        try {
            ticket = await client.verifyIdToken({
                idToken: tokenGoogle,
                audience: process.env.GOOGLE_CLIENT_ID,
            });
        } catch (err) {
            logger.warn('Intento de login con Google fallido: verificación de token rechazada.');
            return res.status(400).json({ message: 'El token de Google es inválido o ha expirado.' });
        }

        const payload = ticket.getPayload();
        const { sub: googleId, email: correo, name: nombre, picture: fotoUrl } = payload;

        if (!correo || payload.email_verified !== true || !googleId) {
            return res.status(400).json({ message: 'No se pudo obtener el correo asociado a la cuenta de Google.' });
        }

        // 1. Buscar usuario por google_id
        let resGoogle = await usuariosModel.BuscarPorGoogleId(googleId);
        let usuario = resGoogle.rows[0];

        // 2. Si no existe por google_id, buscar por correo
        if (!usuario) {
            const resCorreo = await usuariosModel.BuscarPorCorreo(correo);
            if (resCorreo.rows.length > 0) {
                usuario = resCorreo.rows[0];
                if (usuario.google_id && usuario.google_id !== googleId) return res.status(409).json({message:'Esta cuenta ya está vinculada a otra identidad de Google.'});
                if (!correo.toLowerCase().endsWith('@gmail.com') && !payload.hd) return res.status(409).json({message:'Entra con tu contraseña. Este correo externo requiere verificar su propiedad antes de vincularlo.'});
                // Vincular google_id y asignar foto_url SOLO SI el usuario no tiene ninguna foto establecida
                const resUpdate = await require('../config/db').query(`
                    UPDATE usuarios 
                    SET google_id = $1, 
                        foto_url = COALESCE(NULLIF(foto_url, ''), $2) 
                    WHERE id = $3 
                    RETURNING *;
                `, [googleId, fotoUrl || null, usuario.id]);
                usuario = resUpdate.rows[0];
                logger.info(`Cuenta existente vinculada a Google ID para el correo ${correo}.`);
            } else {
                // Registrar nuevo usuario desde Google guardando foto_url por defecto
                const resNew = await require('../config/db').query(`
                    INSERT INTO usuarios (nombre, correo, google_id, foto_url, rol)
                    VALUES ($1, $2, $3, $4, 'USUARIO')
                    RETURNING id, nombre, correo, rol, created_at, foto_url, moneda, token_version;
                `, [nombre || correo.split('@')[0], correo, googleId, fotoUrl || null]);
                usuario = resNew.rows[0];
                logger.info(`Nuevo usuario creado mediante Google Sign-In: ${correo}.`);
                await registrarAuditoria(req, { accion: 'REGISTRO_GOOGLE', entidad: 'usuarios', entidadId: usuario.id, detalle: { correo } });
            }
        } else if (fotoUrl && (!usuario.foto_url || usuario.foto_url.trim() === '')) {
            // Asignar foto de Google SOLO SI la cuenta no tiene foto previa
            await require('../config/db').query('UPDATE usuarios SET foto_url = $1 WHERE id = $2', [fotoUrl, usuario.id]);
            usuario.foto_url = fotoUrl;
        }

        if (usuario.mfa_enabled === true) {
            const secret = process.env.JWT_SECRET;
            if (!secret) {
                throw new Error('ERROR CRÍTICO: La variable JWT_SECRET no está definida en las variables de entorno.');
            }
            const mfaToken = jwt.sign(
                { id: usuario.id, correo: usuario.correo, rol: usuario.rol || 'USUARIO', version: usuario.token_version || 0, scope: 'mfa_pending' },
                secret,
                { algorithm: 'HS256', expiresIn: '5m' }
            );
            req.usuario = { id: usuario.id, correo: usuario.correo, rol: usuario.rol || 'USUARIO' };
            await registrarAuditoria(req, { accion: 'MFA_CHALLENGE', entidad: 'usuarios', entidadId: usuario.id, detalle: { metodo: 'TOTP', proveedor: 'GOOGLE' } });
            return res.status(200).json({
                mfa_required: true,
                mfa_token: mfaToken,
                message: 'Se requiere código de verificación de dos pasos (MFA).',
                usuario: { id: usuario.id, correo: usuario.correo, rol: usuario.rol || 'USUARIO' },
            });
        }

        await usuariosModel.ActualizarUltimoLogin(usuario.id);

        const { token, refreshToken } = buildSessionTokens(usuario);

        logger.info(`Login con Google exitoso: usuario ${usuario.id} (${usuario.correo}).`);
        req.usuario = { id: usuario.id, correo: usuario.correo, rol: usuario.rol || 'USUARIO' };
        await registrarAuditoria(req, { accion: 'LOGIN_GOOGLE', entidad: 'usuarios', entidadId: usuario.id });

        res.status(200).json(buildLoginResponse(usuario, token, refreshToken, 'Login con Google exitoso'));
    } catch (error) {
        logger.error('Error en login con Google:', error);
        next(error);
    }
};

/**
 * Autentica un usuario por correo/password y emite un JWT.
 * @route POST /api/auth/login
 */
exports.login = async (req, res, next) => {
    try {
        const { correo, password } = req.body;
        const resultado = await usuariosModel.BuscarPorCorreo(correo);

        if (resultado.rows.length === 0) {
            logger.warn(`Intento de login fallido para correo ${correo}: correo no encontrado.`);
            await registrarAuditoria(req, { accion: 'LOGIN_FALLIDO', entidad: 'usuarios', detalle: { correo } });
            return res.status(400).json({ message: 'Correo o contraseña incorrectos' });
        }

        const usuario = resultado.rows[0];
        const passwordValida = usuario.password && await bcrypt.compare(password, usuario.password);

        if (!passwordValida) {
            logger.warn(`Intento de login fallido para correo ${correo}: contraseña incorrecta.`);
            await registrarAuditoria(req, { accion: 'LOGIN_FALLIDO', entidad: 'usuarios', entidadId: usuario.id, detalle: { correo } });
            return res.status(400).json({ message: 'Correo o contraseña incorrectos' });
        }

        const secret = process.env.JWT_SECRET;
        if (!secret) {
            throw new Error('ERROR CRÍTICO: La variable JWT_SECRET no está definida en las variables de entorno.');
        }

        if (usuario.mfa_enabled === true) {
            const mfaToken = jwt.sign(
                { id: usuario.id, correo: usuario.correo, rol: usuario.rol, version: usuario.token_version || 0, scope: 'mfa_pending' },
                secret,
                { algorithm: 'HS256', expiresIn: '5m' }
            );
            req.usuario = { id: usuario.id, correo: usuario.correo, rol: usuario.rol };
            await registrarAuditoria(req, { accion: 'MFA_CHALLENGE', entidad: 'usuarios', entidadId: usuario.id, detalle: { metodo: 'TOTP' } });
            return res.status(200).json({
                mfa_required: true,
                mfa_token: mfaToken,
                message: 'Se requiere código de verificación de dos pasos (MFA).',
                usuario: { id: usuario.id, correo: usuario.correo, rol: usuario.rol },
            });
        }

        await usuariosModel.ActualizarUltimoLogin(usuario.id);

        const { token, refreshToken } = buildSessionTokens(usuario);

        logger.info(`Login exitoso: usuario ${usuario.id} (${usuario.correo}).`);
        req.usuario = { id: usuario.id, correo: usuario.correo, rol: usuario.rol };
        await registrarAuditoria(req, { accion: 'LOGIN', entidad: 'usuarios', entidadId: usuario.id });
        res.status(200).json(buildLoginResponse(usuario, token, refreshToken, 'Login exitoso'));
    } catch (error) {
        logger.error('Error en login:', error);
        next(error);
    }
};

/**
 * Emite un nuevo access token de corta duracion a partir de un refresh token vigente.
 * Re-valida al usuario contra la BD en cada llamada (via ObtenerUsuarioPorId, que ya excluye
 * usuarios con deleted_at) para que deshabilitar/eliminar un usuario corte su acceso aunque
 * su refresh token (stateless, sin tabla de revocacion) siga sin expirar.
 * @route POST /api/auth/refresh
 */
exports.refresh = async (req, res, next) => {
    try {
        const { refreshToken } = req.body;
        if (!refreshToken) {
            return res.status(400).json({ message: 'refreshToken es requerido.' });
        }

        let payload;
        try {
            payload = jwt.verify(refreshToken, process.env.REFRESH_JWT_SECRET, { algorithms: ['HS256'] });
        } catch (error) {
            return res.status(403).json({ message: 'Refresh token inválido o expirado.' });
        }

        if (!payload.iat || Date.now()/1000 >= payload.iat + 1800) return res.status(401).json({message:'Tu sesión expiró. Inicia sesión nuevamente.',code:'SESSION_EXPIRED'});
        if (payload.scope === 'mfa_pending') return res.status(401).json({message:'Se requiere completar la verificación de doble factor (MFA).',code:'MFA_REQUIRED'});
        if (payload.scope !== undefined && payload.scope !== 'session') return res.status(401).json({message:'Refresh token inválido para esta operación.',code:'INVALID_TOKEN_SCOPE'});
        const resultado = await usuariosModel.ObtenerUsuarioPorId(payload.id);
        if (resultado.rows.length === 0) {
            return res.status(403).json({ message: 'Refresh token inválido o expirado.' });
        }
        const usuario = resultado.rows[0];
        if(Number(payload.version ?? -1) !== usuario.token_version) return res.status(401).json({message:'La sesión fue revocada. Inicia sesión nuevamente.'});

        const token = jwt.sign(
            { id: usuario.id, correo: usuario.correo, rol: usuario.rol, version: usuario.token_version, scope: 'session', exp: payload.iat + 1800 },
            process.env.JWT_SECRET,
            { algorithm: 'HS256' },
        );

        logger.info(`Token refrescado: usuario ${usuario.id} (${usuario.correo}).`);
        res.status(200).json({ message: 'Token renovado', token });
    } catch (error) {
        logger.error('Error en refresh:', error);
        next(error);
    }
};

/**
 * Registra un nuevo usuario publico (self-service).
 * @route POST /api/auth/registro
 */
exports.registroPublico = async (req, res, next) => {
    try {
        const { nombre, correo, password, fechaNacimiento } = req.body;
        const moneda=currency.validate(req.body.moneda);
        validation.password(password,{nombre,correo});
        validation.birthDate(fechaNacimiento);

        const salt = await bcrypt.genSalt(10);
        const hashPassword = await bcrypt.hash(password, salt);

        const nuevoUsuario = await usuariosModel.RegistroCompleto({ nombre: nombre.trim(), correo, password: hashPassword, fechaNacimiento, moneda });

        logger.info(`Registro publico exitoso: ${correo}.`);
        await registrarAuditoria(req, { accion: 'REGISTRO', entidad: 'usuarios', entidadId: nuevoUsuario?.id, detalle: { correo } });
        res.status(201).json({ message: 'Registro exitoso. Ya puede iniciar sesión.' });
    } catch (error) {
        if (error.code === '23505') return res.status(400).json({ message: 'El correo ya está registrado' });
        logger.error('Error en registro publico:', error);
        next(error);
    }
};

// ==========================================
// 2. RECUPERACIÓN DE CONTRASEÑA
// ==========================================

/**
 * Envia (o simula el envio de) un codigo de recuperacion de contraseña al correo indicado.
 * @route POST /api/auth/recuperar-password
 */
exports.solicitarRecuperacion = async (req, res, next) => {
    try {
        const { correo } = req.body;
        if (!correo) return res.status(400).json({ message: 'El correo es requerido' });

        const resultado = await authService.solicitarRecuperacion(correo);
        logger.info('Solicitud de recuperacion de contrasena procesada.');
        res.status(200).json(resultado);
    } catch (error) {
        logger.error('Error al solicitar recuperacion de password:', error);
        next(error);
    }
};

/**
 * Verifica el codigo de recuperacion enviado al correo del usuario.
 * @route POST /api/auth/verificar-codigo
 */
exports.verificarCodigo = async (req, res, next) => {
    try {
        const { correo, codigoIngresado } = req.body;
        if (!correo || !codigoIngresado) return res.status(400).json({ message: 'Correo y código son requeridos' });

        const existe = await usuariosModel.BuscarPorCorreo(correo);
        if (existe.rows.length === 0) return res.status(404).json({ message: 'Usuario no encontrado' });

        const resultado = await authService.verificarCodigo(correo, codigoIngresado);
        res.status(200).json(resultado);
    } catch (error) {
        logger.error('Error al verificar codigo de recuperacion:', error);
        next(error);
    }
};

/**
 * Cambia la contraseña del usuario tras verificar el codigo de recuperacion.
 * @route POST /api/auth/cambiar-password
 */
exports.cambiarContrasena = async (req, res, next) => {
    try {
        const { correo, nuevaContrasena, resetToken } = req.body;
        if (!correo || !nuevaContrasena) return res.status(400).json({ message: 'Correo y nueva contraseña son requeridos' });

        const existe = await usuariosModel.BuscarPorCorreo(correo);
        if (existe.rows.length === 0) return res.status(404).json({ message: 'Usuario no encontrado' });

        validation.password(nuevaContrasena, existe.rows[0]);
        // Almacenar solamente el hash de la contraseña.
        const salt = await bcrypt.genSalt(10);
        const hashPassword = await bcrypt.hash(nuevaContrasena, salt);

        await authService.cambiarContrasena(correo, hashPassword, resetToken);
        logger.info(`Contraseña actualizada via recuperacion para ${correo}.`);
        await registrarAuditoria(req, { accion: 'CAMBIO_PASSWORD', entidad: 'usuarios', entidadId: existe.rows[0].id, detalle: { correo } });
        res.status(200).json({ message: 'Contraseña actualizada correctamente.' });
    } catch (error) {
        logger.error('Error al cambiar password:', error);
        next(error);
    }
};

// ==========================================
// 3. AUTENTICACIÓN DE DOS PASOS (MFA TOTP RFC 6238)
// ==========================================

/**
 * Inicia la configuración de MFA/2FA TOTP para el usuario autenticado.
 * @route POST /api/auth/mfa/setup
 */
exports.mfaSetup = async (req, res, next) => {
    try {
        const idUsuario = req.usuario.id;
        const userRes = await db.query(
            'SELECT id, correo, COALESCE(mfa_enabled, FALSE) AS mfa_enabled FROM usuarios WHERE id = $1 AND deleted_at IS NULL',
            [idUsuario]
        );
        const usuario = userRes.rows[0];
        if (!usuario) return res.status(404).json({ message: 'Usuario no encontrado.' });
        if (usuario.mfa_enabled) {
            return res.status(409).json({
                message: 'La autenticación de dos pasos ya está activada. Desactívala primero para reconfigurarla.',
                code: 'MFA_ALREADY_ENABLED',
            });
        }

        const secretBase32 = totp.generateBase32Secret(20);
        const encryptedTemp = totp.encryptSecret(secretBase32);
        const otpauthUri = totp.buildOtpAuthUri(usuario.correo, secretBase32, totp.DEFAULT_ISSUER);

        await db.query(
            'UPDATE usuarios SET mfa_temp_secret = $1 WHERE id = $2 AND deleted_at IS NULL',
            [encryptedTemp, idUsuario]
        );

        await registrarAuditoria(req, {
            accion: 'MFA_SETUP_INICIADO',
            entidad: 'usuarios',
            entidadId: idUsuario,
            detalle: { metodo: 'TOTP' },
        });

        return res.status(200).json({
            success: true,
            secret_base32: secretBase32,
            otpauth_uri: otpauthUri,
            issuer: totp.DEFAULT_ISSUER,
        });
    } catch (error) {
        logger.error('Error al iniciar configuración MFA:', error);
        next(error);
    }
};

/**
 * Confirma el código TOTP inicial y activa MFA/2FA generando 8 códigos de respaldo.
 * @route POST /api/auth/mfa/verify-setup
 */
exports.mfaVerifySetup = async (req, res, next) => {
    try {
        const idUsuario = req.usuario.id;
        const { code } = req.body;

        const outcome = await db.withTransaction(async (client) => {
            const u = (await client.query(
                'SELECT id, COALESCE(mfa_enabled, FALSE) AS mfa_enabled, mfa_temp_secret FROM usuarios WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
                [idUsuario]
            )).rows[0];

            if (!u) {
                return { ok: false, status: 404, message: 'Usuario no encontrado.' };
            }
            if (!u.mfa_temp_secret) {
                return {
                    ok: false,
                    status: 400,
                    code: 'MFA_SETUP_NOT_STARTED',
                    message: 'No hay una configuración MFA pendiente. Inicia primero la configuración.',
                };
            }

            const secretBase32 = totp.decryptSecret(u.mfa_temp_secret);
            const verification = totp.verifyTotp(secretBase32, String(code || ''), { window: 1 });
            if (!verification.valid) {
                return {
                    ok: false,
                    status: 401,
                    code: 'MFA_INVALID_CODE',
                    message: 'Código de verificación inválido o expirado.',
                };
            }

            const recoveryCodes = totp.generateRecoveryCodes(8);
            const recoveryHashes = totp.hashRecoveryCodes(recoveryCodes);

            await client.query(
                `UPDATE usuarios
                 SET mfa_enabled = TRUE,
                     mfa_secret = mfa_temp_secret,
                     mfa_temp_secret = NULL,
                     mfa_recovery_hashes = $1,
                     mfa_enabled_at = NOW(),
                     mfa_last_step = $2
                 WHERE id = $3`,
                [JSON.stringify(recoveryHashes), verification.step, idUsuario]
            );

            return { ok: true, recoveryCodes };
        });

        if (!outcome.ok) {
            return res.status(outcome.status).json({
                message: outcome.message,
                ...(outcome.code ? { code: outcome.code } : {}),
            });
        }

        await registrarAuditoria(req, {
            accion: 'MFA_ACTIVADO',
            entidad: 'usuarios',
            entidadId: idUsuario,
            detalle: { metodo: 'TOTP', recovery_restantes: outcome.recoveryCodes.length },
        });

        return res.status(200).json({
            success: true,
            mfa_enabled: true,
            recovery_codes: outcome.recoveryCodes,
        });
    } catch (error) {
        logger.error('Error al verificar configuración MFA:', error);
        next(error);
    }
};

/**
 * Completa el inicio de sesión validando el mfa_token temporal y un código TOTP (anti-replay)
 * o un código de respaldo de un solo uso.
 * @route POST /api/auth/mfa/verify-login
 */
exports.mfaVerifyLogin = async (req, res, next) => {
    try {
        const { mfa_token: mfaToken, code } = req.body;
        const secret = process.env.JWT_SECRET;
        if (!secret) {
            throw new Error('ERROR CRÍTICO: La variable JWT_SECRET no está definida en las variables de entorno.');
        }

        let payload;
        try {
            payload = jwt.verify(mfaToken, secret, { algorithms: ['HS256'] });
        } catch {
            await registrarAuditoria(req, {
                accion: 'MFA_LOGIN_FALLIDO',
                entidad: 'usuarios',
                detalle: { motivo: 'MFA_TOKEN_INVALIDO_O_EXPIRADO' },
            });
            return res.status(401).json({
                message: 'El token temporal MFA es inválido o ha expirado.',
                code: 'MFA_TOKEN_INVALID',
            });
        }

        if (payload.scope !== 'mfa_pending') {
            await registrarAuditoria(req, {
                accion: 'MFA_LOGIN_FALLIDO',
                entidad: 'usuarios',
                entidadId: payload.id || null,
                detalle: { motivo: 'SCOPE_INVALIDO' },
            });
            return res.status(401).json({
                message: 'El token proporcionado no corresponde a un desafío MFA.',
                code: 'MFA_TOKEN_INVALID',
            });
        }

        const candidate = String(code || '').trim();

        const outcome = await db.withTransaction(async (client) => {
            const u = (await client.query(
                `SELECT id, nombre, correo, rol, moneda, foto_url, token_version,
                        COALESCE(mfa_enabled, FALSE) AS mfa_enabled,
                        mfa_secret, mfa_recovery_hashes, mfa_last_step
                 FROM usuarios
                 WHERE id = $1 AND deleted_at IS NULL
                 FOR UPDATE`,
                [payload.id]
            )).rows[0];

            if (!u || Number(payload.version ?? -1) !== u.token_version || !u.mfa_enabled || !u.mfa_secret) {
                return {
                    ok: false,
                    status: 401,
                    code: 'MFA_TOKEN_INVALID',
                    message: 'El desafío MFA ya no es válido. Inicia sesión nuevamente.',
                    motivo: 'DESAFIO_REVOCADO_O_INACTIVO',
                };
            }

            if (/^\d{6}$/.test(candidate)) {
                const secretBase32 = totp.decryptSecret(u.mfa_secret);
                const verification = totp.verifyTotp(secretBase32, candidate, {
                    window: 1,
                    lastStep: u.mfa_last_step,
                });
                if (!verification.valid) {
                    return {
                        ok: false,
                        status: 401,
                        code: 'MFA_INVALID_CODE',
                        message: 'Código MFA inválido, expirado o ya utilizado.',
                        motivo: verification.replayed ? 'TOTP_REPLAY' : 'TOTP_INVALIDO',
                    };
                }

                await client.query(
                    'UPDATE usuarios SET mfa_last_step = $1, ultimo_login = NOW() WHERE id = $2',
                    [verification.step, u.id]
                );
                return { ok: true, usuario: u, method: 'TOTP' };
            }

            const recovery = totp.consumeRecoveryCode(u.mfa_recovery_hashes, candidate);
            if (!recovery.valid) {
                return {
                    ok: false,
                    status: 401,
                    code: 'MFA_INVALID_CODE',
                    message: 'Código MFA inválido, expirado o ya utilizado.',
                    motivo: 'RECOVERY_INVALIDO_O_USADO',
                };
            }

            await client.query(
                'UPDATE usuarios SET mfa_recovery_hashes = $1, ultimo_login = NOW() WHERE id = $2',
                [recovery.remainingJson, u.id]
            );
            return {
                ok: true,
                usuario: u,
                method: 'RECOVERY',
                remainingRecoveryCodes: recovery.remainingCount,
            };
        });

        req.usuario = { id: payload.id, correo: payload.correo, rol: payload.rol };

        if (!outcome.ok) {
            await registrarAuditoria(req, {
                accion: 'MFA_LOGIN_FALLIDO',
                entidad: 'usuarios',
                entidadId: payload.id,
                detalle: { motivo: outcome.motivo },
            });
            return res.status(outcome.status).json({
                message: outcome.message,
                code: outcome.code,
            });
        }

        const { usuario, method, remainingRecoveryCodes } = outcome;
        const { token, refreshToken } = buildSessionTokens(usuario);
        req.usuario = { id: usuario.id, correo: usuario.correo, rol: usuario.rol };

        await registrarAuditoria(req, {
            accion: method === 'RECOVERY' ? 'LOGIN_MFA_RECOVERY' : 'LOGIN_MFA',
            entidad: 'usuarios',
            entidadId: usuario.id,
            detalle: method === 'RECOVERY'
                ? { metodo: 'RECOVERY', recovery_restantes: remainingRecoveryCodes }
                : { metodo: 'TOTP' },
        });

        return res.status(200).json(buildLoginResponse(usuario, token, refreshToken, 'Login exitoso'));
    } catch (error) {
        logger.error('Error al verificar login MFA:', error);
        next(error);
    }
};

/**
 * Desactiva MFA/2FA validando la contraseña actual y un código TOTP o de respaldo válido.
 * @route POST /api/auth/mfa/disable
 */
exports.mfaDisable = async (req, res, next) => {
    try {
        const idUsuario = req.usuario.id;
        const { password, code } = req.body;
        const candidate = String(code || '').trim();

        const outcome = await db.withTransaction(async (client) => {
            const u = (await client.query(
                `SELECT id, password, COALESCE(mfa_enabled, FALSE) AS mfa_enabled, mfa_secret, mfa_recovery_hashes
                 FROM usuarios
                 WHERE id = $1 AND deleted_at IS NULL
                 FOR UPDATE`,
                [idUsuario]
            )).rows[0];

            if (!u) return { ok: false, status: 404, message: 'Usuario no encontrado.' };
            if (!u.mfa_enabled || !u.mfa_secret) {
                return {
                    ok: false,
                    status: 400,
                    code: 'MFA_NOT_ENABLED',
                    message: 'La autenticación de dos pasos no está activada.',
                };
            }

            const passwordValida = u.password && await bcrypt.compare(String(password || ''), u.password);
            if (!passwordValida) {
                return {
                    ok: false,
                    status: 401,
                    code: 'INVALID_CREDENTIALS',
                    message: 'Contraseña o código MFA incorrectos.',
                };
            }

            let factorValido = false;
            if (/^\d{6}$/.test(candidate)) {
                const secretBase32 = totp.decryptSecret(u.mfa_secret);
                factorValido = totp.verifyTotp(secretBase32, candidate, { window: 1, lastStep: null }).valid;
            } else {
                factorValido = totp.consumeRecoveryCode(u.mfa_recovery_hashes, candidate).valid;
            }

            if (!factorValido) {
                return {
                    ok: false,
                    status: 401,
                    code: 'MFA_INVALID_CODE',
                    message: 'Contraseña o código MFA incorrectos.',
                };
            }

            await client.query(
                `UPDATE usuarios
                 SET mfa_enabled = FALSE,
                     mfa_secret = NULL,
                     mfa_temp_secret = NULL,
                     mfa_recovery_hashes = NULL,
                     mfa_enabled_at = NULL,
                     mfa_last_step = NULL
                 WHERE id = $1`,
                [idUsuario]
            );

            return { ok: true };
        });

        if (!outcome.ok) {
            return res.status(outcome.status).json({
                message: outcome.message,
                ...(outcome.code ? { code: outcome.code } : {}),
            });
        }

        await registrarAuditoria(req, {
            accion: 'MFA_DESACTIVADO',
            entidad: 'usuarios',
            entidadId: idUsuario,
            detalle: { metodo: 'TOTP' },
        });

        return res.status(200).json({
            success: true,
            mfa_enabled: false,
            message: 'Autenticación de dos pasos desactivada correctamente.',
        });
    } catch (error) {
        logger.error('Error al desactivar MFA:', error);
        next(error);
    }
};
