import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/config/theme/app_colors.dart';
import '../../../core/config/theme/app_spacing.dart';
import '../../../core/widgets/fp_card.dart';
import '../domain/job_models.dart';

/// Schedule, customer, address, issue details, notes and timeline of a job.
class JobInfoSections extends StatelessWidget {
  final Job job;

  const JobInfoSections({super.key, required this.job});

  Future<void> _callCustomer() async {
    final phone = job.customer.phone.trim();
    if (phone.isEmpty) return;
    final uri = Uri.parse('tel:$phone');
    if (await canLaunchUrl(uri)) launchUrl(uri);
  }

  Future<void> _openMaps() async {
    final lat = job.address.latitude;
    final lng = job.address.longitude;
    final Uri uri;
    if (lat != null && lng != null && (lat != 0 || lng != 0)) {
      uri = Uri.parse('https://maps.google.com/?q=$lat,$lng');
    } else {
      uri = Uri.parse(
          'https://maps.google.com/?q=${Uri.encodeComponent(job.address.fullAddress)}');
    }
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _Section(
          title: 'Schedule',
          child: Column(
            children: [
              _DetailRow(
                icon: Icons.calendar_today_outlined,
                label: 'Date',
                value: DateFormat(
                  'EEEE, d MMMM yyyy',
                ).format(job.scheduledDate),
              ),
              _DetailRow(
                icon: Icons.access_time_rounded,
                label: 'Time Slot',
                value: job.scheduledSlot,
              ),
            ],
          ),
        ),

        const SizedBox(height: AppSpacing.base),

        // ── Customer ─────────────────────────────────────
        _Section(
          title: 'Customer',
          trailing: job.customer.phone.trim().isNotEmpty
              ? IconButton(
                  onPressed: _callCustomer,
                  icon: const Icon(
                    Icons.call_rounded,
                    size: 20,
                    color: AppColors.primary,
                  ),
                  style: IconButton.styleFrom(
                    backgroundColor: AppColors.primaryContainer,
                    padding: const EdgeInsets.all(8),
                  ),
                )
              : null,
          child: Column(
            children: [
              _DetailRow(
                icon: Icons.person_outline_rounded,
                label: 'Name',
                value: (job.customer.name != null &&
                        job.customer.name!.trim().isNotEmpty)
                    ? job.customer.name!.trim()
                    : '-',
              ),
              if (job.customer.phone.trim().isNotEmpty)
                _DetailRow(
                  icon: Icons.phone_outlined,
                  label: 'Phone',
                  value: job.customer.phone,
                ),
              if (job.customer.email != null &&
                  job.customer.email!.trim().isNotEmpty)
                _DetailRow(
                  icon: Icons.email_outlined,
                  label: 'Email',
                  value: job.customer.email!,
                ),
            ],
          ),
        ),

        const SizedBox(height: AppSpacing.base),

        // ── Address ──────────────────────────────────────
        _Section(
          title: 'Service Location',
          trailing: job.address.latitude != null
              ? IconButton(
                  onPressed: _openMaps,
                  icon: const Icon(
                    Icons.directions_rounded,
                    size: 20,
                    color: AppColors.primary,
                  ),
                  style: IconButton.styleFrom(
                    backgroundColor: AppColors.primaryContainer,
                    padding: const EdgeInsets.all(8),
                  ),
                )
              : null,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _DetailRow(
                icon: Icons.location_on_outlined,
                label: 'Address',
                value: job.address.fullAddress,
              ),
              if (job.address.landmark != null)
                _DetailRow(
                  icon: Icons.place_outlined,
                  label: 'Landmark',
                  value: job.address.landmark!,
                ),
            ],
          ),
        ),

        // ── Customer Issue Details (Notes & Photos/Videos) ──
        if ((job.description != null && job.description!.trim().isNotEmpty) ||
            job.media.where((m) => m.phase == 'BEFORE_SERVICE' || m.phase == null).isNotEmpty) ...[
          const SizedBox(height: AppSpacing.base),
          _Section(
            title: 'Customer Issue Details',
            trailing: const Icon(
              Icons.report_problem_outlined,
              size: 20,
              color: AppColors.primary,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (job.description != null && job.description!.trim().isNotEmpty) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(
                      vertical: AppSpacing.xs,
                    ),
                    child: Text(
                      job.description!,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                            height: 1.4,
                          ),
                    ),
                  ),
                ],
                if (job.media.where((m) => m.phase == 'BEFORE_SERVICE' || m.phase == null).isNotEmpty) ...[
                  if (job.description != null && job.description!.trim().isNotEmpty)
                    const SizedBox(height: AppSpacing.sm),
                  Wrap(
                    spacing: AppSpacing.sm,
                    runSpacing: AppSpacing.sm,
                    children: job.media
                        .where((m) => m.phase == 'BEFORE_SERVICE' || m.phase == null)
                        .map((m) => _MediaThumbReadOnly(media: m))
                        .toList(),
                  ),
                ],
              ],
            ),
          ),
        ],

        if (job.notes != null && job.notes!.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.base),
          _Section(
            title: 'Assignment Note / Instructions',
            trailing: const Icon(
              Icons.assignment_outlined,
              size: 20,
              color: AppColors.primary,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                vertical: AppSpacing.xs,
              ),
              child: Text(
                job.notes!,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: AppColors.textPrimary,
                      height: 1.4,
                    ),
              ),
            ),
          ),
        ],

        const SizedBox(height: AppSpacing.base),

        // ── Timeline ─────────────────────────────────────
        if (job.timeline.isNotEmpty) ...[
          _Section(
            title: 'Timeline',
            child: Column(
              children: job.timeline
                  .map((e) => _TimelineRow(entry: e))
                  .toList(),
            ),
          ),
          const SizedBox(height: AppSpacing.base),
        ],
      ],
    );
  }
}

