import Foundation
import AVFoundation
import MusicKit
import UIKit

private enum FrameEncodeResult {
  case success(Data)
  case failure(code: String, message: String)
}

@objc(TimelapseModule)
class TimelapseModule: NSObject {

  // Serial work queue. All mutation of the per-session state and all
  // file I/O happens here.
  private let processingQueue = DispatchQueue(label: "com.lockin.timelapse", qos: .userInitiated)

  // Per-session state
  private var sessionDir: URL?
  private var sessionStartDate: Date?
  private var videoWidth: Int = 0
  private var videoHeight: Int = 0
  private var frameOverlay: TimelapseFrameOverlay?

  private struct StoredFrame { let url: URL; let elapsedMs: Int }
  private var frames: [StoredFrame] = []
  // Monotonic guard: the JS bridge can in principle deliver addFrame calls
  // out of order if dispatch races. Decimation relies on elapsedMs being
  // non-decreasing, so we clamp every incoming timestamp to lastElapsedMs+1.
  private var lastElapsedMs: Int = -1
  private var isRecording: Bool = false

  // Config
  private let maxBufferFrames = 600
  private let jpegQuality: CGFloat = 0.85

  private var memoryWarningObserver: NSObjectProtocol?

  override init() {
    super.init()
    memoryWarningObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification,
      object: nil,
      queue: nil
    ) { [weak self] _ in
      NSLog("[Timelapse] didReceiveMemoryWarning (recording=\(self?.isRecording ?? false))")
    }
  }

  deinit {
    if let observer = memoryWarningObserver {
      NotificationCenter.default.removeObserver(observer)
    }
  }

  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

  // MARK: - Path helpers

  private static func timelapsesDir() -> URL {
    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
    let dir = docs.appendingPathComponent("timelapses", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private static func newSessionDir() -> URL {
    let ts = Int(Date().timeIntervalSince1970 * 1000)
    let dir = timelapsesDir().appendingPathComponent("pending_\(ts)", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private static func metaURL(in sessionDir: URL) -> URL {
    return sessionDir.appendingPathComponent("meta.json")
  }

  private static func frameURL(in sessionDir: URL, index: Int, elapsedMs: Int) -> URL {
    // Encoding elapsedMs in the filename keeps on-disk state self-describing,
    // which crash recovery (finalizePendingRecording) relies on to sort
    // frames by real time without an out-of-band manifest.
    let name = String(format: "frame_%07d_t%010d.jpg", index, elapsedMs)
    return sessionDir.appendingPathComponent(name)
  }

  // MARK: - Start

  @objc func startRecording(_ width: Double, height: Double, orientation: String, timerX: Double, timerY: Double, timerFilter: String, timerScale: Double, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    processingQueue.async { [weak self] in
      guard let self = self else { return }

      // Clean up any previous session (files + instance state).
      self.discardCurrentSession()

      // Dimensions
      let isLandscape = orientation == "landscape-left" || orientation == "landscape-right"
      if isLandscape {
        self.videoWidth = max(Int(width), Int(height))
        self.videoHeight = min(Int(width), Int(height))
      } else {
        self.videoWidth = min(Int(width), Int(height))
        self.videoHeight = max(Int(width), Int(height))
      }
      if self.videoWidth % 2 != 0 { self.videoWidth += 1 }
      if self.videoHeight % 2 != 0 { self.videoHeight += 1 }

      self.frameOverlay = TimelapseFrameOverlay(
        timerPosition: CGPoint(x: timerX, y: timerY),
        filterType: timerFilter,
        timerScale: CGFloat(timerScale),
        frameWidth: self.videoWidth,
        frameHeight: self.videoHeight
      )

      self.sessionStartDate = Date()
      self.frames.removeAll(keepingCapacity: true)
      self.lastElapsedMs = -1

      let dir = Self.newSessionDir()
      self.sessionDir = dir
      self.isRecording = true

      // Persist enough metadata that a crash-recovered session can
      // reconstruct everything it needs at finalize time.
      let meta: [String: Any] = [
        "videoWidth": self.videoWidth,
        "videoHeight": self.videoHeight,
        "orientation": orientation,
        "timerX": timerX,
        "timerY": timerY,
        "timerFilter": timerFilter,
        "timerScale": timerScale,
        "sessionStartDateMs": Int((self.sessionStartDate ?? Date()).timeIntervalSince1970 * 1000),
      ]
      if let data = try? JSONSerialization.data(withJSONObject: meta, options: []) {
        try? data.write(to: Self.metaURL(in: dir), options: .atomic)
      }

      resolve(dir.absoluteString)
    }
  }

  // MARK: - Add frame

  @objc func addFrame(_ base64ImageData: String, elapsedSeconds: Double, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    processingQueue.async { [weak self] in
      guard let self = self else { return }
      guard self.isRecording, let dir = self.sessionDir else {
        reject("ERR_STATE", "Not recording", nil)
        return
      }

      let jpegResult: FrameEncodeResult = autoreleasepool {
        guard let imageData = Data(base64Encoded: base64ImageData, options: .ignoreUnknownCharacters) else {
          return .failure(code: "ERR_DECODE", message: "Failed to decode base64 image")
        }
        guard let image = UIImage(data: imageData) else {
          return .failure(code: "ERR_DECODE", message: "Failed to decode image data")
        }
        let overlaid = self.frameOverlay?.applyOverlay(to: image, elapsedSeconds: Int(elapsedSeconds)) ?? image
        guard let jpeg = overlaid.jpegData(compressionQuality: self.jpegQuality) else {
          return .failure(code: "ERR_ENCODE", message: "Failed to encode frame as JPEG")
        }
        return .success(jpeg)
      }

      switch jpegResult {
      case .failure(let code, let message):
        reject(code, message, nil)
      case .success(let jpeg):
        self.persistFrame(jpeg: jpeg, elapsedSeconds: elapsedSeconds, in: dir, resolve: resolve, reject: reject)
      }
    }
  }

  @objc func addCompositeFrame(_ cameraImagePath: String, overlayBase64: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    processingQueue.async { [weak self] in
      guard let self = self else { return }
      guard self.isRecording, let dir = self.sessionDir else {
        reject("ERR_STATE", "Not recording", nil)
        return
      }

      let jpegResult: FrameEncodeResult = autoreleasepool {
        let cleanPath = cameraImagePath.replacingOccurrences(of: "file://", with: "")
        guard let cameraImage = UIImage(contentsOfFile: cleanPath) else {
          return .failure(code: "ERR_DECODE", message: "Failed to load camera image from path: \(cleanPath)")
        }
        guard let overlayData = Data(base64Encoded: overlayBase64, options: .ignoreUnknownCharacters),
              let overlayImage = UIImage(data: overlayData) else {
          return .failure(code: "ERR_DECODE", message: "Failed to decode overlay base64 image")
        }

        let size = CGSize(width: self.videoWidth, height: self.videoHeight)
        UIGraphicsBeginImageContextWithOptions(size, true, 1.0)
        let cameraRect = self.aspectFillRect(imageSize: cameraImage.size, targetSize: size)
        cameraImage.draw(in: cameraRect)
        let overlayRect = self.aspectFillRect(imageSize: overlayImage.size, targetSize: size)
        overlayImage.draw(in: overlayRect)
        let composited = UIGraphicsGetImageFromCurrentImageContext()
        UIGraphicsEndImageContext()

        guard let finalImage = composited,
              let jpeg = finalImage.jpegData(compressionQuality: self.jpegQuality) else {
          return .failure(code: "ERR_COMPOSITE", message: "Failed to composite / encode frame")
        }
        try? FileManager.default.removeItem(atPath: cleanPath)
        return .success(jpeg)
      }

      switch jpegResult {
      case .failure(let code, let message):
        reject(code, message, nil)
      case .success(let jpeg):
        // No JS caller passes an elapsed time on this path, so derive it
        // from sessionStartDate. Falls back to 0 if state was wiped mid-flight.
        let elapsed = self.sessionStartDate.map { Date().timeIntervalSince($0) } ?? 0
        self.persistFrame(jpeg: jpeg, elapsedSeconds: elapsed, in: dir, resolve: resolve, reject: reject)
      }
    }
  }

  /// Shared tail for addFrame / addCompositeFrame: writes the encoded JPEG
  /// to the session directory and advances the frame counter. Must be
  /// called from the processingQueue.
  private func persistFrame(jpeg: Data, elapsedSeconds: Double, in dir: URL, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    var elapsedMs = Int((elapsedSeconds * 1000).rounded())
    // Clamp to strict-monotonic so decimation's time-bucket math holds even
    // if the bridge ever delivers addFrame calls slightly out of order.
    elapsedMs = max(elapsedMs, lastElapsedMs + 1)
    lastElapsedMs = elapsedMs

    let index = frames.count
    let url = Self.frameURL(in: dir, index: index, elapsedMs: elapsedMs)
    do {
      try jpeg.write(to: url, options: .atomic)
    } catch {
      reject("ERR_WRITE", "Failed to write frame to disk: \(error.localizedDescription)", error)
      return
    }
    frames.append(StoredFrame(url: url, elapsedMs: elapsedMs))

    if frames.count > maxBufferFrames {
      decimateDiskBuffer()
    }
    resolve(nil)
  }

  // MARK: - Decimation

  /// Decimates the on-disk frame buffer in place, preserving the raw intro
  /// prefix. Called when frame count exceeds maxBufferFrames. Selection is
  /// time-aware: the suffix is divided into N equal-time buckets and one
  /// frame is kept per bucket (closest to bucket center). This produces a
  /// uniform-in-real-time distribution regardless of input cadence — the
  /// previous index-halving algorithm was time-uniform only when capture
  /// rate was constant, which it isn't (see CAPTURE_SCHEDULE in record.tsx).
  private func decimateDiskBuffer() {
    // No intro card any more, so no raw prefix to protect
    let preservePrefix = 0
    guard frames.count > preservePrefix + 2 else { return }

    let suffix = Array(frames[preservePrefix...])
    // Halve the suffix budget so we don't re-trigger decimation on the very
    // next addFrame. preservePrefix/2 is subtracted only as a rough budget
    // adjustment — exact accounting isn't needed.
    let targetSuffixCount = max(2, maxBufferFrames / 2 - preservePrefix / 2)
    if suffix.count <= targetSuffixCount { return }

    let tStart = suffix.first!.elapsedMs
    let tEnd = suffix.last!.elapsedMs
    let span = max(1, tEnd - tStart)

    var keptSuffix: [StoredFrame] = []
    keptSuffix.reserveCapacity(targetSuffixCount)
    var lastKeptIdx = -1
    for b in 0..<targetSuffixCount {
      // Bucket center in ms: tStart + (b + 0.5) * span / target
      let bucketCenter = tStart + (span * (2 * b + 1)) / (2 * targetSuffixCount)
      var bestIdx = lastKeptIdx + 1
      if bestIdx >= suffix.count { break }
      var bestDist = abs(suffix[bestIdx].elapsedMs - bucketCenter)
      var i = bestIdx + 1
      while i < suffix.count {
        let d = abs(suffix[i].elapsedMs - bucketCenter)
        // <= so we prefer the later of two equidistant frames; the moment d
        // grows we know we've passed the closest (timestamps are monotonic).
        if d <= bestDist {
          bestDist = d
          bestIdx = i
        } else {
          break
        }
        i += 1
      }
      keptSuffix.append(suffix[bestIdx])
      lastKeptIdx = bestIdx
    }
    // Force-keep the very last frame so the video ends at the true end of
    // the session, not several seconds short.
    if keptSuffix.last?.url != suffix.last?.url {
      keptSuffix.append(suffix.last!)
    }

    let keptURLs = Set(keptSuffix.map { $0.url })
    for f in suffix where !keptURLs.contains(f.url) {
      try? FileManager.default.removeItem(at: f.url)
    }

    frames = Array(frames.prefix(preservePrefix)) + keptSuffix
  }

  // MARK: - Stop

  @objc func stopRecording(_ sessionDurationSeconds: Double, taskName: NSString?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    let resolvedTask = (taskName as String?) ?? ""
    processingQueue.async { [weak self] in
      guard let self = self else { return }
      guard self.isRecording, let dir = self.sessionDir else {
        reject("ERR_STATE", "No active recording", nil)
        return
      }
      self.isRecording = false

      let capturedURLs = self.frames.map { $0.url }
      let startDate = self.sessionStartDate ?? Date()
      let width = self.videoWidth
      let height = self.videoHeight

      self.assembleAndFinalize(
        frameURLs: capturedURLs,
        width: width,
        height: height,
        sessionStartDate: startDate,
        sessionDurationSeconds: sessionDurationSeconds,
        taskName: resolvedTask,
        pendingDir: dir,
        clearInstanceState: true,
        resolve: resolve,
        reject: reject
      )
    }
  }

  /// Invoked from JS on app start when a pending session directory was left
  /// behind by a prior crashed/killed process. Rebuilds the output .mp4 from
  /// the on-disk frames and meta.json.
  @objc func finalizePendingRecording(_ pendingDirPath: String, sessionDurationSeconds: Double, taskName: NSString?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    let resolvedTask = (taskName as String?) ?? ""
    processingQueue.async { [weak self] in
      guard let self = self else { return }
      if self.isRecording {
        reject("ERR_STATE", "A recording is currently in progress", nil)
        return
      }

      let cleanPath = pendingDirPath.replacingOccurrences(of: "file://", with: "")
      let dir = URL(fileURLWithPath: cleanPath, isDirectory: true)

      guard FileManager.default.fileExists(atPath: dir.path) else {
        reject("ERR_NO_DIR", "Pending session directory does not exist: \(dir.path)", nil)
        return
      }

      let meta = Self.metaURL(in: dir)
      guard FileManager.default.fileExists(atPath: meta.path),
            let metaData = try? Data(contentsOf: meta),
            let json = try? JSONSerialization.jsonObject(with: metaData) as? [String: Any],
            let width = json["videoWidth"] as? Int,
            let height = json["videoHeight"] as? Int,
            let startMs = json["sessionStartDateMs"] as? Int else {
        try? FileManager.default.removeItem(at: dir)
        reject("ERR_META", "Failed to read meta.json — pending session is unrecoverable", nil)
        return
      }
      let startDate = Date(timeIntervalSince1970: TimeInterval(startMs) / 1000.0)

      let contents = (try? FileManager.default.contentsOfDirectory(
        at: dir,
        includingPropertiesForKeys: nil,
        options: [.skipsHiddenFiles]
      )) ?? []

      // Sort by elapsed-ms parsed from the filename. Falls back to capture
      // index for pre-upgrade pending dirs that used the old `frame_NNNNNNN.jpg`
      // format — those finalize with whatever (possibly non-uniform) ordering
      // they had pre-fix, which is no worse than the prior behavior.
      let parsed: [(URL, Int)] = contents
        .filter { $0.pathExtension.lowercased() == "jpg" && $0.lastPathComponent.hasPrefix("frame_") }
        .compactMap { url in
          let stem = url.deletingPathExtension().lastPathComponent
          let parts = stem.split(separator: "_")
          if parts.count == 3, parts[0] == "frame", parts[2].hasPrefix("t"),
             let t = Int(parts[2].dropFirst()) {
            return (url, t)
          }
          if parts.count == 2, parts[0] == "frame", let i = Int(parts[1]) {
            return (url, i)
          }
          return nil
        }
      let frameURLs = parsed.sorted { $0.1 < $1.1 }.map { $0.0 }

      if frameURLs.isEmpty {
        try? FileManager.default.removeItem(at: dir)
        reject("ERR_EMPTY", "No frames in pending session", nil)
        return
      }

      self.assembleAndFinalize(
        frameURLs: frameURLs,
        width: width,
        height: height,
        sessionStartDate: startDate,
        sessionDurationSeconds: sessionDurationSeconds,
        taskName: resolvedTask,
        pendingDir: dir,
        clearInstanceState: false,
        resolve: resolve,
        reject: reject
      )
    }
  }

  /// Encodes the pending session's on-disk frames into a single .mp4 inside
  /// Documents/timelapses/. Each iteration is wrapped in autoreleasepool so
  /// long sessions don't accumulate Core Graphics temporaries and OOM.
  ///
  /// Called from stopRecording (live session) and finalizePendingRecording
  /// (crash recovery). The clearInstanceState flag controls whether the
  /// in-progress session state on `self` gets wiped — live path yes, recovery
  /// path no (don't clobber any concurrently-started session).
  private func assembleAndFinalize(
    frameURLs: [URL],
    width: Int,
    height: Int,
    sessionStartDate: Date,
    sessionDurationSeconds: Double,
    taskName: String,
    pendingDir: URL,
    clearInstanceState: Bool,
    outputURL: URL? = nil,
    keepPending: Bool = false,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    // keepPending = preview mode (pauseRecording): the frames and the session
    // stay alive so the user can resume into the same video.
    let clearStateIfNeeded: () -> Void = { [weak self] in
      guard clearInstanceState, !keepPending, let self = self else { return }
      self.clearInstanceState()
    }
    let removePendingIfNeeded: () -> Void = {
      guard !keepPending else { return }
      try? FileManager.default.removeItem(at: pendingDir)
    }

    if frameURLs.isEmpty {
      removePendingIfNeeded()
      clearStateIfNeeded()
      reject("ERR_EMPTY", "No frames were captured", nil)
      return
    }

    let outURL: URL = outputURL ?? Self.timelapsesDir()
      .appendingPathComponent("timelapse_\(Int(Date().timeIntervalSince1970)).mp4")
    try? FileManager.default.removeItem(at: outURL)

    let writer: AVAssetWriter
    do {
      writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
    } catch {
      removePendingIfNeeded()
      clearStateIfNeeded()
      reject("ERR_INIT", "Failed to initialize AVAssetWriter: \(error.localizedDescription)", error)
      return
    }

    let videoSettings: [String: Any] = [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: width,
      AVVideoHeightKey: height,
      AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: 8_000_000,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
      ]
    ]

    let input = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
    input.expectsMediaDataInRealTime = false

    let sourcePixelBufferAttributes: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB,
      kCVPixelBufferWidthKey as String: width,
      kCVPixelBufferHeightKey as String: height,
    ]

    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
      assetWriterInput: input,
      sourcePixelBufferAttributes: sourcePixelBufferAttributes
    )

    writer.add(input)

    guard writer.startWriting() else {
      try? FileManager.default.removeItem(at: outURL)
      removePendingIfNeeded()
      clearStateIfNeeded()
      reject("ERR_WRITER", "Failed to start writing: \(writer.error?.localizedDescription ?? "unknown")", writer.error)
      return
    }

    writer.startSession(atSourceTime: .zero)

    var appendedCount = 0
    for frameURL in frameURLs {
      autoreleasepool {
        guard let image = UIImage(contentsOfFile: frameURL.path) else { return }

        let pixelBuffer = self.pixelBufferFromImage(image, width: width, height: height)

        guard let pb = pixelBuffer else { return }

        var retries = 0
        while !input.isReadyForMoreMediaData && retries < 200 {
          Thread.sleep(forTimeInterval: 0.005)
          retries += 1
        }
        if !input.isReadyForMoreMediaData { return }

        let frameTime = CMTime(value: CMTimeValue(appendedCount), timescale: 30)
        if adaptor.append(pb, withPresentationTime: frameTime) {
          appendedCount += 1
        }
      }
    }

    if appendedCount == 0 {
      writer.cancelWriting()
      try? FileManager.default.removeItem(at: outURL)
      removePendingIfNeeded()
      clearStateIfNeeded()
      reject("ERR_EMPTY", "No frames were appended to the writer", nil)
      return
    }

    input.markAsFinished()
    writer.finishWriting {
      if writer.status == .completed {
        removePendingIfNeeded()
        clearStateIfNeeded()
        resolve(outURL.absoluteString)
      } else {
        try? FileManager.default.removeItem(at: outURL)
        removePendingIfNeeded()
        clearStateIfNeeded()
        reject("ERR_FINISH", "Failed to finish writing: \(writer.error?.localizedDescription ?? "unknown")", writer.error)
      }
    }
  }

  // MARK: - Pause / resume (post-recording review)

  private static func previewURL(in sessionDir: URL) -> URL {
    // Lives inside the pending dir so the gallery's orphan scanner never sees
    // it and crash recovery (frame_*.jpg only) ignores it.
    return sessionDir.appendingPathComponent("preview.mp4")
  }

  /// Stops taking frames and encodes what has been captured so far into a
  /// preview video. The session stays open: resumeRecording continues the
  /// same timelapse, commitRecording keeps the preview as the final video.
  @objc func pauseRecording(_ sessionDurationSeconds: Double, taskName: NSString?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    let resolvedTask = (taskName as String?) ?? ""
    processingQueue.async { [weak self] in
      guard let self = self else { return }
      guard self.isRecording, let dir = self.sessionDir else {
        reject("ERR_STATE", "No active recording", nil)
        return
      }
      self.isRecording = false
      self.assembleAndFinalize(
        frameURLs: self.frames.map { $0.url },
        width: self.videoWidth,
        height: self.videoHeight,
        sessionStartDate: self.sessionStartDate ?? Date(),
        sessionDurationSeconds: sessionDurationSeconds,
        taskName: resolvedTask,
        pendingDir: dir,
        clearInstanceState: false,
        outputURL: Self.previewURL(in: dir),
        keepPending: true,
        resolve: resolve,
        reject: reject
      )
    }
  }

  /// Re-opens a paused session so new frames append to the same timelapse.
  @objc func resumeRecording(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    processingQueue.async { [weak self] in
      guard let self = self else { return }
      guard !self.isRecording, let dir = self.sessionDir else {
        reject("ERR_STATE", "No paused recording", nil)
        return
      }
      try? FileManager.default.removeItem(at: Self.previewURL(in: dir))
      self.isRecording = true
      resolve(nil)
    }
  }

  /// Ends a paused session: moves its preview into Documents/timelapses/ as
  /// the final video and deletes the frames. Resolves with the final path.
  @objc func commitRecording(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    processingQueue.async { [weak self] in
      guard let self = self else { return }
      guard !self.isRecording, let dir = self.sessionDir else {
        reject("ERR_STATE", "No paused recording", nil)
        return
      }
      let preview = Self.previewURL(in: dir)
      guard FileManager.default.fileExists(atPath: preview.path) else {
        reject("ERR_NO_PREVIEW", "Paused recording has no preview video", nil)
        return
      }
      let outURL = Self.timelapsesDir().appendingPathComponent("timelapse_\(Int(Date().timeIntervalSince1970)).mp4")
      do {
        try? FileManager.default.removeItem(at: outURL)
        try FileManager.default.moveItem(at: preview, to: outURL)
      } catch {
        reject("ERR_MOVE", "Failed to keep the timelapse: \(error.localizedDescription)", error)
        return
      }
      try? FileManager.default.removeItem(at: dir)
      self.clearInstanceState()
      resolve(outURL.absoluteString)
    }
  }

  // MARK: - Edited export

  /// Burns the post-recording edits into a new MP4 in the caches folder.
  /// options: inputPath, trimStartMs, trimEndMs, rotation (0/90/180/270),
  /// overlayPath (transparent PNG covering the whole frame), audioPath,
  /// audioStartMs, audioVolume (0..1).
  @objc func exportEditedVideo(_ options: NSDictionary, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    DispatchQueue.global(qos: .userInitiated).async {
      EditExport.run(options) { result in
        switch result {
        case .success(let url): resolve(url.absoluteString)
        case .failure(let error): reject("ERR_EDIT_EXPORT", "Edit export failed: \(error.localizedDescription)", error)
        }
      }
    }
  }

  // MARK: - Sharing helpers

  /// Puts the video file on the clipboard so it can be pasted into chats.
  @objc func copyVideoToPasteboard(_ path: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    DispatchQueue.global(qos: .userInitiated).async {
      guard let data = try? Data(contentsOf: EditExport.fileURL(path)) else {
        reject("ERR_READ", "Could not read the video", nil)
        return
      }
      DispatchQueue.main.async {
        UIPasteboard.general.setData(data, forPasteboardType: "public.mpeg-4")
        resolve(true)
      }
    }
  }

  /// Opens Instagram's story composer with the video as the background.
  /// Resolves false when Instagram isn't installed.
  @objc func shareToInstagramStories(_ path: String, appId: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    DispatchQueue.global(qos: .userInitiated).async {
      guard let data = try? Data(contentsOf: EditExport.fileURL(path)) else {
        reject("ERR_READ", "Could not read the video", nil)
        return
      }
      DispatchQueue.main.async {
        guard let url = URL(string: "instagram-stories://share?source_application=\(appId)"),
              UIApplication.shared.canOpenURL(url) else {
          resolve(false)
          return
        }
        UIPasteboard.general.setItems(
          [["com.instagram.sharedSticker.backgroundVideo": data]],
          options: [.expirationDate: Date().addingTimeInterval(5 * 60)]
        )
        UIApplication.shared.open(url, options: [:]) { ok in resolve(ok) }
      }
    }
  }

  // MARK: - Story export

  /// Makes a smaller copy of a finished timelapse for posting as a story.
  /// Resolves with the path of a temporary file the caller should delete.
  @objc func compressForStory(_ inputPath: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    let inputURL = inputPath.hasPrefix("file://")
      ? (URL(string: inputPath) ?? URL(fileURLWithPath: inputPath))
      : URL(fileURLWithPath: inputPath)
    let outURL = FileManager.default.temporaryDirectory.appendingPathComponent("story_\(UUID().uuidString).mp4")
    StoryExport.export(from: inputURL, to: outURL) { error in
      if let error = error {
        reject("ERR_STORY_EXPORT", "Story export failed: \(error.localizedDescription)", error)
      } else {
        resolve(outURL.absoluteString)
      }
    }
  }

  // MARK: - Cancel

  @objc func cancelRecording(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    processingQueue.async { [weak self] in
      guard let self = self else { return }
      self.discardCurrentSession()
      resolve(nil)
    }
  }

  // MARK: - Aspect-fill helper

  /// Returns a rect that aspect-fills `imageSize` into `targetSize` (centered, may overflow).
  private func aspectFillRect(imageSize: CGSize, targetSize: CGSize) -> CGRect {
    let widthRatio = targetSize.width / imageSize.width
    let heightRatio = targetSize.height / imageSize.height
    let scale = max(widthRatio, heightRatio)
    let scaledW = imageSize.width * scale
    let scaledH = imageSize.height * scale
    let x = (targetSize.width - scaledW) / 2
    let y = (targetSize.height - scaledH) / 2
    return CGRect(x: x, y: y, width: scaledW, height: scaledH)
  }

  // MARK: - Pixel buffer

  private func pixelBufferFromImage(_ image: UIImage, width: Int, height: Int, postDraw: (() -> Void)? = nil) -> CVPixelBuffer? {
    let targetSize = CGSize(width: width, height: height)

    UIGraphicsBeginImageContextWithOptions(targetSize, true, 1.0)
    defer { UIGraphicsEndImageContext() }

    let drawRect = aspectFillRect(imageSize: image.size, targetSize: targetSize)
    image.draw(in: drawRect)

    postDraw?()

    guard let correctedImage = UIGraphicsGetImageFromCurrentImageContext(),
          let cgImage = correctedImage.cgImage else {
      return nil
    }

    let attrs: [String: Any] = [
      kCVPixelBufferCGImageCompatibilityKey as String: true,
      kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
    ]

    var pixelBuffer: CVPixelBuffer?
    let status = CVPixelBufferCreate(
      kCFAllocatorDefault,
      width,
      height,
      kCVPixelFormatType_32ARGB,
      attrs as CFDictionary,
      &pixelBuffer
    )

    guard status == kCVReturnSuccess, let buffer = pixelBuffer else {
      return nil
    }

    CVPixelBufferLockBaseAddress(buffer, [])
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }

    guard let context = CGContext(
      data: CVPixelBufferGetBaseAddress(buffer),
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue
    ) else {
      return nil
    }

    context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
    return buffer
  }

  // MARK: - State resets

  /// Resets the in-memory per-session state without touching disk. Called
  /// after a successful finalize (live path) or from cancelRecording's
  /// discardCurrentSession.
  private func clearInstanceState() {
    sessionDir = nil
    sessionStartDate = nil
    frameOverlay = nil
    frames.removeAll(keepingCapacity: false)
    lastElapsedMs = -1
    isRecording = false
  }

  /// Full cleanup: deletes the current pending session directory and clears
  /// instance state. Called from startRecording (wipe stale session) and
  /// cancelRecording (user bailed).
  private func discardCurrentSession() {
    if let dir = sessionDir {
      try? FileManager.default.removeItem(at: dir)
    }
    clearInstanceState()
  }
}

