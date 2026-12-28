"""Diagnostic d'un appareil du réseau : python -m citipod_device_agent.check ADRESSE [print] [scan]

Trouve comment lui parler et donne les lignes à écrire dans .env. Sans option, rien n'est imprimé.
"""

import sys

from citipod_device_agent.escl import NetworkScanner
from citipod_device_agent.ipp import NetworkPrinter, texts
from citipod_device_agent.peripherals import (
    DeviceError,
    DeviceMissing,
    PeripheralType,
    PrintParameters,
    ScanParameters,
    Target,
    simple_pdf,
)

PRINTER_PATHS = ("ipp/print", "ipp/printer", "ipp", "")
SCANNER_ROOTS = ("http://{}/eSCL", "https://{}/eSCL", "http://{}:8080/eSCL", "http://{}:9095/eSCL")


def find_printer(host: str) -> NetworkPrinter | None:
    for scheme in ("ipp", "ipps"):
        for path in PRINTER_PATHS:
            url = f"{scheme}://{host}/{path}"
            printer = NetworkPrinter(PeripheralType.PRINTER, "Imprimante", url=url)
            try:
                attributes = printer.describe()
            except DeviceMissing:
                break
            except DeviceError:
                continue
            model = " ".join(texts(attributes, "printer-make-and-model")[:1])
            formats = ", ".join(texts(attributes, "document-format-supported"))
            printer.refresh()
            print(f"Imprimante trouvée : {model or 'modèle inconnu'}")
            print(f"  état     : {printer.failure or 'prête'}")
            print(f"  formats  : {formats}")
            return printer
    print("Imprimante : aucune réponse en IPP (port 631).")
    return None


def find_scanner(host: str) -> NetworkScanner | None:
    for root in SCANNER_ROOTS:
        scanner = NetworkScanner(PeripheralType.SCANNER, "Scanner", url=root.format(host))
        try:
            able = scanner.capabilities()
        except (DeviceError, DeviceMissing):
            continue
        scanner.refresh()
        print("Scanner trouvé")
        print(f"  état     : {scanner.failure or 'prêt'}")
        print(f"  source   : {'vitre' if able.source == 'Platen' else 'chargeur'}")
        print(f"  formats  : {', '.join(sorted(able.formats))}")
        return scanner
    print("Scanner : aucune réponse en eSCL (AirScan).")
    return None


def main(arguments: list[str]) -> int:
    if not arguments:
        print("Indiquez l'adresse de l'appareil, par exemple 192.168.1.50")
        return 2
    host, *actions = arguments
    printer, scanner = find_printer(host), find_scanner(host)
    if not printer and not scanner:
        print("Vérifiez l'adresse, et que ce PC est sur le même réseau que l'appareil.")
        return 1
    failed = False
    try:
        if printer and "print" in actions:
            page = simple_pdf("CitiPod : page de test")
            printer.print(PrintParameters(document="receipt", copies=1), page)
            print("Page de test imprimée.")
        if scanner and "scan" in actions:
            target = Target(kind="SUPPORTING", code="test")
            page = scanner.scan(ScanParameters(target=target, color=True, resolution=300))
            print(f"Page numérisée : {len(page) // 1024} Ko. Elle n'est pas gardée.")
    except DeviceMissing:
        failed = True
        print("ECHEC : l'appareil ne répond plus.")
    except DeviceError as error:
        failed = True
        print(f"ECHEC : {error.code}")
    print("\nLignes à mettre dans .env, puis lancez make dev :")
    if printer:
        print(f"PRINTER_URL={printer.url}")
    if scanner:
        print(f"SCANNER_URL={scanner.url}")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
