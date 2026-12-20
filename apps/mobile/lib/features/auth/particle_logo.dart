import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

/// The logo cut into dots: each dot is one sample of the artwork, with the
/// artwork's own colour, at its place in a [size] box.
@immutable
class ParticleField {
  const ParticleField._(this.homes, this.colors, this.size);

  /// Samples [rgba] (straight, not premultiplied) of a [columns] × [rows]
  /// picture. Pixels fainter than [minAlpha] (the soft glow at the edges)
  /// get no dot.
  factory ParticleField.fromRgba(
    Uint8List rgba, {
    required int columns,
    required int rows,
    required Size size,
    int minAlpha = 56,
    double gain = 1.5,
  }) {
    final homes = <double>[];
    final colors = <int>[];
    final cellW = size.width / columns;
    final cellH = size.height / rows;
    for (var row = 0; row < rows; row++) {
      for (var col = 0; col < columns; col++) {
        final i = (row * columns + col) * 4;
        final a = rgba[i + 3];
        if (a < minAlpha) continue;
        homes
          ..add((col + 0.5) * cellW)
          ..add((row + 0.5) * cellH);
        // Thin silver lines lose brightness when sampled down, so the dots
        // are made brighter to match the sharp artwork they hand over to.
        final shown = math.min(255, (a * gain).round());
        colors.add(
          shown << 24 | rgba[i] << 16 | rgba[i + 1] << 8 | rgba[i + 2],
        );
      }
    }
    return ParticleField._(
      Float32List.fromList(homes),
      Int32List.fromList(colors),
      size,
    );
  }

  /// Decodes [asset] at one sample every [spacing] dp of a [size] box.
  static Future<ParticleField> load(
    AssetBundle bundle,
    String asset, {
    required Size size,
    double spacing = ParticleLogo.spacing,
  }) async {
    final columns = (size.width / spacing).round();
    final rows = (size.height / spacing).round();
    final data = await bundle.load(asset);
    final codec = await ui.instantiateImageCodec(
      data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
      targetWidth: columns,
      targetHeight: rows,
    );
    try {
      final frame = await codec.getNextFrame();
      final image = frame.image;
      try {
        final bytes = await image.toByteData(
          format: ui.ImageByteFormat.rawStraightRgba,
        );
        if (bytes == null) throw StateError('Could not read $asset');
        return ParticleField.fromRgba(
          bytes.buffer.asUint8List(bytes.offsetInBytes, bytes.lengthInBytes),
          columns: columns,
          rows: rows,
          size: size,
        );
      } finally {
        image.dispose();
      }
    } finally {
      codec.dispose();
    }
  }

  /// x, y of each dot, in the logo box.
  final Float32List homes;

  /// ARGB of each dot.
  final Int32List colors;

  final Size size;

  int get length => colors.length;
}

/// The splash logo, built from dots: they burst out of the logo's centre,
/// hang for a breath, then fly home along gently curved paths and become
/// the logo (the sharp artwork fades in over them once they have landed).
/// After that, touching the logo plays the same thing again: the badge lets
/// go from the finger outwards, bursts evenly around its own centre and flies
/// home. A touch never pushes dots about, and one while they are in the air
/// is ignored, so every burst ends with the whole badge back in its place.
///
/// Motion choices (design-motion-principles, mobile app, rare event: polish
/// first, with some play): the burst is fast-out (ease-out quart) so it
/// reads as a "boom"; the flight home is ease-in-out so it starts from rest
/// and lands softly; dots near the middle land first so the badge builds
/// outward. With reduce motion on there is no burst, no flight and no
/// touch: the artwork is simply there.
///
/// The widget fills its box; the logo is [logoSize], centred.
class ParticleLogo extends StatefulWidget {
  const ParticleLogo({
    super.key,
    required this.field,
    required this.image,
    required this.logoSize,
    required this.semanticLabel,
    this.onAssembled,
  });

  /// Distance between dots (dp). 2 dp keeps the lettering readable while
  /// the dots are loose, at about 10–15k dots for the badge.
  static const double spacing = 2;

  /// Burst, then the flight home. The last dot lands at
  /// [burst] + [maxDelay] + [flight].
  static const burst = Duration(milliseconds: 460);
  static const maxDelay = Duration(milliseconds: 520);
  static const flight = Duration(milliseconds: 960);
  static Duration get intro => burst + maxDelay + flight;

  /// The sharp artwork fading in over the landed dots.
  static const reveal = Duration(milliseconds: 280);

  /// The dots, or an error if they could not be made (then the plain
  /// artwork is shown).
  final Future<ParticleField> field;

  /// The sharp artwork shown once the dots have landed.
  final ImageProvider image;
  final Size logoSize;
  final String semanticLabel;