// MARK: - Story export

enum StoryExport {
  /// Re-encodes a finished timelapse into a small, fast-starting MP4 for
  /// stories: long side capped at 1280px, ~2.5 Mbps H.264, index at the front
  /// of the file so playback can begin before the download finishes.
  static func export(from inputURL: URL, to outURL: URL, completion: @escaping (Error?) -> Void) {
    func fail(_ message: String, _ underlying: Error? = nil) {
      try? FileManager.default.removeItem(at: outURL)
      completion(underlying ?? NSError(domain: "StoryExport", code: 1, userInfo: [NSLocalizedDescriptionKey: message]))
    }

    let asset = AVURLAsset(url: inputURL)
    guard let track = asset.tracks(withMediaType: .video).first else {
      fail("No video track")
      return
    }

    // Encoded (pre-rotation) size; any rotation is carried over as a transform
    let srcW = track.naturalSize.width, srcH = track.naturalSize.height
    guard srcW > 0, srcH > 0 else {
      fail("Empty video")
      return
    }
    let scale = min(1, 1280 / max(srcW, srcH))
    // H.264 wants even dimensions
    let outW = max(2, Int((srcW * scale / 2).rounded()) * 2)
    let outH = max(2, Int((srcH * scale / 2).rounded()) * 2)

    do {
      try? FileManager.default.removeItem(at: outURL)
      let reader = try AVAssetReader(asset: asset)
      let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
      ])
      output.alwaysCopiesSampleData = false
      guard reader.canAdd(output) else {
        fail("Cannot read video")
        return
      }
      reader.add(output)

