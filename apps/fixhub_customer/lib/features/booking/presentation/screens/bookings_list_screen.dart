import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import '../../../../core/config/theme/app_colors.dart';
import '../../../../core/config/theme/app_images.dart';
import '../../../../core/config/theme/app_spacing.dart';
import '../../../../core/widgets/automation_id.dart';
import '../../../../core/widgets/fixhub_shimmer.dart';
import '../../../../core/widgets/fixhub_error_state.dart';
import '../../../../core/widgets/fixhub_status_chip.dart';
import '../../data/models/booking_model.dart';
import '../providers/booking_provider.dart';

/// Bookings list screen — Active and History tabs with rich booking cards.
class BookingsListScreen extends ConsumerStatefulWidget {
  const BookingsListScreen({super.key, this.showBackButton = false});

  final bool showBackButton;

  @override
  ConsumerState<BookingsListScreen> createState() => _BookingsListScreenState();
}

class _BookingsListScreenState extends ConsumerState<BookingsListScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 2, vsync: this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.invalidate(bookingsProvider);
    });
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final bookingsAsync = ref.watch(bookingsProvider);

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        leading: widget.showBackButton
            ? Semantics(
                identifier: 'customer_bookings_back_btn',
                child: IconButton(
                  key: const ValueKey('customer_bookings_back_btn'),
                  onPressed: () => context.pop(),
                  icon: const Icon(
                    Icons.arrow_back_rounded,
                    color: AppColors.textPrimary,
                  ),
                  tooltip: 'Back',
                ),
              )
            : null,
        title: Text(
          'My Bookings',
          style: Theme.of(context).textTheme.titleLarge,
        ),
        centerTitle: false,
        automaticallyImplyLeading: false,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(48),
          child: Container(
            margin: const EdgeInsets.fromLTRB(
                AppSpacing.screenPadding, 0, AppSpacing.screenPadding, 8),
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(12),
            ),
            child: TabBar(
              controller: _tabController,
              labelColor: AppColors.textPrimary,
              unselectedLabelColor: AppColors.textSecondary,
              indicator: BoxDecoration(
                color: AppColors.elevatedSurface,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: AppColors.border, width: 0.5),
              ),
              indicatorSize: TabBarIndicatorSize.tab,
              dividerColor: Colors.transparent,
              labelStyle: Theme.of(context).textTheme.labelLarge?.copyWith(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
              tabs: const [
                Tab(text: 'Active'),
                Tab(text: 'History'),
              ],
            ),
          ),
        ),
      ),
      body: TabBarView(
        controller: _tabController,
        children: [
          bookingsAsync.when(
            data: (bookings) => RefreshIndicator(
              color: AppColors.buttonPrimary,
              backgroundColor: AppColors.elevatedSurface,
              onRefresh: () async {
                ref.invalidate(bookingsProvider);
                await ref.read(bookingsProvider.future);
              },
              child: _BookingsList(bookings: bookings, isActive: true),
            ),
            loading: () => Padding(
              padding: const EdgeInsets.all(AppSpacing.screenPadding),
              child: FixHubShimmer.listPlaceholder(itemCount: 5),
            ),
            error: (error, stackTrace) => FixHubErrorState(
              onRetry: () => ref.invalidate(bookingsProvider),
            ),
          ),
          const _BookingHistory(),
        ],
      ),
    );
  }
}

/// Finished bookings: a page at a time while scrolling, with a filter by status.
class _BookingHistory extends ConsumerStatefulWidget {
  const _BookingHistory();

  @override
  ConsumerState<_BookingHistory> createState() => _BookingHistoryState();
}