class _Section extends StatelessWidget {
  final String title;
  final Widget child;
  final Widget? trailing;

  const _Section({required this.title, required this.child, this.trailing});

  @override
  Widget build(BuildContext context) {
    return FpCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                title,
                style: Theme.of(context).textTheme.titleSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                  color: AppColors.textSecondary,
                ),
              ),
              if (trailing != null) trailing!,
            ],
          ),
          const SizedBox(height: AppSpacing.md),
          child,
        ],
      ),
    );
  }
}

class _DetailRow extends StatelessWidget {
  final IconData icon;
  final String label;
  final String value;

  const _DetailRow({
    required this.icon,
    required this.label,
    required this.value,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 16, color: AppColors.textSecondary),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: const TextStyle(
                    fontSize: 11,
                    color: AppColors.textSecondary,
                  ),
                ),
                Text(
                  value,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: AppColors.textPrimary,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _TimelineRow extends StatelessWidget {
  final JobTimelineEntry entry;

  const _TimelineRow({required this.entry});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 8,
            height: 8,
            margin: const EdgeInsets.only(top: 4, right: 12),
            decoration: const BoxDecoration(
              color: AppColors.primary,
              shape: BoxShape.circle,
            ),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  entry.status.replaceAll('_', ' '),
                  style: const TextStyle(
                    fontWeight: FontWeight.w600,
                    fontSize: 13,
                  ),
                ),
                if (entry.note != null && entry.note!.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 2, bottom: 2),
                    child: Text(
                      entry.note!,
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppColors.textPrimary,
                      ),
                    ),
                  ),
                Text(
                  DateFormat('d MMM, h:mm a').format(entry.createdAt.toLocal()),
                  style: const TextStyle(
                    fontSize: 11,
                    color: AppColors.textSecondary,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _MediaThumbReadOnly extends StatelessWidget {
  const _MediaThumbReadOnly({required this.media});

  final JobMedia media;

  @override
  Widget build(BuildContext context) {
    final isVideo = media.type == 'VIDEO';
    final normalizedUrl = media.url.replaceAll(
      'fixhub-uploads.s3.ap-south-1.amazonaws.com',
      'spotfluencerbucket2.s3.ap-south-1.amazonaws.com',
    );

    return GestureDetector(
      onTap: () {
        final uri = Uri.parse(normalizedUrl);
        launchUrl(uri);
      },
      child: SizedBox(
        width: 80,
        height: 80,
        child: Stack(
          fit: StackFit.expand,
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: isVideo
                  ? Container(
                      color: AppColors.surfaceVariant,
                      child: const Center(
                        child: Icon(
                          Icons.videocam_rounded,
                          size: 32,
                          color: AppColors.textSecondary,
                        ),
                      ),
                    )
                  : Image.network(
                      normalizedUrl,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => Container(
                        color: AppColors.surfaceVariant,
                        child: const Icon(Icons.broken_image_rounded,
                            color: AppColors.textSecondary),
                      ),
                    ),
            ),
            // Video label chip
            if (isVideo)
              Positioned(
                bottom: 4,
                left: 4,
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                  decoration: BoxDecoration(
                    color: Colors.black54,
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: const Text(
                    'VIDEO',
                    style: TextStyle(
                        color: Colors.white,
                        fontSize: 8,
                        fontWeight: FontWeight.w700),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
