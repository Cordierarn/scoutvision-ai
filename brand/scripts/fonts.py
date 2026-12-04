"""Polices auto-hébergées de l'application (phase 5C.1) : styles/fonts/*.woff2, styles/fonts.css, fonts.lock.json.
Polices des documents PDF (phase 5C.6) : styles/fonts/pdf/*.woff, chargées seulement à l'export.

Sources, vérifiées par empreinte avant toute écriture :
  - IBM Plex Sans et IBM Plex Mono : fichiers WOFF2 découpés publiés par IBM (paquets npm @ibm/plex-sans et
    @ibm/plex-mono), recopiés octet pour octet. Licence OFL 1.1 avec nom réservé « Plex » : aucun fichier n'est
    modifié, donc le nom est conservé. Les paquets ne sont pas des dépendances (leur installation lance une
    télémétrie) : on lit seulement leurs archives.
  - Newsreader : police variable du dépôt google/fonts (OFL 1.1, sans nom réservé), figée à la graisse 500 et au
    corps optique 32 (jeton typography.title-page), puis réduite au latin.
  - Documents PDF : le moteur d'export incorpore une police entière (il en tire lui-même le sous-ensemble utilisé),
    donc les fichiers complets d'IBM Plex Sans (WOFF, recopiés octet pour octet) et Newsreader figée de la même
    façon, en un seul fichier WOFF latin. Ces fichiers ne sont référencés par aucune feuille de style.

Les empreintes verrouillées sont celles des fichiers suivis. Les fichiers IBM sont des copies : identiques à chaque
exécution. Les fichiers Newsreader sont recompressés : une autre version de Brotli ou de zlib change leurs octets sans
changer la police ; ne valider alors que les fichiers qu'on voulait régénérer.

Usage (à la demande, pas dans la CI ; la CI vérifie les empreintes de fonts.lock.json) :
  pip install fonttools brotli
  curl -o plex-sans.tgz https://registry.npmjs.org/@ibm/plex-sans/-/plex-sans-2.0.0.tgz
  curl -o plex-mono.tgz https://registry.npmjs.org/@ibm/plex-mono/-/plex-mono-2.5.0.tgz
  curl -o newsreader.ttf 'https://raw.githubusercontent.com/google/fonts/main/ofl/newsreader/Newsreader%5Bopsz%2Cwght%5D.ttf'
  python3 brand/scripts/fonts.py --plex-sans plex-sans.tgz --plex-mono plex-mono.tgz --newsreader newsreader.ttf \
      [--fallback /usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf]
"""
import argparse
import base64
import hashlib
import io
import json
import tarfile
from pathlib import Path

from fontTools import subset, version as fonttools_version
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'styles' / 'fonts'
CSS = ROOT / 'styles' / 'fonts.css'

SOURCES = {
    'plex-sans': {'package': '@ibm/plex-sans', 'version': '2.0.0',
                  'integrity': 'sha512-iGvuyYd1nBw5ojlspC+uMKvQNd1rlbPR4LX9bzn6KsnXULPemANYmHyZPlrDGDBWaJb84crU/A4rNoH5dl3/Wg=='},
    'plex-mono': {'package': '@ibm/plex-mono', 'version': '2.5.0',
                  'integrity': 'sha512-STBJIPxPomOYPmBMO7z5TKPJUotAF9u3gAUumTqVgwgrAO+K4FRNh0MlhsoJjKhJKsMbBJR10/bk4inkj/wc1w=='},
    'newsreader': {'repository': 'google/fonts', 'path': 'ofl/newsreader/Newsreader[opsz,wght].ttf', 'version': '1.003',
                   'sha256': '8a08d13f8a6c0d51be379a60af84f945f65369a67e509ee3c3bdcc421254d7c1'},
}

# Graisses réellement utilisées par l'interface (font-normal, font-medium, font-semibold) ; font-bold retombe sur 600.
SANS_WEIGHTS = {'Regular': 400, 'Medium': 500, 'SemiBold': 600}
# Latin1 : français et anglais ; Latin2 et Latin3 : noms de joueurs (Europe centrale, Turquie, Vietnam) ;
# Pi : espace fine insécable des nombres fr-FR (U+202F), flèches, ≤ et ≥.
SANS_SPLITS = ['Latin1', 'Latin2', 'Latin3', 'Pi']
MONO_SPLITS = ['Latin1', 'Latin2', 'Pi']