      let writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
      writer.shouldOptimizeForNetworkUse = true
      let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: outW,
        AVVideoHeightKey: outH,
        AVVideoScalingModeKey: AVVideoScalingModeResizeAspectFill,
        AVVideoCompressionPropertiesKey: [
          AVVideoAverageBitRateKey: 2_500_000,
          AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
          AVVideoMaxKeyFrameIntervalKey: 60,
        ],
      ])
      input.expectsMediaDataInRealTime = false
      input.transform = track.preferredTransform
      guard writer.canAdd(input) else {
        fail("Cannot write video")
        return
      }
      writer.add(input)

      // Optional audio track (music added in the editor), passed through as-is
      var audioPair: (AVAssetReaderTrackOutput, AVAssetWriterInput)?
      if let audioTrack = asset.tracks(withMediaType: .audio).first {
        let aOut = AVAssetReaderTrackOutput(track: audioTrack, outputSettings: nil)
        aOut.alwaysCopiesSampleData = false
        let hint = audioTrack.formatDescriptions.first.map { $0 as! CMFormatDescription }
        let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: nil, sourceFormatHint: hint)
        aIn.expectsMediaDataInRealTime = false
        if reader.canAdd(aOut), writer.canAdd(aIn) {
          reader.add(aOut)
          writer.add(aIn)
          audioPair = (aOut, aIn)
        }
      }

      guard reader.startReading() else {
        fail("Read failed", reader.error)
        return
      }
      guard writer.startWriting() else {
        fail("Write failed", writer.error)
        return
      }
      writer.startSession(atSourceTime: .zero)

      let group = DispatchGroup()
      let lock = NSLock()
      var failed = false
      func markFailed() {
        lock.lock(); failed = true; lock.unlock()
      }
      func pump(_ output: AVAssetReaderTrackOutput, into input: AVAssetWriterInput, label: String) {
        group.enter()
        var finished = false
        input.requestMediaDataWhenReady(on: DispatchQueue(label: "com.lockin.story-export.\(label)")) {
          while input.isReadyForMoreMediaData && !finished {
            if let sample = output.copyNextSampleBuffer() {
              if !input.append(sample) {
                markFailed()
                finished = true
                input.markAsFinished()
                group.leave()
              }
            } else {
              finished = true
              input.markAsFinished()
              group.leave()
            }
          }
        }
      }
      pump(output, into: input, label: "video")
      if let (aOut, aIn) = audioPair { pump(aOut, into: aIn, label: "audio") }

      group.notify(queue: DispatchQueue(label: "com.lockin.story-export.done")) {
        if failed || reader.status != .completed {
          reader.cancelReading()
          writer.cancelWriting()
          fail(failed ? "Append failed" : "Read failed", writer.error ?? reader.error)
          return
        }
        writer.finishWriting {
          if writer.status == .completed {
            completion(nil)
          } else {
            fail("Finish failed", writer.error)
          }
        }
      }
    } catch {
      fail("Export setup failed", error)
    }
  }
}

