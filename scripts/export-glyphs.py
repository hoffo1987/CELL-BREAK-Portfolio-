#!/usr/bin/env python3
"""
Esporta le lettere di Anybody Black come contorni, per il titolo 3D (src/engine/title/glyphs.json)
e per la copertina di apertura (src/cover/letters.json, solo le lettere di CELL-BREAK).

Uso:  pip install fonttools brotli uharfbuzz && python3 scripts/export-glyphs.py

Il font è variabile: ogni lettera esce a tre larghezze (asse wdth 50, 100, 150) con gli stessi punti nello stesso ordine,
così lo shader può passare da una all'altra vertice per vertice. Le crenature vengono da HarfBuzz, quindi sono quelle vere.
"""

import io
import json
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "public/fonts/anybody-var.woff2"
TARGET = ROOT / "src/engine/title/glyphs.json"
COVER = ROOT / "src/cover/letters.json"
WIDTHS = (50, 100, 150)
CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ÀÈÉÌÒÙ '’.,:;!?/-–&+#()"
COVER_CHARS = "CELBRAK-"


def instance(width):
    font = instantiateVariableFont(TTFont(SOURCE), {"wdth": width, "wght": 900})
    buffer = io.BytesIO()
    font.flavor = None
    font.save(buffer)
    return font, hb.Font(hb.Face(buffer.getvalue()))


def quads(glyph_set, name):
    """Contorni come [punto sulla curva, controllo, punto, controllo, ...]: una sequenza di curve quadratiche chiusa."""
    pen = DecomposingRecordingPen(glyph_set)
    glyph_set[name].draw(pen)
    contours, current, start = [], None, None
    for op, args in pen.value:
        if op == "moveTo":
            start = args[0]
            current = [start]
        elif op == "lineTo":
            a, b = current[-1], args[0]
            # Un lato dritto è una curva col controllo segnato da None: chi legge non lo suddivide.
            current += [None, b]
        elif op == "qCurveTo":
            points = list(args)
            if points[-1] is None:
                raise ValueError(f"contorno senza punti sulla curva in {name}")
            controls, end = points[:-1], points[-1]
            for i, control in enumerate(controls):
                on = end if i == len(controls) - 1 else ((control[0] + controls[i + 1][0]) / 2, (control[1] + controls[i + 1][1]) / 2)
                current += [control, on]
        elif op in ("closePath", "endPath"):
            # L'ultimo punto coincide con il primo: se manca il lato di chiusura si aggiunge dritto.
            if tuple(current[-1]) != tuple(start):
                current += [None, start]
            contours.append(current)
    return contours


def area(points):
    on = [p for i, p in enumerate(points) if i % 2 == 0]
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(on, on[1:])) / 2


def main():
    instances = [instance(width) for width in WIDTHS]
    fonts = [font for font, _ in instances]
    shapers = [shaper for _, shaper in instances]
    upm = fonts[0]["head"].unitsPerEm
    cmap = fonts[0].getBestCmap()
    glyphs = {}
    for char in CHARS:
        name = cmap.get(ord(char))
        if not name:
            print("manca", char)
            continue
        sets = [font.getGlyphSet() for font in fonts]
        shapes = [quads(glyph_set, name) for glyph_set in sets]
        contours = []
        for index, middle in enumerate(shapes[1]):
            narrow, wide = shapes[0][index], shapes[2][index]
            assert len(narrow) == len(middle) == len(wide), (char, index)
            packed = []
            for i, point in enumerate(middle):
                # Dritto solo se lo è a tutte e tre le larghezze, altrimenti il controllo sta a metà.
                trio = [narrow[i], point, wide[i]]
                if all(p is None for p in trio):
                    packed.append(0)
                    continue
                for k, shape in enumerate((narrow, middle, wide)):
                    if trio[k] is None:
                        a, b = shape[i - 1], shape[i + 1]
                        trio[k] = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                packed.append([round(v) for p in trio for v in p])
            # Il primo punto è anche l'ultimo: basta una volta.
            contours.append({"hole": area(middle) < 0, "p": packed[:-1]})
        glyphs[char] = {"w": [font["hmtx"][name][0] for font in fonts], "c": contours}

    kerning = {}
    for left in glyphs:
        for right in glyphs:
            values = []
            for shaper in shapers:
                def run(features):
                    buffer = hb.Buffer()
                    buffer.add_str(left + right)
                    buffer.guess_segment_properties()
                    hb.shape(shaper, buffer, features)
                    return sum(p.x_advance for p in buffer.glyph_positions)
                values.append(run({"kern": True, "liga": False}) - run({"kern": False, "liga": False}))
            if any(values):
                kerning[left + right] = values

    data = {
        "note": "Generato da scripts/export-glyphs.py: non modificare a mano.",
        "unitsPerEm": upm,
        "capHeight": getattr(fonts[1]["OS/2"], "sCapHeight", 0),
        "widths": list(WIDTHS),
        "glyphs": glyphs,
        "kerning": kerning,
    }
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    cover = {
        "note": data["note"],
        "unitsPerEm": upm,
        "glyphs": {char: glyphs[char] for char in COVER_CHARS},
        "kerning": {pair: value for pair, value in kerning.items() if all(char in COVER_CHARS for char in pair)},
    }
    COVER.write_text(json.dumps(cover, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{TARGET.relative_to(ROOT)}: {len(glyphs)} lettere, {len(kerning)} crenature, {TARGET.stat().st_size // 1024} KB, cap {data['capHeight']}")


if __name__ == "__main__":
    main()
