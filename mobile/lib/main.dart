import 'package:flutter/material.dart';
import 'api.dart';
import 'services/google_auth.dart';
import 'services/session.dart';
import 'services/updater.dart';
import 'features/auth.dart';
import 'features/home.dart';

void main() => runApp(Finanzas(api: Api()));

class Finanzas extends StatefulWidget {
  final Api api;
  final Vault? vault;
  final AppUpdater? updater;
  final GoogleIdTokenProvider? googleSignIn;
  const Finanzas({
    super.key,
    required this.api,
    this.vault,
    this.updater,
    this.googleSignIn,
  });
  @override
  State<Finanzas> createState() => _AppState();
}

class _AppState extends State<Finanzas> {
  late final s = Session(widget.api, widget.vault ?? DeviceVault());
  bool loading = true, large = false, contrast = false;
  ThemeMode mode = ThemeMode.dark;
  @override
  void initState() {
    super.initState();
    start();
  }

  Future<void> start() async {
    try {
      await s.restore();
      large = await s.vault.get('large') == 'true';
      contrast = await s.vault.get('contrast') == 'true';
      final stored = await s.vault.get('theme');
      mode = ThemeMode.values.firstWhere(
        (v) => v.name == stored,
        orElse: () => ThemeMode.dark,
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
          seedColor: const Color(0xff1f6fe5),
          brightness: brightness,
        ).copyWith(
          primary: Color(dark ? 0xff6fb0ff : 0xff0b5bd3),
          surface: Color(
            dark ? (contrast ? 0xff000000 : 0xff111214) : 0xffffffff,
          ),
          onSurface: Color(dark ? 0xffffffff : 0xff0b1220),
          onSurfaceVariant: Color(
            contrast
                ? (dark ? 0xffffffff : 0xff000000)
                : (dark ? 0xffa7adb7 : 0xff4a5568),
          ),
          outlineVariant: Color(
            contrast
                ? (dark ? 0xffffffff : 0xff000000)
                : (dark ? 0xff26292e : 0xffdde3ec),
          ),
          surfaceContainerHighest: Color(dark ? 0xff17191c : 0xffeef2f8),
          secondaryContainer: Color(dark ? 0xff0f2240 : 0xffe8f0fe),
          onSecondaryContainer: Color(dark ? 0xff8cc4ff : 0xff0b5bd3),
        );
    return ThemeData(
      colorScheme: scheme,
      scaffoldBackgroundColor: Color(dark ? 0xff000000 : 0xfff5f7fb),
      appBarTheme: const AppBarTheme(
        backgroundColor: Colors.transparent,
        elevation: 0,
        centerTitle: false,
      ),
      filledButtonTheme: const FilledButtonThemeData(
        style: ButtonStyle(
          backgroundColor: WidgetStatePropertyAll(Color(0xff1f6fe5)),
          foregroundColor: WidgetStatePropertyAll(Colors.white),
          minimumSize: WidgetStatePropertyAll(Size(48, 42)),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        isDense: true,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 14,
          vertical: 13,
        ),
        fillColor: dark ? const Color(0xff0b0c0e) : scheme.surface,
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
    builder: (context, child) {
      final media = MediaQuery.of(context);
      return MediaQuery(
        data: media.copyWith(
          highContrast: contrast || media.highContrast,
          textScaler: large
              ? media.textScaler.clamp(minScaleFactor: 1.18)
              : media.textScaler,
        ),
        child: child!,
      );
    },
    home: loading
        ? const Scaffold(body: Center(child: CircularProgressIndicator()))
        : s.api.token == null
        ? Login(
            s,
            () => setState(() {}),
            googleSignIn: widget.googleSignIn,
          )
        : Home(
            s,
            () => setState(() {}),
            (dark) {
              setState(() => mode = dark ? ThemeMode.dark : ThemeMode.light);
              s.vault.set('theme', mode.name);
            },
            large: large,
            contrast: contrast,
            updater: widget.updater,
            onDisplay: (key, value) {
              setState(() {
                if (key == 'large') {
                  large = value;
                } else {
                  contrast = value;
                }
              });
              s.vault.set(key, value.toString());
            },
          ),
  );
}
