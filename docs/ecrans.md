# Écrans

Référence visuelle : les maquettes de [maquettes/](maquettes/) et leur [charte](maquettes/charte.md).
Leur code HTML sert de modèle pour les couleurs et les espacements ; il n'est pas repris tel quel.

## Lots

Dans l'ordre de réalisation. Le back-office passe avant E4 : sans lui, un dossier déposé n'est traité
par personne et un formulaire ne se crée que par l'API.

| Lot                            | Contenu                                                                      |
| ------------------------------ | ---------------------------------------------------------------------------- |
| E1 Base commune                | Composants, client d'API, temps réel, langues, accessibilité                 |
| E2 Accueil et visio            | Choix du service, attente, appel ; disponibilité et file                     |
| E3 Formulaire partagé          | Saisie à deux, numérisation, accord du citoyen, dépôt, récépissé, sauvegarde |
| E5 Back-office                 | Dossiers d'abord, puis services, formulaires, centres, bornes, comptes       |
| E4 Périphériques et extraction | Photo avec accord, impression, préremplissage, remise du document            |
| E6 Supervision                 | État des bornes et des services, activité, statistiques                      |

Les écarts côté backend viennent après.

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
- **Opérateur** : attente et disponibilité, appel entrant, transfert, invitation d'un collègue. Ces
  écrans existent, construits avec la charte ; ils seront ajustés si les maquettes diffèrent.
- **Back-office**, pour le prochain lot : liste et détail d'un dossier, centres et bornes, comptes du
  personnel, files.

## Écarts à corriger côté backend, après les écrans

| Écart                            | Aujourd'hui                                                                        | À faire                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Clôture par le citoyen           | Après le dépôt, seul l'opérateur peut fermer la session                            | L'autoriser à la borne, pour ne pas laisser de données affichées |
| Impression par le citoyen        | Lancée par l'opérateur                                                             | L'autoriser à la borne, pour le récépissé seulement              |
| Aide générale en attente         | Attribuée à un opérateur mutualisé, mais absente de la file affichée               | La montrer aux opérateurs mutualisés                             |
| Transfert entre administrations  | L'API l'accepte, mais un opérateur ne voit que les services de ses administrations | Décider qui peut transférer, et vers quels services              |
| Délai de langue                  | La borne annonce un délai sans dire qu'aucun opérateur libre ne parle la langue    | Le signaler au citoyen                                           |
| Fin de saisie par le citoyen     | Il le dit à l'opérateur, de vive voix                                              | Un bouton « j'ai terminé » qui prévient l'opérateur              |
| Recherche vocale à l'accueil     | La voix ne fonctionne que dans un formulaire ouvert                                | Une recherche dans le catalogue à partir de la voix              |
| Journaux dans la supervision     | Les actions sont tracées, sans route pour les lire                                 | Une route de consultation, selon le rôle                         |
| Détail des bornes en supervision | Ni latence réseau, ni état précis de la session                                    | Les ajouter, sans donnée du citoyen                              |

En attendant, ces boutons ne sont pas affichés : un écran ne propose que ce qui fonctionne.

## Comportement des écrans d'accueil et de visio

- **Rien n'est enregistré** tant que le citoyen ne demande pas un opérateur.
- **Borne laissée sans geste** pendant 90 secondes au choix du service : retour à l'accueil, en français.
- **Fin de session** : un message de 8 secondes, puis la borne est libre et de nouveau en français.
- **Attente** : la place et le délai sont relus toutes les 10 secondes.
- **Refus d'une demande** : l'opérateur passe en pause et la demande retourne en tête de file. C'est la
  règle de l'API, le bouton le dit.
- **Coupure** : la visio reste ouverte pour que l'opérateur reconnaisse la personne avant de reprendre.
- **Deux fenêtres** : l'appel reste dans la dernière ouverte ; l'autre propose de le reprendre.
- **Panne brève** : un écran relit les données toutes les 5 secondes jusqu'au retour du service.
- **Superviseur** : il arrive sur les files et n'a pas de poste d'opérateur.

## Comportement du formulaire partagé

- **Un seul écrit à la fois.** L'autre voit un récapitulatif à jour, pas des champs grisés. L'opérateur
  prend ou rend la main ; au départ, elle est au citoyen.
- **Enregistrement continu**, une demi-seconde après la frappe. Pendant une coupure, la saisie reste à
  l'écran et part au retour du réseau.
- **Champ changé entre-temps** : la valeur déjà enregistrée est gardée, et l'écran demande de vérifier.
- **Étape suivante** refusée tant qu'une réponse affichée est fausse ou n'est pas enregistrée.
- **Certification et accord** : seul le citoyen peut les donner, à la borne. L'accord porte sur la
  version affichée ; toute correction l'annule.
- **Pièces** : numérisées à la demande de l'opérateur. La borne ne propose pas de choisir un fichier, ce
  qui ouvrirait le disque de la machine.
- **Consultation d'une pièce** : dans la page, sans bouton pour l'enregistrer ou l'imprimer.
- **Coupure** : le dossier disparaît de la borne jusqu'à ce que l'opérateur confirme la reprise.
- **Sauvegarde** : le numéro du dossier permet de le reprendre pendant 30 jours, dans une autre session.
- **Collègue invité** : il voit le formulaire et les pièces, sans rien pouvoir changer.

Limites avant E4 : un formulaire qui exige une photo ne peut pas être terminé, et le récépissé se lit à
l'écran sans s'imprimer.

## À retirer ou reporter

| Élément des maquettes                   | Raison                                                          |
| --------------------------------------- | --------------------------------------------------------------- |
| Empreinte digitale                      | Hors du premier périmètre                                       |
| Envoi par SMS                           | Aucun service d'envoi                                           |
| Signature électronique                  | Pas de champ de ce type                                         |
| « Synchronisé avec Odoo »               | Odoo est écarté                                                 |
| « Actions de l'opérateur » sur la borne | Dans la console ; la borne montre seulement ce qui est en cours |

## Adaptations de la charte

- **Dates** : jour, mois et année séparés. Le champ du navigateur suit la langue de la machine, pas celle
  choisie à la borne.
- **Tailles de texte** : agrandies sur la borne, où 12 à 14 px se lisent mal debout.
- **Polices et icônes** : servies par CitiPod et non par Google. La borne n'en dépend pas, et la
  politique de sécurité des pages interdit les ressources extérieures.
