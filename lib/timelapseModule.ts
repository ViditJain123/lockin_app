import { NativeModules } from 'react-native';

const { TimelapseModule } = NativeModules;

export function startRecording(
  width: number,
  height: number,
  orientation: string,
  timerX: number,
  timerY: number,
  timerFilter: string,
  timerScale: number
): Promise<string> {
  return TimelapseModule.startRecording(width, height, orientation, timerX, timerY, timerFilter, timerScale);
}

export function addFrame(base64: string, elapsedSeconds: number): Promise<void> {
  return TimelapseModule.addFrame(base64, elapsedSeconds);
}

export function addCompositeFrame(cameraImagePath: string, overlayBase64: string): Promise<void> {
  return TimelapseModule.addCompositeFrame(cameraImagePath, overlayBase64);
}

export function stopRecording(
  sessionDurationSeconds: number,
  taskName: string = ''
): Promise<string> {
  return TimelapseModule.stopRecording(sessionDurationSeconds, taskName);
}

export function finalizePendingRecording(
  pendingDirPath: string,
  sessionDurationSeconds: number,
  taskName: string = ''
): Promise<string> {
  return TimelapseModule.finalizePendingRecording(
    pendingDirPath,
    sessionDurationSeconds,
    taskName
  );
}

export function cancelRecording(): Promise<void> {
  return TimelapseModule.cancelRecording();
}

/**
 * Makes a smaller, fast-starting copy of a timelapse for posting as a story.
 * Resolves with a temp file URI, or null where the native exporter is absent
 * (Android, or an iOS build made before it was added).
 */
export async function compressForStory(videoUri: string): Promise<string | null> {
  if (typeof TimelapseModule?.compressForStory !== 'function') return null;
  return TimelapseModule.compressForStory(videoUri);
}

// ─── Post-recording review (pause → resume or finish) ───────────────────────

/** True when this build can pause a session and resume into the same video. */
export function supportsResume(): boolean {
  return typeof TimelapseModule?.pauseRecording === 'function';
}

/** Stops taking frames and renders a preview of the session so far. Resolves with its URI. */
export function pauseRecording(sessionDurationSeconds: number, taskName: string = ''): Promise<string> {
  return TimelapseModule.pauseRecording(sessionDurationSeconds, taskName);
}

/** Continues a paused session; new frames append to the same timelapse. */
export function resumeRecording(): Promise<void> {
  return TimelapseModule.resumeRecording();
}

/** Ends a paused session and keeps its preview as the final video. Resolves with its URI. */
export function commitRecording(): Promise<string> {
  return TimelapseModule.commitRecording();
}

// ─── Editing + sharing ──────────────────────────────────────────────────────

export interface EditExportOptions {
  inputPath: string;
  trimStartMs?: number;
  trimEndMs?: number;
  /** Clockwise, 0 / 90 / 180 / 270 */
  rotation?: number;
  /** Transparent PNG the size of the output frame (text + drawings) */
  overlayPath?: string;
  audioPath?: string;
  audioStartMs?: number;
  audioVolume?: number;
}

export function supportsEditExport(): boolean {
  return typeof TimelapseModule?.exportEditedVideo === 'function';
}

/** Burns trim, rotation, overlay and music into a new MP4 (temp file). Resolves with its URI. */
export function exportEditedVideo(options: EditExportOptions): Promise<string> {
  return TimelapseModule.exportEditedVideo(options);
}

export function supportsVideoCopy(): boolean {
  return typeof TimelapseModule?.copyVideoToPasteboard === 'function';
}

/** Puts the video itself on the clipboard. */
export function copyVideoToPasteboard(videoUri: string): Promise<boolean> {
  return TimelapseModule.copyVideoToPasteboard(videoUri);
}

/** Opens Instagram's story composer with the video. Resolves false if it can't. */
export async function shareToInstagramStories(videoUri: string, appId: string): Promise<boolean> {
  if (typeof TimelapseModule?.shareToInstagramStories !== 'function' || !appId) return false;
  return TimelapseModule.shareToInstagramStories(videoUri, appId);
}

// ─── Camera controls (tap to focus, exposure, lens zoom) ────────────────────
// Steer the device expo-camera is running. Multipliers are Camera-app units:
// 1 = wide lens, 0.5 = ultra wide, 2 / 5 = telephoto or digital.

export type CameraPosition = 'front' | 'back';

export interface CameraInfo {
  minMultiplier: number;
  maxMultiplier: number;
  minBias: number;
  maxBias: number;
}

export function supportsCameraControls(): boolean {
  return typeof TimelapseModule?.focusCamera === 'function';
}

export function cameraInfo(position: CameraPosition): Promise<CameraInfo> {
  return TimelapseModule.cameraInfo(position);
}

/** Resolves with the multiplier actually applied (clamped to the lens range). */
export function setCameraZoom(position: CameraPosition, multiplier: number, animated = true): Promise<number> {
  return TimelapseModule.setCameraZoom(position, multiplier, animated);
}

/** x, y: 0..1 of the portrait sensor image, top-left origin. */
export function focusCamera(position: CameraPosition, x: number, y: number, lock = false): Promise<void> {
  return TimelapseModule.focusCamera(position, x, y, lock);
}

export function setCameraExposureBias(position: CameraPosition, bias: number): Promise<number> {
  return TimelapseModule.setCameraExposureBias(position, bias);
}

export function resetCameraFocus(position: CameraPosition): Promise<void> {
  return TimelapseModule.resetCameraFocus(position);
}
