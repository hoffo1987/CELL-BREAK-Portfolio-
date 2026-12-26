import type { CSSProperties, ReactNode } from 'react';
import { Pencil, type Point } from './pencil';
import { SHAPES, VOICES } from './voices';

/**
 * Le tavole a matita del copione, una per battuta: disegnano ciò che la frase dice, e le loro parti indicano la stessa cosa in sala.
 * Sono schizzi, non informazioni: chi non li vede ha già letto tutto nel testo.
 */

type Ink = 'lead' | 'thin' | 'tone' | 'red' | 'blue';

/** Un tratto di matita: si disegna da solo la prima volta che la tavola si vede. `after` = quando parte, in millisecondi. */
function Stroke({ d, as = 'lead', after = 0 }: { d: string; as?: Ink; after?: number }) {
  return <path className={`vx-${as}`} d={d} pathLength={1} style={{ '--after': `${after}ms` } as CSSProperties} />;
}

type ScrawlProps = { x: number; y: number; children: ReactNode; isInk?: boolean; anchor?: 'start' | 'middle' | 'end'; size?: number };
/** Una parola scritta a mano sulla tavola. Le parole sono sempre quelle del testo lì sopra. */
function Scrawl({ x, y, children, isInk = false, anchor = 'start', size = 30 }: ScrawlProps) {
  return (
    <text className={isInk ? 'vx-scrawl vx-ink' : 'vx-scrawl'} x={x} y={y} textAnchor={anchor} fontSize={size}>
      {children}
    </text>
  );
}

/** Parte di una tavola che indica una cosa della scena. Il rettangolo prende il puntatore anche fra un tratto e l'altro. */
function Part({ cue, at: [x, y, w, h], children }: { cue: string; at: readonly [number, number, number, number]; children: ReactNode }) {
  return (
    <g data-cue={cue}>
      <rect className="vx-hit" x={x} y={y} width={w} height={h} />
      {children}
    </g>
  );
}

const Drawing = ({ w, h, children }: { w: number; h: number; children: ReactNode }) => (
  <svg className="vx-drawing" viewBox={`0 0 ${w} ${h}`}>
    {children}
  </svg>
);

/** Punta di freccia in `(x, y)`, che guarda dalla parte di `angle` (gradi, 0 = a destra). */
const tip = (hand: Pencil, x: number, y: number, angle: number, size = 9): string => {
  const wing = (turn: number): Point => {
    const a = ((angle + 180 + turn) * Math.PI) / 180;
    return [x + Math.cos(a) * size, y + Math.sin(a) * size];
  };
  return hand.poly([wing(28), [x, y], wing(-28)]);
};

/** Quanto è forte la voce lungo una battuta: sillabe di altezze diverse. */
const said = (peaks: readonly number[]) => (t: number): number => {
  const at = t * peaks.length;
  const i = Math.min(peaks.length - 1, Math.floor(at));
  return peaks[i]! * Math.sin((at - i) * Math.PI) ** 0.6;
};
const MARTA = said([0.62, 1, 0.5, 0.86, 0.36, 0.95, 0.7, 0.4]);
const LEO = said([0.5, 0.9, 0.7, 1, 0.45, 0.6]);

// ------------------------------------------------------------------ 1. al leggio