// MARK: - Edited export

enum EditExport {
  static func fileURL(_ path: String) -> URL {
    if path.hasPrefix("file://"), let url = URL(string: path) { return url }
    return URL(fileURLWithPath: path)
  }

  private static func error(_ message: String) -> NSError {
    NSError(domain: "EditExport", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }

  private static func number(_ value: Any?) -> Double? {
    (value as? NSNumber)?.doubleValue
  }

  static func run(_ options: NSDictionary, completion: @escaping (Result<URL, Error>) -> Void) {
    guard let inputPath = options["inputPath"] as? String else {
      completion(.failure(error("Missing inputPath")))
      return
    }
    let asset = AVURLAsset(url: fileURL(inputPath))
    guard let srcTrack = asset.tracks(withMediaType: .video).first else {
      completion(.failure(error("No video track")))
      return
    }

    // ── Trim ──
    let total = asset.duration.seconds
    var start = max(0, (number(options["trimStartMs"]) ?? 0) / 1000)
    var end = min(total, (number(options["trimEndMs"]) ?? total * 1000) / 1000)
    if end - start < 0.1 { start = 0; end = total }
    let range = CMTimeRange(
      start: CMTime(seconds: start, preferredTimescale: 600),
      end: CMTime(seconds: end, preferredTimescale: 600)
    )

    let composition = AVMutableComposition()
    guard let videoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
      completion(.failure(error("Cannot create video track")))
      return
    }
    do {
      try videoTrack.insertTimeRange(range, of: srcTrack, at: .zero)
    } catch {
      completion(.failure(error))
      return
    }
    let outDuration = range.duration

    // ── Music (looped to cover the whole clip, short fade at the end) ──
    var audioMix: AVMutableAudioMix?
    if let audioPath = options["audioPath"] as? String, !audioPath.isEmpty {
      let audioAsset = AVURLAsset(url: fileURL(audioPath))
      if let audioSrc = audioAsset.tracks(withMediaType: .audio).first,
         let audioTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
        let audioDuration = audioAsset.duration
        var offset = CMTime(seconds: (number(options["audioStartMs"]) ?? 0) / 1000, preferredTimescale: 600)
        if offset >= audioDuration { offset = .zero }
        var cursor = CMTime.zero
        while cursor < outDuration {
          let length = CMTimeMinimum(outDuration - cursor, audioDuration - offset)
          if length <= .zero { break }
          try? audioTrack.insertTimeRange(CMTimeRange(start: offset, duration: length), of: audioSrc, at: cursor)
          cursor = cursor + length
          offset = .zero
        }
        let volume = Float(min(1, max(0, number(options["audioVolume"]) ?? 1)))
        let params = AVMutableAudioMixInputParameters(track: audioTrack)
        params.setVolume(volume, at: .zero)
        let fade = CMTimeMinimum(CMTime(seconds: 0.8, preferredTimescale: 600), outDuration)
        params.setVolumeRamp(fromStartVolume: volume, toEndVolume: 0, timeRange: CMTimeRange(start: outDuration - fade, duration: fade))
        let mix = AVMutableAudioMix()
        mix.inputParameters = [params]
        audioMix = mix
      }
    }

