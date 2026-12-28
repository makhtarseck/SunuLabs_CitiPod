import { type VideoAccess, videoAccessSchema } from '@citipod/shared';
import type { LocalTrack, RemoteTrack } from 'livekit-client';
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useApi } from '../backend.js';
import { Button, RoundButton } from '../button.js';
import { Notice } from '../feedback.js';
import { Icon } from '../icon.js';
import { Call } from './call.js';

export interface CallLabels {
  title: string;
  /** Nom affiché pour une personne sans nom : le citoyen. */
  citizen: string;
  self: string;
  microphone: string;
  camera: string;
  speaker: string;
  end: string;
  connecting: string;
  reconnecting: string;
  waiting: string;
  elsewhere: string;
  resumeHere: string;
  deviceProblem: string;
  allowSound: string;
}

/**
 * Appel vidéo : images, son et commandes. `path` est la route de l'API qui donne accès à la salle.
 * `stack` empile les images ; `inset` incruste la sienne dans celle de l'autre.
 */
export function CallView({
  path,
  labels,
  layout,
  cameraBusy = false,
  onEnd,
}: {
  path: string;
  labels: CallLabels;
  layout: 'stack' | 'inset';
  /** L'écran se sert de la caméra : l'appel la rend, puis la reprend. */
  cameraBusy?: boolean;
  onEnd: () => void;
}) {
  const api = useApi();
  const call = useMemo(
    () => new Call(() => api.send<VideoAccess>('POST', path, undefined, videoAccessSchema)),
    [api, path],
  );
  useEffect(() => {
    call.start();
    return () => call.stop();
  }, [call]);
  useEffect(() => void call.lendCamera(cameraBusy), [call, cameraBusy]);
  const state = useSyncExternalStore(
    (listener) => call.subscribe(listener),
    () => call.state,
  );
  const [speaker, setSpeaker] = useState(true);
  const { status, people } = state;

  return (
    <section className={`cp-call cp-call--${layout}`} aria-label={labels.title}>
      <div className="cp-call__stage">
        {people.length === 0 && (
          <div className="cp-tile cp-tile--empty" role="status">
            <Icon name="support_agent" />
            {status === 'connected'
              ? labels.waiting
              : status === 'elsewhere'
                ? labels.elsewhere
                : labels[status]}
            {status === 'elsewhere' && (
              <Button variant="secondary" onClick={() => call.start()}>
                {labels.resumeHere}
              </Button>
            )}
          </div>
        )}
        {people.map((person) => (
          <Tile key={person.identity} label={person.name ?? labels.citizen} track={person.video}>
            {person.audio && <Sound track={person.audio} muted={!speaker} />}
          </Tile>
        ))}
        <Tile label={labels.self} track={state.self} own />
      </div>
      {people.length > 0 && status === 'reconnecting' && (
        <Notice status="warning" title={labels.reconnecting} />
      )}
      {state.deviceProblem && <Notice status="warning" title={labels.deviceProblem} />}
      {state.soundBlocked && (
        <Button icon="volume_up" onClick={() => void call.allowSound()}>
          {labels.allowSound}
        </Button>
      )}
      <div className="cp-call__controls">
        <Toggle
          label={labels.microphone}
          on={state.microphone}
          icons={['mic', 'mic_off']}
          disabled={status !== 'connected'}
          onClick={() => void call.toggle('microphone')}
        />
        <Toggle
          label={labels.camera}
          on={state.camera}
          icons={['videocam', 'videocam_off']}
          disabled={status !== 'connected' || cameraBusy}
          onClick={() => void call.toggle('camera')}
        />
        <Toggle
          label={labels.speaker}
          on={speaker}
          icons={['volume_up', 'volume_off']}
          onClick={() => setSpeaker(!speaker)}
        />
        <RoundButton icon="call_end" label={labels.end} variant="danger" onClick={onEnd} />
      </div>
    </section>
  );
}

function Toggle({
  label,
  on,
  icons,
  ...props
}: {
  label: string;
  on: boolean;
  icons: readonly ['mic' | 'videocam' | 'volume_up', 'mic_off' | 'videocam_off' | 'volume_off'];
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <RoundButton
      icon={on ? icons[0] : icons[1]}
      label={label}
      variant={on ? 'primary' : 'secondary'}
      aria-pressed={on}
      {...props}
    />
  );
}

function Tile({
  label,
  track,
  own = false,
  children,
}: {
  label: string;
  track: LocalTrack | RemoteTrack | null;
  own?: boolean;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!track || !element) return;
    track.attach(element);
    return () => void track.detach(element);
  }, [track]);
  return (
    <div className={`cp-tile ${own ? 'cp-tile--own' : ''}`.trim()}>
      {track ? <video ref={ref} autoPlay playsInline muted /> : <Icon name="videocam_off" />}
      <span className="cp-tile__label">{label}</span>
      {children}
    </div>
  );
}

function Sound({ track, muted }: { track: RemoteTrack; muted: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => void track.detach(element);
  }, [track]);
  useEffect(() => {
    if (ref.current) ref.current.muted = muted;
  }, [muted, track]);
  return <audio ref={ref} autoPlay />;
}
