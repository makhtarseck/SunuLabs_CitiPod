import { ICON_PATHS } from './icon-paths.js';

export type IconName = keyof typeof ICON_PATHS;

/** Icône décorative : le texte qui l'accompagne porte le sens, un lecteur d'écran l'ignore. */
export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return (
    <svg className={`cp-icon ${className}`.trim()} viewBox="0 -960 960 960" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}
