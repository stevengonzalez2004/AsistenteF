import 'package:flutter/material.dart';
import '../api.dart';

typedef Options = Map<String, String>;

class Field {
  final String key, label, initial;
  final Options? choices;
  final bool amount, secret, optional, date;
  const Field(
    this.key,
    this.label, {
    this.initial = '',
    this.choices,
    this.amount = false,
    this.secret = false,
    this.optional = false,
    this.date = false,
  });
}

Future<RecordData?> formSheet(
  BuildContext context,
  String title,
  List<Field> fields, {
  String submit = 'Continuar',
}) => showModalBottomSheet<RecordData>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  showDragHandle: true,
  builder: (_) => Entry(title, fields, submit),
);

class Entry extends StatefulWidget {
  final String title, submit;
  final List<Field> fields;
  const Entry(this.title, this.fields, this.submit, {super.key});
  @override
  State<Entry> createState() => _EntryState();
}

class _EntryState extends State<Entry> {
  final key = GlobalKey<FormState>();
  late final values = {for (final f in widget.fields) f.key: f.initial};
  String? validate(Field f, String? raw) {
    final t = raw?.trim() ?? '';
    if (t.isEmpty) return f.optional ? null : 'Completa este campo';
    if (f.amount &&
        (!RegExp(r'^\d{1,9}([.,]\d{1,2})?$').hasMatch(t) ||
            double.parse(t.replaceAll(',', '.')) <= 0)) {
      return 'Ingresa un importe positivo con hasta dos decimales';
    }
    if (f.key == 'correo' && !RegExp(r'^[^@ ]+@[^@ ]+\.[^@ ]+$').hasMatch(t)) {
      return 'Correo inválido';
    }
    if (f.date &&
        (DateTime.tryParse(t)?.toIso8601String().split('T').first != t)) {
      return 'Escribe AAAA-MM-DD';
    }
    return null;
  }

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    padding: EdgeInsets.fromLTRB(
      22,
      0,
      22,
      24 + MediaQuery.viewInsetsOf(context).bottom,
    ),
    child: SafeArea(
      top: false,
      child: Form(
        key: key,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.title,
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            for (final f in widget.fields)
              Padding(
                padding: const EdgeInsets.only(top: 15),
                child: f.choices == null
                    ? TextFormField(
                        initialValue: f.initial,
                        obscureText: f.secret,
                        enableSuggestions: !f.secret,
                        autocorrect: false,
                        decoration: InputDecoration(
                          labelText: f.label,
                          hintText: f.date ? 'AAAA-MM-DD' : null,
                        ),
                        keyboardType: f.amount
                            ? const TextInputType.numberWithOptions(
                                decimal: true,
                              )
                            : f.key == 'correo'
                            ? TextInputType.emailAddress
                            : TextInputType.text,
                        onChanged: (t) =>
                            values[f.key] = f.secret ? t : t.trim(),
                        validator: (t) => validate(f, t),
                      )
                    : DropdownButtonFormField<String>(
                        isExpanded: true,
                        initialValue: f.choices!.containsKey(f.initial)
                            ? f.initial
                            : null,
                        decoration: InputDecoration(labelText: f.label),
                        items: [
                          for (final e in f.choices!.entries)
                            DropdownMenuItem(
                              value: e.key,
                              child: Text(
                                e.value,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                        ],
                        onChanged: (v) => values[f.key] = v ?? '',
                        validator: (v) => validate(f, v),
                      ),
              ),
            const SizedBox(height: 20),
            FilledButton(
              onPressed: () {
                if (key.currentState!.validate()) {
                  final RecordData result = {
                    for (final f in widget.fields)
                      if (values[f.key]!.isNotEmpty)
                        f.key: f.amount
                            ? values[f.key]!.replaceAll(',', '.')
                            : values[f.key],
                  };
                  Navigator.pop(context, result);
                }
              },
              child: Text(widget.submit),
            ),
          ],
        ),
      ),
    ),
  );
}

Future<bool> confirm(BuildContext context, String title, String detail) async =>
    await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(title),
        content: Text(detail),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Confirmar'),
          ),
        ],
      ),
    ) ??
    false;