const lectern = (() => {
  const hand = new Pencil(71);
  const box = (y: number): string => hand.box(528, y, 44, 36);
  const friend = (x: number, y: number, r: number): string =>
    hand.ring(x, y, r) +
    hand.curve([[x - r * 1.9, y + r * 3.6], [x - r * 1.3, y + r * 1.75], [x, y + r * 1.35], [x + r * 1.3, y + r * 1.75], [x + r * 1.9, y + r * 3.6]]);
  return {
    track: hand.voice(118, 46, 306, 66, MARTA),
    late: hand.voice(162, 132, 306, 58, MARTA),
    guides: hand.line([118, 8], [118, 106]) + hand.line([162, 78], [162, 170]) + hand.line([118, 46], [440, 46]) + hand.line([162, 132], [484, 132]),
    lectern:
      hand.poly([[18, 22], [66, 14], [74, 52], [26, 60]], true, 2) + hand.line([28, 32], [58, 27]) + hand.line([30, 41], [60, 36]) +
      hand.line([50, 57], [50, 88], 2) + hand.line([34, 90], [68, 89], 2),
    friends: friend(24, 124, 9) + friend(48, 116, 10.5) + friend(72, 125, 9),
    tone: hand.hatch([[34, 152], [40, 134], [48, 130], [58, 135], [66, 153]], 4.4) + hand.hatch([[20, 25], [66, 17], [67, 22], [21, 30]], 4),
    measure: hand.line([118, 90], [162, 90], 2) + tip(hand, 162, 90, 0) + tip(hand, 118, 90, 180),
    takes: box(8) + box(64) + box(120),
    // Le prime due non vanno: una scarabocchiata, una barrata.
    no: hand.curve([[526, 36], [540, 14], [544, 40], [556, 12], [560, 40], [574, 16]]) + hand.line([522, 60], [580, 104], 2) + hand.line([577, 60], [524, 105], 2),
    yes: hand.ring(550, 138, 37, 26, 1.12, 2),
  };
})();

function Lectern() {
  return (
    <Drawing w={600} h={176}>
      <Stroke d={lectern.guides} as="thin" />
      <Stroke d={lectern.lectern} />
      <Stroke d={lectern.friends} after={160} />
      <Stroke d={lectern.tone} as="tone" after={260} />
      <Stroke d={lectern.track} after={60} />
      <Stroke d={lectern.late} after={220} />
      <Stroke d={lectern.measure} as="red" after={330} />
      <Scrawl x={170} y={99}>
        0,4 s
      </Scrawl>
      <Part cue="take" at={[500, 0, 100, 176]}>
        <Stroke d={lectern.takes} after={90} />
        {[1, 2, 3].map((take) => (
          <Scrawl key={take} x={550} y={take * 56 - 17} anchor="middle" size={42} isInk>
            {take}
          </Scrawl>
        ))}
        <Stroke d={lectern.no} as="red" after={250} />
        <Stroke d={lectern.yes} as="red" after={330} />
      </Part>
    </Drawing>
  );
}

// ------------------------------------------------------------------ 2. aderenza

/** Le quattro misure, ognuna col suo segno. */
const MEASURES: readonly { cue: string; lead: string; thin?: string; red?: string }[] = (() => {
  const hand = new Pencil(29);
  const beats = [16, 43, 70, 97, 124];
  const notes: readonly Point[] = [[8, 60], [26, 42], [44, 30], [62, 42], [80, 62], [98, 46], [116, 24], [134, 30]];
  return [
    {
      cue: 'ritmo',
      lead: beats.map((x) => hand.line([x, 58], [x, 74], 2)).join('') + beats.slice(1).map((x) => hand.arc(x - 13.5, 54, 13.5, 0.52, 0.98, 26)).join(''),
      thin: hand.line([6, 74], [134, 74]),
      red: hand.ring(83.5, 26, 4.5, 4.5, 2.2),
    },
    {
      cue: 'durata',
      lead: hand.voice(20, 38, 100, 46, said([0.8, 1, 0.6, 0.9])),
      thin: hand.line([20, 8], [20, 84]) + hand.line([120, 8], [120, 84]),
      red: hand.line([20, 76], [120, 76], 2) + tip(hand, 120, 76, 0) + tip(hand, 20, 76, 180),
    },
    {
      cue: 'melodia',
      lead: hand.curve(notes) + hand.curve(notes),
      thin: [22, 36, 50, 64].map((y) => hand.line([4, y], [136, y])).join(''),
      red: [notes[2]!, notes[4]!, notes[6]!].map(([x, y]) => hand.ring(x, y, 4.5, 4.5, 2)).join(''),
    },
    {
      cue: 'impronta',
      // Archi uno dentro l'altro, con le gambe che scendono e qualche interruzione: un polpastrello.
      lead: [6, 12, 18, 24, 30, 36].map((r, i) => {
        const leg = 20 - i * 1.5;
        const arch: Point[] = [
          [70 - r, 50 + leg], [70 - r * 1.02, 48], [70 - r * 0.72, 50 - r * 0.9], [70, 49 - r * 1.16],
          [70 + r * 0.72, 50 - r * 0.9], [70 + r * 1.02, 48], [70 + r * 0.96, 50 + leg * 0.8],
        ];
        return i % 2 ? hand.curve(arch.slice(0, 4)) + hand.curve([[70 + r * 0.42, 49.5 - r * 1.08], ...arch.slice(4)]) : hand.curve(arch);
      }).join('') + hand.curve([[48, 78], [60, 84], [76, 85], [90, 78]]),
    },
  ];
})();
const ruler = (() => {
  const hand = new Pencil(53);
  const x = (value: number): number => 18 + value * 5.28;
  return {
    body: hand.box(6, 8, 552, 40),
    ticks: Array.from({ length: 21 }, (_, i) => hand.line([x(i * 5), 8], [x(i * 5), i % 10 === 0 ? 26 : i % 2 === 0 ? 20 : 15])).join(''),
    // Il segno di chi corregge le bozze: una riga su tutto, e il ricciolo che vuol dire "via".
    out: hand.curve([[2, 34], [120, 27], [280, 32], [430, 24], [548, 29], [576, 22], [582, 9], [571, 5], [564, 16], [574, 34], [586, 47]], 1.4),
    x,
  };
})();