NEWSREADER_RANGES = {
    'Latin1': 'U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+2013-2014,U+2018-201A,U+201C-201E,U+2020-2022,U+2026,U+2030,U+2039-203A,U+2044,U+20AC,U+2122,U+2212',
    'Latin2': 'U+0100-024F,U+0259,U+1E00-1EFF,U+20A0-20AB,U+20AD-20CF',
}

# Texte témoin de la largeur moyenne (interface en français, chiffres compris)
# Documents PDF : graisses du thème papier (corps 400, titres et valeurs 600) ; fichiers complets, un par graisse
PDF_OUT = OUT / 'pdf'
PDF_SANS = ['Regular', 'SemiBold']

SAMPLE = ("Base joueurs Comparaison Recrutement Analyse d'équipe Liste de suivi Pronostics Laboratoire "
          "Minutes Matchs Buts Passes décisives Valeur estimée Percentile Médiane du groupe "
          "Les métriques affichées sont des taux : fiabilité non modélisée. 0123456789 3 420 95 % 0,73")


def integrity(data: bytes) -> str:
    return 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def unicode_range(codepoints) -> str:
    cps = sorted(c for c in codepoints if c >= 0x20)
    out, start, prev = [], None, None
    for c in cps:
        if start is None:
            start = prev = c
        elif c == prev + 1:
            prev = c
        else:
            out.append((start, prev)); start = prev = c
    if start is not None:
        out.append((start, prev))
    return ', '.join(f'U+{a:04X}' if a == b else f'U+{a:04X}-{b:04X}' for a, b in out)


def cmap_of(data: bytes):
    return set(TTFont(io.BytesIO(data)).getBestCmap().keys())


