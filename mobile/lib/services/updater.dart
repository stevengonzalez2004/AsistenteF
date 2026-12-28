import 'dart:convert';
import 'dart:io';
import 'package:flutter/services.dart';

const String kInstalledVersion = '2.1.4';
const String kLatestReleaseApiUrl =
    'https://api.github.com/repos/stevengonzalez2004/AsistenteF/releases/latest';
const String kLatestApkUrl =
    'https://github.com/stevengonzalez2004/AsistenteF/releases/latest/download/AsistenteFinanciero.apk';

const MethodChannel _systemChannel = MethodChannel('ec.finanzas.finanzas/system');

typedef ReleaseFetcher = Future<String?> Function();
typedef ExternalUrlLauncher = Future<void> Function(String url);

/// Compara una etiqueta de release (p. ej. `v2.1.5`) frente a la versión instalada.
bool isNewerReleaseVersion(
  String remoteTag, [
  String currentVersion = kInstalledVersion,
]) {
  List<int>? parse(String raw) {
    var clean = raw.trim();
    if (clean.startsWith('v') || clean.startsWith('V')) {
      clean = clean.substring(1);
    }
    final plusIdx = clean.indexOf('+');
    if (plusIdx != -1) clean = clean.substring(0, plusIdx);
    final dashIdx = clean.indexOf('-');
    if (dashIdx != -1) clean = clean.substring(0, dashIdx);
    if (!RegExp(r'^\d+\.\d+(?:\.\d+)?$').hasMatch(clean)) return null;
    final parts = clean.split('.').map(int.parse).toList();
    while (parts.length < 3) {
      parts.add(0);
    }
    return parts;
  }

  final remote = parse(remoteTag);
  final current = parse(currentVersion);
  if (remote == null || current == null) return false;
  for (var i = 0; i < 3; i++) {
    if (remote[i] != current[i]) return remote[i] > current[i];
  }
  return false;
}

class UpdateCheckResult {
  final String? latestTag;
  final bool hasUpdate;
  final String downloadUrl;

  const UpdateCheckResult({
    this.latestTag,
    required this.hasUpdate,
    this.downloadUrl = kLatestApkUrl,
  });
}

class AppUpdater {
  final String currentVersion;
  final ReleaseFetcher _fetcher;
  final ExternalUrlLauncher _launcher;

  AppUpdater({
    this.currentVersion = kInstalledVersion,
    ReleaseFetcher? releaseFetcher,
    ExternalUrlLauncher? externalLauncher,
  }) : _fetcher = releaseFetcher ?? _defaultFetchLatestTag,
       _launcher = externalLauncher ?? _defaultLaunchUrl;

  static Future<String?> _defaultFetchLatestTag() async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 4);
    try {
      final req = await client.getUrl(Uri.parse(kLatestReleaseApiUrl));
      req.headers.set('Accept', 'application/vnd.github+json');
      req.headers.set('User-Agent', 'AsistenteFinanciero-Android/$kInstalledVersion');
      final res = await req.close().timeout(const Duration(seconds: 6));
      if (res.statusCode != 200) return null;
      final body = await res.transform(utf8.decoder).join().timeout(
        const Duration(seconds: 6),
      );
      final decoded = jsonDecode(body);
      if (decoded is Map<String, dynamic> && decoded['tag_name'] is String) {
        return decoded['tag_name'] as String;
      }
      return null;
    } catch (_) {
      return null;
    } finally {
      client.close(force: true);
    }
  }

  static Future<void> _defaultLaunchUrl(String url) async {
    await _systemChannel.invokeMethod<bool>('openUrl', {'url': url});
  }

  /// Comprueba de forma no bloqueante si existe un release más reciente en GitHub.
  Future<UpdateCheckResult> checkLatest() async {
    try {
      final tag = await _fetcher();
      if (tag == null || tag.trim().isEmpty) {
        return const UpdateCheckResult(hasUpdate: false);
      }
      final trimmed = tag.trim();
      return UpdateCheckResult(
        latestTag: trimmed,
        hasUpdate: isNewerReleaseVersion(trimmed, currentVersion),
      );
    } catch (_) {
      return const UpdateCheckResult(hasUpdate: false);
    }
  }

  Future<void> openDownload([String url = kLatestApkUrl]) => _launcher(url);
}
