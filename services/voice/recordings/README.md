# Questions enregistrées

La borne lit les questions avec la voix d'une vraie personne. Sans enregistrement, elle affiche la question
et ouvre le micro : rien ne bloque.

1. Enregistrez une question par fichier, avec un téléphone, dans une pièce calme.
2. Rangez le fichier dans `fr`, `wo` ou `en`.
3. Nommez-le d'après le texte de la question : sans accent ni majuscule, un tiret à la place de tout le
   reste. Formats : wav, mp3, m4a, ogg, opus, webm.

| Question à l'écran (`voicePrompt`, ou le libellé du champ) | Fichier                               |
| ---------------------------------------------------------- | ------------------------------------- |
| Quel est votre nom de famille ?                            | `fr/quel-est-votre-nom-de-famille.m4a` |
| Prénoms                                                    | `fr/prenoms.m4a`                      |
| Date de naissance                                          | `fr/date-de-naissance.m4a`            |

Le nom suit le texte : une question modifiée n'est plus lue tant qu'elle n'est pas réenregistrée. Une
question sans traduction en wolof est lue en français.

La personne qui prête sa voix doit être d'accord : le fichier est livré avec l'application. En
développement, il est pris en compte tout de suite ; en production, à la construction de l'image.
