import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../../core/config/theme/app_colors.dart';
import '../../../../core/config/theme/app_spacing.dart';
import '../../../../core/widgets/fixhub_app_bar.dart';
import '../../../../core/widgets/fixhub_card.dart';
import '../../../../core/widgets/fixhub_error_state.dart';
import '../../data/models/booking_model.dart' show formatRupees;
import '../../data/models/invoice_model.dart';
import '../providers/booking_provider.dart';

class InvoiceScreen extends ConsumerWidget {
  const InvoiceScreen({super.key, required this.paymentId});

  final String paymentId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: const FixHubAppBar(title: 'Invoice'),
      body: ref.watch(invoiceProvider(paymentId)).when(
            data: (invoice) => InvoiceView(invoice: invoice),
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (_, _) => FixHubErrorState(
              onRetry: () => ref.invalidate(invoiceProvider(paymentId)),
            ),
          ),
    );
  }
}

class InvoiceView extends StatelessWidget {
  const InvoiceView({super.key, required this.invoice});

  final InvoiceModel invoice;

  static String _date(DateTime? date) =>
      date == null ? '-' : DateFormat('d MMM yyyy').format(date);

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final muted = textTheme.bodyMedium?.copyWith(color: AppColors.textSecondary);

    Widget row(String label, String value, {bool isBold = false, String? note}) {
      final style = isBold ? textTheme.titleMedium : textTheme.bodyMedium;
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpacing.xxs),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(label, style: isBold ? style : muted),
                  if (note != null && note.isNotEmpty)
                    Text(
                      note,
                      style: textTheme.bodySmall?.copyWith(color: AppColors.textSecondary),
                    ),
                ],
              ),
            ),
            const SizedBox(width: AppSpacing.md),
            Expanded(child: Text(value, style: style, textAlign: TextAlign.end)),
          ],
        ),
      );
    }

    return ListView(
      padding: const EdgeInsets.all(AppSpacing.screenPadding),
      children: [
        FixHubCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('HelpTab', style: textTheme.headlineMedium),
              const SizedBox(height: AppSpacing.sm),
              row('Invoice number', invoice.invoiceNumber),
              row('Invoice date', _date(invoice.invoiceDate?.toLocal())),
              row('Booking ID', invoice.bookingNumber),
              row(
                'Service date',
                '${_date(invoice.scheduledDate)}\n${invoice.scheduledSlot}',
              ),
              if (invoice.customerName case final name?) row('Customer', name),
              if (invoice.address case final address?) row('Address', address),
            ],
          ),
        ),
        const SizedBox(height: AppSpacing.md),
        FixHubCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(invoice.serviceName, style: textTheme.titleLarge),
              const SizedBox(height: AppSpacing.sm),
              for (final item in invoice.items)
                row(item.label, formatRupees(item.amount), note: item.description),
              const Divider(color: AppColors.divider),
              row('Total', formatRupees(invoice.total), isBold: true),
              row('Paid', formatRupees(invoice.amountPaid)),
              if (invoice.amountDue > 0)
                row('Amount Due', formatRupees(invoice.amountDue), isBold: true),
              if (invoice.taxNote case final note?)
                Padding(
                  padding: const EdgeInsets.only(top: AppSpacing.xs),
                  child: Text(
                    note,
                    style: textTheme.bodySmall?.copyWith(color: AppColors.textSecondary),
                  ),
                ),
            ],
          ),
        ),
        if (invoice.payments.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.md),
          FixHubCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Payments', style: textTheme.titleLarge),
                const SizedBox(height: AppSpacing.sm),
                for (final payment in invoice.payments)
                  row(
                    payment.type == 'ADDITIONAL' ? 'Additional charge' : 'Booking',
                    formatRupees(payment.amount),
                    note: '${payment.method == 'CASH' ? 'Cash' : 'Online'}, '
                        '${_date(payment.paidAt?.toLocal())}',
                  ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}