function Fit() {
  return (
    <>
      <div className="vx-cells">
        {MEASURES.map(({ cue, lead, thin, red }, i) => (
          <div key={cue} data-cue={cue}>
            <Drawing w={140} h={92}>
              {thin && <Stroke d={thin} as="thin" after={i * 60} />}
              <Stroke d={lead} after={i * 60} />
              {red && <Stroke d={red} as="red" after={150 + i * 60} />}
            </Drawing>
            <b>{cue}</b>
          </div>
        ))}
      </div>
      <div data-cue="tolto">
        <Drawing w={600} h={56}>
          <Stroke d={ruler.body} after={80} />
          <Stroke d={ruler.ticks} as="thin" after={160} />
          {[0, 50, 100].map((value) => (
            <Scrawl key={value} x={ruler.x(value)} y={45} anchor={value === 0 ? 'start' : value === 100 ? 'end' : 'middle'} isInk>
              {value}
            </Scrawl>
          ))}
          <Stroke d={ruler.out} as="red" after={300} />
        </Drawing>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ 3. filtri voce

const PROOFS = SHAPES.map((shape) => {
  const steps = 90;
  // Mezzo giro basta a riconoscerla, e i fili non si impastano.
  const points = Array.from({ length: steps + 1 }, (_, i) => `${(4 + (i / steps) * 40).toFixed(1)} ${(22 - shape((i / steps) * 0.5) * 15).toFixed(1)}`);
  return `M${points.join('L')}`;
});
const RINGS = Array.from({ length: VOICES }, (_, i) => new Pencil(400 + i * 17, 1.4).ring(24, 22, 25, 24, 1.14, 2.4));

/** Due voci, una grave e una acuta: a sinistra lo spostamento uguale per tutti, a destra l'altezza che si vuole raggiungere. */
const pitch = (() => {
  const hand = new Pencil(173);
  const voice = (x: number, y: number): string => hand.ring(x, y, 5, 5, 2);
  const lift = (x: number, from: number, to: number): string =>
    hand.line([x + 13, from], [x + 46, to], 2) + tip(hand, x + 46, to, (Math.atan2(to - from, 33) * 180) / Math.PI, 8);
  const staff = (x: number): string => [14, 34, 54, 74].map((y) => hand.line([x, y], [x + 176, y])).join('');
  return {
    staves: staff(48) + staff(372),
    voices: voice(84, 72) + voice(164, 38) + voice(408, 72) + voice(488, 38),
    fixed: lift(84, 70, 40) + lift(164, 36, 6),
    out: hand.line([40, 86], [232, 2], 2) + hand.line([44, 4], [230, 88], 2),
    goal: Array.from({ length: 9 }, (_, i) => hand.line([376 + i * 20, 24], [387 + i * 20, 24])).join('') + hand.ring(566, 24, 11, 9, 1.8),
    free: lift(408, 69, 27) + lift(488, 36, 25),
  };
})();

/** Provini a contatto: una forma per fotogramma, e la matita grassa cerchia quella che gira attorno alla capsula. */
function Proofs({ voice }: { voice: number }) {
  return (
    <>
      <div className="vx-proofs">
        {PROOFS.map((wave, i) => (
          <div key={wave} data-cue={`voce-${i}`} data-on={i === voice || undefined}>
            <svg viewBox="0 0 48 44">
              <path className="vx-wave" d={wave} />
              <path className="vx-pick" d={RINGS[i]} pathLength={1} />
            </svg>
            {i === 0 && <b>caverna</b>}
            {i === VOICES - 1 && <b>megafono</b>}
          </div>
        ))}
      </div>
      <Drawing w={600} h={92}>
        <Stroke d={pitch.staves} as="thin" />
        <Stroke d={pitch.voices} after={90} />
        <Stroke d={pitch.fixed} after={180} />
        <Stroke d={pitch.free} after={180} />
        <Stroke d={pitch.out} as="red" after={330} />
        <Stroke d={pitch.goal} as="red" after={330} />
      </Drawing>
    </>
  );
}

// ------------------------------------------------------------------ 4. proiezione

const FRAMES: readonly { cue: string; label: string; lead: string; tone?: string; thin?: string; red?: string; count?: number }[] = (() => {
  const hand = new Pencil(137);
  const frame = (): string => hand.box(5, 5, 130, 82);
  const lines = (rows: readonly (readonly [number, number])[]): string => rows.map(([y, w]) => hand.voice(70 - w / 2, y, w, 6, () => 0.8, 2.6)).join('');
  return [
    {
      cue: 'conto',
      label: 'conto',
      lead: frame() + hand.ring(70, 46, 35) + hand.ring(70, 46, 29),
      thin: hand.line([8, 46], [36, 46]) + hand.line([104, 46], [132, 46]) + hand.line([70, 8], [70, 18]) + hand.line([70, 75], [70, 84]),
      tone: hand.hatch([[70, 46], [70, 14], [84, 17], [96, 27], [101, 40]], 4.6),
      red: hand.line([82, 43], [103, 37], 2),
      count: 3,
    },
    {
      cue: 'barra',
      label: 'barra',
      lead: frame() + hand.line([82, 7], [82, 85], 2) + hand.line([88, 7], [88, 85], 2),
      tone: hand.hatch([[56, 8], [80, 8], [80, 84], [56, 84]], 7, 0),
      red: hand.line([96, 46], [126, 46], 2) + tip(hand, 126, 46, 0),
    },
    {
      cue: 'sottotitoli',
      label: 'sottotitoli',
      lead: frame() + hand.ring(70, 32, 13, 15) + hand.curve([[34, 66], [42, 54], [60, 50], [70, 53], [80, 50], [98, 54], [106, 66]]),
      tone: hand.hatch([[58, 26], [62, 18], [72, 16], [82, 22], [82, 28], [70, 24]], 3.6),
      red: hand.voice(38, 76, 64, 7, () => 0.85, 2.6),
    },
    {
      cue: 'titoli',
      label: 'titoli di coda',
      lead: frame() + lines([[18, 52], [32, 30], [42, 66], [56, 26], [66, 58], [78, 38]]),
      red: hand.line([120, 74], [120, 22], 2) + tip(hand, 120, 22, -90),
    },
  ];
})();

/** Alla fine tutto finisce in un video: la freccia raccoglie i quattro quadri. */
const saved = (() => {
  const hand = new Pencil(149);
  return {
    gather:
      hand.curve([[70, 4], [72, 22], [96, 34], [220, 37], [360, 36], [474, 37]]) + hand.curve([[222, 4], [224, 20], [240, 34]]) +
      hand.curve([[376, 4], [378, 20], [394, 34]]) + tip(hand, 476, 37, 2, 11),
    tape: hand.box(490, 12, 74, 48),
    play: hand.poly([[518, 24], [540, 36], [518, 48]], true, 2),
  };
})();

function Showing() {
  return (
    <>
      <div className="vx-cells">
        {FRAMES.map(({ cue, label, lead, thin, tone, red, count }, i) => (
          <div key={cue} data-cue={cue}>
            <Drawing w={140} h={92}>
              {thin && <Stroke d={thin} as="thin" after={i * 60} />}
              {tone && <Stroke d={tone} as="tone" after={120 + i * 60} />}
              <Stroke d={lead} after={i * 60} />
              {red && <Stroke d={red} as="red" after={160 + i * 60} />}
              {count && (
                <Scrawl x={69} y={64} anchor="middle" size={58} isInk>
                  {count}
                </Scrawl>
              )}
            </Drawing>
            <b>{label}</b>
          </div>
        ))}
      </div>
      <Drawing w={600} h={66}>
        <Stroke d={saved.gather} as="thin" after={260} />
        <Stroke d={saved.tape} after={300} />
        <Stroke d={saved.play} as="red" after={330} />
      </Drawing>
    </>
  );
}

// ------------------------------------------------------------------ 5. sala montaggio

const cutting = (() => {
  const hand = new Pencil(211);
  /** Una battuta sul foglio: il nome al centro, due righe sotto. */
  const speech = (y: number): string =>
    hand.voice(419, y, 34, 7, () => 0.9, 2.6) + hand.voice(392, y + 14, 90, 6, () => 0.75, 2.6) + hand.voice(392, y + 25, 66, 6, () => 0.75, 2.6);
  return {
    mixedA: hand.voice(4, 66, 138, 96, MARTA),
    mixedB: hand.voice(8, 66, 132, 72, LEO),
    cut: Array.from({ length: 9 }, (_, i) => hand.line([161, 10 + i * 13], [161, 17 + i * 13])).join(''),
    scissors: hand.line([152, 152], [166, 122], 2) + hand.line([170, 152], [156, 122], 2) + hand.ring(147, 160, 8, 9) + hand.ring(175, 160, 8, 9),
    laneA: hand.voice(186, 36, 144, 56, MARTA),
    laneB: hand.voice(186, 100, 144, 56, LEO),
    rails: hand.line([180, 36], [336, 36]) + hand.line([180, 100], [336, 100]),
    arrows: hand.curve([[340, 40], [351, 42], [361, 49]]) + tip(hand, 363, 50, 26) + hand.curve([[340, 98], [351, 96], [361, 89]]) + tip(hand, 363, 88, -26),
    sheet: hand.poly([[372, 8], [492, 5], [496, 174], [376, 177]], true, 2) + hand.ring(382, 32, 2.6) + hand.ring(383, 92, 2.6) + hand.ring(384, 152, 2.6),
    marta: speech(26),
    leo: speech(76),
    gap: hand.poly([[392, 130], [478, 129], [479, 156], [393, 157]], true),
    // Il cursore di chi monta insieme a te: il nome resta fuori dal foglio anche sul telefono, dove le scritte sono più grandi.
    cursor: hand.poly([[458, 142], [460, 168], [467, 161], [473, 173], [479, 170], [473, 158], [482, 156]], true, 2),
  };
})();

function Cutting() {
  return (
    <Drawing w={600} h={182}>
      <Part cue="taglio" at={[0, 0, 180, 182]}>
        <Stroke d={cutting.mixedA} />
        <Stroke d={cutting.mixedB} as="blue" after={60} />
        <Stroke d={cutting.cut} as="red" after={180} />
        <Stroke d={cutting.scissors} after={180} />
      </Part>
      <Part cue="voci" at={[180, 0, 160, 182]}>
        <Stroke d={cutting.rails} as="thin" after={160} />
        <Stroke d={cutting.laneA} after={200} />
        <Stroke d={cutting.laneB} as="blue" after={240} />
      </Part>
      <Part cue="trascrizione" at={[340, 0, 160, 118]}>
        <Stroke d={cutting.arrows} as="thin" after={260} />
        <Stroke d={cutting.sheet} after={140} />
        <Stroke d={cutting.marta} after={280} />
        <Stroke d={cutting.leo} as="blue" after={320} />
      </Part>
      <Part cue="claude" at={[372, 118, 228, 64]}>
        <Stroke d={cutting.gap} as="thin" after={300} />
        <Stroke d={cutting.cursor} as="red" after={330} />
        <Scrawl x={502} y={173}>
          Claude
        </Scrawl>
      </Part>
    </Drawing>
  );
}

// ------------------------------------------------------------------ 6. la casa 3D

const house = (() => {
  const hand = new Pencil(313);
  /** Punto di fuga: gli occhi di chi cammina. */
  const [vx, vy] = [318, 92];
  /** Un punto di un muro a `k` ingrandimenti dal fondo: `side` -1 = sinistra, `up` in altezze da terra (0) agli occhi (1.6 m). */
  const wall = (side: number, k: number, metres: number): Point => [vx + side * 40 * k, vy + (1.6 - metres) * 22.5 * k];
  const W = 600;
  const H = 210;
  /** Taglia un segmento al bordo del foglio. */
  const inside = ([x0, y0]: Point, [x1, y1]: Point): [Point, Point] | null => {
    let [a, b] = [0, 1];
    for (const [p, q] of [[x0 - x1, x0], [x1 - x0, W - x0], [y0 - y1, y0], [y1 - y0, H - y0]] as const) {
      if (p === 0 && q < 0) return null;
      if (p < 0) a = Math.max(a, q / p);
      else if (p > 0) b = Math.min(b, q / p);
    }
    const on = (t: number): Point => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
    return a < b ? [on(a), on(b)] : null;
  };
  const draw = (points: readonly Point[], isClosed = false, passes = 1): string =>
    points
      .slice(0, isClosed ? undefined : -1)
      .map((point, i) => {
        const cut = inside(point, points[(i + 1) % points.length]!);
        return cut ? hand.line(cut[0], cut[1], passes) : '';
      })
      .join('');
  const bays = [[5.5, 3.6], [2.6, 2.14], [1.72, 1.5], [1.28, 1.16]] as const;
  const door = (side: number, [near, far]: readonly [number, number]): string =>
    draw([wall(side, near, 0), wall(side, near, 2.05), wall(side, far, 2.05), wall(side, far, 0)], false, near > 4 ? 2 : 1);
  const lamp = (side: number, [near, far]: readonly [number, number]): readonly Point[] => {
    const [a, b] = [near * 0.72 + far * 0.28, near * 0.28 + far * 0.72];
    return [wall(side, a, 2.2), wall(side, a, 2.36), wall(side, b, 2.36), wall(side, b, 2.2)];
  };
  const others = bays.slice(1);
  const [nx, ny] = wall(1, 4.6, 1.25);
  const [lx, ly] = wall(-1, 4.5, 2.28);
  return {
    // Spigoli del corridoio, parete in fondo con la porta e l'oblò.
    room:
      draw([wall(-1, 1, 2.6), wall(-1, 9, 2.6)]) + draw([wall(1, 1, 2.6), wall(1, 9, 2.6)]) + draw([wall(-1, 1, 0), wall(-1, 9, 0)]) +
      draw([wall(1, 1, 0), wall(1, 9, 0)]) + draw([wall(-1, 1, 0), wall(-1, 1, 2.6), wall(1, 1, 2.6), wall(1, 1, 0)], true),
    end: hand.poly([[vx - 12, vy + 36], [vx - 12, vy - 11], [vx + 12, vy - 11], [vx + 12, vy + 36]]) + hand.ring(vx, vy + 3, 4),
    doors: others.map((bay) => door(-1, bay) + door(1, bay)).join(''),
    floor: [1.35, 1.8, 2.45, 3.3].map((k) => draw([wall(-1, k, 0), wall(1, k, 0)])).join(''),
    left: door(-1, bays[0]) + hand.ring(...wall(-1, 3.85, 1), 3.4),
    // Ombra sul muro di sinistra e sul soffitto, passatoia a terra.
    leftTone:
      hand.hatch([wall(-1, 5.4, 2), wall(-1, 3.7, 2), wall(-1, 3.7, 0.36), [wall(-1, 5.4, 0)[0], H - 4]], 9, -62) +
      hand.hatch([wall(-1, 3.4, 2.5), wall(-1, 2.8, 2.5), wall(-1, 2.8, 0.1), wall(-1, 3.4, 0.1)], 7, -62),
    runner: draw([[vx - 11, vy + 36], [vx - 76, vy + 36 * 3.6]]) + draw([[vx + 11, vy + 36], [vx + 76, vy + 36 * 3.6]]),
    leftLamp: draw(lamp(-1, bays[0]), true, 2),
    glow: hand.hatch(lamp(-1, bays[0]), 4.4, 12) + Array.from({ length: 9 }, (_, i) => {
      const a = (0.02 + (i / 8) * 0.96) * Math.PI * 2;
      return hand.line([lx + Math.cos(a) * 34, ly + Math.sin(a) * 19], [lx + Math.cos(a) * 46, ly + Math.sin(a) * 27]);
    }).join(''),
    farGlow: others.map((bay, i) => hand.hatch(lamp(-1, bay), 2.2, 0) + (i !== 1 ? hand.hatch(lamp(1, bay), 2.2, 0) : '')).join(''),
    right: door(1, bays[0]) + hand.ring(...wall(1, 3.85, 1), 3.4),
    rightLamp: draw(lamp(1, bays[0]), true, 2),
    // Tre colpi con le nocche.
    knock:
      hand.line([nx - 22, ny - 16], [nx - 36, ny - 26], 2) + hand.line([nx - 26, ny], [nx - 44, ny], 2) + hand.line([nx - 22, ny + 16], [nx - 36, ny + 26], 2) +
      hand.ring(nx - 4, ny, 9, 9, 1.6),
  };
})();

function House() {
  return (
    <Drawing w={600} h={210}>
      <Stroke d={house.room} />
      <Stroke d={house.floor + house.runner} as="thin" after={60} />
      <Stroke d={house.end} after={90} />
      <Stroke d={house.doors} after={120} />
      <Stroke d={house.farGlow} as="red" after={330} />
      <Part cue="rossa" at={[0, 0, 200, 210]}>
        <Stroke d={house.left} after={60} />
        <Stroke d={house.leftTone} as="tone" after={180} />
        <Stroke d={house.leftLamp} after={180} />
        <Stroke d={house.glow} as="red" after={330} />
      </Part>
      <Part cue="bussa" at={[430, 0, 170, 210]}>
        <Stroke d={house.right} after={60} />
        <Stroke d={house.rightLamp} after={180} />
        <Stroke d={house.knock} as="red" after={330} />
      </Part>
    </Drawing>
  );
}

// ------------------------------------------------------------------ 7. il rullo

const booth = (() => {
  const hand = new Pencil(97);
  const spokes = Array.from({ length: 5 }, (_, i) => {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    return hand.ring(70 + Math.cos(a) * 20, 48 + Math.sin(a) * 20, 6.5);
  }).join('');
  const heads: readonly Point[] = [[318, 150], [352, 144], [388, 151], [424, 143], [462, 150], [500, 145]];
  const body = ([x, y]: Point): Point[] => [[x - 21, 186], [x - 16, y + 18], [x - 9, y + 12], [x, y + 11], [x + 9, y + 12], [x + 16, y + 18], [x + 21, 186]];
  const lens: Point = [156, 108];
  return {
    machine:
      hand.box(48, 88, 84, 44) + hand.box(132, 98, 22, 20) + hand.line([70, 132], [54, 184], 2) + hand.line([110, 132], [126, 184], 2) +
      hand.line([60, 166], [120, 166]) + hand.line([70, 80], [78, 90], 2) + hand.ring(112, 110, 9),
    tone: hand.hatch([[48, 88], [66, 88], [66, 132], [48, 132]], 4.6) + hand.hatch([[132, 108], [154, 108], [154, 118], [132, 118]], 3.4),
    rim: hand.ring(70, 48, 36) + hand.ring(70, 48, 33),
    spokes: spokes + hand.ring(70, 48, 5, 5, 2),
    film: hand.curve([[104, 56], [112, 74], [104, 88]]),
    beam: hand.line(lens, [556, 14]) + hand.line(lens, [556, 168]),
    rays: Array.from({ length: 9 }, (_, i) => {
      const y = 14 + ((i + 1) / 10) * 154;
      const at = (k: number): Point => [lens[0] + (556 - lens[0]) * k, lens[1] + (y - lens[1]) * k];
      return hand.line(at(0.16 + (i % 3) * 0.13), at(0.72 + ((i * 7) % 4) * 0.07));
    }).join(''),
    screen: hand.poly([[556, 10], [592, 22], [592, 158], [556, 172]], true, 2),
    heads: heads.map(([x, y]) => hand.ring(x, y, 9.5, 11) + hand.curve(body([x, y]))).join(''),
    shade: heads.map(([x, y]) => hand.hatch(body([x, y]), 4.2, -52) + hand.hatch([[x - 8, y - 6], [x + 6, y - 9], [x + 9, y + 4], [x - 4, y + 10]], 4)).join(''),
  };
})();

function Reel() {
  return (
    <Drawing w={600} h={190}>
      <Part cue="platea" at={[290, 128, 240, 62]}>
        <Stroke d={booth.shade} as="tone" after={260} />
        <Stroke d={booth.heads} after={200} />
      </Part>
      <Part cue="proiettore" at={[40, 86, 130, 104]}>
        <Stroke d={booth.beam} as="red" after={240} />
        <Stroke d={booth.rays} as="thin" after={300} />
        <Stroke d={booth.screen} after={120} />
        <Stroke d={booth.machine} />
        <Stroke d={booth.tone} as="tone" after={180} />
      </Part>
      <Part cue="rullo" at={[30, 6, 82, 80]}>
        <Stroke d={booth.rim} after={60} />
        <Stroke d={booth.film} after={160} />
        <g className="vx-reel">
          <Stroke d={booth.spokes} after={120} />
        </g>
      </Part>
    </Drawing>
  );
}

// ------------------------------------------------------------------

const BOARDS = [Lectern, Fit, null, Showing, Cutting, House, Reel] as const;

/** La tavola della battuta `index`. `voice` = quale forma sta girando attorno alla capsula. */
export function Board({ index, voice }: { index: number; voice: number }) {
  const Sketch = BOARDS[index];
  return (
    <div className="vx-board" data-reveal aria-hidden="true">
      {index === 2 ? <Proofs voice={voice} /> : Sketch ? <Sketch /> : null}
    </div>
  );
}

// ------------------------------------------------------------------ a margine

/** Tre appunti a margine, uno per racconto. */
const DOODLES = (() => {
  const hand = new Pencil(509);
  /** La sala in due tratti: il telo e le file. */
  const room = (x: number, y: number): string =>
    hand.box(x, y, 26, 14) + hand.line([x - 1, y + 19], [x + 27, y + 19]) + hand.line([x - 3, y + 23], [x + 29, y + 23]);
  const spots = Array.from({ length: 6 }, (_, i): Point => [6 + (i % 3) * 38, 4 + Math.floor(i / 3) * 32]);
  const bars = (x: number, count: number): string => Array.from({ length: count }, (_, i) => hand.line([x + i * 6, 12], [x + i * 6 + 1, 36])).join('');
  const tally = (x: number): string => bars(x, 4) + hand.line([x - 5, 32], [x + 24, 15]);
  return [
    // Sei volte a occhio, tutte e sei cancellate.
    { h: 66, lead: spots.map(([x, y]) => room(x, y)).join(''), red: spots.map(([x, y]) => hand.line([x - 4, y - 2], [x + 30, y + 25], 2)).join('') },
    // Due voci diverse che arrivano alla stessa altezza.
    {
      h: 66,
      lead: hand.curve([[4, 12], [24, 13], [50, 22], [76, 32], [104, 33]]) + hand.curve([[4, 58], [24, 57], [50, 46], [76, 35], [104, 35]]),
      red: hand.line([84, 34], [118, 34], 2) + hand.ring(106, 34, 8, 8, 2),
    },
    // I fotogrammi contati a stanghette, cinque alla volta.
    { h: 48, lead: tally(8) + tally(46) + bars(84, 3), red: hand.line([2, 44], [104, 43]) },
  ];
})();

export function Doodle({ index }: { index: number }) {
  const doodle = DOODLES[index];
  if (!doodle) return null;
  return (
    <div className="vx-doodle" data-reveal aria-hidden="true">
      <Drawing w={122} h={doodle.h}>
        <Stroke d={doodle.lead} />
        <Stroke d={doodle.red} as="red" after={300} />
      </Drawing>
    </div>
  );
}

const BOXES = [0, 1, 2].map((i) => new Pencil(601 + i * 40).box(3, 3, 14, 14));

/** Casella di una cosa da rifare: disegnata, e ancora vuota. */
export function Tick({ index }: { index: number }) {
  return (
    <svg className="vx-tick" viewBox="0 0 20 20" aria-hidden="true">
      <Stroke d={BOXES[index % BOXES.length]!} after={index * 90} />
    </svg>
  );
}
