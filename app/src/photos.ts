import type { Photo } from './model.ts';

/** What a scan asks for, in this order. */
export const scanKinds = ['front', 'back', 'whole'] as const;
export type ScanKind = typeof scanKinds[number];
export type ScanPhotos = Partial<Record<ScanKind, Photo>>;
export const scanTitles: Record<ScanKind, { full: string; short: string }> = {
  front: { full: 'Etiqueta de davant', short: 'Davant' },
  back: { full: 'Etiqueta de darrere', short: 'Darrere' },
  whole: { full: 'Ampolla sencera, sobre una taula', short: 'Sencera' },
};

/** The next picture to take. Only the back label may be left out. */
export function nextScan(photos: Partial<Record<ScanKind, unknown>>, noBack = false) {
  return scanKinds.find((kind) => !photos[kind] && !(kind === 'back' && noBack));
}

/** Part of the frame that shows in `area` when the video covers its box, in pixels of the frame. */
export function visiblePart(frame: { width: number; height: number }, box: DOMRectReadOnly, area: DOMRectReadOnly) {
  const scale = Math.max(box.width / frame.width, box.height / frame.height);
  const across = (value: number) => (value - box.left - box.width / 2) / scale + frame.width / 2;
  const down = (value: number) => (value - box.top - box.height / 2) / scale + frame.height / 2;
  const x = Math.max(0, across(area.left)), y = Math.max(0, down(area.top));
  return { x, y, width: Math.min(frame.width, across(area.right)) - x, height: Math.min(frame.height, down(area.bottom)) - y };
}

const longestSide = 2400;

function encodePhoto(canvas: HTMLCanvasElement): Promise<Photo> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve({ id: crypto.randomUUID(), blob });
      else reject(new Error('Photo encoding failed'));
    }, 'image/jpeg', 0.88);
  });
}

/** Takes what the screen shows inside `area`, not what the camera sees beyond it. */
export async function capturePhoto(video: HTMLVideoElement, area: DOMRectReadOnly): Promise<Photo> {
  const part = visiblePart({ width: video.videoWidth, height: video.videoHeight }, video.getBoundingClientRect(), area);
  const scale = Math.min(1, longestSide / Math.max(part.width, part.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(part.width * scale);
  canvas.height = Math.round(part.height * scale);
  const context = canvas.getContext('2d', { alpha: false });
  if (!context || !canvas.width || !canvas.height) throw new Error('Video frame unavailable');
  context.drawImage(video, part.x, part.y, part.width, part.height, 0, 0, canvas.width, canvas.height);
  return encodePhoto(canvas);
}

export async function cleanPhoto(file: File): Promise<Photo> {
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas unavailable');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await encodePhoto(canvas);
  } finally {
    URL.revokeObjectURL(source);
  }
}
