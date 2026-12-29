import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:background_downloader/background_downloader.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:hive_flutter/hive_flutter.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:video_compress/video_compress.dart';

import '../../../../core/error/error_message.dart';
import '../../data/models/video_upload_job.dart';
import '../../data/services/booking_media_upload_service.dart';
import 'booking_provider.dart';

/// Videos that are on their way, by booking id.
final videoUploadProvider =
    NotifierProvider<VideoUploadNotifier, Map<String, VideoUploadJob>>(
  VideoUploadNotifier.new,
);

/// Sends the video of a booking while the customer goes on using the app or their phone.
///
///   1. make the video smaller,
///   2. upload it with the phone's own upload service, which keeps running and tries
///      again while the app is minimised or closed,
///   3. add it to the booking (when the app was closed: the next time it is opened).
class VideoUploadNotifier extends Notifier<Map<String, VideoUploadJob>> {
  static const _boxName = 'video_uploads';
  static const _group = 'booking_videos';

  /// Bookings whose video is being prepared or attached right now.
  final Set<String> _busy = {};
  Future<void>? _ready;

  @override
  Map<String, VideoUploadJob> build() => const {};

  /// Takes over a chosen video. Returns as soon as the work goes on by itself.
  Future<void> start({
    required String bookingId,
    required String videoPath,
    required int durationSeconds,
  }) async {
    await (_ready ??= _connect());
    // The picked file is temporary, so keep a copy until the upload is done
    final folder = Directory(p.join((await getApplicationSupportDirectory()).path, 'videos'));
    await folder.create(recursive: true);
    final copy = p.join(folder.path, '$bookingId${p.extension(videoPath).toLowerCase()}');
    await File(videoPath).copy(copy);

    final job = VideoUploadJob(
      bookingId: bookingId,
      path: copy,
      durationSeconds: durationSeconds,
    );
    await _save(job);
    unawaited(_prepare(job));
  }

  Future<void> retry(String bookingId) async {
    final job = state[bookingId];
    if (job == null || !job.isFailed) return;
    await (_ready ??= _connect());
    await (job.isUploaded ? _attach(job) : _prepare(job));
  }

  Future<void> remove(String bookingId) async {
    final job = state[bookingId];
    if (job == null) return;
    state = {...state}..remove(bookingId);
    await (await _box()).delete(bookingId);
    if (job.taskId != null) {
      await FileDownloader().cancelTaskWithId(job.taskId!).catchError((_) => false);
    }
    await _deleteFile(job.path);
  }

  /// After a logout, nothing of the customer stays on the phone.
  Future<void> clear() async {
    for (final bookingId in state.keys.toList()) {
      await remove(bookingId);
    }
  }

  /// Goes on with the videos that were not finished when the app was closed.
  Future<void> resume() async {
    try {
      final box = await _box();
      final saved = {
        for (final text in box.values)
          if (VideoUploadJob.fromJson(jsonDecode(text)) case final job) job.bookingId: job,
      };
      state = {...saved, ...state};
      if (state.isEmpty) return;
      await (_ready ??= _connect());

      for (final job in state.values.toList()) {
        if (_busy.contains(job.bookingId)) continue;
        switch (job.step) {
          case VideoUploadStep.preparing:
            unawaited(_prepare(job));
          case VideoUploadStep.attaching:
            unawaited(_attach(job));
          case VideoUploadStep.uploading:
            final record = await FileDownloader().database.recordForId(job.taskId!);
            if (record == null) {
              await _fail(job);
            } else if (record.status.isFinalState) {
              await _onStatus(TaskStatusUpdate(record.task, record.status));
            }
          case VideoUploadStep.failed:
            break;
        }
      }
    } catch (e) {
      debugPrint('[VideoUpload] Could not go on with saved videos: $e');
    }
  }

  Future<void> _connect() async {
    final downloader = FileDownloader()
      ..registerCallbacks(
        group: _group,
        taskStatusCallback: _onStatus,
        taskProgressCallback: (update) {
          final job = _jobOfTask(update.task);
          if (job != null && update.progress >= 0) {
            state = {...state, job.bookingId: job.copyWith(progress: update.progress)};
          }
        },
      )
      ..configureNotificationForGroup(
        _group,
        running: const TaskNotification('Uploading your video', 'You can keep using your phone.'),
        progressBar: true,
      );
    await downloader.start();
  }

