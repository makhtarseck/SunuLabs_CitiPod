import { useEffect, useRef } from 'react';

/** Appelle `onIdle` quand personne ne touche plus l'écran depuis `ms`. */
export function useIdle(onIdle: () => void, ms: number): void {
  const latest = useRef(onIdle);
  useEffect(() => {
    latest.current = onIdle;
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        latest.current();
        restart();
      }, ms);
    };
    const events = ['pointerdown', 'keydown'] as const;
    for (const event of events) window.addEventListener(event, restart);
    restart();
    return () => {
      clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, restart);
    };
  }, [ms]);
}
