import { heardSchema } from '@citipod/shared';
import { type ApiClient, ApiError, useApi } from '@citipod/ui';
import type { FormStore } from '@citipod/ui/form';
import { useCallback, useEffect, useRef, useState } from 'react';
import { play, record, type Recording } from './recorder.js';

const PATH = '/v1/terminal/session/form';
/** Au-delà, la réponse part d'elle-même. */
const LONGEST_MS = 60_000;

/** Champ auquel on répond, ou null pour donner plusieurs informations d'un coup. */
export type Topic = string | null;
export type VoicePhase = 'idle' | 'asking' | 'listening' | 'sending';
export type VoiceOutcome =
  | { status: 'heard'; text: string; simulated: boolean }
  | { status: 'notUnderstood' | 'unavailable' | 'microphone' | 'changed' };

interface VoiceState {
  topic: Topic;
  phase: VoicePhase;
  outcome: VoiceOutcome | null;
}

const failure = (reason: unknown): VoiceOutcome => {
  if (!(reason instanceof ApiError)) return { status: 'microphone' };
  if (reason.temporary) return { status: 'unavailable' };
  return { status: reason.status === 409 ? 'changed' : 'notUnderstood' };
};

async function send(api: ApiClient, topic: Topic, audio: Blob) {
  const query = topic === null ? '' : `?field=${encodeURIComponent(topic)}`;
  return api.upload('POST', `${PATH}/voice${query}`, audio, heardSchema);
}

/** Question lue, réponse enregistrée, puis envoyée. Une seule à la fois. */
export function useVoice(store: FormStore) {
  const api = useApi();
  const [state, setState] = useState<VoiceState>({ topic: null, phase: 'idle', outcome: null });
  const current = useRef<{ abort: AbortController; recording?: Recording; timer?: Timer }>(null);

  const cancel = useCallback(() => {
    const turn = current.current;
    current.current = null;
    turn?.abort.abort();
    clearTimeout(turn?.timer);
    turn?.recording?.cancel();
  }, []);
  // L'écran change, ou la voix est coupée : le micro ne doit pas rester ouvert.
  useEffect(() => cancel, [cancel]);

  const finish = useCallback(
    async (topic: Topic) => {
      const turn = current.current;
      if (!turn?.recording) return;
      const { recording, abort } = turn;
      clearTimeout(turn.timer);
      delete turn.recording;
      setState({ topic, phase: 'sending', outcome: null });
      let outcome: VoiceOutcome;
      try {
        const { form, text, simulated, results } = await send(api, topic, await recording.stop());
        store.receive(form);
        const useful = results.some((item) => ['FILLED', 'KEPT'].includes(item.outcome));
        outcome = useful ? { status: 'heard', text, simulated } : { status: 'notUnderstood' };
      } catch (reason) {
        outcome = failure(reason);
      }
      if (!abort.signal.aborted) setState({ topic, phase: 'idle', outcome });
    },
    [api, store],
  );

  const start = useCallback(
    async (topic: Topic) => {
      cancel();
      const abort = new AbortController();
      const { signal } = abort;
      const turn: NonNullable<typeof current.current> = { abort };
      current.current = turn;
      // La réponse remplace ce qui était en train d'être écrit dans ce champ.
      if (topic !== null) store.blur(topic);
      setState({ topic, phase: topic === null ? 'listening' : 'asking', outcome: null });
      if (topic !== null) {
        try {
          const path = `${PATH}/questions/${encodeURIComponent(topic)}/audio`;
          await play(await api.download(path, signal), signal);
        } catch {
          // La question est aussi écrite : le citoyen peut répondre sans l'entendre.
        }
      }
      if (signal.aborted) return;
      try {
        const recording = await record();
        if (signal.aborted) return recording.cancel();
        turn.recording = recording;
        turn.timer = setTimeout(() => void finish(topic), LONGEST_MS);
        setState({ topic, phase: 'listening', outcome: null });
      } catch (reason) {
        if (!signal.aborted) setState({ topic, phase: 'idle', outcome: failure(reason) });
      }
    },
    [api, store, cancel, finish],
  );

  return { ...state, start, finish };
}
export type Voice = ReturnType<typeof useVoice>;
type Timer = ReturnType<typeof setTimeout>;