    // ── Rotation (clockwise, in 90° steps) ──
    let oriented = srcTrack.naturalSize.applying(srcTrack.preferredTransform)
    let w = abs(oriented.width), h = abs(oriented.height)
    let rotation = (((options["rotation"] as? NSNumber)?.intValue ?? 0) % 360 + 360) % 360
    var turn = CGAffineTransform.identity
    var renderSize = CGSize(width: w, height: h)
    switch rotation {
    case 90:
      turn = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: h, ty: 0)
      renderSize = CGSize(width: h, height: w)
    case 180:
      turn = CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: w, ty: h)
    case 270:
      turn = CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: w)
      renderSize = CGSize(width: h, height: w)
    default:
      break
    }
    renderSize = CGSize(width: (renderSize.width / 2).rounded() * 2, height: (renderSize.height / 2).rounded() * 2)

    let layerInstruction = AVMutableVideoCompositionLayerInstruction(assetTrack: videoTrack)
    layerInstruction.setTransform(srcTrack.preferredTransform.concatenating(turn), at: .zero)
    let instruction = AVMutableVideoCompositionInstruction()
    instruction.timeRange = CMTimeRange(start: .zero, duration: outDuration)
    instruction.layerInstructions = [layerInstruction]

    let videoComposition = AVMutableVideoComposition()
    videoComposition.renderSize = renderSize
    videoComposition.frameDuration = CMTime(value: 1, timescale: 30)
    videoComposition.instructions = [instruction]

    // ── Text + drawing overlay ──
    if let overlayPath = options["overlayPath"] as? String, !overlayPath.isEmpty,
       let image = UIImage(contentsOfFile: fileURL(overlayPath).path),
       let cgImage = image.cgImage {
      let frame = CGRect(origin: .zero, size: renderSize)
      let parent = CALayer()
      parent.frame = frame
      let videoLayer = CALayer()
      videoLayer.frame = frame
      let overlay = CALayer()
      overlay.frame = frame
      overlay.contents = cgImage
      overlay.contentsGravity = .resize
      parent.addSublayer(videoLayer)
      parent.addSublayer(overlay)
      videoComposition.animationTool = AVVideoCompositionCoreAnimationTool(postProcessingAsVideoLayer: videoLayer, in: parent)
    }

    // ── Export ──
    let outDir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
      .appendingPathComponent("edits", isDirectory: true)
    try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
    let outURL = outDir.appendingPathComponent("edited_\(UUID().uuidString).mp4")

    guard let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
      completion(.failure(error("Cannot create exporter")))
      return
    }
    exporter.outputURL = outURL
    exporter.outputFileType = .mp4
    exporter.shouldOptimizeForNetworkUse = true
    exporter.videoComposition = videoComposition
    exporter.audioMix = audioMix
    exporter.exportAsynchronously {
      if exporter.status == .completed {
        completion(.success(outURL))
      } else {
        try? FileManager.default.removeItem(at: outURL)
        completion(.failure(exporter.error ?? error("Export \(exporter.status.rawValue)")))
      }
    }
  }
}

