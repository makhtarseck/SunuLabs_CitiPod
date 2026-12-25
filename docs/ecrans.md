# Écrans

Référence visuelle : les maquettes de [maquettes/](maquettes/) et leur [charte](maquettes/charte.md).
Leur code HTML sert de modèle pour les couleurs et les espacements ; il n'est pas repris tel quel.

## Lots

| Lot                            | Contenu                                                             |
| ------------------------------ | ------------------------------------------------------------------- |
| E1 Base commune                | Composants, client d'API, temps réel, langues, accessibilité        |
| E2 Accueil et visio            | Choix du service, attente, appel ; disponibilité et file            |
| E3 Formulaire partagé          | Saisie à deux, pièces, accord du citoyen, dépôt, récépissé          |
| E4 Périphériques et extraction | Numérisation, photo avec accord, impression, préremplissage, remise |
| E5 Back-office                 | Dossiers, services, formulaires, centres, bornes, comptes           |
| E6 Supervision                 | État des bornes et des services, activité, statistiques             |

## Maquettes reçues

| Maquette               | Application | Lot        |
| ---------------------- | ----------- | ---------- |
| `borne/01-accueil`     | Borne       | E2         |
| `borne/02-demarche`    | Borne       | E2         |
| `borne/03-attente`     | Borne       | E2         |
| `borne/04-traitement`  | Borne       | E3, E4     |
| `borne/05-recepisse`   | Borne       | E3, E4     |
| `operateur/01-session` | Opérateur   | E2, E3, E4 |
| `admin/01-supervision` | Back-office | E6         |
| `admin/02-formulaires` | Back-office | E5         |
| `admin/03-services`    | Back-office | E5         |

Les maquettes `admin/` ne sont pas dans Git : elles affichent un nom de personne, à remplacer.

Maquettes attendues :

- **Borne** : accord avant une photo, confirmation des données, coupure et reprise, borne hors
  service, suivi de dossier, remise d'un document.
- **Opérateur** : attente et disponibilité, appel entrant, transfert, invitation d'un collègue.
- **Back-office** : dossiers, centres et bornes, comptes du personnel, files.

## Écarts à corriger côté backend, après les écrans

| Écart                            | Aujourd'hui                                             | À faire                                                          |
| -------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------- |
| Clôture par le citoyen           | Après le dépôt, seul l'opérateur peut fermer la session | L'autoriser à la borne, pour ne pas laisser de données affichées |
| Impression par le citoyen        | Lancée par l'opérateur                                  | L'autoriser à la borne, pour le récépissé seulement              |
| « Besoin d'aide »                | L'assistance générale est prévue dans les sessions      | Vérifier qu'une demande sans service arrive bien à un opérateur  |
| Recherche vocale à l'accueil     | La voix ne fonctionne que dans un formulaire ouvert     | Une recherche dans le catalogue à partir de la voix              |
| Journaux dans la supervision     | Les actions sont tracées, sans route pour les lire      | Une route de consultation, selon le rôle                         |
| Détail des bornes en supervision | Ni latence réseau, ni état précis de la session         | Les ajouter, sans donnée du citoyen                              |

En attendant, ces boutons ne sont pas affichés : un écran ne propose que ce qui fonctionne.

## À retirer ou reporter

| Élément des maquettes                   | Raison                                                          |
| --------------------------------------- | --------------------------------------------------------------- |
| Empreinte digitale                      | Hors du premier périmètre                                       |
| Envoi par SMS                           | Aucun service d'envoi                                           |
| Signature électronique                  | Pas de champ de ce type                                         |
| « Synchronisé avec Odoo »               | Odoo est écarté                                                 |
| « Actions de l'opérateur » sur la borne | Dans la console ; la borne montre seulement ce qui est en cours |

## Adaptations de la charte

- **Dates** : le champ du navigateur suit la langue de la machine, pas celle choisie à la borne. Le
  formulaire partagé (E3) aura son propre champ jour, mois, année.
- **Tailles de texte** : agrandies sur la borne, où 12 à 14 px se lisent mal debout.
- **Polices et icônes** : servies par CitiPod et non par Google. La borne n'en dépend pas, et la
  politique de sécurité des pages interdit les ressources extérieures.
