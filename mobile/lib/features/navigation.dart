part of 'home.dart';

const _blue = Color(0xff1f6fe5);
const _sections = {
  'Inicio': 'Panel',
  'Carteras': 'Carteras',
  'Espacios': 'Grupos',
  'Presupuestos': 'Presupuestos',
  'Recordatorios': 'Fijos',
  'Deudas': 'Deudas',
  'Metas': 'Metas',
  'Asistente': 'Asistente IA',
  'Movimientos': 'Movimientos',
  'Registrar': 'Registrar',
  'Reportes': 'Reportes',
};

extension _Navigation on _HomeState {
  Widget navigation(bool notices) {
    final scheme = Theme.of(context).colorScheme;
    final dark = scheme.brightness == Brightness.dark;
    final name = (profile['nombre'] as String? ?? '').trim();
    final current = page == 'Detalle' ? 'Espacios' : page;
    Widget control(
      String label,
      IconData icon,
      bool active,
      VoidCallback press,
    ) => IconButton(
      tooltip: label,
      isSelected: active,
      iconSize: 19,
      style: IconButton.styleFrom(
        minimumSize: const Size.square(36),
        padding: EdgeInsets.zero,
        backgroundColor: active ? _blue : Colors.transparent,
        foregroundColor: active ? Colors.white : scheme.onSurfaceVariant,
      ),
      onPressed: press,
      icon: Icon(icon),
    );
    return Material(
      color: dark ? const Color(0xff0a0a0b) : scheme.surface,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 4, 6, 0),
            child: Row(
              children: [
                Container(
                  width: 32,
                  height: 32,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(10),
                    gradient: const LinearGradient(
                      colors: [Color(0xff55aaff), _blue, Color(0xff1047ad)],
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                    ),
                  ),
                  child: const Icon(
                    Icons.insights_rounded,
                    color: Colors.white,
                    size: 22,
                  ),
                ),
                const SizedBox(width: 7),
                const Expanded(
                  child: Text(
                    'Asistente Financiero',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 14,
                      height: 1.08,
                    ),
                  ),
                ),
                Material(
                  color: scheme.surfaceContainerHighest,
                  shape: const StadiumBorder(),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      control(
                        'Modo oscuro',
                        dark
                            ? Icons.dark_mode_outlined
                            : Icons.light_mode_outlined,
                        dark,
                        () => widget.theme(!dark),
                      ),
                      control(
                        'Ampliar texto',
                        Icons.text_fields,
                        widget.large,
                        () => widget.onDisplay('large', !widget.large),
                      ),
                      control(
                        'Alto contraste',
                        Icons.contrast,
                        widget.contrast,
                        () => widget.onDisplay('contrast', !widget.contrast),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  tooltip: 'Perfil',
                  onPressed: busy ? null : () => go('Perfil'),
                  icon: CircleAvatar(
                    radius: 15,
                    backgroundColor: scheme.secondaryContainer,
                    child: Text(
                      name.isEmpty ? '?' : name.characters.first.toUpperCase(),
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.bold,
                        color: scheme.onSecondaryContainer,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Row(
            children: [
              Expanded(
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: Row(
                    children: [
                      for (final entry in <String, String>{
                        if (isAuditor) ...{
                          'Inicio': 'Panel',
                          'Carteras': 'Carteras',
                          'Movimientos': 'Movimientos',
                        } else
                          ..._sections,
                        if (canViewAudit) 'Auditoría': 'Auditoría',
                      }.entries)
                        _SectionButton(
                          key: ValueKey('nav-${entry.key}'),
                          label: entry.value,
                          selected: current == entry.key,
                          onTap: busy ? null : () => go(entry.key),
                        ),
                    ],
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Actualizar',
                onPressed: refresh,
                icon: const Icon(Icons.refresh, size: 20),
              ),
              IconButton(
                tooltip: 'Notificaciones',
                onPressed: busy ? null : () => go('Notificaciones'),
                icon: Badge(
                  isLabelVisible: notices,
                  child: const Icon(Icons.notifications_none, size: 21),
                ),
              ),
              IconButton(
                key: const ValueKey('nav-Más'),
                tooltip: 'Más',
                onPressed: busy ? null : () => go('Más'),
                icon: const Icon(Icons.menu_rounded, size: 21),
              ),
            ],
          ),
          Divider(height: 1, color: scheme.outlineVariant),
        ],
      ),
    );
  }
}

class _SectionButton extends StatefulWidget {
  const _SectionButton({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
  });
  final String label;
  final bool selected;
  final VoidCallback? onTap;
  @override
  State<_SectionButton> createState() => _SectionButtonState();
}

class _SectionButtonState extends State<_SectionButton> {
  @override
  void didUpdateWidget(_SectionButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.selected && !oldWidget.selected) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && widget.selected) {
          Scrollable.ensureVisible(
            context,
            alignment: .5,
            duration: const Duration(milliseconds: 180),
          );
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) => Semantics(
    selected: widget.selected,
    child: TextButton(
      onPressed: widget.onTap,
      style: TextButton.styleFrom(
        backgroundColor: widget.selected ? _blue : Colors.transparent,
        foregroundColor: widget.selected
            ? Colors.white
            : Theme.of(context).colorScheme.onSurfaceVariant,
        minimumSize: const Size(48, 36),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
      ),
      child: Text(widget.label),
    ),
  );
}
