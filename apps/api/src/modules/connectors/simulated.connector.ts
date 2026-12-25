import { createHash } from 'node:crypto';
import { pdfOf } from '../../common/pdf.js';
import type { Connector, Progress, Submission } from './connector.js';

/** Avancement d'un dossier, en secondes après son envoi. */
const STEPS = { IN_PROGRESS: 5, APPROVED: 10, DOCUMENT_AVAILABLE: 15 } as const;

/**
 * Administration fictive : elle accepte tout et délivre un spécimen. Sans mémoire : le statut se
 * déduit de la date d'envoi, et un même dossier reçoit toujours le même numéro.
 */
export class SimulatedConnector implements Connector {
  readonly name = 'simulation';
  readonly pollMs = 5_000;

  async submit({ reference, attachments }: Submission) {
    for (const attachment of attachments) await attachment.read();
    const digest = createHash('sha256').update(reference).digest('hex');
    return { externalReference: `SIM-${digest.slice(0, 10).toUpperCase()}` };
  }

  async track(externalReference: string, sentAt: Date): Promise<Progress> {
    const seconds = (Date.now() - sentAt.getTime()) / 1_000;
    if (seconds < STEPS.IN_PROGRESS) return { status: 'SUBMITTED' };
    if (seconds < STEPS.APPROVED) return { status: 'IN_PROGRESS' };
    if (seconds < STEPS.DOCUMENT_AVAILABLE) return { status: 'APPROVED' };
    return {
      status: 'DOCUMENT_AVAILABLE',
      documents: [{ code: 'document', read: () => specimen(externalReference) }],
    };
  }
}

const specimen = (externalReference: string) =>
  pdfOf(`Spécimen ${externalReference}`, new Date(), (pdf) => {
    pdf.font('Helvetica-Bold').fontSize(28).text('SPÉCIMEN', { align: 'center' });
    pdf.moveDown();
    pdf
      .font('Helvetica')
      .fontSize(12)
      .text('Document de démonstration, sans aucune valeur administrative.', { align: 'center' });
    pdf.moveDown();
    pdf.text(`Dossier ${externalReference}`, { align: 'center' });
  });