class _BookingHistoryState extends ConsumerState<_BookingHistory>
    with AutomaticKeepAliveClientMixin {
  static const _filters = {
    'All': null,
    'Completed': 'COMPLETED',
    'Cancelled': 'CANCELLED',
    'Failed': 'FAILED',
  };

  final List<BookingModel> _bookings = [];

  /// Another filter starts at the top of its list.
  final _scroll = ScrollController(keepScrollOffset: false);
  String? _status;
  int _page = 0;
  bool _hasNextPage = true;
  bool _isLoading = false;
  bool _hasError = false;

  /// Counts the restarts, so that a late answer for an old filter is ignored.
  int _run = 0;

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool restart = false}) async {
    if (!restart && (_isLoading || !_hasNextPage)) return;
    if (restart) _run++;
    final run = _run;
    final page = restart ? 1 : _page + 1;
    setState(() {
      _isLoading = true;
      _hasError = false;
    });
    try {
      final result = await ref
          .read(bookingRepositoryProvider)
          .getBookingHistory(page: page, status: _status);
      if (!mounted || run != _run) return;
      setState(() {
        if (restart) _bookings.clear();
        final known = {for (final booking in _bookings) booking.id};
        _bookings.addAll(result.items.where((booking) => !known.contains(booking.id)));
        _page = page;
        _hasNextPage = result.hasNextPage;
        _isLoading = false;
      });
    } catch (_) {
      if (!mounted || run != _run) return;
      setState(() {
        _isLoading = false;
        _hasError = true;
      });
    }
  }

  void _selectFilter(String? status) {
    setState(() {
      _status = status;
      _bookings.clear();
      _hasNextPage = true;
    });
    _load(restart: true);
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    // A booking that leaves the active list has moved to the history
    ref.listen(bookingsProvider, (previous, next) {
      final before = previous?.value?.map((b) => b.id).toSet() ?? const <String>{};
      final now = next.value?.map((b) => b.id).toSet() ?? const <String>{};
      if (before.difference(now).isNotEmpty) _load(restart: true);
    });

    return Column(
      children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.screenPadding),
          child: Row(
            children: [
              for (final MapEntry(key: label, value: status) in _filters.entries)
                Padding(
                  padding: const EdgeInsets.only(right: AppSpacing.xs),
                  child: AutomationId(
                    id: 'customer_history_filter_${label.toLowerCase()}',
                    child: ChoiceChip(
                      label: Text(label),
                      labelStyle: Theme.of(context).textTheme.labelLarge?.copyWith(
                            color: _status == status
                                ? AppColors.background
                                : AppColors.textPrimary,
                          ),
                      selectedColor: AppColors.buttonPrimary,
                      showCheckmark: false,
                      selected: _status == status,
                      onSelected: (_) => _selectFilter(status),
                    ),
                  ),
                ),
            ],
          ),
        ),
        Expanded(child: _buildList()),
      ],
    );
  }

  Widget _buildList() {
    if (_bookings.isEmpty && _isLoading) {
      return Padding(
        padding: const EdgeInsets.all(AppSpacing.screenPadding),
        child: FixHubShimmer.listPlaceholder(itemCount: 5),
      );
    }
    if (_bookings.isEmpty && _hasError) {
      return FixHubErrorState(onRetry: () => _load(restart: true));
    }

    return RefreshIndicator(
      color: AppColors.buttonPrimary,
      backgroundColor: AppColors.elevatedSurface,
      onRefresh: () => _load(restart: true),
      child: _bookings.isEmpty
          ? const _BookingsList(bookings: [], isActive: false)
          : ListView.separated(
              key: ValueKey(_status),
              controller: _scroll,
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(AppSpacing.screenPadding),
              itemCount: _bookings.length + (_hasNextPage ? 1 : 0),
              separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.md),
              itemBuilder: (context, index) {
                if (index < _bookings.length) return _BookingCard(booking: _bookings[index]);
                if (_hasError) {
                  return TextButton(onPressed: _load, child: const Text('Load more'));
                }
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  if (mounted) _load();
                });
                return const Padding(
                  padding: EdgeInsets.all(AppSpacing.md),
                  child: Center(child: CircularProgressIndicator()),
                );
              },
            ),
    );
  }
}

class _BookingsList extends StatelessWidget {
  const _BookingsList({required this.bookings, required this.isActive});

  final List<BookingModel> bookings;
  final bool isActive;

  @override
  Widget build(BuildContext context) {
    if (bookings.isEmpty) {
      // Scrollable, so that pulling down refreshes it
      return CustomScrollView(
        slivers: [
          SliverFillRemaining(
            hasScrollBody: false,
            child: _EmptyBookingsState(isActive: isActive),
          ),
        ],
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.all(AppSpacing.screenPadding),
      itemCount: bookings.length,
      separatorBuilder: (_, __) => const SizedBox(height: AppSpacing.md),
      itemBuilder: (context, index) {
        final booking = bookings[index];
        return _BookingCard(booking: booking);
      },
    );
  }
}

class _BookingCard extends StatelessWidget {
  const _BookingCard({required this.booking});