def average_advance(font: TTFont) -> float:
    cmap, hmtx, upm = font.getBestCmap(), font['hmtx'], font['head'].unitsPerEm
    widths = [hmtx[cmap[ord(ch)]][0] for ch in SAMPLE if ord(ch) in cmap]
    return sum(widths) / len(widths) / upm


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--plex-sans', required=True); ap.add_argument('--plex-mono', required=True)
    ap.add_argument('--newsreader', required=True)
    ap.add_argument('--fallback', default='/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
                    help="police aux métriques d'Arial, pour l'ajustement de la police de repli")
    args = ap.parse_args()

    files: dict[str, bytes] = {}
    document_files: dict[str, bytes] = {}
    faces: list[dict] = []

    for key, path, family, weights, splits in (
        ('plex-sans', args.plex_sans, 'IBM Plex Sans', SANS_WEIGHTS, SANS_SPLITS),
        ('plex-mono', args.plex_mono, 'IBM Plex Mono', {'Regular': 400}, MONO_SPLITS),
    ):
        raw = Path(path).read_bytes()
        if integrity(raw) != SOURCES[key]['integrity']:
            raise SystemExit(f"{path} : empreinte inattendue pour {SOURCES[key]['package']} {SOURCES[key]['version']}")
        stem = family.replace(' ', '')
        with tarfile.open(fileobj=io.BytesIO(raw)) as tar:
            for style, weight in weights.items():
                for split in splits:
                    name = f'{stem}-{style}-{split}.woff2'
                    data = tar.extractfile(f'package/fonts/split/woff2/{name}').read()
                    files[name] = data
                    faces.append({'family': family, 'weight': weight, 'file': name, 'range': unicode_range(cmap_of(data))})
            if key == 'plex-sans':
                for style in PDF_SANS:
                    name = f'{stem}-{style}.woff'
                    document_files[name] = tar.extractfile(f'package/fonts/complete/woff/{name}').read()

    src = Path(args.newsreader).read_bytes()
    if sha256(src) != SOURCES['newsreader']['sha256']:
        raise SystemExit(f'{args.newsreader} : empreinte inattendue pour Newsreader {SOURCES["newsreader"]["version"]}')
    static = instancer.instantiateVariableFont(TTFont(io.BytesIO(src)), {'wght': 500, 'opsz': 32})
    buf = io.BytesIO(); static.save(buf)
    for split, ranges in NEWSREADER_RANGES.items():
        options = subset.Options(layout_features=['*'], name_IDs=['*'], flavor='woff2')
        font = TTFont(io.BytesIO(buf.getvalue()))
        sub = subset.Subsetter(options)
        sub.populate(unicodes=subset.parse_unicodes(ranges))
        sub.subset(font)
        out = io.BytesIO(); font.flavor = 'woff2'; font.save(out)
        name = f'Newsreader-Medium-{split}.woff2'
        files[name] = out.getvalue()
        faces.append({'family': 'Newsreader', 'weight': 500, 'file': name, 'range': unicode_range(cmap_of(out.getvalue()))})
    # Document PDF : même instance, plages latines réunies, contours TrueType conservés (WOFF, sans transformation)
    font = TTFont(io.BytesIO(buf.getvalue()))
    sub = subset.Subsetter(subset.Options(layout_features=['kern', 'liga'], name_IDs=['*']))
    sub.populate(unicodes=subset.parse_unicodes(','.join(NEWSREADER_RANGES.values())))
    sub.subset(font)
    out = io.BytesIO(); font.flavor = 'woff'; font.save(out)
    document_files['Newsreader-Medium.woff'] = out.getvalue()

    # Police de repli ajustée : même largeur moyenne et mêmes hauteurs qu'IBM Plex Sans, pour que le passage de la
    # police de repli à la police chargée ne déplace pas la mise en page.
    plex = TTFont(io.BytesIO(files['IBMPlexSans-Regular-Latin1.woff2']))
    fallback = TTFont(args.fallback)
    adjust = average_advance(plex) / average_advance(fallback)
    upm, hhea = plex['head'].unitsPerEm, plex['hhea']
    pct = lambda v: f'{100 * v:.2f}%'
    fallback_css = (
        '/* Police de repli ajustée (largeur moyenne et hauteurs d\'IBM Plex Sans) : pas de saut de mise en page au chargement. */\n'
        '@font-face {\n  font-family: "Tessera Sans Fallback";\n  src: local("Arial"), local("Liberation Sans"), local("Helvetica Neue");\n'
        f'  size-adjust: {pct(adjust)};\n  ascent-override: {pct(hhea.ascent / upm / adjust)};\n'
        f'  descent-override: {pct(abs(hhea.descent) / upm / adjust)};\n  line-gap-override: {pct(hhea.lineGap / upm / adjust)};\n}}\n')

    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob('*.woff2'):
        old.unlink()
    for name, data in files.items():
        (OUT / name).write_bytes(data)
    PDF_OUT.mkdir(parents=True, exist_ok=True)
    for old in PDF_OUT.glob('*.woff'):
        old.unlink()
    for name, data in document_files.items():
        (PDF_OUT / name).write_bytes(data)

    header = ('/* Généré par brand/scripts/fonts.py. Ne pas modifier à la main.\n'
              ' * Polices servies par l\'application elle-même (aucune requête vers un tiers). font-display: swap : le texte\n'
              ' * s\'affiche tout de suite dans la police de repli. Chaque fichier ne se charge que si la page contient un\n'
              ' * caractère de sa plage. Licences : brand/licenses/OFL-*.txt. */\n')
    blocks = [
        f'@font-face {{\n  font-family: "{f["family"]}";\n  font-style: normal;\n  font-weight: {f["weight"]};\n  font-display: swap;\n'
        f'  src: url("./fonts/{f["file"]}") format("woff2");\n  unicode-range: {f["range"]};\n}}\n' for f in faces]
    CSS.write_text(header + fallback_css + ''.join(blocks), encoding='utf-8')

    lock = {
        '$comment': 'Généré par brand/scripts/fonts.py. Empreintes vérifiées par brand/fonts.test.ts.',
        'tool': {'fonttools': fonttools_version},
        'sources': SOURCES,
        'files': {name: {'sha256': sha256(data), 'bytes': len(data)} for name, data in sorted(files.items())},
        'documentFiles': {name: {'sha256': sha256(data), 'bytes': len(data)} for name, data in sorted(document_files.items())},
    }
    (OUT / 'fonts.lock.json').write_text(json.dumps(lock, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f'{len(files)} fichiers, {sum(len(d) for d in files.values()) / 1024:.0f} Ko ; size-adjust {pct(adjust)} ; '
          f'documents PDF : {len(document_files)} fichiers, {sum(len(d) for d in document_files.values()) / 1024:.0f} Ko')


if __name__ == '__main__':
    main()
