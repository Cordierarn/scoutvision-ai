"""Convertit le mot-symbole Tessera en contours vectoriels.

Outil de conception, lancé à la main (pas en CI) : il demande fontTools et uharfbuzz,
qui ne sont pas des dépendances du dépôt.

    python3 -m venv /tmp/wm && /tmp/wm/bin/pip install fonttools uharfbuzz
    /tmp/wm/bin/python brand/scripts/outline_wordmark.py <Archivo[wdth,wght].ttf>

Source de la police : google/fonts, ofl/archivo (SIL OFL 1.1). Sortie :
brand/assets/source/wordmark.json (contours en unités de la police, ligne de base à 0,
axe y vers le bas, prêts pour SVG). Le crénage de la police est appliqué par HarfBuzz,
puis les corrections optiques ci-dessous, en unités de la police (1 000 par cadratin).
"""
import hashlib, json, sys
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
import uharfbuzz as hb

TEXT = "Tessera"
AXES = {"wdth": 112.5, "wght": 640}
TRACKING = -6  # par paire, avant corrections optiques
# Corrections optiques par paire (unités de la police), après le crénage de la police
MANUAL = {"Te": -22, "es": 4, "ss": 6, "se": 2, "er": -4, "ra": -6}

def main(src: str) -> None:
    raw = Path(src).read_bytes()
    font = TTFont(src)
    version = font["name"].getDebugName(5)
    inst = instantiateVariableFont(font, AXES, inplace=False)
    upem = inst["head"].unitsPerEm
    os2 = inst["OS/2"]
    glyphset = inst.getGlyphSet()
    blob = hb.Blob(raw)
    face = hb.Face(blob)
    hbfont = hb.Font(face)
    hbfont.set_variations(AXES)
    buf = hb.Buffer()
    buf.add_str(TEXT)
    buf.guess_segment_properties()
    hb.shape(hbfont, buf, {"kern": True, "liga": False})
    names = [inst.getGlyphName(i.codepoint) for i in buf.glyph_infos]
    x = 0.0
    glyphs, paths = [], []
    for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
        ch = TEXT[info.cluster]
        pen = SVGPathPen(glyphset, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
        glyphset[names[i]].draw(TransformPen(pen, (1, 0, 0, -1, x + pos.x_offset, 0)))
        d = pen.getCommands()
        glyphs.append({"char": ch, "glyph": names[i], "x": round(x, 1), "advance": pos.x_advance})
        paths.append(d)
        x += pos.x_advance
        if i < len(TEXT) - 1:
            pair = TEXT[i] + TEXT[i + 1]
            x += TRACKING + MANUAL.get(pair, 0)
    out = {
        "text": TEXT,
        "font": {"family": "Archivo", "version": version, "sha256": hashlib.sha256(raw).hexdigest(),
                 "source": "https://github.com/google/fonts/tree/main/ofl/archivo", "license": "SIL OFL 1.1", "axes": AXES},
        "unitsPerEm": upem, "capHeight": os2.sCapHeight, "xHeight": os2.sxHeight,
        "tracking": TRACKING, "manualKerning": MANUAL, "advance": round(x, 1),
        "glyphs": glyphs, "path": " ".join(paths),
    }
    dest = Path(__file__).resolve().parents[1] / "assets" / "source" / "wordmark.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(dest, out["advance"], upem, out["capHeight"])

if __name__ == "__main__":
    main(sys.argv[1])
