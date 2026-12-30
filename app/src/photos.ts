import type { Photo } from './model.ts';

function encodePhoto(canvas: HTMLCanvasElement): Promise<Photo> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve({ id: crypto.randomUUID(), blob });
      else reject(new Error('Photo encoding failed'));
    }, 'image/jpeg', 0.88);
  });
}

export async function capturePhoto(video: HTMLVideoElement): Promise<Photo> {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context || !canvas.width || !canvas.height) throw new Error('Video frame unavailable');
  context.drawImage(video, 0, 0);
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