// MARK: - Camera controls (focus, exposure, zoom)
//
// expo-camera has no tap-to-focus / exposure API, so these act directly on the
// AVCaptureDevice it is running. AVCaptureDevice objects are shared per
// physical device, so locating the same device (expo-camera's own default
// selection, below) is enough to steer the live session.

enum CameraControl {
  static func device(_ position: String) -> AVCaptureDevice? {
    if position == "front" {
      return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
    }
    // Mirrors expo-camera's DeviceDiscovery.defaultBackCamera
    if #available(iOS 17.0, *), let preferred = AVCaptureDevice.systemPreferredCamera, preferred.position == .back {
      return preferred
    }
    if let standard = AVCaptureDevice.default(for: .video), standard.position == .back {
      return standard
    }
    var types: [AVCaptureDevice.DeviceType] = [.builtInWideAngleCamera, .builtInTelephotoCamera, .builtInDualCamera]
    if #available(iOS 13.0, *) {
      types += [.builtInUltraWideCamera, .builtInDualWideCamera, .builtInTripleCamera]
    }
    return AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .back).devices.first
  }

  /// Zoom factor that the Camera app calls "1×" (the wide lens).
  static func wideFactor(_ d: AVCaptureDevice) -> CGFloat {
    if #available(iOS 13.0, *) {
      let hasUltraWide = d.constituentDevices.contains { $0.deviceType == .builtInUltraWideCamera }
      if hasUltraWide, let first = d.virtualDeviceSwitchOverVideoZoomFactors.first {
        return CGFloat(truncating: first)
      }
    }
    return 1
  }

  static func configure(_ d: AVCaptureDevice, _ body: () -> Void) throws {
    try d.lockForConfiguration()
    body()
    d.unlockForConfiguration()
  }
}

