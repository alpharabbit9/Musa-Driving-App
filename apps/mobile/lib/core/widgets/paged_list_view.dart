import 'package:flutter/material.dart';

import '../network/app_failure.dart';
import '../network/paged.dart';
import '../theme/app_theme.dart';
import '../theme/tokens/app_tokens.dart';
import 'app_button.dart';
import 'glass.dart';
import 'scroll_insets.dart';
import 'state_views.dart';

/// Loads page [page] (1-based) of a list.
typedef PageFetcher<T> = Future<Paged<T>> Function(int page);

/// A lazily built, paged list in one grouped white container
/// (Design.md §7.3): rows share the surface, with inset separators and
/// rounded first and last corners. The next page loads as the end comes
/// into view; pull down to reload.
///
/// Changing [reloadKey] (a filter, a search term, a data version) reloads
/// from page 1. Answers to an older request are dropped, so a slow
/// response can never overwrite a newer filter's results.
class PagedListView<T> extends StatefulWidget {
  const PagedListView({
    super.key,
    required this.fetch,
    required this.itemBuilder,
    required this.itemKey,
    required this.empty,
    this.reloadKey,
    this.header,
    this.footer,
    this.countLabel,
    this.endIcon,
    this.endActionLabel,
    this.onEndAction,
    this.padding = const EdgeInsets.fromLTRB(
      AppSpace.pageInset,
      AppSpace.s4,
      AppSpace.pageInset,
      AppSpace.s8,
    ),
  });

  final PageFetcher<T> fetch;
  final Widget Function(BuildContext context, T item) itemBuilder;

  /// Stable identity for each row, so rows keep their state across reloads.
  final Object Function(T item) itemKey;

  /// Shown when the first page is empty.
  final Widget empty;
  final Object? reloadKey;

  /// Scrolls with the list, above the rows (filters, explanations).
  final Widget? header;

  /// Below the rows, e.g. an explanation of the list.
  final String? footer;

  /// Once the whole list is loaded, a quiet summary closes it in the space
  /// that's left ("3 groups", the list's icon, and optionally one action),
  /// so a short list reads as complete rather than as an unfinished,
  /// mostly empty page. Shown only when [countLabel] is given.
  final String Function(int count)? countLabel;
  final IconData? endIcon;

  /// The list's natural next step ("Add a group"), as a secondary button.
  final String? endActionLabel;
  final VoidCallback? onEndAction;
  final EdgeInsetsGeometry padding;

  @override
  State<PagedListView<T>> createState() => _PagedListViewState<T>();
}

class _PagedListViewState<T> extends State<PagedListView<T>> {
  final _items = <T>[];
  int _page = 0;
  bool _hasMore = true;
  bool _loading = false;
  AppFailure? _error;

  /// Bumped on every reload; answers for an older generation are ignored.
  int _generation = 0;

  @override
  void initState() {
    super.initState();
    _reload();
  }

