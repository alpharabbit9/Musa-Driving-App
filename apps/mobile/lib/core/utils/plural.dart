/// "1 group", "3 groups": a count with its noun in the right number.
String countOf(int count, String one, [String? many]) =>
    '$count ${count == 1 ? one : (many ?? '${one}s')}';
