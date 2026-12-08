import 'package:flutter/widgets.dart';

/// The client's badge logo (Musa Driving Theory Training Center).
///
/// It's the primary brand mark: shown on the splash, the start screen and
/// sign-in. The logo is detailed and colourful, so give it room (≥ 96dp)
/// and keep the surrounding UI monochrome so it stays the focal point.
/// Below ~64dp its lettering is unreadable; screen readers still get [label].
class AppLogo extends StatelessWidget {
  const AppLogo({
    super.key,
    this.size = 120,
    this.label = 'Musa Driving Theory Training Center logo',
  });

  static const assetPath = 'assets/branding/logo.png';

  final double size;
  final String label;

  @override
  Widget build(BuildContext context) {
    final dpr = MediaQuery.devicePixelRatioOf(context);
    return Image.asset(
      assetPath,
      width: size,
      height: size,
      // Decode at display size, not the full 768px, to save memory.
      cacheWidth: (size * dpr).round(),
      filterQuality: FilterQuality.medium,
      semanticLabel: label,
    );
  }
}