  Future<void> _prepare(VideoUploadJob job) async {
    if (!_busy.add(job.bookingId)) return;
    try {
      job = job.copyWith(step: VideoUploadStep.preparing, progress: 0);
      await _save(job);

      if (!job.isCompressed) {
        final original = job.path;
        job = job.copyWith(path: await _compress(original), isCompressed: true);
        if (!_isWanted(job)) return _deleteFile(job.path);
        await _save(job);
        if (job.path != original) await _deleteFile(original);
      }
      if (await File(job.path).length() > maxVideoBytes) {
        return _fail(job, 'This video is too large. Please choose a shorter one.');
      }

      final info = await _fileInfo(job);
      final uploadUrl = await ref
          .read(bookingMediaUploadServiceProvider)
          .prepareVideo(job.bookingId, info);
      final task = UploadTask.fromFile(
        file: File(job.path),
        url: uploadUrl,
        httpRequestMethod: 'PUT',
        post: 'binary',
        mimeType: info['contentType'] as String,
        // Empty: do not send this header, the storage would save it with the video
        headers: const {'Content-Disposition': ''},
        group: _group,
        updates: Updates.statusAndProgress,
        retries: 5,
      );
      if (!_isWanted(job)) return;
      job = job.copyWith(
        step: VideoUploadStep.uploading,
        taskId: task.taskId,
        uploadUrl: uploadUrl,
      );
      await _save(job);
      // From here on the upload service reports the progress to _onStatus
      _busy.remove(job.bookingId);
      if (!await FileDownloader().enqueue(task)) await _fail(job);
    } catch (e) {
      debugPrint('[VideoUpload] Preparing failed: $e');
      await _fail(job, friendlyErrorMessage(e, fallback: 'Your video could not be uploaded.'));
    } finally {
      _busy.remove(job.bookingId);
    }
  }

  /// Returns the path of a smaller copy, or [path] itself when that does not work.
  Future<String> _compress(String path) async {
    var smallest = path;
    for (final quality in [VideoQuality.DefaultQuality, VideoQuality.MediumQuality]) {
      try {
        final result = await VideoCompress.compressVideo(
          path,
          quality: quality,
          includeAudio: true,
        );
        final file = result?.path;
        if (file == null || await File(file).length() >= await File(smallest).length()) continue;
        if (smallest != path) await _deleteFile(smallest);
        smallest = file;
      } catch (e) {
        debugPrint('[VideoUpload] Compressing failed: $e');
      }
      if (await File(smallest).length() <= maxVideoBytes) break;
    }
    return smallest;
  }

  Future<void> _onStatus(TaskStatusUpdate update) async {
    final job = _jobOfTask(update.task);
    if (job == null || job.step != VideoUploadStep.uploading) return;
    if (update.status == TaskStatus.complete) {
      await _attach(job.copyWith(isUploaded: true));
    } else if (update.status.isFinalState) {
      await _fail(job);
    }
  }

  Future<void> _attach(VideoUploadJob job) async {
    if (!_busy.add(job.bookingId)) return;
    try {
      await _save(job.copyWith(step: VideoUploadStep.attaching));
      await ref
          .read(bookingMediaUploadServiceProvider)
          .attachVideo(job.bookingId, await _fileInfo(job), job.uploadUrl!);
      await remove(job.bookingId);
      ref.invalidate(bookingDetailProvider(job.bookingId));
    } catch (e) {
      debugPrint('[VideoUpload] Attaching failed: $e');
      await _fail(job, friendlyErrorMessage(e, fallback: 'Your video could not be added.'));
    } finally {
      _busy.remove(job.bookingId);
    }
  }

  Future<Map<String, dynamic>> _fileInfo(VideoUploadJob job) async => {
        'fileName': p.basename(job.path),
        'contentType': switch (p.extension(job.path).toLowerCase()) {
          '.mov' => 'video/quicktime',
          '.webm' => 'video/webm',
          _ => 'video/mp4',
        },
        'sizeBytes': await File(job.path).length(),
        'durationSeconds': job.durationSeconds.clamp(1, maxVideoSeconds),
        'type': 'VIDEO',
        'uploadPhase': 'BEFORE_SERVICE',
      };

  VideoUploadJob? _jobOfTask(Task task) =>
      state.values.where((job) => job.taskId == task.taskId).firstOrNull;

  /// False when the customer removed the video or logged out in the meantime.
  bool _isWanted(VideoUploadJob job) => state.containsKey(job.bookingId);

  Future<void> _fail(VideoUploadJob job, [String? error]) async {
    if (!_isWanted(job)) return;
    await _save(job.copyWith(
      step: VideoUploadStep.failed,
      error: error ?? 'Your video could not be uploaded.',
    ));
  }

  Future<void> _save(VideoUploadJob job) async {
    state = {...state, job.bookingId: job};
    await (await _box()).put(job.bookingId, jsonEncode(job.toJson()));
  }

  Future<Box<String>> _box() => Hive.openBox<String>(_boxName);

  Future<void> _deleteFile(String path) async {
    try {
      await File(path).delete();
    } catch (_) {}
  }
}
