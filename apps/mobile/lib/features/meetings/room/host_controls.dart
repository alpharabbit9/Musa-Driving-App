import 'package:flutter/foundation.dart';

import '../../../core/network/app_failure.dart';
import '../data/meetings_api.dart';
import '../data/meetings_models.dart';
import '../data/moderation_models.dart';

/// What a host can do in a live class (plan.md Phase 11; I8): lock it, mute
/// or limit students, remove them and let them back in. Every action goes
/// through the API, which re-checks that the caller is a host and records
/// it; nothing is sent from phone to phone.
class HostControls extends ChangeNotifier {
  HostControls({
    required this.api,
    required this.meetingId,
    required MeetingSettings settings,
    required this._locked,
  }) : _allowed = {
         if (settings.allowStudentMic) ClassMedia.mic,
         if (settings.allowStudentCamera) ClassMedia.camera,
         if (settings.allowStudentScreenShare) ClassMedia.screenShare,
       };

  final MeetingsApi api;
  final String meetingId;

  bool _locked;
  bool get locked => _locked;

  /// What the class lets every student use.
  Set<ClassMedia> _allowed;
  bool allows(ClassMedia media) => _allowed.contains(media);

  Map<String, StudentControls> _restricted = const {};

  /// What a host switched off for this student only.
  Set<ClassMedia> blockedFor(String userId) =>
      _restricted[userId]?.blocked ?? const {};

  /// Students removed for good, by name.
  List<StudentControls> get removed =>
      _restricted.values.where((s) => s.banned).toList()..sort(
        (a, b) => a.user.displayName.toLowerCase().compareTo(
          b.user.displayName.toLowerCase(),
        ),
      );

  bool _busy = false;
  bool get busy => _busy;

  /// What the last action did, or why it failed. Shown inside the open
  /// sheet, because a snack bar would sit behind it.
  ({String text, bool failed})? _outcome;
  ({String text, bool failed})? get outcome => _outcome;

  void clearOutcome() {
    if (_outcome == null) return;
    _outcome = null;
    notifyListeners();
  }

  /// Reads the controls in force; another host may have changed them.
  /// Quiet on failure: what is shown stays.
  Future<void> refresh() async {
    try {
      final controls = await api.controls(meetingId);
      _locked = controls.locked;
      _restricted = controls.restricted;
      _changed();
    } on AppFailure {
      // The next action, or opening the sheet again, tries once more.
    }
  }

  Future<bool> setLocked(bool locked) => _run(() async {
    final detail = await api.setLocked(meetingId, locked: locked);
    _locked = detail.locked;
    return _locked
        ? 'Class locked. No one else can join.'
        : 'Class unlocked. Students can join again.';
  });

  Future<bool> muteAll() => _run(() async {
    final muted = await api.muteAll(meetingId);
    return switch (muted) {
      0 => 'No student had their microphone on.',
      1 => '1 student muted.',
      _ => '$muted students muted.',
    };
  });

  /// For every student, including those who join later.
  Future<bool> setAllowed(ClassMedia media, {required bool allowed}) =>
      _run(() async {
        final detail = await api.update(meetingId, {
          switch (media) {
            ClassMedia.mic => 'allowStudentMic',
            ClassMedia.camera => 'allowStudentCamera',
            ClassMedia.screenShare => 'allowStudentScreenShare',
          }: allowed,
        });
        final settings = detail.settings;
        _allowed = {
          if (settings.allowStudentMic) ClassMedia.mic,
          if (settings.allowStudentCamera) ClassMedia.camera,
          if (settings.allowStudentScreenShare) ClassMedia.screenShare,
        };
        final what = mediaNoun(media);
        return allowed
            ? 'Students can use their $what.'
            : 'Students can’t use their $what.';
      });

  Future<bool> mute(String userId, String name, ClassMedia media) =>
      _run(() async {
        await api.muteParticipant(meetingId, userId, media);
        return switch (media) {
          ClassMedia.mic => '$name is muted.',
          ClassMedia.camera => '$name’s camera is off.',
          ClassMedia.screenShare => '$name stopped sharing.',
        };
      });

  Future<bool> setBlocked(
    String userId,
    String name,
    ClassMedia media, {
    required bool blocked,
  }) => _run(() async {
    _store(
      await api.setParticipantPermission(
        meetingId,
        userId,
        media,
        allowed: !blocked,
      ),
    );
    final what = mediaNoun(media);
    return blocked
        ? '$name can’t use their $what.'
        : '$name can use their $what.';
  });

  Future<bool> remove(
    String userId,
    String name, {
    bool ban = false,
    String? reason,
  }) => _run(() async {
    _store(
      await api.removeParticipant(meetingId, userId, ban: ban, reason: reason),
    );
    return ban
        ? '$name was removed and can’t come back.'
        : '$name was removed.';
  });

  Future<bool> letBackIn(String userId, String name) => _run(() async {
    _store(await api.unbanParticipant(meetingId, userId));
    return '$name can join again.';
  });

  void _store(StudentControls student) {
    _restricted = {..._restricted};
    if (student.isRestricted) {
      _restricted[student.user.id] = student;
    } else {
      _restricted.remove(student.user.id);
    }
  }

  Future<bool> _run(Future<String> Function() action) async {
    if (_busy) return false;
    _busy = true;
    _outcome = null;
    _changed();
    try {
      _outcome = (text: await action(), failed: false);
      return true;
    } on AppFailure catch (failure) {
      _outcome = (text: failure.userMessage, failed: true);
      return false;
    } finally {
      _busy = false;
      _changed();
    }
  }

  bool _disposed = false;
  void _changed() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}

/// "microphone", "camera", "screen share" in a sentence.
String mediaNoun(ClassMedia media) => switch (media) {
  ClassMedia.mic => 'microphone',
  ClassMedia.camera => 'camera',
  ClassMedia.screenShare => 'screen share',
};
