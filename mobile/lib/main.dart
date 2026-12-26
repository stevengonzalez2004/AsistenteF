import 'package:flutter/material.dart';
import 'api.dart';
import 'services/session.dart';
import 'features/auth.dart';
import 'features/home.dart';

void main() => runApp(Finanzas(api: Api()));

class Finanzas extends StatefulWidget {
  final Api api;
  final Vault? vault;
  const Finanzas({super.key, required this.api, this.vault});
  @override
  State<Finanzas> createState() => _AppState();
}

class _AppState extends State<Finanzas> {
  late final s = Session(widget.api, widget.vault ?? DeviceVault());
  bool loading = true;
  ThemeMode mode = ThemeMode.system;
  @override
  void initState() {
    super.initState();
    start();
  }

  Future<void> start() async {
    try {
      await s.restore();
      final stored = await s.vault.get('theme');
      mode = ThemeMode.values.firstWhere(
        (v) => v.name == stored,
        orElse: () => ThemeMode.system,
      );
    } catch (_) {
      s.api.token = null;
    }
    if (mounted) setState(() => loading = false);
  }

  ThemeData theme(Brightness brightness) {
    final dark = brightness == Brightness.dark;
    final scheme =
        ColorScheme.fromSeed(
          seedColor: const Color(0xff087f6b),
          brightness: brightness,
        ).copyWith(
          primary: Color(dark ? 0xff77dcc1 : 0xff087461),
          surface: Color(dark ? 0xff192326 : 0xffffffff),
        );
    return ThemeData(
      colorScheme: scheme,
      scaffoldBackgroundColor: Color(dark ? 0xff101719 : 0xfff5f7f9),
      appBarTheme: const AppBarTheme(
        backgroundColor: Colors.transparent,
        elevation: 0,
        centerTitle: false,
      ),
      filledButtonTheme: const FilledButtonThemeData(
        style: ButtonStyle(minimumSize: WidgetStatePropertyAll(Size(48, 48))),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: scheme.surface,
        border: const OutlineInputBorder(
          borderRadius: BorderRadius.all(Radius.circular(14)),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: theme(Brightness.light),
    darkTheme: theme(Brightness.dark),
    themeMode: mode,
    home: loading
        ? const Scaffold(body: Center(child: CircularProgressIndicator()))
        : s.api.token == null
        ? Login(s, () => setState(() {}))
        : Home(s, () => setState(() {}), (dark) {
            setState(() => mode = dark ? ThemeMode.dark : ThemeMode.light);
            s.vault.set('theme', mode.name);
          }),
  );
}
