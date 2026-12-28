# Brancher une vraie imprimante et un vrai scanner

Par défaut, les appareils de la borne sont simulés. Ce guide branche ceux du réseau local, sans installer le
pilote du fabricant. L'imprimante doit accepter IPP, et le scanner eSCL (aussi appelé AirScan ou Mopria) :
c'est le cas de la plupart des multifonctions réseau récents.

## 1. Avant de partir

```sh
make setup      # ajoute les nouveaux réglages et reconstruit les images
make dev
make verify
```

Faites-le avec une bonne connexion à Internet. Sur place, seul le réseau local est nécessaire.

## 2. Trouver l'appareil

1. Connectez le PC **au même réseau** que l'appareil. Évitez un Wi-Fi « invités », qui isole souvent les
   machines entre elles, et coupez le VPN.
2. Relevez l'adresse IP sur l'écran de l'appareil, menu Réseau. Sinon, imprimez sa page de configuration.
3. Lancez le diagnostic avec cette adresse :

```sh
make devices ip=192.168.1.50                    # cherche, sans rien imprimer
make devices ip=192.168.1.50 do="print scan"    # imprime une page de test et numérise la vitre
```

Si l'imprimante et le scanner sont deux appareils, lancez-le pour chacun.

## 3. Régler CitiPod

Le diagnostic affiche les lignes à écrire. Dans `.env`, complétez celles qui existent déjà :

```sh
PRINTER_URL=ipp://192.168.1.50/ipp/print
SCANNER_URL=http://192.168.1.50/eSCL
```

Puis :

```sh
make dev
curl localhost:8765/v1/peripherals    # « Imprimante réseau » et « Scanner réseau » : READY
```

Pour revenir à la simulation, videz ces lignes et relancez `make dev`.

## 4. Essayer

1. Faites un appel pour un extrait de naissance et ouvrez le formulaire.
2. Posez un document **fictif** sur la vitre. Console : « Numériser ». La pièce passe à « Reçue ».
3. Terminez la démarche, puis « Imprimer le récépissé ». La feuille sort et la console affiche « Imprimé ».
4. Retirez le papier et recommencez : la console dit que l'imprimante n'a plus de papier, si celle-ci le
   signale.

La photo, la lecture des pièces et la voix restent simulées : « Lire » ne lit pas la vraie pièce.

## En cas de problème

| Ce qui se passe                         | À faire                                                                      |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| Aucune réponse                          | Vérifier l'adresse, le réseau et le VPN : `ping 192.168.1.50`                |
| L'imprimante répond au `ping`, pas plus | Activer « IPP » ou « AirPrint » dans la page web de l'appareil               |
| Le scanner n'est pas trouvé             | Activer « eSCL », « AirScan » ou « Numérisation web » dans cette même page   |
| `PRINTER_REFUSED`                       | L'appareil exige peut-être un code ou un compte : le désactiver pour l'essai |
| `UNSUPPORTED_FORMAT`                    | Aucun format commun avec cette imprimante                                    |
| « Sans réponse » à la console           | `make logs s=device-agent`                                                   |

**Solution de secours** : au back-office, ouvrez le dossier, puis son récépissé, et imprimez-le depuis
Windows ou Ubuntu.

## À savoir

- **Tout s'ouvre sur ce PC.** La borne et la console ne sont pas accessibles depuis une autre machine.
- **L'adresse peut changer** au redémarrage de l'appareil. En cas de panne soudaine, vérifiez-la d'abord.
- **Une impression qui n'aboutit pas est annulée**, pour que la feuille ne sorte pas plus tard, devant une
  autre personne.
- **Sur le réseau**, un document envoyé en `ipp://` ou `http://` n'est pas chiffré. En production, préférez
  `ipps://` et `https://`, sur un réseau réservé aux bornes.
