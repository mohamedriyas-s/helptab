import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/legacy.dart';
import '../../data/datasources/booking_remote_datasource.dart';
import '../../data/models/booking_model.dart';
import '../../data/models/invoice_model.dart';
import '../../data/repositories/booking_repository_impl.dart';
import '../../domain/repositories/booking_repository.dart';
import '../../../../core/network/dio_client.dart';
import '../../../../core/session/session_provider.dart';

final bookingRepositoryProvider = Provider<BookingRepository>((ref) {
  final dio = ref.watch(dioProvider);
  return BookingRepositoryImpl(BookingRemoteDataSource(dio));
});

final bookingsProvider =
    AsyncNotifierProvider<BookingsListNotifier, List<BookingModel>>(
  BookingsListNotifier.new,
);

/// The bookings that are not finished yet. Loads only while a customer is logged in.
class BookingsListNotifier extends AsyncNotifier<List<BookingModel>> {
  late BookingRepository _repository;
  Timer? _pollTimer;

  @override
  FutureOr<List<BookingModel>> build() async {
    _repository = ref.watch(bookingRepositoryProvider);
    _pollTimer?.cancel();
    if (!ref.watch(isLoggedInProvider)) return const [];

    _pollTimer = Timer.periodic(const Duration(seconds: 4), (_) {
      refreshSilent();
    });
    ref.onDispose(() {
      _pollTimer?.cancel();
    });
    try {
      return await _repository.getActiveBookings();
    } catch (_) {
      if (state.hasValue && state.value != null) {
        return state.value!;
      }
      return const [];
    }
  }

  Future<void> refreshSilent() async {
    try {
      final items = await _repository.getActiveBookings();
      if (ref.mounted && ref.read(isLoggedInProvider)) {
        state = AsyncValue.data(items);
      }
    } catch (_) {}
  }
}

/// Number of all bookings and of completed ones, for the profile screen.
final bookingCountsProvider =
    FutureProvider.autoDispose<({int total, int completed})>((ref) async {
  final repo = ref.watch(bookingRepositoryProvider);
  final active = await ref.watch(bookingsProvider.future);
  final (finished, completed) = await (
    repo.getBookingHistory(limit: 1),
    repo.getBookingHistory(limit: 1, status: 'COMPLETED'),
  ).wait;
  return (total: active.length + finished.total, completed: completed.total);
});

final invoiceProvider =
    FutureProvider.autoDispose.family<InvoiceModel, String>((ref, paymentId) async {
  final data = await BookingRemoteDataSource(ref.watch(dioProvider)).getInvoice(paymentId);
  return InvoiceModel.fromJson(data);
});

final bookingDetailProvider = FutureProvider.family<BookingModel, String>((ref, id) async {
  final repo = ref.watch(bookingRepositoryProvider);
  return repo.getBooking(id);
});

typedef AvailableSlotsParams = ({String subServiceId, String pincode, String date});

final availableSlotsProvider = FutureProvider.family<List<String>, AvailableSlotsParams>((ref, params) async {
  final repo = ref.watch(bookingRepositoryProvider);
  return repo.getAvailableSlots(params.subServiceId, params.pincode, params.date);
});

final bookingActionProvider = StateNotifierProvider<BookingActionNotifier, AsyncValue<void>>((ref) {
  final dio = ref.watch(dioProvider);
  final dataSource = BookingRemoteDataSource(dio);
  return BookingActionNotifier(ref.watch(bookingRepositoryProvider), ref, dataSource);
});

class BookingActionNotifier extends StateNotifier<AsyncValue<void>> {
  final BookingRepository _repository;
  final Ref _ref;
  final BookingRemoteDataSource _dataSource;

  BookingActionNotifier(this._repository, this._ref, this._dataSource)
      : super(const AsyncValue.data(null));

  Future<void> cancelBooking(String id, String reason) async {
    try {
      state = const AsyncValue.loading();
      await _repository.cancelBooking(id, reason);
      state = const AsyncValue.data(null);
      _ref.invalidate(bookingsProvider);
      _ref.invalidate(bookingDetailProvider(id));
    } catch (e, st) {
      state = AsyncValue.error(e, st);
      rethrow;
    }
  }

  Future<void> submitReview(String bookingId, int rating, String? comment) async {
    try {
      state = const AsyncValue.loading();
      await _dataSource.submitReview(bookingId, rating, comment);
      state = const AsyncValue.data(null);
      _ref.invalidate(bookingDetailProvider(bookingId));
    } catch (e, st) {
      state = AsyncValue.error(e, st);
      rethrow;
    }
  }

  Future<void> approveRevision(String bookingId) async {
    try {
      state = const AsyncValue.loading();
      await _dataSource.approveRevision(bookingId);
      state = const AsyncValue.data(null);
      _ref.invalidate(bookingDetailProvider(bookingId));
      _ref.invalidate(bookingsProvider);
    } catch (e, st) {
      state = AsyncValue.error(e, st);
      rethrow;
    }
  }

  Future<void> rejectRevision(String bookingId) async {
    try {
      state = const AsyncValue.loading();
      await _dataSource.rejectRevision(bookingId);
      state = const AsyncValue.data(null);
      _ref.invalidate(bookingDetailProvider(bookingId));
      _ref.invalidate(bookingsProvider);
    } catch (e, st) {
      state = AsyncValue.error(e, st);
      rethrow;
    }
  }

  /// A new start or completion code, for example when the old one has expired.
  Future<void> renewOtp(String bookingId) async {
    try {
      state = const AsyncValue.loading();
      await _dataSource.renewOtp(bookingId);
      state = const AsyncValue.data(null);
      _ref.invalidate(bookingDetailProvider(bookingId));
      _ref.invalidate(bookingsProvider);
    } catch (e, st) {
      state = AsyncValue.error(e, st);
      rethrow;
    }
  }
}