  final BookingModel booking;

  @override
  Widget build(BuildContext context) {
    final serviceName = booking.subService?['name'] as String? ?? 'Service';
    final iconConfig = _iconForService(serviceName);

    return GestureDetector(
      onTap: () => context.push('/booking-detail/${booking.id}'),
      child: Container(
        padding: const EdgeInsets.all(AppSpacing.md),
        decoration: BoxDecoration(
          color: AppColors.elevatedSurface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: AppColors.border, width: 0.5),
          boxShadow: [
            BoxShadow(
              color: AppColors.textPrimary.withValues(alpha: 0.03),
              blurRadius: 12,
              offset: const Offset(0, 3),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Header: booking number + status
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    const Icon(
                      Icons.receipt_long_rounded,
                      size: 14,
                      color: AppColors.textDisabled,
                    ),
                    const SizedBox(width: 4),
                    Text(
                      booking.bookingNumber,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                            color: AppColors.textSecondary,
                            fontWeight: FontWeight.w600,
                          ),
                    ),
                  ],
                ),
                FixHubStatusChip(
                  status: booking.statusType,
                  label: booking.displayStatus,
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.md),

            // Service info row
            Row(
              children: [
                // Service icon
                Container(
                  width: 52,
                  height: 52,
                  decoration: BoxDecoration(
                    color: iconConfig.$3,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(
                    iconConfig.$1,
                    color: iconConfig.$2,
                    size: 24,
                  ),
                ),
                const SizedBox(width: AppSpacing.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        serviceName,
                        style: Theme.of(context)
                            .textTheme
                            .titleMedium
                            ?.copyWith(fontWeight: FontWeight.w600),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const SizedBox(height: 3),
                      Row(
                        children: [
                          const Icon(
                            Icons.calendar_today_rounded,
                            size: 13,
                            color: AppColors.textSecondary,
                          ),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Text(
                              '${DateFormat('MMM d, yyyy').format(booking.scheduledDate)} · ${booking.scheduledSlot}',
                              style:
                                  Theme.of(context).textTheme.bodySmall?.copyWith(
                                        color: AppColors.textSecondary,
                                      ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                const Icon(
                  Icons.chevron_right_rounded,
                  color: AppColors.textDisabled,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  (IconData, Color, Color) _iconForService(String name) {
    final lower = name.toLowerCase();
    if (lower.contains('electric') || lower.contains('wiring')) {
      return (Icons.bolt_rounded, const Color(0xFFF59E0B), const Color(0xFFFFF8E1));
    } else if (lower.contains('ac') || lower.contains('air')) {
      return (Icons.ac_unit_rounded, const Color(0xFF2196F3), const Color(0xFFE3F2FD));
    } else if (lower.contains('fan')) {
      return (Icons.air_rounded, const Color(0xFF3F51B5), const Color(0xFFE8EAF6));
    } else if (lower.contains('plumb') || lower.contains('pipe')) {
      return (Icons.plumbing_rounded, const Color(0xFF4CAF50), const Color(0xFFE8F5E9));
    } else if (lower.contains('clean')) {
      return (Icons.cleaning_services_rounded, const Color(0xFF9C27B0), const Color(0xFFF3E5F5));
    }
    return (Icons.home_repair_service_rounded, AppColors.textSecondary, AppColors.surface);
  }
}

class _EmptyBookingsState extends StatelessWidget {
  const _EmptyBookingsState({required this.isActive});

  final bool isActive;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.screenPadding),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Illustration
            Image.asset(
              AppImages.emptyBookings,
              width: 180,
              height: 180,
              fit: BoxFit.contain,
              errorBuilder: (_, __, ___) => const Icon(
                Icons.calendar_today_rounded,
                size: 64,
                color: AppColors.textDisabled,
              ),
            ),
            const SizedBox(height: AppSpacing.xl),
            Text(
              isActive ? 'No active bookings' : 'No booking history',
              style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                    color: AppColors.textPrimary,
                  ),
            ),
            const SizedBox(height: AppSpacing.sm),
            Text(
              isActive
                  ? 'Your active service bookings will appear here.'
                  : 'Completed and cancelled bookings will appear here.',
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: AppColors.textSecondary,
                    height: 1.5,
                  ),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      ),
    );
  }
}
