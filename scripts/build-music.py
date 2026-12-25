#!/usr/bin/env python3
"""
Le due musiche del sito, suonate con i suoni del sito.

La regola dell'audio è «solo registrazioni vere»: qui non c'è un oscillatore. Ogni nota è uno dei sample di public/audio/sfx,
accelerato, rallentato, filtrato o ripetuto. La campanella rallentata quattro volte è un piano elettrico, trentadue volte è un basso;
il tonfo di legno è la cassa, il ciak è il rullante, i tasti della cassetta sono i piatti, il neon è il basso del lato B, il vento è il riverbero.

Tutto si somma su un nastro ad anello lungo quanto il brano: code, echi e riverbero dell'ultima battuta finiscono nella prima, e il giro non si sente.

    pip install numpy scipy   (serve anche ffmpeg)
    python3 scripts/build-music.py [main|bsides] [--wav cartella]
"""

import re
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.signal import butter, resample, sosfilt, sosfiltfilt

ROOT = Path(__file__).resolve().parent.parent
SFX = ROOT / 'public/audio/sfx'
OUT = ROOT / 'public/audio/bgm'
SR = 48000
#: Livello chiesto da public/audio/README.md.
LOUDNESS = -14.0

# ---------------------------------------------------------------- i suoni


@lru_cache(None)
def sample(name):
    """Un file di sfx/, mono, tagliato all'attacco: un ritardo di 5 ms in un ritmo si sente."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', SFX / f'{name}.ogg', '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32).astype(np.float64)
    loud = np.abs(x) > np.abs(x).max() * 0.12
    x = x[max(0, int(np.argmax(loud)) - 48):]
    x = x / np.abs(x).max()
    x[:24] *= np.linspace(0, 1, 24)
    return x


def tail(x, seconds):
    """Smorza la coda: serve anche a non tagliare di netto un sample."""
    n = max(8, int(seconds * SR))
    if n >= len(x):
        n = len(x)
    y = x[:n].copy()
    fade = max(4, int(n * 0.45))
    y[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
    return y


def speed(x, ratio):
    """Velocità del nastro: 0,5 = un'ottava sotto e il doppio più lungo."""
    pad = np.concatenate([x, np.zeros(2048)])
    return resample(pad, max(16, int(round(len(pad) / ratio))))


def low(x, hz, order=2):
    return sosfilt(butter(order, min(hz, SR * 0.45), 'low', fs=SR, output='sos'), x, axis=-1)


def high(x, hz, order=2):
    return sosfilt(butter(order, hz, 'high', fs=SR, output='sos'), x, axis=-1)


def warm(x, drive):
    """Il calore di un nastro spinto: aggiunge armoniche, così il basso si sente anche dagli altoparlanti di un portatile."""
    return np.tanh(x * drive + 0.12 * drive * x * np.abs(x)) / np.tanh(drive)


def air(x, hz, db):
    """Alza o abbassa tutto ciò che sta sopra una frequenza."""
    return x + (10 ** (db / 20) - 1) * high(x, hz, 1)


def pitch_of(x):
    n = 1 << 18
    spectrum = np.abs(np.fft.rfft(x[: min(len(x), n)] * np.hanning(min(len(x), n)), n))
    k = int(np.argmax(spectrum[400:])) + 400
    a, b, c = np.log(spectrum[k - 1 : k + 2])
    return (k + 0.5 * (a - c) / (a - 2 * b + c)) * SR / n


NOTES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def hertz(name):
    letter, sign, octave = re.fullmatch(r'([A-G])([#b]?)(\d)', name).groups()
    return 440 * 2 ** ((NOTES[letter] + {'': 0, '#': 1, 'b': -1}[sign] + 12 * (int(octave) + 1) - 69) / 12)


@lru_cache(None)
def bell(name, tone=2.4, drive=0.0, cents=0.0, spark=0.0):
    """
    La campanella (una sola registrazione) portata alla nota chiesta. Il suo secondo suono sta a 5,17 volte il primo, fuori da ogni
    accordo: `tone` dice dove tagliare, `drive` rimette al suo posto armoniche intonate, `spark` lascia il metallo solo nel colpo.
    """
    x = sample('bronze_bell')
    hz = hertz(name) * 2 ** (cents / 1200)
    y = speed(x, hz / pitch_of(x))
    y /= np.abs(y).max()
    core = low(y, hz * tone, 6)
    core /= np.abs(core).max()
    if drive:
        core = warm(core, drive)
    if spark:
        core += high(y, hz * 3, 4) * np.exp(-np.arange(len(y)) / SR / 0.05) * spark
    return core


