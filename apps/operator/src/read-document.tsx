import {
  DOCUMENT_TYPES,
  type DocumentType,
  type Extraction,
  extractionSchema,
  formFields,
  type FormView,
} from '@citipod/shared';
import { Button, Dialog, Notice, SelectField, useAction } from '@citipod/ui';
import { DOCUMENT_NAMES, FORM_LABELS, formatValue, type SharedForm } from '@citipod/ui/form';
import { useState } from 'react';

/** Types de pièces dont ce formulaire attend quelque chose. */
export function readableTypes({ definition }: Pick<FormView, 'definition'>): DocumentType[] {
  const sources = new Set(
    formFields(definition).flatMap(({ prefill = [] }) => prefill.map(({ source }) => source)),
  );
  return DOCUMENT_TYPES.filter((type) =>
    sources.has(type === 'OTHER' ? 'DOCUMENT_EXTRACTION' : 'IDENTITY_DOCUMENT'),
  );
}

/** Lecture automatique d'une pièce déjà numérisée, puis ce qu'elle a donné. */
export function ReadDialog({
  file,
  form,
  shared,
  onClose,
}: {
  file: { label: string; attachmentId: string };
  form: FormView;
  shared: SharedForm;
  onClose: () => void;
}) {
  const types = readableTypes(form);
  const [documentType, setDocumentType] = useState(types[0]);
  const [result, setResult] = useState<Extraction | null>(null);
  const read = useAction(async (api) => {
    const body = { attachmentId: file.attachmentId, documentType };
    const answer = await api.send(
      'POST',
      '/v1/operator/session/form/extract',
      body,
      extractionSchema,
    );
    shared.store.receive(answer.form);
    setResult(answer);
  });
  return (
    <Dialog
      title={`Lire la pièce : ${file.label}`}
      onCancel={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Fermer
          </Button>
          {!result && (
            <Button icon="id_card" disabled={read.busy} onClick={() => read.run()}>
              {read.busy ? 'Lecture…' : 'Lire la pièce'}
            </Button>
          )}
        </>
      }
    >
      {result ? (
        <ReadingReport result={result} />
      ) : (
        <>
          <SelectField
            label="Type de pièce"
            value={documentType}
            onChange={(event) => setDocumentType(event.target.value as DocumentType)}
          >
            {types.map((type) => (
              <option key={type} value={type}>
                {DOCUMENT_NAMES[type]}
              </option>
            ))}
          </SelectField>
          <p>
            Les réponses lues sont ajoutées au formulaire, à confirmer. La lecture ne vérifie pas
            l’identité de la personne.
          </p>
        </>
      )}
      {read.error && <Notice status="error" title={read.error.message} />}
    </Dialog>
  );
}

function ReadingReport({ result: { form, results, simulated } }: { result: Extraction }) {
  const fields = new Map(formFields(form.definition).map((field) => [field.key, field]));
  const filled = results.filter(({ outcome }) => outcome === 'FILLED').length;
  const notes = results.flatMap(({ field: key, outcome, proposed }) => {
    const field = key && fields.get(key);
    if (!field) return [];
    if (outcome === 'INVALID')
      return [`${field.label.fr} : « ${String(proposed)} » ne convient pas, à remplir à la main`];
    if (outcome === 'KEPT' && proposed !== undefined)
      return [
        `${field.label.fr} : réponse gardée, la pièce indique « ${formatValue(field, proposed, FORM_LABELS)} »`,
      ];
    return [];
  });
  return (
    <>
      {simulated && (
        <Notice status="warning" title="Lecture de démonstration">
          Ces valeurs sont inventées : aucun moteur de lecture n’est encore installé.
        </Notice>
      )}
      <Notice
        status={filled > 0 ? 'success' : 'neutral'}
        title={
          filled > 0
            ? `${filled} réponse${filled > 1 ? 's' : ''} à confirmer dans le formulaire`
            : 'Aucune nouvelle réponse'
        }
      >
        {filled > 0
          ? 'Celui qui remplit le formulaire les confirme ou les corrige.'
          : results.length === 0 &&
            'Rien n’a été reconnu. Numérisez la pièce à plat, côté photo, ou remplissez à la main.'}
      </Notice>
      {notes.length > 0 && (
        <ul>
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </>
  );
}
