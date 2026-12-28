"""Noms et lieux courants au Sénégal, soufflés au modèle pour qu'il les écrive correctement.

Sans eux, « Ndiaye » devient « D.A.I. ». En contrepartie, un nom rare peut être tiré vers un nom
de la liste : un nom entendu est donc toujours signalé « à vérifier ».
"""

LAST_NAMES = (
    "Ndiaye, Diop, Fall, Sow, Ba, Gueye, Diallo, Sarr, Faye, Seck, Mbaye, Thiam, Sy, Ndoye, Diouf, "
    "Cissé, Kane, Niang, Sène, Mbengue"
)
FIRST_NAMES = "Aïssatou, Mamadou, Fatou, Ousmane, Awa, Moussa, Mariama, Ibrahima, Khady, Cheikh"
CITIES = (
    *("Dakar", "Pikine", "Guédiawaye", "Rufisque", "Thiès", "Mbour", "Touba", "Mbacké"),
    *("Kaolack", "Saint-Louis", "Ziguinchor", "Diourbel", "Louga", "Tambacounda", "Kolda"),
    *("Fatick", "Kaffrine", "Matam", "Sédhiou", "Kédougou", "Bargny", "Tivaouane", "Richard-Toll"),
    *("Diamniadio", "Keur Massar", "Podor", "Vélingara", "Bignona", "Joal"),
)
PEOPLE = f"{LAST_NAMES}, {FIRST_NAMES}, {', '.join(CITIES[:12])}"
