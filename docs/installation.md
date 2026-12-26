# Installer CitiPod pour une démo

Ce guide permet de lancer CitiPod sur un PC qui ne l'a jamais eu. Il n'y a aucune configuration à modifier :
`make setup` crée le fichier `.env` et ses mots de passe.

Il faut environ 4 Go de mémoire libre, 15 Go de disque et Internet. Node et Python ne sont pas nécessaires.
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

## Le jour de la démo

```sh
cd ~/SunuLabs_CitiPod
make dev     # démarrer
make down    # arrêter, en gardant les données
```

## En cas de problème

- **« permission denied » sur `docker.sock`** : redémarrez le PC après `usermod`. N'utilisez pas
  `sudo make` : le fichier `.env` appartiendrait à root.
- **Un service ne démarre pas** : `make ps`, puis `make logs s=api`, avec le nom du service en cause.
- **Port déjà utilisé** : fermez le programme qui l'occupe.
- **Mémoire insuffisante sous Windows** : créez `C:\Users\<nom>\.wslconfig` avec les lignes ci-dessous,
  lancez `wsl --shutdown`, puis rouvrez Docker Desktop.

```ini
[wsl2]
memory=6GB
```

D'autres cas sont décrits dans le [README](../README.md#dépannage).
