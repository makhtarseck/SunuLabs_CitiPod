import { useEffect } from 'react';

const EVERY_MS = 2_500;

/** Sonnerie, pour un opérateur qui regarde ailleurs. Sans son si le navigateur l'interdit. */
export function useRing(): void {
  useEffect(() => {
    if (typeof AudioContext === 'undefined') return;
    const context = new AudioContext();
    const ring = () => {
      for (const [index, frequency] of [660, 880].entries()) {
        const start = context.currentTime + index * 0.2;
        const tone = context.createOscillator();
        const volume = context.createGain();
        tone.frequency.value = frequency;
        volume.gain.setValueAtTime(0.15, start);
        volume.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
        tone.connect(volume).connect(context.destination);
        tone.start(start);
        tone.stop(start + 0.2);
      }
    };
    ring();
    const timer = setInterval(ring, EVERY_MS);
    return () => {
      clearInterval(timer);
      void context.close();
    };
  }, []);
}