extension TimelapseModule {
  /// { minMultiplier, maxMultiplier, minBias, maxBias } in Camera-app units (1 = wide lens).
  @objc func cameraInfo(_ position: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    guard let d = CameraControl.device(position) else {
      reject("ERR_NO_CAMERA", "No camera", nil)
      return
    }
    let wide = CameraControl.wideFactor(d)
    var minF = d.minAvailableVideoZoomFactor
    var maxF = d.maxAvailableVideoZoomFactor
    if minF <= 0 { minF = 1 }
    maxF = min(maxF, 20 * wide)
    resolve([
      "minMultiplier": Double(minF / wide),
      "maxMultiplier": Double(maxF / wide),
      "minBias": Double(d.minExposureTargetBias),
      "maxBias": Double(d.maxExposureTargetBias),
    ])
  }

  /// Zoom to a Camera-app multiplier (0.5, 1, 2, 5…), smoothly unless `animated` is false.
  @objc func setCameraZoom(_ position: String, multiplier: Double, animated: Bool, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    guard let d = CameraControl.device(position) else {
      reject("ERR_NO_CAMERA", "No camera", nil)
      return
    }
    let wide = CameraControl.wideFactor(d)
    let factor = min(d.maxAvailableVideoZoomFactor, max(d.minAvailableVideoZoomFactor, CGFloat(multiplier) * wide))
    do {
      try CameraControl.configure(d) {
        if animated {
          d.ramp(toVideoZoomFactor: factor, withRate: 12)
        } else {
          d.videoZoomFactor = factor
        }
      }
      resolve(Double(factor / wide))
    } catch {
      reject("ERR_ZOOM", error.localizedDescription, error)
    }
  }