  @override
  void didUpdateWidget(covariant PagedListView<T> oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.reloadKey != widget.reloadKey) _reload();
  }

  Future<void> _reload() {
    _generation++;
    setState(() {
      _items.clear();
      _page = 0;
      _hasMore = true;
      _loading = false;
      _error = null;
    });
    return _loadNext();
  }

  Future<void> _loadNext() async {
    if (_loading || !_hasMore) return;
    final generation = _generation;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final page = await widget.fetch(_page + 1);
      if (!mounted || generation != _generation) return;
      setState(() {
        _items.addAll(page.items);
        _page = page.page;
        _hasMore = page.hasMore;
      });
    } on AppFailure catch (failure) {
      if (!mounted || generation != _generation) return;
      setState(() => _error = failure);
    } finally {
      if (mounted && generation == _generation) {
        setState(() => _loading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final header = widget.header;
    final firstLoad = _items.isEmpty;
    final padding = widget.padding.resolve(Directionality.of(context));

    // The first page decides the whole body: spinner, error or empty.
    Widget? state;
    if (firstLoad && _error != null) {
      state = ErrorState(message: _error!.userMessage, onRetry: _loadNext);
    } else if (firstLoad && (_loading || _hasMore)) {
      state = const LoadingState();
    } else if (firstLoad) {
      state = widget.empty;
    }

    final count = _items.length;
    final showEnd =
        state == null &&
        !_hasMore &&
        _error == null &&
        widget.countLabel != null;
    // The header is always the first sliver, so a search field inside it
    // keeps its text and focus while the rows below reload.
    return RefreshIndicator(
      onRefresh: _reload,
      child: CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          SliverPadding(
            padding: EdgeInsets.fromLTRB(
              padding.left,
              padding.top,
              padding.right,
              0,
            ),
            sliver: SliverToBoxAdapter(
              child: header == null
                  ? const SizedBox.shrink()
                  : Padding(
                      padding: const EdgeInsets.only(bottom: AppSpace.s4),
                      child: header,
                    ),
            ),
          ),
          if (state != null)
            SliverFillRemaining(hasScrollBody: false, child: state)
          else
            SliverPadding(
              padding: EdgeInsets.fromLTRB(
                padding.left,
                0,
                padding.right,
                // Room for the floating tab bar, when there is one.
                showEnd ? 0 : padding.bottom + context.bottomInset,
              ),
              // Rows, then one trailing slot for "loading more", a retry,
              // or the footer.
              sliver: SliverList.builder(
                itemCount: count + 1,
                itemBuilder: (context, index) {
                  if (index == count) return _trailing(context);
                  if (index >= count - 3 &&
                      _hasMore &&
                      !_loading &&
                      _error == null) {
                    WidgetsBinding.instance.addPostFrameCallback((_) {
                      if (mounted) _loadNext();
                    });
                  }
                  final item = _items[index];
                  return GroupedItem(
                    key: ValueKey(widget.itemKey(item)),
                    first: index == 0,
                    last: index == count - 1,
                    child: widget.itemBuilder(context, item),
                  );
                },
              ),
            ),
          if (showEnd)
            SliverFillRemaining(
              hasScrollBody: false,
              child: Padding(
                padding: EdgeInsets.fromLTRB(
                  padding.left,
                  AppSpace.s10,
                  padding.right,
                  padding.bottom + context.bottomInset,
                ),
                child: _ListEnd(
                  icon: widget.endIcon,
                  label: widget.countLabel!(count),
                  actionLabel: widget.endActionLabel,
                  onAction: widget.onEndAction,
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _trailing(BuildContext context) {
    if (_error != null) {
      return Padding(
        padding: const EdgeInsets.only(top: AppSpace.s4),
        child: Column(
          children: [
            Text(
              _error!.userMessage,
              textAlign: TextAlign.center,
              style: context.type.subheadline.copyWith(
                color: context.colors.dangerText,
              ),
            ),
            const SizedBox(height: AppSpace.s2),
            AppButton.secondary(label: 'Load more', onPressed: _loadNext),
          ],
        ),
      );
    }
    if (_hasMore) {
      return const Padding(
        padding: EdgeInsets.all(AppSpace.s4),
        child: LoadingState(label: 'Loading more'),
      );
    }
    final footer = widget.footer;
    if (footer == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpace.s4,
        AppSpace.s2,
        AppSpace.s4,
        0,
      ),
      child: Text(
        footer,
        style: context.type.footnote.copyWith(
          color: context.colors.textSecondary,
        ),
      ),
    );
  }
}

/// One row of a grouped container built row by row (lazy lists): the
/// surface, the rounded corners at either end, and the inset separator.
class GroupedItem extends StatelessWidget {
  const GroupedItem({
    super.key,
    required this.first,
    required this.last,
    required this.child,
  });

  final bool first;
  final bool last;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    // The same shape and fill as every other card (24px, the glass fill;
    // rows are built one by one, so there's no shared backdrop blur).
    const radius = Radius.circular(AppRadius.card);
    return ClipRRect(
      borderRadius: BorderRadius.vertical(
        top: first ? radius : Radius.zero,
        bottom: last ? radius : Radius.zero,
      ),
      child: ColoredBox(
        color: colors.cardFill,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!first)
              Divider(
                color: colors.separator,
                indent: AppSpace.s4,
                endIndent: AppSpace.s4,
              ),
            child,
          ],
        ),
      ),
    );
  }
}

/// The close of a fully loaded list: its icon in a glass tile, a count,
/// and optionally the list's next step. Centred in the space below the
/// rows, a little above the middle, where the eye lands.
class _ListEnd extends StatelessWidget {
  const _ListEnd({
    required this.label,
    this.icon,
    this.actionLabel,
    this.onAction,
  });

  final String label;
  final IconData? icon;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return Align(
      alignment: const Alignment(0, -0.35),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Opacity(
              opacity: 0.85,
              child: GlassIconTile(
                icon: icon!,
                size: AppSize.tileLg,
                color: colors.textSecondary,
              ),
            ),
            const SizedBox(height: AppSpace.s3),
          ],
          Text(
            label,
            textAlign: TextAlign.center,
            style: context.type.subheadline.copyWith(
              color: colors.textSecondary,
              fontWeight: FontWeight.w500,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: AppSpace.s4),
            AppButton.secondary(label: actionLabel!, onPressed: onAction),
          ],
        ],
      ),
    );
  }
}
