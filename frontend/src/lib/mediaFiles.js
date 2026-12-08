/** Shared file type predicates and upload accept filters for UI dropzones and pickers. */

export const AUDIO_OR_VIDEO_EXT_RE = /\.(mp3|wav|m4a|mp4|ogg|webm|flac|aac|opus|mpeg|mpga)$/i;
export const PDF_EXT_RE = /\.pdf$/i;
export const MEDIA_ACCEPT = 'image/*,application/pdf,audio/*,.mp4,video/mp4';
export const UNSUPPORTED_FILE_MSG = 'Only images, PDFs, and audio/MP4 files are supported.';

export function isAudioOrVideoFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  return type.startsWith('audio/') || type === 'video/mp4' || AUDIO_OR_VIDEO_EXT_RE.test(file.name || '');
}

export function isSupportedUploadFile(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  return (
    type.startsWith('image/') ||
    type === 'application/pdf' ||
    PDF_EXT_RE.test(file.name || '') ||
    isAudioOrVideoFile(file)
  );
}
