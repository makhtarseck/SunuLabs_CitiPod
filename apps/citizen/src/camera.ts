/** Une carte ou une page de passeport ouverte tient dans un cadre de ces proportions. */
const RATIO = 3 / 2;
const TRIES = 4;
const RETRY_MS = 400;

export interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Place du cadre, en parts de l'image : la même à l'écran et dans la photo. */
export function frameOf(width: number, height: number): Frame {
  const high = Math.min(0.86 * height, (0.94 * width) / RATIO);
  const wide = high * RATIO;
  return {
    left: (width - wide) / 2 / width,
    top: (height - high) / 2 / height,
    width: wide / width,
    height: high / height,
  };
}

/** Ouvre la caméra dans sa meilleure définition. */
export async function openCamera(): Promise<MediaStream> {
  for (let left = TRIES - 1; ; left--) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
    } catch (reason) {
      // L'appel vient de rendre la caméra : certains systèmes mettent un instant à la libérer.
      if (left === 0) throw reason;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

export const closeCamera = (stream: MediaStream): void =>
  stream.getTracks().forEach((track) => track.stop());

/** Garde ce qui est dans le cadre, avec un peu de marge, en mémoire seulement. */
export async function takePhoto(video: HTMLVideoElement): Promise<Blob> {
  const { videoWidth, videoHeight } = video;
  const frame = frameOf(videoWidth, videoHeight);
  const margin = 0.03 * videoWidth;
  const left = Math.max(frame.left * videoWidth - margin, 0);
  const top = Math.max(frame.top * videoHeight - margin, 0);
  const width = Math.min(frame.width * videoWidth + 2 * margin, videoWidth - left);
  const height = Math.min(frame.height * videoHeight + 2 * margin, videoHeight - top);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  canvas
    .getContext('2d')
    ?.drawImage(video, left, top, width, height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (photo) => (photo ? resolve(photo) : reject(new Error('photo vide'))),
      'image/jpeg',
      0.92,
    ),
  );
}
