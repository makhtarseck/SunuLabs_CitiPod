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

| Maquette                     | Application | Lot        |
| ---------------------------- | ----------- | ---------- |
| `borne/01-accueil`           | Borne       | E2         |
| `borne/02-demarche`          | Borne       | E2         |
| `borne/03-attente`           | Borne       | E2         |
| `borne/04-traitement`        | Borne       | E3, E4     |
| `borne/05-recepisse`         | Borne       | E3, E4     |
| `borne/06-accord-photo`      | Borne       | E4         |
| `borne/07-confirmation`      | Borne       | E3, E4     |
| `borne/08-coupure`           | Borne       | E4         |
| `borne/09-hors-service`      | Borne       | E6         |
| `borne/10-remise`            | Borne       | E4         |
| `borne/11-suivi`             | Borne       | à décider  |
| `operateur/01-session`       | Opérateur   | E2, E3, E4 |
| `operateur/02-attente`       | Opérateur   | E2         |
| `operateur/03-appel-entrant` | Opérateur   | E2         |
| `operateur/04-transfert`     | Opérateur   | E2         |
| `operateur/05-invitation`    | Opérateur   | E2         |
| `admin/01-supervision`       | Back-office | E6         |
| `admin/02-formulaires`       | Back-office | E5         |
| `admin/03-services`          | Back-office | E5         |
| `admin/04-dossiers`          | Back-office | E5         |
| `admin/05-centres-bornes`    | Back-office | E5         |
| `admin/06-comptes`           | Back-office | E5         |
| `admin/07-files`             | Back-office | E5         |

Les maquettes `admin/` ne sont pas dans Git : elles affichent un nom de personne, à remplacer.

Sans maquette, construits avec la charte : décisions sur un dossier, création d'un compte et d'une
borne, liste des formulaires, administrations.

## Écarts à corriger côté backend, après les écrans

| Écart                            | Aujourd'hui                                                                        | À faire                                                           |
| -------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Impression par le citoyen        | Lancée par l'opérateur                                                             | L'autoriser à la borne, pour le récépissé seulement               |
| Aide générale en attente         | Attribuée à un opérateur mutualisé, mais absente de la file affichée               | La montrer aux opérateurs mutualisés                              |
| Transfert entre administrations  | L'API l'accepte, mais un opérateur ne voit que les services de ses administrations | Décider qui peut transférer, et vers quels services               |
| Délai de langue                  | La borne annonce un délai sans dire qu'aucun opérateur libre ne parle la langue    | Le signaler au citoyen                                            |
| Fin de saisie par le citoyen     | Il le dit à l'opérateur, de vive voix                                              | Un bouton « j'ai terminé » qui prévient l'opérateur               |
| Recherche vocale à l'accueil     | La voix ne fonctionne que dans un formulaire ouvert                                | Une recherche dans le catalogue à partir de la voix               |
| Journaux dans la supervision     | Les actions sont tracées, sans route pour les lire                                 | Une route de consultation, selon le rôle                          |
| Suivi par le citoyen seul        | L'opérateur consulte le dossier pour lui                                           | Décider comment vérifier l'identité : le numéro ne suffit pas     |
| Actions sur un dossier           | Ni réaffectation, ni message au citoyen, ni export                                 | Décider lesquelles sont utiles à une administration               |
| Compteurs de dossiers            | La liste ne donne pas de total par statut                                          | Une route de comptage, sans donnée du citoyen                     |
| Files d'attente                  | Une file par service, sans règle de débordement                                    | Décider si plusieurs files et des priorités sont nécessaires      |
| Rôle dans la liste des comptes   | Connu seulement à l'ouverture du compte, car il est dans Keycloak                  | Le garder aussi en base, pour l'afficher et filtrer               |
| Nom d'un formulaire              | Ne change plus après la création                                                   | Permettre de le corriger                                          |
| Deux éditeurs d'un formulaire    | Vérifié par l'écran juste avant l'enregistrement                                   | Le contrôler dans l'API, sans intervalle possible                 |
| Adresse et horaires d'un centre  | Seulement le nom et la ville                                                       | Décider s'ils sont utiles au citoyen                              |
| Redémarrage d'une borne          | Aucune commande de ce type                                                         | À étudier avec les vraies bornes                                  |
| Détail des bornes en supervision | Ni latence réseau, ni état précis de la session                                    | Les ajouter, sans donnée du citoyen                               |
| Écran « hors service »           | Il renvoie à l'accueil du centre                                                   | Décider d'un numéro d'assistance et d'une liste de bornes proches |
| Évolution des chiffres           | Une seule période à la fois                                                        | Comparer à la période précédente, si c'est utile                  |

