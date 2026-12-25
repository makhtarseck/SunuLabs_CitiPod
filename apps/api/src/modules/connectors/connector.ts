import type { CaseStatus } from '@citipod/shared';

/** Connecteurs disponibles. Un nouveau s'ajoute ici et dans `connectors.module.ts`. */
export const CONNECTORS = ['simulation'] as const;
export type ConnectorName = (typeof CONNECTORS)[number];

export interface Submission {
  /** Référence CitiPod. Sert de clé : deux envois avec la même ne font qu'un dossier. */
  reference: string;
  submittedAt: Date;
  /** Code du service demandé. */
  service: string;
  fields: Record<string, unknown>;
  /** Lues une par une, pour ne pas garder tout le dossier en mémoire. */
  attachments: {
    kind: string;
    code: string;
    contentType: string;
    read(): Promise<Buffer>;
  }[];
}

export interface Progress {
  status: Extract<
    CaseStatus,
    'SUBMITTED' | 'IN_PROGRESS' | 'APPROVED' | 'REJECTED' | 'DOCUMENT_AVAILABLE' | 'CLOSED'
  >;
  /** Motif, transmis au citoyen. */
  note?: string;
  /** Documents délivrés, en PDF. */
  documents?: { code: string; read(): Promise<Buffer> }[];
}

/** Échec d'un échange. Le code est technique : il s'affiche et se journalise sans risque. */
export class ConnectorError extends Error {
  constructor(
    readonly code: string,
    /** Vrai si réessayer ne sert à rien : il faut une intervention. */
    readonly permanent = false,
  ) {
    super(code);
  }
}

/**
 * Lien avec le système d'information d'une administration (§4.13). Un connecteur ne connaît ni la
 * base, ni les sessions : il traduit. Reprises, délais et statuts sont gérés par `Transmissions`.
 */
export interface Connector {
  readonly name: ConnectorName;
  /** Délai entre deux consultations du statut. */
  readonly pollMs: number;
  submit(submission: Submission): Promise<{ externalReference: string }>;
  track(externalReference: string, sentAt: Date): Promise<Progress>;
}
