import type { CommandView } from '@citipod/shared';
import { Button, Icon, Notice, useAction } from '@citipod/ui';
import type { ExpectedFile } from '@citipod/ui/form';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { closeCamera, type Frame, frameOf, openCamera, takePhoto } from '../camera.js';

const PATH = '/v1/terminal/session';
/** Le temps de reprendre la pièce à deux mains. */
const COUNTDOWN = 3;

/**
 * Photo d'une pièce, demandée par l'opérateur. Le citoyen vise, vérifie, puis envoie : rien ne quitte
 * la borne avant. `onCamera` dit à l'appel de rendre la caméra, puis de la reprendre.
 */
export function DocumentPhoto({
  command,
  file,
  onCamera,
  onChange,
}: {
  command: CommandView;
  file: ExpectedFile | undefined;
  onCamera: (used: boolean) => void;
  onChange: () => void;
}) {
  const { t } = useTranslation();
  const [aiming, setAiming] = useState(false);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // Chaque étape remplace la précédente : le titre dit où l'on en est.
  useEffect(() => title.current?.focus(), [aiming, photo]);

  const send = useAction(
    (api, content: Blob) =>
      api.upload('PUT', `${PATH}/attachments/requests/${command.id}`, content),
    onChange,
  );
  const answer = useAction(
    (api, problem?: 'CAMERA_UNAVAILABLE') =>
      api.send('POST', `${PATH}/commands/${command.id}/consent`, { accepted: false, problem }),
    onChange,
  );
  const error = send.error ?? answer.error;
  const busy = send.busy || answer.busy;
  const step = photo ? 'check' : aiming ? 'aim' : 'ask';

  return (
    <section className="cp-card kiosk__consent">
      {step === 'ask' && <Icon name="id_card" className="kiosk__mark" />}
      <h2 ref={title} tabIndex={-1}>
        {t(`document.${step}`)}
      </h2>
      {file && <p>{file.label}</p>}
      {step === 'ask' && (
        <>
          <ul className="kiosk__documents">
            {(['hold', 'paused', 'kiosk'] as const).map((advice) => (
              <li key={advice}>
                <Icon name="check_circle" /> {t(`document.${advice}`)}
              </li>
            ))}
          </ul>
          <Button size="large" icon="photo_camera" disabled={busy} onClick={() => setAiming(true)}>
            {t('document.open')}
          </Button>
        </>
      )}
      {step === 'aim' && (
        <Viewfinder
          onCamera={onCamera}
          onPhoto={setPhoto}
          onFailure={() => {
            setAiming(false);
            answer.run('CAMERA_UNAVAILABLE');
          }}
        />
      )}
      {photo && (
        <>
          <Preview photo={photo} />
          <p>{t('document.readable')}</p>
          <Button size="large" icon="check_circle" disabled={busy} onClick={() => send.run(photo)}>
            {t('document.send')}
          </Button>
          <Button
            size="large"
            variant="secondary"
            icon="refresh"
            disabled={busy}
            onClick={() => setPhoto(null)}
          >
            {t('document.again')}
          </Button>
        </>
      )}
      {error && (
        <Notice status="error" title={t(error.temporary ? 'errors.network' : 'photo.expired')} />
      )}
      <Button
        size="large"
        variant="secondary"
        icon="close"
        disabled={busy}
        onClick={() => answer.run(undefined)}
      >
        {t('photo.refuse')}
      </Button>
    </section>
  );
}

/** Image de la caméra, avec le cadre où placer la pièce. */
function Viewfinder({
  onCamera,
  onPhoto,
  onFailure,
}: {
  onCamera: (used: boolean) => void;
  onPhoto: (photo: Blob) => void;
  onFailure: () => void;
}) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const handlers = useRef({ onPhoto, onFailure });
  useEffect(() => {
    handlers.current = { onPhoto, onFailure };
  });

  useEffect(() => {
    let stream: MediaStream | null = null;
    let left = false;
    onCamera(true);
    openCamera().then(
      (opened) => {
        if (left || !video.current) return closeCamera(opened);
        stream = opened;
        video.current.srcObject = opened;
      },
      () => left || handlers.current.onFailure(),
    );
    return () => {
      left = true;
      if (stream) closeCamera(stream);
      onCamera(false);
    };
  }, [onCamera]);

  useEffect(() => {
    if (count === null) return;
    if (count > 0) {
      const timer = setTimeout(() => setCount(count - 1), 1_000);
      return () => clearTimeout(timer);
    }
    let left = false;
    takePhoto(video.current!).then(
      (photo) => left || handlers.current.onPhoto(photo),
      () => left || handlers.current.onFailure(),
    );
    return () => {
      left = true;
    };
  }, [count]);

  const percent = (part: number) => `${part * 100}%`;
  return (
    <>
      <div className="kiosk__viewfinder">
        <video
          ref={video}
          autoPlay
          playsInline
          muted
          onLoadedMetadata={({ currentTarget: { videoWidth, videoHeight } }) =>
            setFrame(frameOf(videoWidth, videoHeight))
          }
        />
        {frame && (
          <div
            className="kiosk__frame"
            style={{
              left: percent(frame.left),
              top: percent(frame.top),
              width: percent(frame.width),
              height: percent(frame.height),
            }}
          />
        )}
        {count !== null && count > 0 && (
          <strong className="kiosk__count" role="status">
            {count}
          </strong>
        )}
      </div>
      <p>{t(frame ? 'document.place' : 'document.opening')}</p>
      <Button
        size="large"
        icon="photo_camera"
        disabled={!frame || count !== null}
        onClick={() => setCount(COUNTDOWN)}
      >
        {t('document.take')}
      </Button>
    </>
  );
}

function Preview({ photo }: { photo: Blob }) {
  const { t } = useTranslation();
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(photo);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  return <img ref={image} className="kiosk__preview" alt={t('document.preview')} />;
}