En attendant, ces boutons ne sont pas affichés : un écran ne propose que ce qui fonctionne.

## Comportement des écrans d'accueil et de visio

- **Rien n'est enregistré** tant que le citoyen ne demande pas un opérateur.
- **Borne laissée sans geste** pendant 90 secondes au choix du service : retour à l'accueil, en français.
- **Clôture par le citoyen** : possible à la borne dès que le dossier est transmis ou le document remis, même
  si l'opérateur a disparu. Pendant une impression, le bouton attend les feuilles. Avant la transmission, « Fin »
  annule la demande. La console dit à l'opérateur que la session est terminée.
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

## Comportement des périphériques et du préremplissage

- **Photo** : la demande remplace le formulaire à la borne. Seul le citoyen y répond, dans les deux
  minutes. Il peut refuser, revoir sa photo et demander à la reprendre. Sa saisie en cours est gardée.
- **Photo d'une pièce** : l'opérateur peut la demander au lieu de numériser. Le citoyen ouvre la caméra, place
  la pièce dans un cadre, et la photo est prise 3 secondes après le bouton. Il la vérifie, puis l'envoie, la
  recommence ou refuse. L'image du citoyen est coupée dans l'appel pendant la visée ; le son continue.
- **Lecture d'une pièce** : lancée par l'opérateur sur une pièce déjà numérisée ou photographiée, si le formulaire en attend
  des informations. Elle ne vérifie pas l'identité de la personne.
- **Voix** : coupée au départ, activée par l'opérateur. Le citoyen répond à une question, ou donne
  plusieurs informations d'un coup. Le micro se ferme après 30 secondes, ou si l'écran change.
- **Réponse lue ou entendue** : elle s'affiche dans son champ, à confirmer ou à corriger par celui qui
  remplit. Les réponses fiables se confirment ensemble, les incertaines une par une. La vérification du
  dossier est refusée tant qu'il en reste.
- **Réponse déjà saisie** : jamais remplacée par la lecture d'une pièce. L'opérateur voit la différence.
- **Question lue** : avec la voix d'une personne, si elle a été enregistrée. Sinon le micro s'ouvre tout de
  suite et la question se lit à l'écran.
- **Service de lecture ou de voix en panne** : l'écran invite à écrire, la démarche continue.
- **Impression** : lancée par l'opérateur, de un à trois exemplaires, pendant la remise. Le citoyen voit
  quand prendre ses feuilles.
- **Dossier existant** : un seul champ pour savoir où il en est, le reprendre, ou remettre son document.
- **Remise** : possible seulement après que l'opérateur a attesté avoir comparé la personne avec sa pièce
  d'identité. Le document se lit alors à la borne et s'imprime.

## Comportement du traitement des dossiers

- **Accès** : l'administrateur de l'agence et le superviseur, chacun pour ses dossiers. Le super
  administrateur gère la plateforme et ne voit pas les données des citoyens.
- **Liste sans nom de citoyen.** Le nom n'apparaît qu'à l'ouverture d'un dossier, qui est tracée. La
  recherche se fait donc par numéro.
- **À traiter** : du plus ancien au plus récent. Les autres listes commencent par le plus récent.
- **Refus** : un motif est obligatoire, car il est transmis au citoyen.
- **Administration connectée** : tant que son système suit le dossier, aucune décision n'est proposée
  ici. Un envoi en échec peut être relancé, ou le dossier traité à la main.
- **Document délivré** : un PDF par dossier ; le suivant le remplace.
- **Actualisation** : la liste est relue toutes les 30 secondes.

## Comportement des réglages du back-office