@lru_cache(None)
def neon(name, seconds, cut):
    """Il neon ronza a 60 Hz: due copie appena scordate, prese da punti diversi e ricucite, fanno un basso che si muove."""
    x = high(sample('wire_spark')[int(0.1 * SR):], 25)
    ratio = hertz(name) / 60.0
    need = int(seconds * SR)
    out = np.zeros(need)
    for detune, start in ((0.996, 0), (1.004, int(0.31 * SR))):
        grain = speed(x[start : start + int(0.62 * SR)], ratio * detune)
        # Un ciclo intero per volta: le cuciture cadono sempre nello stesso punto dell'onda.
        period = SR / (hertz(name) * detune)
        hop = int(round(period * max(1, int(len(grain) * 0.5 / period))))
        window = np.sin(np.linspace(0, np.pi, len(grain))) ** 2
        for at in range(-hop, need, hop):
            a, b = max(0, at), min(need, at + len(grain))
            if b > a:
                out[a:b] += (grain * window)[a - at : b - at]
    out = low(out, cut, 4)
    return out / np.abs(out).max()


# ---------------------------------------------------------------- il nastro


class Tape:
    """Nastro stereo ad anello, a battute di sedicesimi con lo swing."""

    def __init__(self, bpm, bars, swing, seed):
        self.step = 60 / bpm / 4 * SR
        self.bars = bars
        self.length = int(round(self.step * 16 * bars))
        self.swing = swing
        self.rng = np.random.default_rng(seed)

    def track(self):
        return np.zeros((2, self.length))

    def at(self, bar, step):
        """I sedicesimi dispari arrivano tardi: è lo swing."""
        late = (self.swing - 0.5) * 2 * self.step if int(step) % 2 else 0
        return (bar * 16 + step) * self.step + late

    def put(self, track, x, position, gain=1.0, pan=0.0, loose=0.0):
        start = int(round(position + self.rng.normal(0, loose * SR / 1000))) % self.length
        left, right = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        while len(x):
            n = min(len(x), self.length - start)
            track[0, start : start + n] += x[:n] * gain * left
            track[1, start : start + n] += x[:n] * gain * right
            x, start = x[n:], 0

    # -------- partiture

    LEVELS = {'X': 1.0, 'x': 0.66, 'o': 0.34, ',': 0.2}

    def drum(self, track, sounds, score, gain=1.0, pan=0.0, loose=2.0, bars=None):
        """`score`: una stringa di 16 passi per battuta, ripetuta. X forte, x normale, o fantasma, virgola appena."""
        score = score.replace(' ', '').replace('|', '')
        turn = 0
        for bar in bars if bars is not None else range(self.bars):
            for step in range(16):
                mark = score[(bar * 16 + step) % len(score)]
                if mark == '.':
                    continue
                x = sounds[turn % len(sounds)]
                turn += 1
                level = self.LEVELS[mark] * (1 + self.rng.normal(0, 0.05))
                self.put(track, x, self.at(bar, step), gain * level, pan, loose)

    def line(self, track, score, voice, bar=0, gain=1.0, pan=0.0, loose=3.0):
        """`score`: note come «D2:3 -:1 F2:4», nome e durata in sedicesimi. `voice(nota, secondi)` dà il suono."""
        step = 0
        for token in score.replace('|', ' ').split():
            name, _, rest = token.partition(':')
            length = float(rest.rstrip("!'"))
            level = 1.25 if rest.endswith('!') else 0.72 if rest.endswith("'") else 1.0
            if name != '-':
                for i, one in enumerate(name.split('+')):
                    self.put(track, voice(one, length * self.step / SR), self.at(bar + int(step // 16), step % 16) + i * 0.004 * SR, gain * level, pan, loose)
            step += length

    # -------- effetti, tutti ad anello

    def echo(self, track, steps, feedback, tone):
        """Eco a ping-pong: ogni ripetizione cambia lato e perde brillantezza."""
        out, wave, shift = np.zeros_like(track), track, int(round(steps * self.step))
        for _ in range(6):
            wave = low(high(np.roll(wave[::-1], shift, axis=1), 260), tone) * feedback
            out += wave
        return out

    def room(self, track, seconds, cut):
        """Riverbero: la stanza è la registrazione del vento, resa piatta e lasciata spegnere."""
        wind = sample('wind_gust')
        n = int(seconds * 1.6 * SR)
        out = np.zeros_like(track)
        for side in (0, 1):
            piece = np.resize(np.roll(wind, side * 41000), n)
            spectrum = np.fft.rfft(piece)
            size = np.abs(spectrum)
            smooth = np.convolve(size, np.ones(301) / 301, 'same') + size.mean() * 0.02
            flat = np.fft.irfft(spectrum / smooth, n)
            flat *= 10 ** (-3 * np.arange(n) / SR / seconds)
            flat[: int(0.012 * SR)] = 0
            flat = high(low(flat, cut), 280)
            flat /= np.sqrt((flat**2).sum())
            kernel = np.zeros(self.length)
            kernel[:n] = flat
            out[side] = np.fft.irfft(np.fft.rfft(track[side]) * np.fft.rfft(kernel), self.length)
        return out

    def pump(self, track, hits, depth, seconds):
        """La cassa fa posto: a ogni colpo il resto si abbassa e risale."""
        n = int(seconds * SR)
        dip = 1 - depth * np.cos(np.linspace(0, np.pi / 2, n)) ** 1.5
        dip[:96] = np.linspace(1, dip[96], 96)
        gain = np.ones(self.length)
        for hit in hits:
            index = (int(hit) - 48 + np.arange(n)) % self.length
            gain[index] = np.minimum(gain[index], dip)
        return track * gain

    def wow(self, track, cents, turns):
        """Il motorino del nastro non è perfetto. I giri sono interi, così l'anello si chiude."""
        t = np.arange(self.length)
        depth = (2 ** (cents / 1200) - 1) * self.length / (2 * np.pi * turns)
        where = t + depth * np.sin(2 * np.pi * turns * t / self.length)
        ring = np.arange(-2, self.length + 2)
        return np.stack([np.interp(where % self.length, ring, np.take(side, ring % self.length)) for side in track])

    def hits(self, score, bars=None):
        score = score.replace(' ', '').replace('|', '')
        return [self.at(bar, step) for bar in (bars if bars is not None else range(self.bars)) for step in range(16) if score[(bar * 16 + step) % len(score)] != '.']


def finish(mix, name, folder):
    """Volume a norma, tetto a -1 dB senza schiacciare, poi Opus."""
    ring = np.concatenate([mix, mix, mix], axis=1)
    n = mix.shape[1]
    ring = sosfiltfilt(butter(2, 28, 'high', fs=SR, output='sos'), ring, axis=1)
    mix = ring[:, n : 2 * n]
    folder.mkdir(parents=True, exist_ok=True)
    wav = folder / f'{name}.wav'
    for _ in range(3):
        mix = mix * 10 ** ((LOUDNESS - loudness(mix)) / 20)
        mix = limit(mix, 10 ** (-1.2 / 20))
    write(wav, mix)
    OUT.mkdir(parents=True, exist_ok=True)
    ogg = OUT / f'{name}.ogg'
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', wav, '-c:a', 'libopus', '-b:a', '112k', '-vbr', 'on', '-compression_level', '10', ogg], check=True)
    print(f'{ogg.relative_to(ROOT)}  {n / SR:.2f} s  {loudness(mix):.1f} LUFS  picco {20 * np.log10(np.abs(mix).max()):.1f} dB  {ogg.stat().st_size // 1024} KB')


def write(path, mix):
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-', '-c:a', 'pcm_s24le', path], input=mix.T.astype(np.float32).tobytes(), check=True)


def loudness(mix):
    report = subprocess.run(['ffmpeg', '-hide_banner', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-', '-af', 'ebur128', '-f', 'null', '-'], input=mix.T.astype(np.float32).tobytes(), capture_output=True, check=True).stderr.decode()
    return float(re.findall(r'I:\s+(-?[\d.]+) LUFS', report)[-1])


def limit(mix, ceiling):
    """Limitatore ad anello: guarda avanti 4 ms e torna su in 120."""
    need = np.minimum(1, ceiling / np.maximum(np.abs(mix).max(axis=0), 1e-9))
    ahead = int(0.004 * SR)
    ring = np.concatenate([need[-SR:], need, need[:SR]])
    held = np.lib.stride_tricks.sliding_window_view(np.pad(ring, (ahead, ahead), 'edge'), 2 * ahead + 1).min(axis=1) if (need < 1).any() else ring
    gain = held.copy()
    back = np.exp(-1 / (0.12 * SR))
    level = 1.0
    if (held < 1).any():
        for i, want in enumerate(held):
            level = want if want < level else 1 - (1 - level) * back if want >= 1 - (1 - level) * back else want
            gain[i] = level
        kernel = np.hanning(ahead * 2 + 1)
        gain = np.convolve(gain, kernel / kernel.sum(), 'same')
    return mix * gain[SR : SR + mix.shape[1]]


# ---------------------------------------------------------------- lato A


def main_theme(folder):
    """Il tema della base: passo da fumetto, 100 al minuto. Re minore, trentadue battute: strofa, strofa cantata, respiro, tutti."""
    t = Tape(bpm=100, bars=32, swing=0.59, seed=7)
    breath = range(16, 20)
    walking = [b for b in range(32) if b not in breath and b != 31]

    # Batteria: legno, timbro, ciak, cassetta.
    thump = speed(sample('wood_block'), 1.14)
    kick = tail(low(thump, 900), 0.30)
    click = tail(high(sample('dial_click'), 900), 0.03)
    kick[: len(click)] += click * 0.16
    kick = warm(kick, 1.6)
    stamp = tail(high(sample('press_stamp'), 160), 0.20)
    clap = tail(high(sample('impact_cut'), 260), 0.13)
    relay = tail(high(speed(sample('mode_chaos'), 0.92), 500), 0.16)
    snare = np.zeros(max(len(stamp), len(clap), len(relay)))
    for x, gain in ((stamp, 0.6), (clap, 0.9), (relay, 0.6)):
        snare[: len(x)] += x * gain
    snare = warm(snare, 1.3)
    ghost = low(snare, 2600)
    hats = [tail(high(speed(sample(n), r), 5200, 4), 0.055) for n, r in (('ui_confirm', 1.0), ('ui_click_02', 1.12), ('ui_confirm', 1.05), ('part_tap_01', 1.0))]
    brush = [tail(high(speed(sample(n), r), 3400), 0.11) for n, r in (('paper_slide_02', 1.6), ('paper_slide_01', 1.7))]
    ticks = [tail(high(sample(n), 700), 0.09) for n in ('crown_tick_01', 'crown_tick_02', 'crown_tick_03')]

    kicks = 'X......x..x.....|X..o...x..x...x.|X......x..x.....|X..o...x..x..o..'
    drums = t.track()
    t.drum(drums, [kick], kicks, 1.0, loose=0.6, bars=walking)
    t.drum(drums, [snare], '....X.......X...', 0.62, loose=1.2, bars=walking)
    t.drum(drums, [ghost], '.......o.o.....o|......o..o......', 0.34, 0.08, bars=walking)
    t.drum(drums, hats, 'X.xoX.x.X.xoX.xo|X.x.X.xoX.xoXox.', 0.26, 0.35, loose=1.5, bars=walking)
    t.drum(drums, brush, 'o.x.o.x.o.x.o.xo', 0.42, -0.5, bars=range(8, 31))
    t.drum(drums, brush, '..x...x...x...x.', 0.34, -0.5, bars=range(0, 8))
    t.drum(drums, ticks, 'x.o.x.o.x.o.x.oo', 0.3, -0.2, loose=1.0, bars=breath)
    t.drum(drums, ticks, '..............x.|...x..........x.|..............x.|...x....x.x.x.x.', 0.3, 0.6, bars=walking)
    # Riempimenti: legni che rotolano, poi la battuta si ferma.
    toms = [tail(speed(sample('explode_open'), r), 0.12) for r in (1.5, 1.2, 1.0, 0.8)]
    for bar in (7, 15, 23):
        for i, step in enumerate((12, 13, 14, 15)):
            t.put(drums, toms[i], t.at(bar, step), 0.42, -0.4 + i * 0.27)
    t.put(drums, kick, t.at(31, 0), 1.0)
    t.put(drums, snare, t.at(31, 4), 0.62)
    for i, step in enumerate((6, 7, 8)):
        t.put(drums, toms[i], t.at(31, step), 0.45, -0.3 + i * 0.3)

    # Basso: la campanella trentadue volte più lenta.
    def bass(name, seconds):
        x = tail(bell(name, 2.4, 3.2, spark=0.5), seconds * 0.92 + 0.05)
        x = low(x, 1200) * np.minimum(1, np.arange(len(x)) / 90)
        return x * np.exp(-np.arange(len(x)) / SR * 1.1)

    verse = (
        "D2:3! -:3 D2:1 F2:1 -:2 A1:2 C2:2 D2:2 | D2:3! -:4 D2:1 D3:2 C3:2 A2:2 F2:1 E2:1 |"
        "Bb1:3! -:3 Bb1:1 D2:1 -:2 F2:2 G2:2 A2:2 | A1:3! -:3 A1:1 C#2:1 -:2 E2:2 G2:2 C#2:2 |"
        "D2:3! -:3 D2:1 F2:1 -:2 A2:2 C3:2 D3:2 | C2:3! -:4 C2:1 G2:2 E2:2 C2:2 B1:2 |"
        "Bb1:3! -:3 Bb1:1 D2:1 -:2 F2:2 A2:2 F2:2 | E2:3! -:1 Bb1:2 E2:2 A1:3! -:1 C#2:2 E2:2"
    )
    bridge = (
        "G1:6! -:2 D2:4 G2:4 | C2:6! -:2 G2:4 E2:4 | F2:6! -:2 C2:4 A1:4 | Bb1:6! -:2 F2:4 D2:4 |"
        "E2:3! -:3 E2:2 Bb1:4 G2:4 | A1:3! -:3 A1:2 E2:4 C#2:4 | D2:3! -:3 D2:1 F2:1 -:2 A2:2 C3:2 D3:2 | A1:2! -:2 A2:2 -:2 G2:2 F2:2 E2:2 C#2:2"
    )
    low_end = t.track()
    for bar, score in ((0, verse), (8, verse), (16, bridge)):
        t.line(low_end, score, bass, bar, 0.62, loose=1.5)
    t.line(low_end, verse.rsplit('|', 1)[0] + '| E2:3! -:1 A1:4! -:8', bass, 24, 0.62, loose=1.5)

    # Piano elettrico: quattro note a battuta, la mano che risponde alla cassa.
    def keys(cents, phase):
        def voice(name, seconds):
            x = tail(bell(name, 2.4, 2.6, cents, 1.3), seconds + 0.12)
            n = len(x)
            # Il tremolo passa da un lato all'altro.
            return x * np.minimum(1, np.arange(n) / 120) * (1 - 0.2 * (1 - np.cos(2 * np.pi * 5.0 * np.arange(n) / SR + phase)))
        return voice

    hands = ((keys(-5, 0), -0.7), (keys(5, np.pi), 0.7))

    DM, BB, A7 = 'F3+A3+C4+E4', 'F3+A3+C4+D4', 'G3+Bb3+C#4+E4'
    C6, EM = 'E3+G3+A3+D4', 'G3+Bb3+D4+E4'
    stabs = lambda c: f"{c}:4 -:2 {c}:1' -:3 {c}:3 -:3 | "
    answer = lambda c: f"-:3 {c}:2 -:2 {c}:1' -:2 {c}:4 -:2 | "
    comp = stabs(DM) + answer(DM) + stabs(BB) + answer(A7) + stabs(DM) + answer(C6) + stabs(BB) + f"{EM}:4 -:2 {EM}:1' -:1 {A7}:3 -:3 {A7}:1' -:1"
    chords = t.track()
    for hand, side in hands:
        for bar in (0, 8, 24):
            t.line(chords, comp if bar < 24 else comp.rsplit('|', 1)[0] + f"| {EM}:3 -:1 {A7}:4 -:8", hand, bar, 0.13, side)
        for i, chord in enumerate(('Bb3+D4+F4+A4', 'Bb3+D4+E4+A4', 'A3+C4+E4+G4', 'A3+C4+D4+F4', 'G3+Bb3+D4+E4', 'G3+Bb3+C#4+E4', 'F3+A3+C4+E4', 'G3+Bb3+C#4+E4')):
            t.line(chords, f'{chord}:14 -:2' if i < 6 else stabs(chord).rstrip(' |'), hand, 16 + i, 0.13, side)
    chords = high(chords, 170)

    # Il canto: la stessa campanella, quasi alla sua altezza vera.
    def lead(name, seconds):
        x = tail(bell(name, 2.4, 1.7, spark=1.8), min(2.4, seconds + 0.9))
        # Un'ottava sotto, piano: dà corpo a una nota che da sola sarebbe un filo.
        body = tail(bell(re.sub(r'\d', lambda m: str(int(m[0]) - 1), name), 2.4, 1.8), min(1.2, seconds + 0.25))
        x[: len(body)] += body[: len(x)] * 0.55
        return x

    song = (
        "A5:3! C6:1 D6:6! C6:2 A5:2 G5:2 | A5:6! -:2 F5:2 G5:2 A5:4 | D6:3! C6:1 A5:6 F5:2 G5:2 A5:2 | G5:3! Bb5:1 A5:6 G5:2 E5:4 |"
        "D5:2 F5:2 A5:6! C6:2 D6:4 | E6:3! D6:1 C6:6 A5:2 G5:4 | A5:3! G5:1 F5:4 D5:2 F5:2 A5:4 | G5:3! Bb5:1 E5:4 A5:4 C#6:4"
    )
    under = (
        "F5:3 A5:1 A5:6 A5:2 F5:2 E5:2 | F5:6 -:2 D5:2 E5:2 F5:4 | F5:3 F5:1 D5:6 D5:2 D5:2 F5:2 | E5:4 C#5:6 Bb4:2 G4:4 |"
        "A4:2 D5:2 F5:6 A5:2 A5:4 | G5:3 G5:1 E5:6 E5:2 D5:4 | F5:3 D5:1 D5:4 C5:2 D5:2 F5:4 | -:16"
    )
    calm = "D6:8! Bb5:4 A5:4 | A5:6! G5:2 E5:8 | C6:8! A5:4 G5:4 | F5:12! -:4 | Bb5:8! G5:4 E5:4 | C#6:8! Bb5:4 G5:4 | A5:12! -:4 | G5:4 E5:4 C#5:8"
    melody = t.track()
    t.line(melody, song, lead, 8, 0.15, 0.12)
    t.line(melody, song.rsplit('|', 1)[0] + '| G5:3! Bb5:1 E5:4 -:8', lead, 24, 0.15, 0.16)
    t.line(melody, under, lambda n, s: tail(bell(n, 2.4, 1.5, spark=1.4), min(1.6, s + 0.6)), 24, 0.09, -0.45)
    t.line(melody, calm, lead, 16, 0.12, 0.05)
    # Carillon del respiro: gli accordi sgranati.
    for i, chord in enumerate(('G5 Bb5 D6 A5', 'G5 Bb5 D6 E6', 'E5 A5 C6 G5', 'F5 A5 D6 C6', 'E5 G5 Bb5 D6', 'E5 G5 Bb5 C#6')):
        a, b, c, d = chord.split()
        t.line(melody, ' '.join(f"{n}:1'" for n in (a, b, c, d, c, b, a, c, d, c, b, a, b, c, d, b)), lambda n, s: tail(bell(n, 2.4, 1.2, spark=1.6), 0.5), 16 + i, 0.05, 0.45 if i % 2 else -0.45)

    # Segni di scena: il campanello della macchina da scrivere a fine riga, il carrello che torna, il vento che annuncia.
    scene = t.track()
    ding = tail(high(speed(sample('medal_ring'), 2 ** (-14 / 12)), 900), 0.9)
    carriage = tail(high(speed(sample('mic_switch'), 1.2), 300), 0.35)
    for bar in (3, 11, 19, 27):
        t.put(scene, ding, t.at(bar, 14), 0.13, 0.4)
        t.put(scene, carriage, t.at(bar, 15), 0.11, -0.4)
    t.put(scene, ding, t.at(31, 10), 0.2, 0.0)
    t.put(scene, carriage, t.at(31, 12), 0.2, -0.5)
    page = tail(high(speed(sample('paper_slide_01'), 0.9), 500), 0.45)
    t.put(scene, page, t.at(31, 14), 0.26, 0.4)
    gust = high(sample('wind_gust'), 500)
    gust = gust[: int(t.step * 16)]
    rise = np.linspace(0, 1, len(gust)) ** 2.2
    t.put(scene, gust * rise, t.at(23, 0), 0.32, 0.0)
    t.put(scene, tail(low(sample('moon_fall'), 700), 1.2), t.at(24, 0), 0.4)
    t.put(scene, tail(low(sample('moon_fall'), 700), 1.2), t.at(0, 0), 0.3)

    hits = t.hits(kicks, walking)
    chords = t.pump(t.wow(chords, 7, 23), hits, 0.34, 0.24)
    low_end = t.pump(low_end, hits, 0.55, 0.16)
    melody = t.pump(t.wow(melody, 4, 29), hits, 0.14, 0.2)
    send = melody * 0.5 + chords * 0.28 + scene * 0.5
    space = t.room(send + drums * 0.05, 1.5, 6500)
    dub = t.echo(melody * 0.34 + scene * 0.16, 3, 0.46, 3600)
    drums = warm(drums, 1.15)
    finish(air(drums, 1500, 7.5) * 0.95 + low_end * 0.88 + air(chords + melody + scene + space * 0.5 + dub, 1500, 6.5), 'main_theme', folder)


# ---------------------------------------------------------------- lato B


def bsides_theme(folder):
    """Il lato B: 134 al minuto, passo spezzato, neon e metallo. Fa minore, trentadue battute, con un buco in mezzo dove cigola una porta."""
    t = Tape(bpm=134, bars=32, swing=0.565, seed=23)
    hole = range(16, 20)
    running = [b for b in range(32) if b not in hole]

    thump = speed(sample('wood_block'), 1.3)
    kick = tail(low(thump, 1400), 0.24)
    snap = tail(high(sample('ui_click_01'), 700), 0.03)
    kick[: len(snap)] += snap * 0.22
    kick = warm(kick, 2.2)
    clap = tail(high(sample('impact_cut'), 380), 0.12)
    klunk = tail(high(sample('explode_close')[: int(0.18 * SR)], 260), 0.15)
    relay = tail(high(sample('mode_chaos'), 420), 0.17)
    snare = np.zeros(max(len(clap), len(klunk), len(relay)))
    for x, gain in ((clap, 0.8), (klunk, 0.3), (relay, 0.7)):
        snare[: len(x)] += x * gain
    snare = warm(snare, 1.7)
    hats = [tail(high(speed(sample(n), r), 6200, 4), 0.04) for n, r in (('ui_confirm', 1.1), ('ui_click_02', 1.25), ('part_tap_02', 1.3), ('ui_confirm', 1.18))]
    open_hat = tail(high(speed(sample('paper_slide_02'), 1.9), 5200), 0.16)
    ticks = [tail(high(speed(sample(n), 1.3), 900), 0.07) for n in ('crown_tick_01', 'crown_tick_02', 'crown_tick_03')]
    glass = [tail(high(speed(sample(n), r), 700), 0.25) for n, r in (('glass_clink', 1.0), ('crystal_break', 0.84), ('glass_clink', 1.33))]
    bones = [tail(high(speed(sample('bone_crack'), r), 400), 0.2) for r in (0.7, 0.9, 1.15)]

    kicks = 'X.........x.....|X.....x...x.....|X.........x..x..|X..x......x...x.'
    drums = t.track()
    t.drum(drums, [kick], kicks, 1.0, loose=0.4, bars=running)
    t.drum(drums, [snare], '....X.......X...|....X.......X..o|....X.......X...|....X..o.o..X.oo', 0.6, loose=0.8, bars=running)
    t.drum(drums, hats, 'o.X.o.Xoo.X.o.Xo|o.X.ooX.o.Xoo.X.', 0.21, 0.3, loose=1.0, bars=running)
    t.drum(drums, [open_hat], '..............x.|......x.........', 0.26, -0.3, bars=running)
    t.drum(drums, ticks, '.x.o.xo..x.o.x.o', 0.15, -0.5, loose=1.0)
    t.drum(drums, glass, '................|...........x....|................|......x....x..x.', 0.15, 0.55, bars=running)
    t.drum(drums, bones, '................|................|.............x..|................', 0.22, -0.45, bars=running)
    # Fine giro: lo stesso colpo ripetuto sempre più fitto, come un nastro che s'incanta.
    for bar in (7, 15, 31):
        for i in range(8):
            x = tail(high(speed(snare, 1 + i * 0.07), 300), 0.05)
            t.put(drums, x, (bar * 16 + 12 + i * 0.5) * t.step, 0.18 + i * 0.035, -0.5 + i * 0.14)

    # Basso: il neon. Il filtro si apre a scatti.
    cuts = [240, 420, 900, 340, 1500, 300, 620, 260]
    turn = [0]

    def buzz(name, seconds):
        cut = cuts[turn[0] % len(cuts)]
        turn[0] += 1
        x = neon(name, seconds * 0.94 + 0.03, cut).copy()
        edge = 160
        x[:edge] *= np.linspace(0, 1, edge)
        x[-900:] *= np.linspace(1, 0, 900)
        return warm(x, 1.8)

    def deep(name, seconds):
        x = tail(bell(name, 2.4, 1.6), seconds + 0.04)
        return low(x, 260) * np.minimum(1, np.arange(len(x)) / 120)

    root = (
        "F1:3! -:3 F1:2 -:2 F2:1 -:1 Ab1:2 C2:2 | F1:3! -:5 Eb2:2 -:2 C2:2 Ab1:2 |"
        "Db2:3! -:3 Db2:2 -:2 Ab2:1 -:1 F2:2 Db2:2 | C2:3! -:3 C2:2 -:2 Bb1:2 G1:2 E1:2"
    )
    dark = (
        "Bb1:3! -:3 Bb1:2 -:2 F2:1 -:1 Db2:2 Bb1:2 | Eb2:3! -:5 Bb1:2 -:2 G1:2 Eb2:2 |"
        "Ab1:3! -:3 Ab1:2 -:2 Eb2:1 -:1 C2:2 Ab1:2 | C2:3! -:3 G1:2 -:2 E2:2 Db2:2 C2:2"
    )
    bass, sub = t.track(), t.track()
    for bar, score in ((0, root), (4, root), (8, root), (12, dark), (20, root), (24, root), (28, dark)):
        t.line(bass, score, buzz, bar, 0.34, loose=0.8)
        t.line(sub, score, deep, bar, 0.5, loose=0.8)
    for i, name in enumerate(('F1', 'F1', 'Db2', 'C2')):
        t.line(sub, f'{name}:15 -:1', deep, 16 + i, 0.42)

    # Accordi di metallo, spezzati dal passo.
    def pad(cents):
        return lambda name, seconds: tail(bell(name, 2.6, 2.6, cents, 1.4), seconds + 0.08)

    def glow(cents):
        """Lo stesso accordo senza attacco: si apre piano."""
        def voice(name, seconds):
            x = tail(bell(name, 2.4, 1.4, cents), seconds + 0.5)
            return x * np.minimum(1, np.arange(len(x)) / 9000)
        return voice

    FM, DB, C7 = 'Ab3+C4+Eb4+G4', 'F3+Ab3+C4+Eb4', 'Bb3+Db4+E4+G4'
    BB, EB, AB = 'Ab3+Db4+F4+Bb4', 'G3+Bb3+Db4+F4', 'G3+C4+Eb4+Bb4'
    chop = lambda c: f"-:2 {c}:1 -:3 {c}:1' -:2 {c}:2 -:1 {c}:1' -:3 | "
    chords = t.track()
    for cents, side in ((-6, -0.75), (6, 0.75)):
        for bar, loop in ((0, (FM, FM, DB, C7)), (4, (FM, FM, DB, C7)), (8, (FM, FM, DB, C7)), (12, (BB, EB, AB, C7)), (20, (FM, FM, DB, C7)), (24, (FM, FM, DB, C7)), (28, (BB, EB, AB, C7))):
            t.line(chords, ''.join(chop(c) for c in loop).rstrip(' |'), pad(cents), bar, 0.13, side)
        for i, c in enumerate((FM, FM, DB, C7)):
            t.line(chords, f'{c}:15 -:1', glow(cents), 16 + i, 0.15, side)
    chords = high(chords, 180)

    # Il gancio: campanella e vetro, a singhiozzo.
    def lead(name, seconds):
        return tail(bell(name, 2.4, 2.4, spark=2.2), min(1.4, seconds + 0.5))

    hook = (
        "C6:1! -:1 Ab5:1 C6:2 -:1 Eb6:2! C6:1 -:1 Bb5:2 Ab5:2 F5:2 | G5:3! -:1 Ab5:1 G5:1 F5:2 -:2 C5:2 Eb5:2 F5:2 |"
        "Ab5:1! -:1 F5:1 Ab5:2 -:1 C6:2! Ab5:1 -:1 F5:2 Eb5:2 C5:2 | E5:3! -:1 G5:2 Bb5:2 -:2 Db6:2 C6:2 G5:2"
    )
    turnaround = (
        "F6:3! -:1 Db6:2 C6:2 -:2 Bb5:2 Ab5:2 F5:2 | G5:3! -:1 Bb5:2 Db6:2 -:2 Eb6:2 Db6:2 Bb5:2 |"
        "C6:3! -:1 Eb6:2 C6:2 -:2 Bb5:2 G5:2 Eb5:2 | E5:2 G5:2 Bb5:2 Db6:2 C6:4! -:4"
    )
    melody = t.track()
    for bar, score in ((8, hook), (12, turnaround), (24, hook), (28, turnaround)):
        t.line(melody, score, lead, bar, 0.115, 0.1, loose=1.5)
    for i, notes in enumerate(('F5 Ab5 C6 G5', 'F5 Ab5 C6 Eb6', 'F5 Ab5 C6 Eb6', 'E5 G5 Bb5 Db6')):
        a, b, c, d = notes.split()
        for bar in (16 + i, 20 + i):
            t.line(melody, ' '.join(f"{n}:1'" for n in (a, c, b, d, a, c, b, d, c, a, d, b, c, a, d, c)), lambda n, s: tail(bell(n, 2.4, 1.6, spark=1.8), 0.32), bar, 0.055, 0.4 if bar % 2 else -0.4, loose=1.0)

    scene = t.track()
    creak = high(speed(sample('lantern_door'), 0.8), 180)
    t.put(scene, tail(creak, 0.6), t.at(16, 6), 0.34, -0.5)
    t.put(scene, tail(high(speed(sample('lantern_door'), 0.62), 160), 0.8), t.at(18, 4), 0.3, 0.5)
    for bar in (16, 17, 18, 19):
        t.put(scene, tail(high(sample('dial_click'), 500), 0.06), t.at(bar, 0), 0.3)
        t.put(scene, tail(high(speed(sample('dial_click'), 0.8), 500), 0.06), t.at(bar, 8), 0.2)
    gust = high(np.concatenate([sample('wind_gust'), sample('wind_gust')[::-1]]), 420)[: int(t.step * 32)]
    t.put(scene, gust * np.linspace(0, 1, len(gust)) ** 2, t.at(18, 0), 0.34)
    fall = tail(low(sample('moon_fall'), 900), 1.4)
    for bar in (0, 8, 20, 24):
        t.put(scene, fall, t.at(bar, 0), 0.42)
    t.put(scene, tail(high(speed(sample('medal_ring'), 2 ** (-11 / 12)), 900), 0.8), t.at(15, 12), 0.14, 0.4)

    hits = t.hits(kicks, running)
    chords = t.pump(t.wow(chords, 9, 31), hits, 0.42, 0.2)
    bass = t.pump(high(bass, 95), hits, 0.6, 0.15)
    sub = t.pump(sub, hits, 0.7, 0.15)
    melody = t.pump(melody, hits, 0.16, 0.16)
    space = t.room(melody * 0.45 + chords * 0.4 + scene * 0.6 + drums * 0.06, 1.25, 7200)
    dub = t.echo(melody * 0.4 + chords * 0.18 + scene * 0.2, 3, 0.5, 4200)
    drums = warm(drums, 1.35)
    finish(air(drums, 1800, 2.0) * 0.95 + bass + sub + air(chords + melody + scene + space * 0.5 + dub, 1500, 3.0), 'bsides_theme', folder)


if __name__ == '__main__':
    args = sys.argv[1:]
    folder = Path(args[args.index('--wav') + 1]) if '--wav' in args else Path('/tmp')
    wanted = [a for a in args if a in ('main', 'bsides')] or ['main', 'bsides']
    if 'main' in wanted:
        main_theme(folder)
    if 'bsides' in wanted:
        bsides_theme(folder)
