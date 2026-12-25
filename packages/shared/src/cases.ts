/** Statuts d'un dossier (cahier des charges, §4.12). */
export const CASE_STATUSES = [
  'DRAFT',
  'AWAITING_DOCUMENTS',
  'AWAITING_VALIDATION',
  'SUBMITTED',
  'IN_PROGRESS',
  'APPROVED',
  'REJECTED',
  'DOCUMENT_AVAILABLE',
  'CLOSED',
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** Pas encore déposé : le formulaire et les pièces peuvent changer. */
export const EDITABLE_CASE_STATUSES = [
  'DRAFT',
  'AWAITING_DOCUMENTS',
] as const satisfies readonly CaseStatus[];

export const isEditableCase = (status: CaseStatus): boolean =>
  (EDITABLE_CASE_STATUSES as readonly CaseStatus[]).includes(status);

/** Transitions autorisées. Un dossier déposé ne redevient jamais modifiable. */
export const CASE_TRANSITIONS: Record<CaseStatus, readonly CaseStatus[]> = {
  DRAFT: ['AWAITING_DOCUMENTS', 'AWAITING_VALIDATION', 'SUBMITTED'],
  AWAITING_DOCUMENTS: ['AWAITING_DOCUMENTS', 'AWAITING_VALIDATION', 'SUBMITTED'],
  AWAITING_VALIDATION: ['SUBMITTED', 'REJECTED'],
  SUBMITTED: ['IN_PROGRESS', 'APPROVED', 'REJECTED'],
  IN_PROGRESS: ['APPROVED', 'REJECTED'],
  APPROVED: ['DOCUMENT_AVAILABLE', 'CLOSED'],
  REJECTED: ['CLOSED'],
  DOCUMENT_AVAILABLE: ['CLOSED'],
  CLOSED: [],
};

export const canMoveCase = (from: CaseStatus, to: CaseStatus): boolean =>
  CASE_TRANSITIONS[from].includes(to);

/** Taille maximale d'une pièce. Nginx applique la même limite sur la route de dépôt. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];