| Page              | Qui y accède                                               | Peut modifier                                                  |
| ----------------- | ---------------------------------------------------------- | -------------------------------------------------------------- |
| Centres et bornes | Super administrateur, administrateur d'agence, technicien  | Super administrateur ; technicien : maintenance, périphériques |
| Comptes           | Super administrateur, administrateur d'agence              | L'agence : ses opérateurs et ses superviseurs                  |
| Services          | Super administrateur, administrateur d'agence              | Chacun dans son périmètre                                      |
| Formulaires       | Super administrateur, administrateur d'agence              | Chacun dans son périmètre                                      |
| Files d'attente   | Super administrateur, administrateur d'agence, superviseur | Chacun dans son périmètre                                      |
| Administrations   | Super administrateur                                       | Super administrateur                                           |

- **Secrets** : le mot de passe provisoire d'un compte et le secret d'une borne s'affichent une seule
  fois. La touche Échap ne ferme pas cette fenêtre.
- **Codes** : proposés à partir du nom, ils ne changent plus après la création, car des dossiers et des
  systèmes connectés y font référence.
- **Service** : créé masqué. Il prévient s'il est proposé sans formulaire en service.
- **Habilitation sans effet** : signalée quand le service est réservé au personnel de son administration.
- **Formulaire** : le brouillon ne change rien sur les bornes ; la publication vaut pour les prochaines
  demandes. Une ancienne version peut être reprise. L'éditeur dit ce qui est à corriger et refuse
  d'écraser l'enregistrement d'un collègue.
- **Saisie non enregistrée** : l'écran demande confirmation avant de la quitter.
- **Désactivation, suspension, secret renouvelé, file fermée** : toujours après confirmation.

## À retirer ou reporter

| Élément des maquettes                   | Raison                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| Empreinte digitale                      | Hors du premier périmètre                                                              |
| Envoi par SMS                           | Aucun service d'envoi                                                                  |
| Satisfaction du citoyen                 | Aucun avis n'est recueilli                                                             |
| « Prendre l'appel » dans la file        | L'affectation est automatique                                                          |
| Identité avant de décrocher             | Elle n'est pas encore connue, et la visio attend l'accord                              |
| Signature électronique                  | Pas de champ de ce type                                                                |
| Compteurs « dossiers aujourd'hui »      | Aucune route de comptage, voir plus haut                                               |
| « Synchronisé avec Odoo »               | Odoo est écarté                                                                        |
| Aperçu de la caméra avant la photo      | La caméra de la borne n'envoie pas d'image en direct ; le citoyen se voit dans l'appel |
| Informations de l'acte à la remise      | Elles sont dans le PDF, que l'écran ne sait pas lire                                   |
| « Actions de l'opérateur » sur la borne | Dans la console ; la borne montre seulement ce qui est en cours                        |

## Adaptations de la charte

- **Dates** : jour, mois et année séparés. Le champ du navigateur suit la langue de la machine, pas celle
  choisie à la borne.
- **Tailles de texte** : agrandies sur la borne, où 12 à 14 px se lisent mal debout.
- **Polices et icônes** : servies par CitiPod et non par Google. La borne n'en dépend pas, et la
  politique de sécurité des pages interdit les ressources extérieures.

## Comportement de la supervision et de la maintenance

- **Chacun voit sa part.** Le technicien : les bornes et les services de la plateforme. L'administrateur
  d'agence et le superviseur : l'activité et les statistiques de leur périmètre. Le super administrateur :
  tout, en nombres seulement, sans accès aux dossiers.
- **Rafraîchissement** : toutes les 15 secondes, et chaque minute pour les statistiques.
- **À vérifier** : la page dit quoi réparer, par exemple « Scanner : en panne ». Une borne en maintenance
  ne signale rien.
- **Statistiques** : un an au plus. Au-delà de 62 jours, le graphique passe d'une colonne par jour à une
  colonne par semaine. Les mêmes chiffres se lisent dans un tableau.
- **Mise en maintenance** : la borne est prévenue aussitôt et affiche « Borne en maintenance ». Une session
  en cours va à son terme ; aucune nouvelle ne s'ouvre.
- **Fin de maintenance** : la borne revient seule à l'accueil. Dans le back-office, elle repasse en ligne en
  une dizaine de secondes.
