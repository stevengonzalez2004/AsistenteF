import 'package:flutter/material.dart';
import '../services/google_auth.dart';
import '../services/session.dart';
import '../shared/fields.dart';

class Login extends StatefulWidget {
  final Session session;
  final VoidCallback done;
  final GoogleIdTokenProvider? googleSignIn;
  const Login(this.session, this.done, {super.key, this.googleSignIn});
  @override
  State<Login> createState() => _LoginState();
}

class _LoginState extends State<Login> {
  String message = '';
  String? googleClientId;
  bool busy = false;
  MfaRequired? mfaChallenge;
  final email = TextEditingController(),
      password = TextEditingController(),
      mfaCode = TextEditingController();
  @override
  void initState() {
    super.initState();
    _loadGoogleConfig();
  }

  Future<void> _loadGoogleConfig() async {
    final clientId = await widget.session.fetchGoogleClientId();
    if (mounted && clientId != null) {
      setState(() => googleClientId = clientId);
    }
  }

  Future<void> signInWithGoogle() async {
    final clientId = googleClientId;
    if (busy || clientId == null) return;
    setState(() {
      busy = true;
      message = '';
    });
    try {
      final provider = widget.googleSignIn ?? defaultGoogleIdTokenProvider;
      final idToken = await provider(clientId);
      if (idToken == null) return;
      await widget.session.loginWithGoogle(idToken);
      password.clear();
      widget.done();
    } on MfaRequired catch (mfa) {
      mfaChallenge = mfa;
      mfaCode.clear();
      message = mfa.message;
    } catch (e) {
      message = e.toString();
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }
  @override
  void dispose() {
    email.dispose();
    password.dispose();
    mfaCode.dispose();
    super.dispose();
  }

  void cancelMfa() {
    if (busy) return;
    setState(() {
      mfaChallenge = null;
      mfaCode.clear();
      message = '';
    });
  }

  Future<void> verifyMfa() async {
    final challenge = mfaChallenge;
    if (busy || challenge == null) return;
    setState(() {
      busy = true;
      message = '';
    });
    try {
      final code = mfaCode.text.trim();
      if (code.isEmpty) {
        throw 'Ingresa el código de 6 dígitos o de respaldo.';
      }
      await widget.session.verifyMfa(challenge.mfaToken, code);
      password.clear();
      mfaCode.clear();
      mfaChallenge = null;
      widget.done();
    } catch (e) {
      message = e.toString();
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }

  Future<void> send(int mode) async {
    if (busy) return;
    setState(() {
      busy = mode == 0;
      message = '';
    });
    try {
      final s = widget.session;
      if (mode == 0) {
        if (!email.text.contains('@') || password.text.isEmpty) {
          throw 'Completa tus credenciales.';
        }
        await s.login({'correo': email.text.trim(), 'password': password.text});
        password.clear();
        widget.done();
        return;
      }
      final input = await formSheet(
        context,
        mode == 1 ? 'Crear cuenta' : 'Recuperar acceso',
        [
          if (mode == 1) const Field('nombre', 'Nombre y apellido'),
          Field('correo', 'Correo', initial: email.text),
          if (mode == 1)
            const Field(
              'password',
              'Contraseña · 10+ caracteres, Aa1!',
              secret: true,
            ),
        ],
      );
      if (!mounted || input == null) return;
      setState(() => busy = true);
      email.text = input['correo'];
      if (mode == 1) {
        await s.api.call('auth/registro', input);
        message = 'Cuenta creada. Inicia sesión.';
        return;
      }
      await s.api.call('auth/recuperar-password', input);
      if (!mounted) return;
      setState(() => busy = false);
      final code = await formSheet(context, 'Revisa tu correo', [
        const Field('codigoIngresado', 'Código'),
        const Field('nuevaContrasena', 'Nueva contraseña', secret: true),
      ]);
      if (!mounted || code == null) return;
      setState(() => busy = true);
      final res = await s.api.call('auth/verificar-codigo', {
        ...input,
        'codigoIngresado': code['codigoIngresado'],
      });
      await s.api.call('auth/cambiar-password', {
        ...input,
        'nuevaContrasena': code['nuevaContrasena'],
        'resetToken': res['resetToken'],
      });
      message = 'Contraseña actualizada.';
    } on MfaRequired catch (mfa) {
      mfaChallenge = mfa;
      mfaCode.clear();
      message = mfa.message;
    } catch (e) {
      message = e.toString();
    } finally {
      if (mounted) {
        setState(() {
          busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Align(
                  alignment: Alignment.centerLeft,
                  child: CircleAvatar(
                    radius: 23,
                    backgroundColor: Color(0xff1f6fe5),
                    child: Icon(
                      Icons.insights_rounded,
                      color: Colors.white,
                      size: 30,
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  mfaChallenge != null
                      ? 'Verificación en dos pasos'
                      : 'Mis finanzas',
                  style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
                Text(
                  mfaChallenge != null
                      ? (mfaChallenge!.correo != null
                            ? 'Cuenta: ${mfaChallenge!.correo}'
                            : 'Confirma tu identidad para continuar.')
                      : 'Inicia sesión para consultar tus cuentas.',
                ),
                const SizedBox(height: 32),
                if (mfaChallenge != null) ...[
                  TextField(
                    controller: mfaCode,
                    autocorrect: false,
                    enableSuggestions: false,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => verifyMfa(),
                    decoration: const InputDecoration(
                      labelText: 'Código de 6 dígitos o de respaldo',
                      prefixIcon: Icon(Icons.verified_user_outlined),
                    ),
                  ),
                  const SizedBox(height: 16),
                  if (message.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Text(message),
                    ),
                  if (busy) const LinearProgressIndicator(),
                  FilledButton(
                    onPressed: busy ? null : verifyMfa,
                    child: const Text('Verificar'),
                  ),
                  TextButton(
                    onPressed: busy ? null : cancelMfa,
                    child: const Text('Cancelar y volver'),
                  ),
                ] else ...[
                  TextField(
                    controller: email,
                    keyboardType: TextInputType.emailAddress,
                    decoration: const InputDecoration(
                      labelText: 'Correo',
                      prefixIcon: Icon(Icons.mail_outline),
                    ),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: password,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                    decoration: const InputDecoration(
                      labelText: 'Contraseña',
                      prefixIcon: Icon(Icons.lock_outline),
                    ),
                  ),
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: () => send(2),
                      child: const Text('Olvidé mi contraseña'),
                    ),
                  ),
                  if (message.isNotEmpty) Text(message),
                  if (busy) const LinearProgressIndicator(),
                  FilledButton(
                    onPressed: busy ? null : () => send(0),
                    child: const Text('Ingresar'),
                  ),
                  if (googleClientId != null) ...[
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      key: const ValueKey('google-signin-btn'),
                      onPressed: busy ? null : signInWithGoogle,
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(48, 42),
                        side: const BorderSide(color: Color(0xff1f6fe5)),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      icon: const Icon(
                        Icons.login_rounded,
                        color: Color(0xff1f6fe5),
                      ),
                      label: const Text('Continuar con Google'),
                    ),
                  ],
                  TextButton(
                    onPressed: () => send(1),
                    child: const Text('Crear cuenta'),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