  /// Focus + meter at a point of the portrait preview (x, y in 0..1 of the
  /// sensor image, top-left origin). `lock` = AE/AF lock (long press).
  @objc func focusCamera(_ position: String, x: Double, y: Double, lock: Bool, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    guard let d = CameraControl.device(position) else {
      reject("ERR_NO_CAMERA", "No camera", nil)
      return
    }
    // Sensor space is landscape-right: rotate the portrait point, and mirror for the front camera
    let point = position == "front" ? CGPoint(x: y, y: x) : CGPoint(x: y, y: 1 - x)
    do {
      try CameraControl.configure(d) {
        if d.isFocusPointOfInterestSupported { d.focusPointOfInterest = point }
        if d.isExposurePointOfInterestSupported { d.exposurePointOfInterest = point }
        let focusMode: AVCaptureDevice.FocusMode = lock ? .autoFocus : .continuousAutoFocus
        if d.isFocusModeSupported(focusMode) { d.focusMode = focusMode }
        if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        d.setExposureTargetBias(0, completionHandler: nil)
      }
      if lock {
        // Let AF/AE settle on the point, then freeze both
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
          try? CameraControl.configure(d) {
            if d.isFocusModeSupported(.locked) { d.focusMode = .locked }
            if d.isExposureModeSupported(.locked) { d.exposureMode = .locked }
          }
        }
      }
      resolve(nil)
    } catch {
      reject("ERR_FOCUS", error.localizedDescription, error)
    }
  }

  /// Exposure compensation in EV (the sun slider). Resolves with the value applied.
  @objc func setCameraExposureBias(_ position: String, bias: Double, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    guard let d = CameraControl.device(position) else {
      reject("ERR_NO_CAMERA", "No camera", nil)
      return
    }
    let value = min(d.maxExposureTargetBias, max(d.minExposureTargetBias, Float(bias)))
    do {
      try CameraControl.configure(d) {
        if d.exposureMode == .locked, d.isExposureModeSupported(.continuousAutoExposure) {
          // Bias only applies while auto exposure is running; keep the locked
          // focus but let exposure follow the slider.
          d.exposureMode = .continuousAutoExposure
        }
        d.setExposureTargetBias(value, completionHandler: nil)
      }
      resolve(Double(value))
    } catch {
      reject("ERR_EXPOSURE", error.localizedDescription, error)
    }
  }

  /// Back to centre-weighted continuous focus/exposure with no bias.
  @objc func resetCameraFocus(_ position: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    guard let d = CameraControl.device(position) else {
      resolve(nil)
      return
    }
    try? CameraControl.configure(d) {
      let centre = CGPoint(x: 0.5, y: 0.5)
      if d.isFocusPointOfInterestSupported { d.focusPointOfInterest = centre }
      if d.isExposurePointOfInterestSupported { d.exposurePointOfInterest = centre }
      if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
      if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
      d.setExposureTargetBias(0, completionHandler: nil)
    }
    resolve(nil)
  }
}

// MARK: - Apple Music (MusicKit)
//
// Songs are never written into video files (they're DRM-protected and not
// licensed for that). Stories store the song id + start time, and each
// viewer's phone streams it: the full song for Apple Music subscribers, the
// 30s preview for everyone else (played from JS with the preview URL).
//
// Needs the MusicKit service enabled for the App ID in the developer portal.

enum AppleMusicBridge {
  static var songs: [String: Song] = [:]

  static func authString(_ s: MusicAuthorization.Status) -> String {
    switch s {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "notDetermined"
    @unknown default: return "unknown"
    }
  }

  static func dict(_ song: Song) -> [String: Any] {
    songs[song.id.rawValue] = song
    return [
      "id": song.id.rawValue,
      "title": song.title,
      "artist": song.artistName,
      "artworkUrl": song.artwork?.url(width: 300, height: 300)?.absoluteString ?? "",
      "durationMs": Int(((song.duration ?? 0) * 1000).rounded()),
      "previewUrl": song.previewAssets?.first?.url?.absoluteString ?? "",
      "url": song.url?.absoluteString ?? "",
      "explicit": song.contentRating == .explicit,
    ]
  }

  static func song(_ id: String) async throws -> Song {
    if let cached = songs[id] { return cached }
    let request = MusicCatalogResourceRequest<Song>(matching: \.id, equalTo: MusicItemID(id))
    guard let song = try await request.response().items.first else {
      throw NSError(domain: "AppleMusic", code: 404, userInfo: [NSLocalizedDescriptionKey: "Song not found"])
    }
    songs[id] = song
    return song
  }
}

extension TimelapseModule {
  /// { authorization, canPlayCatalog } — canPlayCatalog = active Apple Music subscription
  @objc func appleMusicStatus(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    Task {
      let auth = MusicAuthorization.currentStatus
      var canPlay = false
      if auth == .authorized {
        canPlay = (try? await MusicSubscription.current.canPlayCatalogContent) ?? false
      }
      resolve(["authorization": AppleMusicBridge.authString(auth), "canPlayCatalog": canPlay])
    }
  }

  @objc func appleMusicAuthorize(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    Task {
      let status = await MusicAuthorization.request()
      resolve(AppleMusicBridge.authString(status))
    }
  }

  @objc func appleMusicSearch(_ term: String, limit: Double, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    Task {
      do {
        var request = MusicCatalogSearchRequest(term: term, types: [Song.self])
        request.limit = max(1, min(25, Int(limit)))
        let response = try await request.response()
        resolve(response.songs.map(AppleMusicBridge.dict))
      } catch {
        reject("ERR_APPLE_MUSIC", error.localizedDescription, error)
      }
    }
  }

  /// Most played songs in the user's storefront (iOS 16+; empty before that)
  @objc func appleMusicTopSongs(_ limit: Double, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    Task {
      guard #available(iOS 16.0, *) else {
        resolve([])
        return
      }
      do {
        var request = MusicCatalogChartsRequest(kinds: [.mostPlayed], types: [Song.self])
        request.limit = max(1, min(50, Int(limit)))
        let response = try await request.response()
        resolve((response.songCharts.first?.items ?? []).map(AppleMusicBridge.dict))
      } catch {
        reject("ERR_APPLE_MUSIC", error.localizedDescription, error)
      }
    }
  }

  /// Plays the full song from `startMs` inside the app (subscribers only).
  @objc func appleMusicPlay(_ songId: String, startMs: Double, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    Task { @MainActor in
      do {
        let song = try await AppleMusicBridge.song(songId)
        let player = ApplicationMusicPlayer.shared
        if player.queue.currentEntry?.item?.id != song.id {
          player.queue = [song]
          try await player.prepareToPlay()
        }
        player.playbackTime = max(0, startMs / 1000)
        try await player.play()
        resolve(true)
      } catch {
        reject("ERR_APPLE_MUSIC_PLAY", error.localizedDescription, error)
      }
    }
  }

  @objc func appleMusicSeek(_ ms: Double, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    Task { @MainActor in
      let player = ApplicationMusicPlayer.shared
      player.playbackTime = max(0, ms / 1000)
      if player.state.playbackStatus != .playing { try? await player.play() }
      resolve(nil)
    }
  }

  @objc func appleMusicPause(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    Task { @MainActor in
      ApplicationMusicPlayer.shared.pause()
      resolve(nil)
    }
  }

  @objc func appleMusicStop(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
    Task { @MainActor in
      ApplicationMusicPlayer.shared.stop()
      resolve(nil)
    }
  }
}
