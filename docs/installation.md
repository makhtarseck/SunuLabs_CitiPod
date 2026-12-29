# Installer CitiPod pour une démo

Ce guide permet de lancer CitiPod sur un PC qui ne l'a jamais eu. `make setup` crée le fichier `.env` et ses
mots de passe : seuls une vraie imprimante ou un vrai scanner demandent un réglage (étape 4).

Il faut environ 5 Go de mémoire libre, 20 Go de disque et Internet. La première construction télécharge
1,5 Go de modèles de voix : comptez plusieurs minutes de plus. Node et Python ne sont pas nécessaires.
Faites l'installation au plus tard la veille de la démo : la première construction est longue.

## 1. Préparer le PC

À faire une seule fois.

### Ubuntu

```sh
sudo apt update && sudo apt install -y git make curl
curl -fsSL https://get.docker.com | sudo sh    # script officiel de Docker, Compose inclus
sudo usermod -aG docker $USER                  # utiliser Docker sans sudo
```

**Redémarrez le PC**, puis vérifiez :

```sh
docker run --rm hello-world
docker compose version     # 2.24 ou plus récent
```

Si ces deux commandes passent déjà, Docker est installé : gardez-le. Docker Desktop n'est pas nécessaire.

### Windows

1. Dans PowerShell en administrateur, lancez `wsl --install`, puis redémarrez.
2. Installez Docker Desktop. Dans Settings > Resources > WSL integration, activez Ubuntu.
3. Ouvrez **Ubuntu** et lancez-y `sudo apt update && sudo apt install -y git make`.

Toutes les commandes suivantes se lancent dans Ubuntu. Clonez le projet dans le dossier personnel d'Ubuntu,
pas dans `C:\`.

## 2. Installer et démarrer

```sh
cd ~
git clone https://github.com/makhtarseck/SunuLabs_CitiPod.git
cd SunuLabs_CitiPod
make setup      # crée .env et construit les images : long la première fois
make dev        # démarre tout
make verify     # doit afficher OK partout
make accounts   # affiche le mot de passe commun aux comptes
```

Le mot de passe est généré sur chaque PC : celui d'un collègue ne fonctionne pas.

## 3. Ouvrir la démo

Dans Chrome, Edge ou Firefox, sur ce même PC :

| Écran       | Adresse                       | Compte         | Fenêtre |
| ----------- | ----------------------------- | -------------- | ------- |
| Borne       | http://citoyen.localhost:8080 | aucun          | normale |
| Console     | http://console.localhost:8080 | `operator`     | normale |
| Back-office | http://admin.localhost:8080   | `agency_admin` | privée  |

- Autorisez la caméra et le micro, et mettez un casque pour éviter le sifflement.
- Un téléphone ou un autre PC ne peut pas s'y connecter.
- Pour le déroulé, suivez la partie 1 du [Cahier de test](recette.md) : une démarche complète.

## 4. Brancher une vraie imprimante et un vrai scanner

Cette étape est facultative : sans elle, les appareils sont simulés et rien ne sort sur papier.

L'imprimante doit accepter IPP (ou AirPrint), et le scanner eSCL (ou AirScan, Mopria). C'est le cas de la
plupart des multifonctions réseau récents. Aucun pilote du fabricant n'est à installer. Un appareil branché
seulement en USB n'est pas pris en charge.

### Trouver l'appareil

1. Connectez le PC **au même réseau** que l'appareil. Évitez un Wi-Fi « invités », qui isole souvent les
   machines entre elles, et coupez le VPN.
2. Relevez l'adresse IP sur l'écran de l'appareil, menu Réseau. Sinon, imprimez sa page de configuration.
3. Lancez le diagnostic avec cette adresse. Si l'imprimante et le scanner sont deux appareils, lancez-le pour
   chacun.

```sh
make devices ip=192.168.1.50                    # cherche, sans rien imprimer
make devices ip=192.168.1.50 do="print scan"    # imprime une page de test et numérise la vitre
```

### Régler CitiPod

Le diagnostic affiche les lignes à écrire. Ouvrez `.env` (par exemple avec `nano .env`) et complétez celles qui
existent déjà, vides :

```sh
PRINTER_URL=ipp://192.168.1.50/ipp/print
SCANNER_URL=http://192.168.1.50/eSCL
```

Si ces lignes manquent, l'installation est ancienne : mettez le code à jour avec `git pull`, puis relancez
`make setup`.

Appliquez le réglage et vérifiez :

```sh
make dev
curl localhost:8765/v1/peripherals    # « Imprimante réseau » et « Scanner réseau » : READY
```

Pour revenir à la simulation, videz ces deux lignes et relancez `make dev`.

### Essayer

1. Faites un appel pour un extrait de naissance et ouvrez le formulaire.
2. Posez un document **fictif** sur la vitre. Console : « Numériser ». La pièce passe à « Reçue ».
3. Terminez la démarche, puis « Imprimer le récépissé ». La feuille sort et la console affiche « Imprimé ».

### Lire une pièce d'identité

1. Posez la pièce à plat sur la vitre, **côté photo**.
2. Console : « Numériser », puis « Lire » et « Lire la pièce ». Comptez 5 à 15 secondes.
3. Le formulaire se remplit, « à confirmer ». Comparez chaque réponse avec la pièce, surtout les accents, puis
   confirmez ou corrigez.

Sans scanner, la console propose aussi « Demander une photo » : à la borne, le citoyen place la pièce dans le
cadre, vérifie la photo et l'envoie. Elle se lit ensuite de la même façon. La webcam du PC suffit, avec une
bonne lumière et sans reflet. Si la borne et la console sont sur le même PC et que la photo est floue, coupez
la caméra de la console : les deux se partagent la webcam.

Si rien n'est reconnu, vérifiez que la pièce est entière et sans reflet, puis numérisez-la de nouveau. Une
numérisation à 300 ppp convient ; à 100 ppp, des réponses manquent.

N'utilisez une vraie pièce qu'avec l'accord de son titulaire, et effacez les données après l'essai avec
`make reset`, qui supprime **toute** la base de ce PC. N'envoyez jamais la numérisation par messagerie.

Le portrait (« Prendre la photo ») reste simulé. La voix est réelle : pour que la borne lise les questions à
voix haute, [enregistrez-les](../services/voice/recordings/README.md).

### À savoir

- **L'adresse peut changer** au redémarrage de l'appareil. En cas de panne soudaine, vérifiez-la d'abord.
- **Une impression qui n'aboutit pas est annulée**, pour que la feuille ne sorte pas plus tard, devant une
  autre personne.
- **Sur le réseau**, un document envoyé en `ipp://` ou `http://` n'est pas chiffré. En production, préférez
  `ipps://` et `https://`, sur un réseau réservé aux bornes.

