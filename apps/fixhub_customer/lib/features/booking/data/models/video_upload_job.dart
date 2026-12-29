/// The server accepts videos up to 30 MB and 60 seconds.
const maxVideoBytes = 30 * 1024 * 1024;
const maxVideoSeconds = 60;

/// Why this video cannot be sent, or null when its length is fine. A recording of
/// 60 seconds is often a few milliseconds longer, so only full seconds count.
String? videoLengthProblem(double? durationMs) {
  if (durationMs == null || durationMs <= 0) {
    return 'Could not read this video. Please choose another one.';
  }
  return durationMs ~/ 1000 > maxVideoSeconds
      ? 'Videos can be up to $maxVideoSeconds seconds long. Please choose a shorter one.'
      : null;
}

enum VideoUploadStep { preparing, uploading, attaching, failed }

/// A video on its way to a booking. Saved on the phone, so it survives closing the app.
class VideoUploadJob {
  const VideoUploadJob({
    required this.bookingId,
    required this.path,
    required this.durationSeconds,
    this.step = VideoUploadStep.preparing,
    this.isCompressed = false,
    this.taskId,
    this.uploadUrl,
    this.isUploaded = false,
    this.progress = 0,
    this.error,
  });

  final String bookingId;
  final String path;
  final int durationSeconds;
  final VideoUploadStep step;
  final bool isCompressed;
  final String? taskId;
  final String? uploadUrl;

  /// The file has arrived; only the link to the booking is missing.
  final bool isUploaded;
  final double progress;
  final String? error;

  bool get isFailed => step == VideoUploadStep.failed;

  String get label => switch (step) {
        VideoUploadStep.preparing => 'Preparing your video...',
        VideoUploadStep.uploading =>
          'Uploading your video... ${(progress.clamp(0, 1) * 100).toInt()}%',
        VideoUploadStep.attaching => 'Adding your video to the booking...',
        VideoUploadStep.failed => error ?? 'Your video could not be uploaded.',
      };

  VideoUploadJob copyWith({
    String? path,
    VideoUploadStep? step,
    bool? isCompressed,
    String? taskId,
    String? uploadUrl,
    bool? isUploaded,
    double? progress,
    String? error,
  }) =>
      VideoUploadJob(
        bookingId: bookingId,
        durationSeconds: durationSeconds,
        path: path ?? this.path,
        step: step ?? this.step,
        isCompressed: isCompressed ?? this.isCompressed,
        taskId: taskId ?? this.taskId,
        uploadUrl: uploadUrl ?? this.uploadUrl,
        isUploaded: isUploaded ?? this.isUploaded,
        progress: progress ?? this.progress,
        error: error ?? this.error,
      );

  Map<String, dynamic> toJson() => {
        'bookingId': bookingId,
        'path': path,
        'durationSeconds': durationSeconds,
        'step': step.name,
        'isCompressed': isCompressed,
        'taskId': taskId,
        'uploadUrl': uploadUrl,
        'isUploaded': isUploaded,
        'error': error,
      };

  factory VideoUploadJob.fromJson(Map<String, dynamic> json) => VideoUploadJob(
        bookingId: json['bookingId'] as String,
        path: json['path'] as String,
        durationSeconds: json['durationSeconds'] as int,
        step: VideoUploadStep.values.byName(json['step'] as String),
        isCompressed: json['isCompressed'] == true,
        taskId: json['taskId'] as String?,
        uploadUrl: json['uploadUrl'] as String?,
        isUploaded: json['isUploaded'] == true,
        error: json['error'] as String?,
      );
}
