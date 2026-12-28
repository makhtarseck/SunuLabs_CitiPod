"""Connexion à un appareil du réseau local, désigné par son adresse dans la configuration."""

from urllib.parse import urlsplit

import httpx

# Un appareil éteint ne doit pas retarder longtemps l'agent.
PROBE = httpx.Timeout(3)
WORK = httpx.Timeout(5, read=60, write=60)


class InvalidAddress(ValueError):
    """Adresse d'appareil mal écrite."""


def http_address(url: str) -> str:
    """Adresse HTTP d'un appareil. IPP est du HTTP, sur le port 631 par défaut."""
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        raise InvalidAddress(url) from None
    schemes = {"ipp": "http", "ipps": "https", "http": "http", "https": "https"}
    if parts.scheme not in schemes or not parts.hostname:
        raise InvalidAddress(url)
    if port is None and parts.scheme in ("ipp", "ipps"):
        port = 631
    host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
    return f"{schemes[parts.scheme]}://{host}{f':{port}' if port else ''}{parts.path.rstrip('/')}"


def lan_client() -> httpx.Client:
    # Une imprimante signe elle-même son certificat : le chiffrement protège de l'écoute, mais ne
    # prouve pas l'identité. Ce client ne sert qu'aux appareils, jamais à l'API.
    return httpx.Client(verify=False, trust_env=False, timeout=WORK)  # noqa: S501
