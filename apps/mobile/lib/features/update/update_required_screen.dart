import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/theme/app_theme.dart';
import '../../core/theme/tokens/app_tokens.dart';
import '../../core/update/app_update.dart';
import '../../core/widgets/widgets.dart';
import '../auth/auth_layout.dart';

/// Shown instead of the whole app when this version is too old for the
/// server. The button opens the store; updating restarts the app, and
/// coming back without updating asks the server again.
class UpdateRequiredScreen extends ConsumerStatefulWidget {
  const UpdateRequiredScreen({super.key});

  @override
  ConsumerState<UpdateRequiredScreen> createState() =>
      _UpdateRequiredScreenState();
}

class _UpdateRequiredScreenState extends ConsumerState<UpdateRequiredScreen> {
  bool _checking = false;
  bool _couldNotOpen = false;

  Future<void> _update(Uri url) async {
    final opened = await ref.read(openUpdatePageProvider)(url);
    if (mounted) setState(() => _couldNotOpen = !opened);
  }

  Future<void> _checkAgain() async {
    setState(() => _checking = true);
    await ref.read(requiredUpdateProvider.notifier).check();
    if (mounted) setState(() => _checking = false);
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final type = context.type;
    final url = ref.watch(requiredUpdateProvider)?.updateUrl;

    return AuthLayout(
      children: [
        Center(
          child: ExcludeSemantics(
            child: SizedBox.square(
              dimension: 64,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: colors.infoBg,
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  LucideIcons.download,
                  size: 28,
                  color: colors.infoText,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: AppSpace.s6),
        Semantics(
          header: true,
          child: Text(
            'Update the app',
            textAlign: TextAlign.center,
            style: type.title,
          ),
        ),
        const SizedBox(height: AppSpace.s3),
        Text(
          url != null
              ? 'This version no longer works. Install the latest one to '
                    'carry on. Your account and classes stay as they are.'
              : 'This version no longer works. Contact the school to get the '
                    'latest one. Your account and classes stay as they are.',
          textAlign: TextAlign.center,
          style: type.callout.copyWith(color: colors.textSecondary),
        ),
        if (_couldNotOpen) ...[
          const SizedBox(height: AppSpace.s6),
          const NoticeBanner(
            message:
                "Couldn't open the store. Open it yourself and search for "
                'Musa Theory.',
          ),
        ],
        const SizedBox(height: AppSpace.s8),
        if (url != null)
          AppButton(
            label: 'Update now',
            expand: true,
            onPressed: () => _update(url),
          )
        else
          AppButton(
            label: 'Check again',
            expand: true,
            loading: _checking,
            onPressed: _checkAgain,
          ),
      ],
    );
  }
}
