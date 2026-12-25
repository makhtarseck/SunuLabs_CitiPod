/**
 * Planche des composants de la charte, pour les valider sans dérouler une démarche. Vite la sert en
 * développement sur /galerie.html ; elle n'est pas dans l'image de production.
 */
import {
  Button,
  Card,
  Chip,
  ChoiceCard,
  Dialog,
  Notice,
  RoundButton,
  SelectField,
  Stepper,
  TextField,
} from '@citipod/ui';
import '@citipod/ui/styles.css';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './kiosk.css';

const grid = { display: 'grid', gap: '0.75rem', gridTemplateColumns: '1fr 1fr' };
const row = { display: 'flex', flexWrap: 'wrap', gap: '0.75rem' } as const;

function Gallery() {
  const [choice, setChoice] = useState('naissance');
  const [asking, setAsking] = useState(false);
  return (
    <main className="kiosk__main">
      <h1>Composants</h1>
      <Stepper
        label="Étapes"
        steps={['Service', 'Démarche', 'Connexion', 'Traitement']}
        current={1}
      />
      <div style={grid}>
        <ChoiceCard
          icon="workspace_premium"
          tone="green"
          title="Extrait de naissance"
          description="Obtenir un extrait de naissance"
          selected={choice === 'naissance'}
          onClick={() => setChoice('naissance')}
        />
        <ChoiceCard
          icon="balance"
          tone="amber"
          title="Casier judiciaire"
          description="Demander un bulletin n° 3"
          selected={choice === 'casier'}
          onClick={() => setChoice('casier')}
        />
      </div>
      <div style={row}>
        <Button size="large" icon="support_agent" iconEnd="chevron_right">
          Continuer avec un opérateur
        </Button>
        <Button variant="secondary" icon="chevron_left">
          Retour
        </Button>
        <Button variant="danger" onClick={() => setAsking(true)}>
          Ouvrir une fenêtre
        </Button>
        <Button disabled>Indisponible</Button>
      </div>
      <div style={row}>
        <RoundButton icon="mic" label="Micro" />
        <RoundButton icon="videocam_off" label="Caméra" variant="secondary" />
        <RoundButton icon="call_end" label="Fin" variant="danger" />
      </div>
      <Card title="Formulaire" aside={<Chip status="success">En direct</Chip>}>
        <div style={grid}>
          <TextField label="Nom" required defaultValue="Exemple" source="Lu sur la pièce" />
          <TextField label="Prénom(s)" required error="Ce champ est obligatoire" />
          <TextField label="Date de naissance" type="date" help="Telle qu’écrite sur la pièce" />
          <SelectField label="Centre d’état civil">
            <option>Centre de démonstration</option>
          </SelectField>
        </div>
      </Card>
      <Notice title="Préparez votre pièce d’identité">L’opérateur vous aidera.</Notice>
      <Notice status="success" title="Demande transmise" />
      <Notice status="warning" title="L’imprimante ne répond pas" />
      <Notice status="error" title="Connexion perdue">
        Nouvel essai en cours…
      </Notice>
      {asking && (
        <Dialog
          title="Accepter la photo ?"
          onCancel={() => setAsking(false)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setAsking(false)}>
                Refuser
              </Button>
              <Button onClick={() => setAsking(false)}>Accepter</Button>
            </>
          }
        >
          <p>L’opérateur souhaite prendre votre photo pour ce dossier.</p>
        </Dialog>
      )}
    </main>
  );
}

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <Gallery />
    </StrictMode>,
  );