## Le jour de la démo

```sh
cd ~/SunuLabs_CitiPod
make dev     # démarrer
make down    # arrêter, en gardant les données
```

## En cas de problème

### CitiPod

- **« permission denied » sur `docker.sock`** : redémarrez le PC après `usermod`. N'utilisez pas
  `sudo make` : le fichier `.env` appartiendrait à root.
- **Un service ne démarre pas** : `make ps`, puis `make logs s=api`, avec le nom du service en cause.
- **Port déjà utilisé** : fermez le programme qui l'occupe.
- **`ocr` ne démarre pas après une mise à jour** (`No module named…`) : `make setup`, puis `make dev`.
- **Mémoire insuffisante sous Windows** : créez `C:\Users\<nom>\.wslconfig` avec les lignes ci-dessous,
  lancez `wsl --shutdown`, puis rouvrez Docker Desktop.

```ini
[wsl2]
memory=6GB
```

D'autres cas sont décrits dans le [README](../README.md#dépannage).

### Imprimante et scanner

| Ce qui se passe                         | À faire                                                                      |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| Aucune réponse                          | Vérifier l'adresse, le réseau et le VPN : `ping 192.168.1.50`                |
| L'imprimante répond au `ping`, pas plus | Activer « IPP » ou « AirPrint » dans la page web de l'appareil               |
| Le scanner n'est pas trouvé             | Activer « eSCL », « AirScan » ou « Numérisation web » dans cette même page   |
| `PRINTER_REFUSED`                       | L'appareil exige peut-être un code ou un compte : le désactiver pour l'essai |
| `UNSUPPORTED_FORMAT`                    | Aucun format commun avec cette imprimante                                    |
| « Sans réponse » à la console           | `make logs s=device-agent`                                                   |

**Solution de secours** : au back-office, ouvrez le dossier, puis son récépissé, et imprimez-le depuis Windows
ou Ubuntu.
