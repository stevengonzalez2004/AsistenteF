import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../services/session.dart';

class MfaSettingsView extends StatefulWidget {
  final Session session;
  final bool enabled;
  final ValueChanged<bool> onChanged;

  const MfaSettingsView({
    super.key,
    required this.session,
    required this.enabled,
    required this.onChanged,
  });

  @override
  State<MfaSettingsView> createState() => _MfaSettingsViewState();
}

class _MfaSettingsViewState extends State<MfaSettingsView> {
  bool busy = false;
  String message = '';
  bool isError = false;
  String? secretBase32;
  String? otpauthUri;
  List<String> recoveryCodes = const [];
  final setupCode = TextEditingController();
  final disablePassword = TextEditingController();
  final disableCode = TextEditingController();

  @override
  void dispose() {
    setupCode.dispose();
    disablePassword.dispose();
    disableCode.dispose();
    super.dispose();
  }

  Future<void> _copy(String value, String label) async {
    await Clipboard.setData(ClipboardData(text: value));
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text('$label copiado.')));
  }

  Widget _card(Widget child) => Container(
    margin: const EdgeInsets.only(bottom: 12),
    padding: const EdgeInsets.all(16),
    decoration: BoxDecoration(
      color: Theme.of(context).colorScheme.surface,
      borderRadius: BorderRadius.circular(18),
    ),
    child: child,
  );

  Future<void> _startSetup() async {
    if (busy) return;
    setState(() {
      busy = true;
      message = '';
      isError = false;
    });
    try {
      final data = await widget.session.setupMfa();
      setState(() {
        secretBase32 = data['secret_base32'] as String;
        otpauthUri = data['otpauth_uri'] as String;
        recoveryCodes = const [];
        setupCode.clear();
      });
    } catch (e) {
      setState(() {
        isError = true;
        message = e.toString();
      });
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _verifySetup() async {
    if (busy) return;
    final code = setupCode.text.trim();
    if (code.isEmpty) {
      setState(() {
        isError = true;
        message = 'Ingresa el código de 6 dígitos generado por tu app.';
      });
      return;
    }
    setState(() {
      busy = true;
      message = '';
      isError = false;
    });
    try {
      final codes = await widget.session.verifySetupMfa(code);
      setState(() {
        recoveryCodes = codes;
        secretBase32 = null;
        otpauthUri = null;
        setupCode.clear();
        isError = false;
        message = 'Verificación en dos pasos activada.';
      });
      widget.onChanged(true);
    } catch (e) {
      setState(() {
        isError = true;
        message = e.toString();
      });
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _disable() async {
    if (busy) return;
    final password = disablePassword.text;
    final code = disableCode.text.trim();
    if (password.isEmpty || code.isEmpty) {
      setState(() {
        isError = true;
        message = 'Ingresa tu contraseña actual y un código válido.';
      });
      return;
    }
    setState(() {
      busy = true;
      message = '';
      isError = false;
    });
    try {
      await widget.session.disableMfa(password, code);
      setState(() {
        disablePassword.clear();
        disableCode.clear();
        recoveryCodes = const [];
        isError = false;
        message = 'Verificación en dos pasos desactivada.';
      });
      widget.onChanged(false);
    } catch (e) {
      setState(() {
        isError = true;
        message = e.toString();
      });
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final active = widget.enabled || widget.session.mfaEnabled;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _card(
          Row(
            children: [
              Icon(
                active ? Icons.verified_user : Icons.security_outlined,
                color: theme.colorScheme.primary,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Verificación en dos pasos (MFA)',
                      style: TextStyle(fontWeight: FontWeight.w700),
                    ),
                    Text(
                      active ? 'Activada' : 'Desactivada',
                      style: theme.textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
              Chip(
                label: Text(active ? 'Activada' : 'Desactivada'),
                visualDensity: VisualDensity.compact,
              ),
            ],
          ),
        ),
        if (busy)
          const Padding(
            padding: EdgeInsets.only(bottom: 12),
            child: LinearProgressIndicator(),
          ),
        if (message.isNotEmpty)
          _card(
            Text(
              message,
              style: TextStyle(
                color: isError
                    ? theme.colorScheme.error
                    : theme.colorScheme.primary,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        if (recoveryCodes.isNotEmpty)
          _card(
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'Códigos de respaldo',
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  'Guarda estos ${recoveryCodes.length} códigos en un lugar seguro. Cada uno es de un solo uso y no volverán a mostrarse.',
                  style: theme.textTheme.bodySmall,
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final code in recoveryCodes)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          border: Border.all(
                            color: theme.colorScheme.outlineVariant,
                          ),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: SelectableText(
                          code,
                          style: const TextStyle(
                            fontFamily: 'monospace',
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  children: [
                    OutlinedButton.icon(
                      onPressed: () =>
                          _copy(recoveryCodes.join('\n'), 'Códigos'),
                      icon: const Icon(Icons.copy, size: 18),
                      label: const Text('Copiar códigos'),
                    ),
                    TextButton(
                      onPressed: () => setState(() => recoveryCodes = const []),
                      child: const Text('Ya los guardé'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        if (!active && secretBase32 == null)
          _card(
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  'Protege tu cuenta con un código temporal TOTP generado por una aplicación autenticadora (Google Authenticator, Authy o similar).',
                ),
                const SizedBox(height: 14),
                FilledButton.icon(
                  onPressed: busy ? null : _startSetup,
                  icon: const Icon(Icons.qr_code_2),
                  label: const Text('Activar verificación en dos pasos'),
                ),
              ],
            ),
          ),
        if (!active && secretBase32 != null)
          _card(
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '1. Configura tu app autenticadora',
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 8),
                Text('Clave secreta (Base32):', style: theme.textTheme.labelMedium),
                const SizedBox(height: 4),
                SelectableText(
                  secretBase32!,
                  style: const TextStyle(
                    fontFamily: 'monospace',
                    fontWeight: FontWeight.w700,
                    fontSize: 15,
                  ),
                ),
                Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton.icon(
                    onPressed: () => _copy(secretBase32!, 'Clave secreta'),
                    icon: const Icon(Icons.copy, size: 18),
                    label: const Text('Copiar clave'),
                  ),
                ),
                if (otpauthUri != null && otpauthUri!.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text('URI otpauth:', style: theme.textTheme.labelMedium),
                  const SizedBox(height: 4),
                  SelectableText(
                    otpauthUri!,
                    style: theme.textTheme.bodySmall?.copyWith(
                      fontFamily: 'monospace',
                    ),
                  ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: () => _copy(otpauthUri!, 'URI otpauth'),
                      icon: const Icon(Icons.copy, size: 18),
                      label: const Text('Copiar URI'),
                    ),
                  ),
                ],
                const Divider(height: 24),
                Text(
                  '2. Confirma el código de 6 dígitos',
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: setupCode,
                  keyboardType: TextInputType.number,
                  autocorrect: false,
                  enableSuggestions: false,
                  decoration: const InputDecoration(
                    labelText: 'Código de 6 dígitos',
                    prefixIcon: Icon(Icons.pin_outlined),
                  ),
                ),
                const SizedBox(height: 14),
                FilledButton(
                  onPressed: busy ? null : _verifySetup,
                  child: const Text('Verificar y activar'),
                ),
                TextButton(
                  onPressed: busy
                      ? null
                      : () => setState(() {
                          secretBase32 = null;
                          otpauthUri = null;
                          setupCode.clear();
                          message = '';
                        }),
                  child: const Text('Cancelar'),
                ),
              ],
            ),
          ),
        if (active)
          _card(
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'Desactivar verificación en dos pasos',
                  style: theme.textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  'Confirma tu contraseña actual y un código TOTP o de respaldo para desactivar MFA.',
                  style: theme.textTheme.bodySmall,
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: disablePassword,
                  obscureText: true,
                  autocorrect: false,
                  enableSuggestions: false,
                  decoration: const InputDecoration(
                    labelText: 'Contraseña actual',
                    prefixIcon: Icon(Icons.lock_outline),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: disableCode,
                  autocorrect: false,
                  enableSuggestions: false,
                  decoration: const InputDecoration(
                    labelText: 'Código TOTP o de respaldo',
                    prefixIcon: Icon(Icons.verified_user_outlined),
                  ),
                ),
                const SizedBox(height: 14),
                OutlinedButton(
                  onPressed: busy ? null : _disable,
                  child: const Text('Desactivar MFA'),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
