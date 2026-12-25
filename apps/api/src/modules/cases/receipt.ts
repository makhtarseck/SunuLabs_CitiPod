import PDFDocument from 'pdfkit';

/** Contenu du récépissé, figé au dépôt. Aucune donnée saisie par le citoyen n'y figure. */
export interface Receipt {
  reference: string;
  submittedAt: string;
  administration: string;
  service: string;
  center: string;
  documents: string[];
  feeAmount: number;
}

const DATE = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Africa/Dakar',
});

/** Les polices intégrées au format PDF couvrent le français, pas toutes les lettres wolof. */
const printable = (text: string) =>
  text
    .normalize('NFC')
    .replace(/ŋ/g, 'ng')
    .replace(/Ŋ/g, 'Ng')
    .replace(/[\u202f\u2009]/g, ' ')
    .replace(/[^\u0020-\u007e\u00a0-\u00ff’‘“”–—…œŒ€•]/g, '?');

export function renderReceipt(receipt: Receipt): Promise<Buffer> {
  const submittedAt = new Date(receipt.submittedAt);
  const pdf = new PDFDocument({
    size: 'A4',
    margin: 56,
    lang: 'fr-FR',
    info: { Title: `Récépissé ${receipt.reference}`, CreationDate: submittedAt },
  });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });

  const line = (label: string, value: string) => {
    pdf.font('Helvetica').fontSize(10).fillColor('#555555').text(label);
    pdf.font('Helvetica-Bold').fontSize(12).fillColor('#000000').text(printable(value));
    pdf.moveDown(0.7);
  };
  pdf.font('Helvetica').fontSize(12).text(printable(receipt.administration));
  pdf.moveDown(2);
  pdf.font('Helvetica-Bold').fontSize(20).text('Récépissé de dépôt', { align: 'center' });
  pdf.moveDown(0.5);
  pdf.font('Courier-Bold').fontSize(18).text(receipt.reference, { align: 'center' });
  pdf.moveDown(2);
  line('Démarche', receipt.service);
  line('Déposé le', DATE.format(submittedAt));
  line('Point d’accueil', receipt.center);
  line('Pièces jointes', receipt.documents.length ? receipt.documents.join(', ') : 'Aucune');
  if (receipt.feeAmount > 0)
    line('Frais de dossier', `${receipt.feeAmount.toLocaleString('fr-FR')} FCFA`);
  pdf.moveDown(1);
  pdf
    .font('Helvetica')
    .fontSize(10)
    .text(
      'Conservez ce document : sa référence permet de suivre le dossier. Il atteste du dépôt, et ' +
        'non de l’acceptation de la demande.',
    );
  pdf.end();
  return result;
}
