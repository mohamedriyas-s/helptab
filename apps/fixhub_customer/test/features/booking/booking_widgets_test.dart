import 'package:fixhub_customer/core/session/session_provider.dart';
import 'package:fixhub_customer/features/auth/domain/repositories/auth_repository.dart';
import 'package:fixhub_customer/features/auth/presentation/providers/auth_provider.dart';
import 'package:fixhub_customer/features/booking/data/models/booking_model.dart';
import 'package:fixhub_customer/features/booking/data/models/invoice_model.dart';
import 'package:fixhub_customer/features/booking/domain/repositories/booking_repository.dart';
import 'package:fixhub_customer/features/booking/presentation/providers/booking_provider.dart';
import 'package:fixhub_customer/features/booking/presentation/screens/bookings_list_screen.dart';
import 'package:fixhub_customer/features/booking/presentation/screens/invoice_screen.dart';
import 'package:fixhub_customer/features/booking/presentation/widgets/cancel_booking_dialog.dart';
import 'package:fixhub_customer/features/booking/presentation/widgets/payment_details_card.dart';
import 'package:fixhub_customer/features/booking/presentation/widgets/technician_contact_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'booking_logic_test.dart' show booking;

class FakeBookings implements BookingRepository {
  int activeCalls = 0;
  final historyCalls = <(int, String?)>[];

  @override
  Future<List<BookingModel>> getActiveBookings() async {
    activeCalls++;
    return [booking({})];
  }

  @override
  Future<BookingPage> getBookingHistory({int page = 1, int limit = 10, String? status}) async {
    historyCalls.add((page, status));
    return (
      items: [
        for (var i = 0; i < 10; i++)
          booking({
            'id': '$status-$page-$i',
            'bookingNumber': 'FH-$page-$i',
            'status': status ?? 'COMPLETED',
          }),
      ],
      hasNextPage: page < 3,
      total: 30,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class FakeAuth implements AuthRepository {
  @override
  Future<bool> isLoggedIn() async => false;

  @override
  Future<void> logout() async {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

Widget app(Widget child) => MaterialApp(home: Scaffold(body: SingleChildScrollView(child: child)));

void main() {
  testWidgets('payment card shows what is owed and offers the invoice', (tester) async {
    await tester.pumpWidget(app(PaymentDetailsCard(
      booking: booking({
        'status': 'PENDING_COLLECTION',
        'totalAmount': '398',
        'finalAdditionalAmount': '50',
      }),
    )));
    expect(find.text('Amount Due'), findsOneWidget);
    expect(find.text('Total Paid'), findsNothing);
    expect(find.text('₹398'), findsOneWidget);
    expect(find.text('View Invoice'), findsOneWidget);
  });

  testWidgets('an unpaid booking shows Total, not Total Paid', (tester) async {
    await tester.pumpWidget(app(PaymentDetailsCard(
      booking: booking({'status': 'CANCELLED', 'payment': null}),
    )));
    expect(find.text('Total'), findsOneWidget);
    expect(find.text('Total Paid'), findsNothing);
    expect(find.text('View Invoice'), findsNothing);
  });

  testWidgets('invoice shows the lines and payments', (tester) async {
    final invoice = InvoiceModel.fromJson({
      'invoiceNumber': 'INV-1',
      'invoiceDate': '2026-12-29T08:00:00.000Z',
      'bookingNumber': 'FH-1',
      'serviceName': 'Fan repair',
      'scheduledDate': '2026-12-29T00:00:00.000Z',
      'scheduledSlot': '09:00-11:00',
      'items': [
        {'label': 'Base price', 'amount': 299},
        {'label': 'Additional charge', 'description': 'New capacitor', 'amount': '50'},
      ],
      'total': 398,
      'amountPaid': 398,
      'amountDue': 0,
      'payments': [
        {'type': 'ADDITIONAL', 'method': 'CASH', 'amount': 50, 'paidAt': '2026-12-29T10:00:00Z'},
      ],
      'taxNote': 'Prices include all taxes',
    });
    await tester.binding.setSurfaceSize(const Size(400, 1400));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: InvoiceView(invoice: invoice))));
    expect(find.text('INV-1'), findsOneWidget);
    expect(find.text('New capacitor'), findsOneWidget);
    expect(find.text('Amount Due'), findsNothing);
    expect(find.textContaining('Cash, 29 Dec 2026'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('cancelling returns the chosen reason', (tester) async {
    await tester.binding.setSurfaceSize(const Size(400, 900));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    String? reason;
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () async => reason = await showCancelBookingDialog(context),
          child: const Text('open'),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Booked by mistake'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Yes, Cancel'));
    await tester.pumpAndSettle();
    expect(reason, 'Booked by mistake');
  });

  testWidgets('technician card shows the rating and hides the call button without a number',
      (tester) async {
    await tester.pumpWidget(app(const TechnicianContactCard(technicianData: {
      'rating': '4.75',
      'totalJobs': 12,
      'user': {'name': 'Ravi', 'phone': null},
    })));
    expect(find.text('4.8 (12 jobs)'), findsOneWidget);
    expect(find.byIcon(Icons.call_rounded), findsNothing);
  });

  testWidgets('history loads page by page and can be filtered', (tester) async {
    await tester.binding.setSurfaceSize(const Size(400, 800));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final repo = FakeBookings();
    await tester.pumpWidget(ProviderScope(
      overrides: [
        bookingRepositoryProvider.overrideWithValue(repo),
      ],
      child: const MaterialApp(home: BookingsListScreen()),
    ));
    await tester.pumpAndSettle();
    expect(repo.activeCalls, 0, reason: 'not logged in');

    await tester.tap(find.text('History'));
    await tester.pumpAndSettle();
    expect(repo.historyCalls, [(1, null)]);

    for (var i = 0; i < 12; i++) {
      await tester.drag(find.byType(ListView).last, const Offset(0, -700));
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(repo.historyCalls, [(1, null), (2, null), (3, null)]);

    await tester.tap(find.text('Cancelled').first);
    await tester.pumpAndSettle();
    expect(repo.historyCalls.last, (1, 'CANCELLED'));
    expect(tester.takeException(), isNull);
  });

  test('bookings load after the login and stop at the logout', () async {
    final repo = FakeBookings();
    final container = ProviderContainer(overrides: [
      bookingRepositoryProvider.overrideWithValue(repo),
      authRepositoryProvider.overrideWithValue(FakeAuth()),
    ]);
    addTearDown(container.dispose);
    container.listen(bookingsProvider, (_, _) {});
    expect(await container.read(bookingsProvider.future), isEmpty);
    expect(repo.activeCalls, 0);

    container.read(authProvider.notifier).state = const AuthState(
      status: AuthStatus.authenticated,
    );
    expect(container.read(isLoggedInProvider), isTrue);
    expect(await container.read(bookingsProvider.future), hasLength(1));

    await container.read(authProvider.notifier).logout();
    expect(container.read(isLoggedInProvider), isFalse);
    expect(await container.read(bookingsProvider.future), isEmpty);
    expect(repo.activeCalls, 1);
  });
}
