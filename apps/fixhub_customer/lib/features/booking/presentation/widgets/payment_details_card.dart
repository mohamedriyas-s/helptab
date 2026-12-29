import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/config/theme/app_colors.dart';
import '../../../../core/config/theme/app_spacing.dart';
import '../../../../core/router/route_names.dart';
import '../../../../core/widgets/fixhub_button.dart';
import '../../../../core/widgets/fixhub_card.dart';
import '../../data/models/booking_model.dart';

/// The prices of a booking, what is paid and what is still owed.
class PaymentDetailsCard extends StatelessWidget {
  const PaymentDetailsCard({super.key, required this.booking});

  final BookingModel booking;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final isSettled = booking.isBookingPaid && booking.amountDue <= 0;
    final paymentId = booking.payment?['id']?.toString();
    final hasInvoice = paymentId != null &&
        booking.isBookingPaid &&
        (booking.status == 'COMPLETED' || booking.isPendingCollection);

    Widget row(String label, String value, {TextStyle? style, Color? color}) => Padding(
          padding: const EdgeInsets.only(bottom: AppSpacing.xs),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  style: (style ?? textTheme.bodyMedium)
                      ?.copyWith(color: color ?? AppColors.textSecondary),
                ),
              ),
              Text(value, style: (style ?? textTheme.bodyMedium)?.copyWith(color: color)),
            ],
          ),
        );

    return FixHubCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Payment Details', style: textTheme.titleLarge),
          const SizedBox(height: AppSpacing.sm),
          row('Base price', formatRupees(booking.baseServicePrice)),
          if (booking.platformFee > 0) row('Platform Fee', formatRupees(booking.platformFee)),
          if (booking.extraCharge > 0)
            row(
              booking.hasFinalBill ? 'Additional Charge' : 'Additional Charge (approved)',
              formatRupees(booking.extraCharge),
            ),
          const Divider(height: AppSpacing.md, color: AppColors.divider),
          if (isSettled)
            row(
              'Total Paid',
              formatRupees(booking.amountPaid),
              style: textTheme.titleMedium,
              color: AppColors.textPrimary,
            )
          else ...[
            row(
              'Total',
              formatRupees(booking.grandTotal),
              style: textTheme.titleMedium,
              color: AppColors.textPrimary,
            ),
            if (booking.amountPaid > 0) row('Paid', formatRupees(booking.amountPaid)),
            if (booking.amountDue > 0)
              row(
                'Amount Due',
                formatRupees(booking.amountDue),
                style: textTheme.titleMedium,
                color: AppColors.warning,
              ),
          ],
          row(
            'Status',
            booking.paymentStatus,
            style: textTheme.titleMedium,
            color: booking.paymentStatus == 'PAID' ? AppColors.success : AppColors.warning,
          ),
          Text(
            'Prices include all taxes',
            style: textTheme.bodySmall?.copyWith(color: AppColors.textSecondary),
          ),
          if (hasInvoice) ...[
            const SizedBox(height: AppSpacing.md),
            FixHubButton.secondary(
              automationId: 'customer_booking_detail_invoice_btn',
              label: 'View Invoice',
              onPressed: () => context.push(RouteNames.invoice(paymentId)),
            ),
          ],
        ],
      ),
    );
  }
}