  /// Called once, the first time the logo is whole.
  final VoidCallback? onAssembled;

  @override
  State<ParticleLogo> createState() => _ParticleLogoState();
}

enum _Phase { loading, flying, rest }

class _ParticleLogoState extends State<ParticleLogo>
    with TickerProviderStateMixin {
  late final Ticker _ticker = createTicker(_tick);
  late final AnimationController _reveal = AnimationController(
    vsync: this,
    duration: ParticleLogo.reveal,
  );
  final _repaint = _Repaint();

  _Phase _phase = _Phase.loading;
  bool _reduceMotion = false;
  bool _fallback = false;
  bool _assembled = false;
  ParticleField? _field;
  ui.Image? _sprite;

  // Per dot: position, where the burst starts and ends, when the burst
  // reaches it (ms), the unit vector across its flight home (for the curve),
  // its delay and curve.
  late Float32List _pos, _start, _scatter, _kick, _across, _delay, _swirl;
  final _random = math.Random(7);

  // drawRawAtlas buffers.
  late Float32List _transforms, _rects;

  Duration _last = Duration.zero;

  /// How far into the burst and flight home (ms). It advances by at most one
  /// slow frame per frame, so a janky cold start slows the burst down instead
  /// of skipping it.
  double _flyingMs = 0;

  /// Opacity of the dots layer (they fade in at the burst and out under
  /// the artwork).
  double _dotsOpacity = 0;

  /// A touch's burst spreads from the finger at this speed, so the far side
  /// of the badge lets go a moment (about a tenth of a second) later.
  static const double _waveSpeed = 2.4; // dp/ms

  /// Dot diameter: a touch bigger than the spacing, so resting dots close up.
  static const double _dotSize = ParticleLogo.spacing * 1.35;
  static const int _spritePx = 16;

  @override
  void initState() {
    super.initState();
    _reveal.addListener(_onReveal);
    widget.field.then(_onField, onError: (Object _) => _useFallback());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduce = MediaQuery.disableAnimationsOf(context);
    if (reduce == _reduceMotion) return;
    _reduceMotion = reduce;
    if (reduce && _phase != _Phase.loading) _settleNow();
  }

  @override
  void dispose() {
    _ticker.dispose();
    _reveal.dispose();
    _repaint.dispose();
    _sprite?.dispose();
    super.dispose();
  }

  void _onField(ParticleField field) {
    if (!mounted) return;
    if (field.length == 0) return _useFallback();
    _field = field;
    _sprite = _makeSprite();
    _setUp(field);
    setState(() {
      if (_reduceMotion) {
        _settleNow();
      } else {
        _fly();
      }
    });
  }

  void _useFallback() {
    if (!mounted) return;
    setState(() {
      _fallback = true;
      _phase = _Phase.rest;
      _reveal.value = 1;
    });
    _markAssembled();
  }

  /// A soft round dot, white, so each dot takes its colour from the field.
  ui.Image _makeSprite() {
    final recorder = ui.PictureRecorder();
    const r = _spritePx / 2;
    Canvas(recorder).drawCircle(
      const Offset(r, r),
      r - 0.5,
      Paint()..color = const Color(0xFFFFFFFF),
    );
    return recorder.endRecording().toImageSync(_spritePx, _spritePx);
  }

  void _setUp(ParticleField field) {
    final n = field.length;
    final homes = field.homes;
    final center = field.size.center(Offset.zero);
    _pos = Float32List(n * 2);
    _start = Float32List(n * 2);
    _scatter = Float32List(n * 2);
    _kick = Float32List(n);
    _across = Float32List(n * 2);
    _delay = Float32List(n);
    _swirl = Float32List(n);
    _transforms = Float32List(n * 4);
    _rects = Float32List(n * 4);

    // The burst reaches about one logo-width out; dots keep roughly their
    // own side of the badge, so the cloud is a loose, oversized logo.
    final reach = field.size.width * 0.95;
    final maxHome = field.size.shortestSide * 0.72;
    final maxDelayMs = ParticleLogo.maxDelay.inMilliseconds.toDouble();
    final scale = _dotSize / _spritePx;

    for (var i = 0; i < n; i++) {
      final hx = homes[i * 2], hy = homes[i * 2 + 1];
      final dx = hx - center.dx, dy = hy - center.dy;
      final homeDist = math.sqrt(dx * dx + dy * dy);
      final homeAngle = math.atan2(dy, dx);

      // Start: a tight knot in the middle.
      final knotA = _random.nextDouble() * math.pi * 2;
      final knotR = _random.nextDouble() * 4;
      _start[i * 2] = center.dx + math.cos(knotA) * knotR;
      _start[i * 2 + 1] = center.dy + math.sin(knotA) * knotR;

      // Scatter: out along its own direction, give or take ~45°.
      final angle = homeAngle + (_random.nextDouble() - 0.5) * 1.6;
      final r = reach * (0.25 + 0.75 * math.sqrt(_random.nextDouble()));
      _scatterTo(
        i,
        center.dx + math.cos(angle) * r,
        center.dy + math.sin(angle) * r,
      );

      // Middle first, edges last, with some grain.
      _delay[i] =
          maxDelayMs * (0.62 * math.min(homeDist / maxHome, 1)) +
          maxDelayMs * 0.38 * _random.nextDouble();

      _pos[i * 2] = _start[i * 2];
      _pos[i * 2 + 1] = _start[i * 2 + 1];
      _transforms[i * 4] = scale;
      _transforms[i * 4 + 1] = 0;
      _rects[i * 4] = 0;
      _rects[i * 4 + 1] = 0;
      _rects[i * 4 + 2] = _spritePx.toDouble();
      _rects[i * 4 + 3] = _spritePx.toDouble();
    }
    _writeTransforms();
  }

  /// Where the burst carries dot [i], and the path it takes home from there.
  void _scatterTo(int i, double x, double y) {
    _scatter[i * 2] = x;
    _scatter[i * 2 + 1] = y;
    // The flight home bows sideways by up to ±22 dp.
    final homes = _field!.homes;
    final fx = homes[i * 2] - x, fy = homes[i * 2 + 1] - y;
    final len = math.max(math.sqrt(fx * fx + fy * fy), 0.001);
    _across[i * 2] = -fy / len;
    _across[i * 2 + 1] = fx / len;
    _swirl[i] = (_random.nextDouble() - 0.5) * 44;
  }

  /// Aims the next burst: from home, out around the badge's centre. [touch]
  /// (logo box) only sets where the badge lets go first: aiming away from the
  /// finger instead would throw the whole cloud to one side. The delays home
  /// stay as they are, so the badge rebuilds from its middle as at launch.
  void _aimFrom(Offset touch) {
    final field = _field!;
    final homes = field.homes;
    final width = field.size.width;
    final center = field.size.center(Offset.zero);
    _start.setAll(0, homes);
    for (var i = 0; i < field.length; i++) {
      final hx = homes[i * 2], hy = homes[i * 2 + 1];
      final dx = hx - center.dx, dy = hy - center.dy;
      final d = math.sqrt(dx * dx + dy * dy);
      final angle = math.atan2(dy, dx) + (_random.nextDouble() - 0.5) * 1.6;
      final near = 1 - 0.5 * math.min(d / width, 1);
      final r =
          width * 0.8 * near * (0.2 + 0.8 * math.sqrt(_random.nextDouble()));
      _scatterTo(i, hx + math.cos(angle) * r, hy + math.sin(angle) * r);
      _kick[i] = (Offset(hx, hy) - touch).distance / _waveSpeed;
    }
  }

  void _fly() {
    _phase = _Phase.flying;
    _flyingMs = 0;
    _last = Duration.zero;
    _ticker.start();
  }

  void _writeTransforms() {
    final n = _field!.length;
    const half = _dotSize / 2;
    for (var i = 0; i < n; i++) {
      _transforms[i * 4 + 2] = _pos[i * 2] - half;
      _transforms[i * 4 + 3] = _pos[i * 2 + 1] - half;
    }
  }

  void _tick(Duration elapsed) {
    final dt = math.min((elapsed - _last).inMicroseconds / 1e6, 1 / 30);
    _last = elapsed;
    _flyingMs += dt * 1000;
    _stepFlight();
    _repaint.ping();
  }

  static double _easeOutQuart(double t) {
    final u = 1 - t;
    return 1 - u * u * u * u;
  }

  static double _easeInOutCubic(double t) {
    if (t < 0.5) return 4 * t * t * t;
    final u = -2 * t + 2;
    return 1 - u * u * u / 2;
  }

  void _stepFlight() {
    final field = _field!;
    final t = _flyingMs;
    if (t >= ParticleLogo.intro.inMilliseconds) {
      _settleNow();
      return;
    }
    final burstMs = ParticleLogo.burst.inMilliseconds.toDouble();
    final flightMs = ParticleLogo.flight.inMilliseconds.toDouble();
    final homes = field.homes;
    // At launch the dots fade in; on a touch they are already there.
    _dotsOpacity = _assembled ? 1 : math.min(t / 140, 1);

    for (var i = 0; i < field.length; i++) {
      final ix = i * 2, iy = ix + 1;
      final ft = (t - burstMs - _delay[i]) / flightMs;
      if (ft <= 0) {
        final kick = _kick[i];
        final e = _easeOutQuart(((t - kick) / (burstMs - kick)).clamp(0, 1));
        _pos[ix] = _start[ix] + (_scatter[ix] - _start[ix]) * e;
        _pos[iy] = _start[iy] + (_scatter[iy] - _start[iy]) * e;
      } else {
        final e = _easeInOutCubic(math.min(ft, 1));
        final bow = math.sin(math.pi * e) * _swirl[i];
        _pos[ix] =
            _scatter[ix] + (homes[ix] - _scatter[ix]) * e + _across[ix] * bow;
        _pos[iy] =
            _scatter[iy] + (homes[iy] - _scatter[iy]) * e + _across[iy] * bow;
      }
    }
    _writeTransforms();
  }

  /// Every dot home, the artwork in.
  void _settleNow() {
    final field = _field;
    if (field != null) {
      _pos.setAll(0, field.homes);
      _writeTransforms();
    }
    _ticker.stop();
    _phase = _Phase.rest;
    if (_reduceMotion) {
      _reveal.value = 1;
    } else {
      _reveal.forward();
    }
    _dotsOpacity = 1 - _reveal.value;
    _repaint.ping();
    _markAssembled();
  }

  void _markAssembled() {
    if (_assembled) return;
    _assembled = true;
    final callback = widget.onAssembled;
    if (callback == null) return;
    // Not during a build or a frame callback's layout.
    SchedulerBinding.instance.addPostFrameCallback((_) {
      if (mounted) callback();
    });
    SchedulerBinding.instance.ensureVisualUpdate();
  }

  void _onReveal() {
    if (_phase == _Phase.rest) {
      _dotsOpacity = 1 - _reveal.value;
      _repaint.ping();
    }
  }

  // --- Touch -------------------------------------------------------------

  /// Only a whole badge bursts; dots in the air are left to land.
  bool get _touchable =>
      !_reduceMotion && !_fallback && _field != null && _phase == _Phase.rest;

  /// The pointer in the logo box's coordinates.
  Offset _local(Offset position) {
    final box = context.size ?? Size.zero;
    final origin = Offset(
      (box.width - widget.logoSize.width) / 2,
      (box.height - widget.logoSize.height) / 2,
    );
    return position - origin;
  }

  void _onDown(PointerDownEvent event) {
    if (!_touchable) return;
    final touch = _local(event.localPosition);
    if (!(Offset.zero & widget.logoSize).contains(touch)) return;
    _aimFrom(touch);
    _fly();
    // Dots replace the artwork at once: they sit exactly under it.
    _reveal.stop();
    _reveal.value = 0;
    _dotsOpacity = 1;
    _repaint.ping();
  }

  // --- Build -------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final showDots = _field != null && !_fallback;
    return Semantics(
      label: widget.semanticLabel,
      image: true,
      child: ExcludeSemantics(
        child: Listener(
          behavior: HitTestBehavior.opaque,
          onPointerDown: _onDown,
          child: Stack(
            fit: StackFit.expand,
            children: [
              Center(
                child: FadeTransition(
                  opacity: _reveal,
                  child: Image(
                    key: const ValueKey('splash-logo-artwork'),
                    image: widget.image,
                    width: widget.logoSize.width,
                    height: widget.logoSize.height,
                    filterQuality: FilterQuality.medium,
                    gaplessPlayback: true,
                  ),
                ),
              ),
              if (showDots)
                RepaintBoundary(
                  child: CustomPaint(
                    painter: _DotsPainter(this),
                    size: Size.infinite,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Repaint extends ChangeNotifier {
  void ping() => notifyListeners();
}

class _DotsPainter extends CustomPainter {
  _DotsPainter(this.state) : super(repaint: state._repaint);

  final _ParticleLogoState state;
  final _paint = Paint()..filterQuality = FilterQuality.low;

  @override
  void paint(Canvas canvas, Size size) {
    final field = state._field;
    final sprite = state._sprite;
    final opacity = state._dotsOpacity;
    if (field == null || sprite == null || opacity <= 0) return;
    final logo = state.widget.logoSize;
    canvas.save();
    canvas.translate(
      (size.width - logo.width) / 2,
      (size.height - logo.height) / 2,
    );
    if (opacity < 1) {
      canvas.saveLayer(null, Paint()..color = Color.fromRGBO(0, 0, 0, opacity));
    }
    canvas.drawRawAtlas(
      sprite,
      state._transforms,
      state._rects,
      field.colors,
      BlendMode.modulate,
      null,
      _paint,
    );
    if (opacity < 1) canvas.restore();
    canvas.restore();
  }

  @override
  bool shouldRepaint(_DotsPainter old) => old.state != state;
}
