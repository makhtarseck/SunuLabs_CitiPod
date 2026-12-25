import { isPresent } from '../sessions/session-policy.js';

export const TERMINAL_ISSUES = [
  /** L'interface citoyen ne donne plus signe de vie. */
  'OFFLINE',
  /** Le Device Agent ne répond plus : aucun périphérique n'est utilisable. */
  'AGENT_OFFLINE',
  /** Au moins un périphérique est absent ou en panne. */
  'PERIPHERAL',
] as const;
export type TerminalIssue = (typeof TERMINAL_ISSUES)[number];

export interface Observed {
  status: string;
  lastSeenAt: Date | null;
  agentSeenAt: Date | null;
  peripherals: readonly { status: string }[];
}

/** Problèmes d'une borne. Une borne en maintenance n'en signale aucun : on sait déjà. */
export function issuesOf(terminal: Observed, now: Date): TerminalIssue[] {
  if (terminal.status === 'MAINTENANCE') return [];
  const issues: TerminalIssue[] = [];
  if (!isPresent(terminal.lastSeenAt, now)) issues.push('OFFLINE');
  // Sans agent, l'état connu des périphériques ne vaut plus rien : inutile de le compter en plus.
  if (!isPresent(terminal.agentSeenAt, now)) issues.push('AGENT_OFFLINE');
  else if (terminal.peripherals.some((item) => item.status !== 'READY' && item.status !== 'BUSY'))
    issues.push('PERIPHERAL');
  return issues;
}
