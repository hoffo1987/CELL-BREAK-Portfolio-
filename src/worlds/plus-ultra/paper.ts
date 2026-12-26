import * as THREE from 'three/webgpu';
import {
  abs, asin, atan, cos, dot, float, Fn, fract, hash, If, length, max, min, mix,
  screenSize, sin, smoothstep, step, texture, uniform, uniformArray, vec2, vec4,
} from 'three/tsl';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { SHEET } from './letters';
import type { Plates } from './plates';
import { POWERS } from './powers';
import { linear, num, type Tones } from './tones';

/**
 * La stampa: le lastre diventano inchiostro su carta. È carta vera, quindi si arrotola, si strappa, si rompe e si ammacca:
 * qui si decide quale punto di quale foglio si vede in ogni pixel, poi si inchiostra quello.
 */

export const HITS = 4;
/** In quante schegge si rompe una pagina. */
const SHARDS = 19;
/** Crepe che partono da un colpo. */
const SPOKES = 11;

export type Paper = ReturnType<typeof createPaper>;

export function createPaper({ reach, pt, noise, screentone, burstLines }: Tones, letters: THREE.Texture) {
  const values = {
    /** 0 = foglio fermo, 1 = si gira, 2 = in due pezzi, 3 = in schegge. */
    kind: uniform(0),
    /** Il foglio mobile sulla pagina: sinistra, alto, destra, basso. */
    leaf: uniform(new THREE.Vector4(0, 0, 1, 1)),
    /** Verso in cui si solleva (x, y), dove tocca ancora il tavolo, raggio della piega. */
    curl: uniform(new THREE.Vector4(1, 0, 9, 0.07)),
    /** Un punto dello strappo e la sua direzione; quanto è frastagliato. */
    rip: uniform(new THREE.Vector4(0, 0, 1, 0)),
    jag: uniform(0),
    /** I due pezzi: spostamento, coseno e seno del giro attorno al punto dello strappo. */
    upper: uniform(new THREE.Vector4(0, 0, 1, 0)),
    lower: uniform(new THREE.Vector4(0, 0, 1, 0)),
    /** Centro delle schegge e quanto sono volate via. */
    blast: uniform(new THREE.Vector4()),
    /** Dove si posa il dito e quanto sta caricando. */
    grip: uniform(new THREE.Vector4()),
    beat: uniform(0),
    /** Scossone di tutta la tavola. */
    shake: uniform(new THREE.Vector2()),
    /** Colpi: posizione, forza, seme. */
    hits: Array.from({ length: HITS }, () => new THREE.Vector4()),
    /** Quanto sono aperti, secondi dal colpo, 1 se stanno sul foglio mobile, raggio del buco se la carta è sfondata. */
    wounds: Array.from({ length: HITS }, () => new THREE.Vector4()),
    /** Le parole dei colpi, come in `press.ts`. */
    words: Array.from({ length: HITS }, () => new THREE.Vector4()),
    cuts: Array.from({ length: HITS }, () => new THREE.Vector4(0, 0, 1, 1)),
    spot: uniform(new THREE.Color(POWERS[0]!.hex)),
    before: uniform(new THREE.Color(POWERS[0]!.hex)),
    /** Da dove parte la tinta nuova e fin dove è arrivata. */
    pour: uniform(new THREE.Vector3(0.5, 0.4, 9)),
  };
  const { kind, leaf, curl, rip, jag, upper, lower, blast, grip, beat, shake, spot, before, pour } = values;
  const hits = uniformArray(values.hits, 'vec4');
  const wounds = uniformArray(values.wounds, 'vec4');
  const words = uniformArray(values.words, 'vec4');
  const cuts = uniformArray(values.cuts, 'vec4');

  const inLeaf = (m: Vec2Node): FloatNode => step(leaf.x, m.x).mul(step(m.x, leaf.z)).mul(step(leaf.y, m.y)).mul(step(m.y, leaf.w)) as unknown as FloatNode;
  /** Distanza dal bordo del foglio, da dentro. */
  const fromRim = (m: Vec2Node): FloatNode => min(min(m.x.sub(leaf.x), leaf.z.sub(m.x)), min(m.y.sub(leaf.y), leaf.w.sub(m.y))) as unknown as FloatNode;

  /** Il punto del rovescio del foglio che, arrotolato, finisce a distanza `d` dalla piega. */
  const rolled = (d: FloatNode): FloatNode => {
    const flat = d.negate().add(curl.w.mul(Math.PI));
    const round = curl.w.mul(float(Math.PI).sub(asin(d.div(curl.w).clamp(0, 1))));
    return mix(flat, round, step(0, d)) as unknown as FloatNode;
  };

  function print(plates: Plates, uv: Vec2Node): Vec3Node {
    const toUv = (p: Vec2Node): Vec2Node => vec2(p.x.mul(screenSize.y).div(screenSize.x), p.y) as unknown as Vec2Node;
    const sheet = Fn(() => {
      const px = float(1).div(screenSize.y).toVar();
      const p = vec2(uv.x.mul(screenSize.x).div(screenSize.y), uv.y).add(shake).toVar();
      /** Il punto del foglio che si vede qui, e quale foglio è: 0 sotto, 1 quello mobile, 2 il suo rovescio, 3 la fibra dello strappo. */
      const at = vec2(p).toVar();
      const side = float(0).toVar();
      const tone = float(0).toVar();
      const line = float(0).toVar();

      If(kind.greaterThan(0.5).and(kind.lessThan(1.5)), () => {
        const n = curl.xy;
        const r = curl.w;
        const d = dot(p, n).sub(curl.z).toVar();
        const isNear = step(d, r);
        const back = p.add(n.mul(rolled(d as unknown as FloatNode).sub(d))).toVar();
        const hasBack = inLeaf(back as unknown as Vec2Node).mul(isNear).toVar();
        const front = p.add(n.mul(mix(d, r.mul(asin(d.div(r).clamp(0, 1))), step(0, d)).sub(d))).toVar();
        const hasFront = inLeaf(front as unknown as Vec2Node).mul(isNear).mul(hasBack.oneMinus()).toVar();
        // Ombra del foglio arrotolato: sulla pagina sotto, accanto alla piega, e sul foglio stesso.
        const shade = p.sub(vec2(pt(11), pt(15)));
        const under = dot(shade, n).sub(curl.z);
        const shadow = inLeaf(shade.add(n.mul(rolled(under as unknown as FloatNode).sub(under))) as unknown as Vec2Node).mul(step(under, r));
        const beside = smoothstep(r.mul(2.6), 0, d.sub(r)).mul(isNear.oneMinus()).mul(inLeaf(p as unknown as Vec2Node));
        tone.assign(max(beside.mul(0.8), shadow.mul(0.62)).mul(hasBack.oneMinus()));
        const bend = d.div(r).clamp(0, 1);
        tone.assign(mix(tone, max(tone, bend.mul(bend).mul(0.7)), hasFront));
        // Il rovescio è carta: in ombra solo dove la piega gira, con i tratti che la seguono.
        tone.assign(mix(tone, smoothstep(0.25, 1, bend).mul(0.8).add(smoothstep(r.mul(-1.6), 0, d).mul(0.12)), hasBack));
        const rim = min(fromRim(back as unknown as Vec2Node), r.sub(d).max(0).mul(1.4));
        line.assign(smoothstep(pt(2.6), pt(1.6), rim).mul(hasBack));
        at.assign(mix(mix(p, front, hasFront), back, hasBack));
        side.assign(hasFront.add(hasBack.mul(2)));
      }).ElseIf(kind.greaterThan(1.5).and(kind.lessThan(2.5)), () => {
        const along = rip.zw;
        const across = vec2(rip.w.negate(), rip.z);
        /** Distanza con segno dallo strappo: positiva nel pezzo di sotto. */
        const cut = (m: Vec2Node): FloatNode => {
          const v = m.sub(rip.xy);
          const run = dot(v, along);
          const wide = noise(vec2(run, 0.31) as unknown as Vec2Node, 7).r.sub(0.5).mul(jag);
          const fine = noise(vec2(run, 0.77) as unknown as Vec2Node, 1.9).a.sub(0.5).mul(jag.mul(0.3));
          return dot(v, across).add(wide).add(fine) as unknown as FloatNode;
        };
        const piece = (pose: Vec4Node, q: Vec2Node): Vec2Node => {
          const v = q.sub(rip.xy).sub(pose.xy);
          return vec2(v.x.mul(pose.z).add(v.y.mul(pose.w)), v.y.mul(pose.z).sub(v.x.mul(pose.w))).add(rip.xy) as unknown as Vec2Node;
        };
        const shade = p.sub(vec2(pt(13), pt(17))) as unknown as Vec2Node;
        [upper, lower].forEach((pose, i) => {
          const sign = i === 0 ? -1 : 1;
          const mine = piece(pose as unknown as Vec4Node, p as unknown as Vec2Node).toVar() as unknown as Vec2Node;
          const depth = cut(mine).mul(sign).toVar();
          const has = inLeaf(mine).mul(step(0, depth)).toVar();
          const cast = piece(pose as unknown as Vec4Node, shade).toVar() as unknown as Vec2Node;
          tone.assign(max(tone, inLeaf(cast).mul(step(0, cut(cast).mul(sign))).mul(0.62)));
          // Lungo lo strappo la carta mostra la fibra, bianca e larga a caso.
          const fibre = step(depth, noise(mine, 0.9).r.mul(jag).mul(0.34).add(jag.mul(0.05))).mul(step(0.0001, jag));
          at.assign(mix(at, mine, has));
          side.assign(mix(side, fibre.mul(2).add(1), has));
          tone.assign(tone.mul(has.oneMinus()));
          line.assign(mix(line, smoothstep(pt(2.4), pt(1.4), min(depth, fromRim(mine))), has));
        });
      }).ElseIf(kind.greaterThan(2.5), () => {
        const v = p.sub(blast.xy);
        const turn = (m: Vec2Node): FloatNode => atan(m.y, m.x).div(Math.PI * 2).add(0.5).mul(SHARDS) as unknown as FloatNode;
        const id = turn(v as unknown as Vec2Node).floor().toVar();
        const lot = hash(id.add(blast.w));
        const aim = id.add(0.5).div(SHARDS).sub(0.5).mul(Math.PI * 2);
        const gone = blast.z.mul(blast.z).mul(lot.mul(1.5).add(0.9)).toVar();
        // Ogni scheggia va per la sua strada e ruota un po' attorno a sé.
        const own = v.sub(vec2(cos(aim), sin(aim)).mul(gone)).toVar();
        const spin = blast.z.mul(lot.sub(0.5)).mul(0.5);
        const m = vec2(own.x.mul(cos(spin)).add(own.y.mul(sin(spin))), own.y.mul(cos(spin)).sub(own.x.mul(sin(spin)))).toVar();
        const wedge = turn(m as unknown as Vec2Node).toVar();
        const far = length(m);
        const edge = min(fract(wedge), fract(wedge).oneMinus()).div(SHARDS).mul(Math.PI * 2).mul(far);
        const has = inLeaf(m.add(blast.xy) as unknown as Vec2Node).mul(step(abs(wedge.floor().sub(id)), 0.25)).mul(step(blast.z.mul(0.16).mul(lot.add(0.6)), far)).toVar();
        const isRip = step(edge, noise(m as unknown as Vec2Node, 0.8).r.mul(pt(9)).add(pt(1)));
        at.assign(mix(at, m.add(blast.xy), has));
        side.assign(mix(side, isRip.mul(2).add(1), has));
        line.assign(smoothstep(pt(2.6), pt(1.4), edge).mul(has));
      });

      /** Quanta carta libera c'è in un punto, vedi press.ts. */
      const freeAt = (q: Vec2Node): FloatNode =>
        mix(plates.base.sample(toUv(q)).level(num(0)).a, plates.leaf.sample(toUv(q)).level(num(0)).a, step(0.5, side)) as unknown as FloatNode;

      // --- i colpi: ammaccatura, crepe che partono dal centro e si spezzano, schegge fuori posto, un buco nero nel mezzo
      const isMoving = step(0.5, side).mul(step(side, 1.5));
      const hole = float(0).toVar();
      const torn = float(0).toVar();
      for (let i = 0; i < HITS; i++) {
        const hit = (hits.element(i) as unknown as Vec4Node).toVar();
        const wound = (wounds.element(i) as unknown as Vec4Node).toVar();
        const size = hit.z.mul(0.27).toVar();
        const v = at.sub(hit.xy).toVar();
        const isHere = step(0.001, wound.x).mul(step(abs(isMoving.sub(wound.z)), 0.25)).mul(step(side, 1.5));
        const hollow = wound.w;
        If(isHere.greaterThan(0.5).and(length(v).lessThan(size.mul(1.35).add(hollow))), () => {
          const open = wound.x;
          const paperAt = (q: Vec2Node): FloatNode => freeAt(q).mul(2).min(1) as unknown as FloatNode;
          const isPaper = paperAt(at as unknown as Vec2Node).toVar();
          // Un rumore letto a grana grossa piega ogni crepa in tratti dritti: la carta si spezza, non ondeggia.
          const knot = noise(at.add(hit.w) as unknown as Vec2Node, 13);
          const bent = v.add(vec2(knot.r.sub(0.5), knot.a.sub(0.5)).mul(0.034).mul(hit.z)).toVar();
          const r = length(bent).toVar();
          const turn = atan(bent.y, bent.x).div(Math.PI * 2).add(0.5).mul(SPOKES).toVar();
          const id = turn.floor().toVar();
          const lot = (k: FloatNode): FloatNode => hash(k.add(SPOKES).mod(SPOKES).add(hit.w.mul(17))) as unknown as FloatNode;
          const place = (k: FloatNode): FloatNode => lot(k).mul(0.56).add(0.22).add(k) as unknown as FloatNode;
          const mid = place(id as unknown as FloatNode).toVar();
          const a = mix(id.sub(1), id, step(mid, turn)).toVar() as unknown as FloatNode;
          const b = a.add(1).toVar() as unknown as FloatNode;
          const [fromA, fromB] = [abs(turn.sub(place(a))).toVar(), abs(place(b).sub(turn)).toVar()];
          const arc = r.mul((Math.PI * 2) / SPOKES);
          const run = (k: FloatNode): FloatNode => lot(k.add(5) as unknown as FloatNode).mul(0.75).add(0.5).mul(size).add(hollow) as unknown as FloatNode;
          // Vicino al buco la crepa è sottile: lì il bianco della carta strappata si deve vedere.
          const throat = r.div(size.mul(0.35)).clamp(0.25, 1);
          const width = (k: FloatNode, fibre: number): FloatNode =>
            r.div(run(k)).oneMinus().max(0).mul(pt(4.6).mul(hit.z.add(0.3)).mul(throat).add(pt(fibre))).mul(open) as unknown as FloatNode;
          /** Le due crepe vicine, larghe quanto il taglio più `fibre` punti di carta sfilacciata. */
          const split = (fibre: number): FloatNode =>
            max(
              smoothstep(px, px.negate(), fromA.mul(arc).sub(width(a, fibre))).mul(step(r, run(a))),
              smoothstep(px, px.negate(), fromB.mul(arc).sub(width(b, fibre))).mul(step(r, run(b))),
            ) as unknown as FloatNode;
          const crack = split(0);
          // Tra una crepa e l'altra la carta si rompe in linea retta, a distanze diverse: spicchi, non cerchi.
          const chord = r.mul(cos(fromA.sub(fromB).mul(Math.PI / SPOKES))).toVar();
          const inner = lot(a.add(2) as unknown as FloatNode).mul(0.16).add(0.27).mul(size).add(hollow.mul(1.12)).toVar();
          const outer = lot(a.add(7) as unknown as FloatNode).mul(0.26).add(0.5).mul(size).add(hollow.mul(1.12)).toVar();
          const hasOuter = step(outer, min(run(a), run(b)));
          const ring = max(
            smoothstep(px, px.negate(), abs(chord.sub(inner)).sub(pt(2).mul(open).mul(hit.z.add(0.3)))),
            smoothstep(px, px.negate(), abs(chord.sub(outer)).sub(pt(1.3).mul(open).mul(hit.z.add(0.3)))).mul(hasOuter),
          );
          const shard = a.mul(3).add(step(inner, chord)).add(hit.w);
          const isLoose = max(step(chord, inner), step(chord, outer).mul(hasOuter));
          const push = vec2(hash(shard.add(31)).sub(0.5), hash(shard.add(57)).sub(0.5)).mul(pt(30)).mul(hit.z).mul(open).mul(isLoose);
          const crater = size.mul(0.23).add(hollow).mul(lot(a.add(9) as unknown as FloatNode).mul(0.3).add(0.4).add(step(0.001, hollow).mul(0.35))).mul(open).toVar();
          hole.assign(max(hole, max(max(crack, ring), smoothstep(px, px.negate(), chord.sub(crater))).mul(isPaper)));
          // Il bordo della ferita è carta bianca strappata, con la sua fibra: è ciò che fa vedere una crepa anche sul nero pieno.
          const lip = crater.add(size.mul(0.03)).add(noise(at as unknown as Vec2Node, 1.1).r.mul(size).mul(0.09));
          torn.assign(max(torn, max(smoothstep(px, px.negate(), chord.sub(lip)), split(3.4)).mul(step(0.02, open)).mul(isPaper)));
          // La carta si incava: retino dal lato in ombra, che si perde verso fuori.
          const facing = dot(v.div(length(v).max(0.0001)), vec2(-0.6, -0.8)).mul(0.5).add(0.5);
          const dent = smoothstep(size.mul(1.05).add(hollow), size.mul(0.12).add(hollow), length(v)).mul(facing.mul(0.62).add(0.08)).mul(open);
          // Dove la carta è sfondata il fondo lo fa il buco: il retino resta leggero.
          const heavy = mix(0.9, 0.42, step(0.001, hollow));
          tone.assign(max(tone, dent.add(hash(shard.add(9)).mul(0.42).mul(isLoose).mul(open)).mul(heavy).mul(isPaper)));
          // Una scheggia sposta il disegno della carta, non ciò che le sta davanti.
          const moved = at.add(push.mul(isPaper)).toVar();
          at.assign(mix(at, moved, step(0.5, paperAt(moved as unknown as Vec2Node))));
        });
      }

      // --- le lastre
      const under = plates.base.sample(toUv(at as unknown as Vec2Node)).level(num(0)).toVar();
      const print = vec4(under).toVar();
      If(side.greaterThan(0.5), () => {
        const own = plates.leaf.sample(toUv(at as unknown as Vec2Node)).level(num(0)).toVar();
        // Sul rovescio il nero dell'altra faccia traspare appena; la fibra è bianca.
        const ghost = vec4(own.r.mul(0.085), 0, 0, 1);
        print.assign(mix(own, mix(ghost, vec4(0, 0, 0, 1), step(2.5, side)), step(1.5, side)));
      });
      const ink = print.r.toVar();
      const color = print.g.toVar();
      const red = print.b.toVar();
      const isTorn = torn.mul(hole.oneMinus());
      ink.assign(mix(ink, float(0), isTorn));
      color.assign(color.mul(isTorn.oneMinus()));
      ink.assign(max(max(ink, screentone(p as unknown as Vec2Node, tone as unknown as FloatNode, pt(6))), max(line, hole)));

      // --- il dito che carica: la carta si incava e le linee gli corrono incontro, dietro a ciò che è disegnato
      If(grip.z.greaterThan(0.002), () => {
        const d = p.sub(grip.xy).toVar();
        const near = reach.mul(mix(0.85, 0.25, grip.z)) as unknown as FloatNode;
        const well = smoothstep(near.mul(0.95), 0, length(d)).mul(grip.z).mul(0.5);
        // Verso i bordi del foglio le linee finiscono a punta, come tratti di pennino.
        const page = smoothstep(leaf.z, leaf.z.sub(pt(90)), p.x).mul(smoothstep(leaf.w, leaf.w.sub(pt(40)), p.y));
        const thick = mix(0.06, 0.52, grip.z).mul(page) as unknown as FloatNode;
        const rush = burstLines(d as unknown as Vec2Node, near, thick, num(96), beat as unknown as FloatNode);
        // Si fermano un filo prima di ogni disegno: è quella carta bianca a staccare un pezzo nero da un fondo nero.
        let free = print.a as unknown as FloatNode;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          free = min(free, freeAt(at.add(vec2(Math.cos(a), Math.sin(a)).mul(pt(3))) as unknown as Vec2Node)) as unknown as FloatNode;
        }
        // In otto bit la metà non è mai esatta: la soglia parte un poco sopra, o le linee trasparirebbero nel nero dei disegni.
        const isBack = smoothstep(0.55, 0.95, print.a);
        ink.assign(mix(ink, smoothstep(0.7, 0.95, free), rush.mul(step(0.001, page)).mul(isBack)));
        ink.assign(max(ink, screentone(p as unknown as Vec2Node, well.mul(page) as unknown as FloatNode, pt(6)).mul(print.a.mul(2).min(1))));
      });

      // --- schegge d'inchiostro che saltano dal colpo, e la sua parola
      for (let i = 0; i < HITS; i++) {
        const hit = (hits.element(i) as unknown as Vec4Node).toVar();
        const age = (wounds.element(i) as unknown as Vec4Node).y;
        If(age.greaterThan(0).and(age.lessThan(0.7)), () => {
          const v = p.sub(hit.xy).toVar();
          const turn = atan(v.y, v.x).div(Math.PI * 2).add(0.5).mul(17).toVar();
          const id = turn.floor();
          const lot = hash(id.add(hit.w.mul(29))).toVar();
          const flight = float(1).sub(age.mul(-7).exp()).mul(lot.mul(0.3).add(0.12)).mul(hit.z.add(0.35));
          const aim = id.add(lot.mul(0.4).add(0.3)).div(17).sub(0.5).mul(Math.PI * 2);
          const own = v.sub(vec2(cos(aim), sin(aim)).mul(flight)).sub(vec2(0, age.mul(age).mul(0.35)));
          const spin = aim.add(age.mul(lot.sub(0.5)).mul(16));
          const q = vec2(own.x.mul(cos(spin)).add(own.y.mul(sin(spin))), own.y.mul(cos(spin)).sub(own.x.mul(sin(spin))));
          const size = lot.mul(13).add(5).mul(hit.z.add(0.4)).mul(smoothstep(0.7, 0.4, age)) as unknown as FloatNode;
          const long = pt(1).mul(size);
          // Un triangolo storto: abbastanza per una goccia secca d'inchiostro.
          const chip = min(q.x.add(long), long.mul(1.3).sub(q.x.add(abs(q.y).mul(2.4))));
          ink.assign(max(ink, smoothstep(px.negate(), px, chip).mul(step(0.0001, hit.z))));
        });
      }
      for (let i = 0; i < HITS; i++) {
        const word = (words.element(i) as unknown as Vec4Node).toVar();
        If(word.z.greaterThan(0.001), () => {
          const cut = cuts.element(i) as unknown as Vec4Node;
          const d = p.sub(word.xy);
          const c = cos(word.w);
          const s = sin(word.w);
          const local = vec2(d.x.mul(c).add(d.y.mul(s)).div(word.z), d.y.mul(c).sub(d.x.mul(s)).div(word.z.mul(cut.w).div(cut.z))).add(0.5).toVar();
          const isIn = step(0, local.x).mul(step(local.x, 1)).mul(step(0, local.y)).mul(step(local.y, 1));
          const spotOn = cut.xy.add(local.clamp(0, 1).mul(cut.zw));
          const reduction = cut.z.mul(SHEET).div(word.z.mul(screenSize.y)).max(1).log2();
          const sample = texture(letters, vec2(spotOn.x, spotOn.y.oneMinus()) as unknown as Vec2Node).level(reduction as unknown as FloatNode).rgb.mul(isIn);
          const cover = max(sample.r, sample.g);
          ink.assign(mix(ink, sample.r, cover));
          color.assign(mix(color, sample.b, cover));
          red.assign(red.mul(cover.oneMinus()));
        });
      }

      // --- inchiostro: carta, colore, cremisi, nero
      const fleck = noise(p as unknown as Vec2Node, 0.5).r.sub(0.5).mul(0.02).add(noise(vec2(p.x.mul(0.6), p.y) as unknown as Vec2Node, 0.9).b.sub(0.5).mul(0.05));
      const page = linear('#FCFBF7').add(fleck);
      const front = length(p.sub(pour.xy)).add(noise(p as unknown as Vec2Node, 1.4).g.sub(0.5).mul(0.12));
      const tint = mix(before, spot, step(front, pour.z));
      // Sotto il mezzo tono il colore va a punti anche lui: è il segno sul pezzo sotto il cursore.
      const spotDots = screentone(p.add(pt(2)) as unknown as Vec2Node, color.mul(0.62) as unknown as FloatNode, pt(5.4));
      const plate = mix(spotDots, float(1), smoothstep(0.72, 0.9, color)).mul(step(0.12, color));
      const colored = mix(mix(page, page.mul(tint), plate), linear('#C8102E'), red.clamp(0, 1));
      return mix(colored, linear('#0B0C10').add(fleck.mul(0.09)), ink.clamp(0, 1));
    });
    return sheet() as unknown as Vec3Node;
  }

  return { values, print };
}
