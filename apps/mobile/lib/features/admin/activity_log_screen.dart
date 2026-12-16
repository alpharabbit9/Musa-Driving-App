import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/network/data_version.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/widgets/widgets.dart';
import 'admin_labels.dart';
import 'data/admin_api.dart';
import 'data/admin_models.dart';
import '../../core/utils/plural.dart';

/// Kinds of change to filter the log by (API `action` groups).
enum ActivityKind {
  all('All', []),
  accounts('Accounts', ['account.*', 'user.*']),
  roles('Roles', ['role.*']),
  devices('Devices', ['session.*']),
  groups('Groups', ['group.*', 'enrollment.*', 'instructor.*']),
  classes('Classes', [
    'meeting.*',
    'participant.*',
    'attendance.*',
    'join_code.*',
  ]);

  const ActivityKind(this.label, this.actions);
  final String label;
  final List<String> actions;
}

/// Activity Logs (A6): every change admins and the system made, newest
/// first. When [targetId] is set, only changes to that record.
class ActivityLogScreen extends ConsumerStatefulWidget {
  const ActivityLogScreen({super.key, this.targetId, this.targetName});

  final String? targetId;
  final String? targetName;

  @override
  ConsumerState<ActivityLogScreen> createState() => _ActivityLogScreenState();
}

class _ActivityLogScreenState extends ConsumerState<ActivityLogScreen> {
  ActivityKind _kind = ActivityKind.all;

  @override
  Widget build(BuildContext context) {
    final version = ref.watch(dataVersionProvider);
    final api = ref.watch(adminApiProvider);
    final targetName = widget.targetName;

    return Scaffold(
      appBar: AppBar(title: const Text('Activity log')),
      body: SafeArea(
        bottom: false,
        child: PagedListView<AuditLogEntry>(
          reloadKey: (_kind, version),
          fetch: (page) => api.auditLogs(
            actions: _kind.actions,
            targetId: widget.targetId,
            page: page,
          ),
          itemKey: (entry) => entry.id,
          countLabel: (count) => countOf(count, 'entry', 'entries'),
          endIcon: LucideIcons.history,
          header: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (targetName != null) ...[
                Text(targetName, style: context.type.headline),
                const SizedBox(height: AppSpace.s3),
              ],
              FilterChips<ActivityKind>(
                label: 'Show',
                selected: _kind,
                onSelected: (kind) => setState(() => _kind = kind),
                options: [
                  for (final kind in ActivityKind.values)
                    FilterOption(kind, kind.label),
                ],
              ),
            ],
          ),
          footer: 'Times are UK time. The log can’t be edited.',
          empty: const EmptyState(
            icon: LucideIcons.scrollText,
            title: 'Nothing recorded yet',
          ),
          itemBuilder: (context, entry) => ListRow(
            title: auditActionLabel(entry.action),
            subtitle: [
              if (entry.targetName != null) entry.targetName!,
              '${entry.actorLabel} · ${whenLabel(entry.createdAt)}',
            ].join('\n'),
            onTap: () => showModalBottomSheet<void>(
              context: context,
              // Above the floating tab bar, not under it.
              useRootNavigator: true,
              showDragHandle: true,
              isScrollControlled: true,
              builder: (context) => _EntrySheet(entry),
            ),
          ),
        ),
      ),
    );
  }
}

class _EntrySheet extends StatelessWidget {
  const _EntrySheet(this.entry);

  final AuditLogEntry entry;

  @override
  Widget build(BuildContext context) {
    final type = context.type;
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.6,
      maxChildSize: 0.92,
      builder: (context, controller) => ListView(
        controller: controller,
        padding: EdgeInsets.fromLTRB(
          AppSpace.pageInset,
          0,
          AppSpace.pageInset,
          AppSpace.s8 + context.bottomInset,
        ),
        children: [
          Semantics(
            header: true,
            child: Text(auditActionLabel(entry.action), style: type.headline),
          ),
          const SizedBox(height: AppSpace.s4),
          GroupedSection(
            children: [
              ListRow(title: 'By', value: entry.actorLabel),
              ListRow(title: 'When', value: whenLabel(entry.createdAt)),
              ListRow(
                title: 'Changed',
                value: entry.targetName ?? entry.targetType,
              ),
              ListRow(title: 'Action', value: entry.action),
            ],
          ),
          for (final (label, data) in [
            ('Before', entry.before),
            ('After', entry.after),
            ('More', entry.metadata),
          ])
            if (data != null) ...[
              const SizedBox(height: AppSpace.s5),
              _JsonBlock(label: label, data: data),
            ],
          if (entry.requestId != null) ...[
            const SizedBox(height: AppSpace.s5),
            ListRow(
              title: 'Reference',
              subtitle: entry.requestId,
              trailing: IconButton(
                tooltip: 'Copy reference',
                icon: const Icon(LucideIcons.copy, size: AppSize.iconSm),
                onPressed: () {
                  Clipboard.setData(ClipboardData(text: entry.requestId!));
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Reference copied')),
                  );
                },
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _JsonBlock extends StatelessWidget {
  const _JsonBlock({required this.label, required this.data});

  final String label;
  final Object data;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final text = const JsonEncoder.withIndent('  ').convert(data);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(
            left: AppSpace.s4,
            bottom: AppSpace.s2,
          ),
          child: Text(
            label,
            style: type.subheadline.copyWith(
              color: colors.textSecondary,
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
        AppCard(
          padding: const EdgeInsets.all(AppSpace.s4),
          child: SelectableText(
            text,
            style: type.footnote.copyWith(
              fontFamily: 'monospace',
              fontFamilyFallback: const ['Menlo', 'Roboto Mono'],
            ),
          ),
        ),
      ],
    );
  }
}
