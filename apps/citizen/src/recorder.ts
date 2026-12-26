/** Débit suffisant pour la parole : une minute pèse environ 250 Ko, loin de la limite de l'API. */
const BITS_PER_SECOND = 32_000;
const FORMATS = ['audio/webm', 'audio/ogg'];

export interface Recording {
  /** Termine et rend ce qui a été dit. */
  stop: () => Promise<Blob>;
  /** Coupe le micro sans rien garder. */
  cancel: () => void;
}

/** Enregistre la voix, en mémoire seulement. */
export async function record(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    const type = FORMATS.find((format) => MediaRecorder.isTypeSupported(format));
    const recorder = new MediaRecorder(stream, {
      audioBitsPerSecond: BITS_PER_SECOND,
      ...(type && { mimeType: type }),
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = ({ data }) => chunks.push(data);
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();
    const end = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
    return {
      stop: async () => {
        end();
        await stopped;
        release();
        // Sans le codec : l'API attend le type seul.
        return new Blob(chunks, { type: recorder.mimeType.split(';')[0] ?? '' });
      },
      cancel: () => {
        end();
        release();
      },
    };
  } catch (reason) {
    release();
    throw reason;
  }
}

/** Joue un son jusqu'au bout, ou jusqu'à l'abandon. */
export async function play(sound: Blob, signal: AbortSignal): Promise<void> {
  const url = URL.createObjectURL(sound);
  const audio = new Audio(url);
  try {
    await new Promise<void>((resolve, reject) => {
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error('son illisible'));
      signal.addEventListener('abort', () => resolve());
      audio.play().catch(reject);
    });
  } finally {
    audio.pause();
    URL.revokeObjectURL(url);
  }
}
