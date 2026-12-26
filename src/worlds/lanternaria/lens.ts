import { abs, cos, dot, float, Fn, fract, If, int, Loop, max, min, mix } from 'three/tsl';
import { rtt, screenCoordinate, sign, sin, smoothstep, step, textureSize, uniform, vec2, vec4 } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers } from '../../engine/worlds/types';

/**
 * Il fuoco stretto di chi fotografa miniature da vicino: una cosa è nitida, il resto si scioglie in dischi di luce.
 * Prima una copia del fotogramma a un quarto della misura, con accanto al colore quanto ogni punto è fuori fuoco;
 * poi, nella composizione, i campioni della copia si spargono sul disco. È l'unica passata in più del mondo.
 */
const TAPS = 40;
/** Come si allontanano dal centro: a 0,5 sono sparsi alla pari, a 1 ogni anello ne ha altrettanti. */
const CROWD = 0.7;
/** Quanto sfuma l'orlo di un disco, in altezze di schermo. */
const SOFT = 0.0012;
/** Letture in cerca di una cosa vicina e sfocata che arriva fin qui: tre giri, 4 vicine, 6 a mezza strada, 10 sul bordo. */
const SCOUTS = 20;
/** Angolo aureo: i campioni coprono il disco senza disegnare righe. */
const TURN = 2.39996;
/** Raggio massimo della sfocatura, in altezze di schermo. */
const MAX = 0.024;
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** Attorno a una lettura della copia, in pixel veri: una per ogni riga e ogni colonna, così nessun bordo lungo passa inosservato. */
const ROOKS = [[-1.5, -0.5], [0.5, -1.5], [1.5, 0.5], [-0.5, 1.5]] as const;

export class Lens {
  private readonly aperture = uniform(0);
  /** Distanza dalla camera di ciò che è nitido. */
  private readonly focus = uniform(7);
  private copy: { dispose(): void; autoUpdate: boolean } | null = null;

  /** Il fotogramma visto attraverso l'obiettivo. */
  picture({ color, depth, uv, texel }: Pick<WorldBuffers, 'color' | 'depth' | 'uv' | 'texel'>): Vec3Node {
    const { aperture, focus } = this;
    /** Raggio del disco di un punto a quella distanza: negativo davanti al fuoco, positivo dietro. */
    const disc = (z: FloatNode): FloatNode => z.sub(focus).div(max(z, 0.05)).mul(aperture).clamp(-MAX, MAX) as unknown as FloatNode;

    /** Quanto due distanze sono della stessa cosa: un piano che si allontana sì, una figura e il muro dietro no. */
    const isOne = (a: FloatNode, b: FloatNode): FloatNode => smoothstep(0.0015, 0.004, abs(a.sub(b))).oneMinus() as unknown as FloatNode;

    // In questa passata `texel` è un passo della copia, cioè quattro pixel veri.
    const gather = Fn(() => {
      const [low, high] = [float(MAX).toVar(), float(-MAX).toVar()];
      // A un pixel dal centro le quattro letture, a cavallo dei pixel, ne coprono sedici: più larghe salterebbero i riflessi piccoli.
      const parts = CORNERS.map(([x, y]) => {
        const at = uv.add(texel.mul(vec2(x / 4, y / 4))) as unknown as Vec2Node;
        const off = disc(depth(at)).toVar();
        const [near, far] = [off.toVar(), off.toVar()];
        for (const [i, j] of ROOKS) {
          const beside = disc(depth(at.add(texel.mul(vec2(i / 4, j / 4))) as unknown as Vec2Node)).toVar();
          near.assign(min(near, beside));
          far.assign(max(far, beside));
        }
        low.assign(min(low, near));
        high.assign(max(high, far));
        return { at, off, isWhole: isOne(near as unknown as FloatNode, far as unknown as FloatNode) };
      });
      // Un punto della copia è di una cosa sola: di quella davanti se è molto sfocata, altrimenti dello sfondo. Se dello sfondo
      // ci sono solo pixel d'orlo, che hanno la sua distanza e mezzo colore altrui, resta alla cosa davanti: sparsi sarebbero polvere chiara.
      const [first, second] = [mix(high, low, step(low, -0.003)).toVar(), low];
      const sum = vec4(0).toVar();
      const weight = float(0).toVar();
      for (const { at, off, isWhole } of parts) {
        const w = isOne(off as unknown as FloatNode, first as unknown as FloatNode).mul(isWhole)
          .add(isOne(off as unknown as FloatNode, second as unknown as FloatNode).mul(0.001)).add(0.00001).toVar();
        sum.addAssign(vec4(min(color(at).rgb, 7), off).mul(w));
        weight.addAssign(w);
      }
      return sum.div(weight);
    });
    const copy = rtt(gather(), null, null, { resolutionScale: 0.25 });
    this.copy = copy;
    const soft = copy as unknown as THREE.TextureNode;

    /** I punti accesi pesano di più: è così che nascono i dischi di luce. */
    const glow = (rgb: Vec3Node): FloatNode => max(rgb.x, max(rgb.y, rgb.z)).mul(0.6).add(1) as unknown as FloatNode;

    const blurred = Fn(() => {
      const raw = color(uv).rgb.toVar();
      const here = raw.toVar();
      If(aperture.greaterThan(0.0004), () => {
        const own = disc(depth(uv)).toVar();
        const ratio = texel.x.div(texel.y);
        // Sotto i quattro pixel la copia non sa dire niente: fin lì il disco è largo due o tre pixel e si fa
        // col fotogramma vero, altrimenti il contorno resterebbe netto sotto un alone.
        const hair = min(abs(own), 0.0036).mul(0.5).toVar();
        for (const [x, y] of CORNERS) here.addAssign(color(uv.add(vec2(ratio.mul(x), y).mul(hair)) as unknown as Vec2Node).rgb);
        here.divAssign(CORNERS.length + 1);
        // Sull'orlo di una cosa nitida un pixel è suo solo in parte, ma la distanza dice o lei o lo sfondo: presa alla lettera
        // farebbe gli scalini. Quel pixel si tratta da sfondo, e la sua parte di figura ci torna sopra alla fine.
        const beside = (x: number, y: number): FloatNode => disc(depth(uv.add(texel.mul(vec2(x, y))) as unknown as Vec2Node)).toVar() as unknown as FloatNode;
        const [left, right, above, under] = [beside(-1, 0), beside(1, 0), beside(0, -1), beside(0, 1)];
        const isAcross = step(abs(under.sub(above)), abs(right.sub(left))).toVar();
        /** Il passo che porta verso la cosa più vicina. */
        const way = mix(vec2(0, sign(above.sub(under))), vec2(sign(left.sub(right)), 0), isAcross).mul(texel).toVar();
        const near = mix(min(above, under), min(left, right), isAcross).toVar();
        const far = max(own, mix(max(above, under), max(left, right), isAcross)).toVar();
        const rim = smoothstep(0.002, 0.005, far.sub(near)).mul(smoothstep(0.0018, 0.0045, abs(near)).oneMinus()).toVar();
        const isFront = step(own, near.add(far).mul(0.5)).toVar();
        own.assign(mix(own, far, step(0.01, rim)));
        const reach = abs(own).toVar();
        const isSoft = smoothstep(0.0018, 0.0055, reach).toVar();
        // Ogni pixel gira il disco a modo suo: dove i campioni sono radi resta una grana invece di tante copie del bordo.
        const spin = fract(fract(dot(screenCoordinate.xy.floor(), vec2(0.06711056, 0.00583715))).mul(52.9829189)).toVar();
        const around = (r: FloatNode, a: FloatNode): Vec2Node => uv.add(vec2(cos(a).mul(ratio), sin(a)).mul(r)).toVar() as unknown as Vec2Node;
        const read = (at: Vec2Node): Vec4Node => (soft.sample(at) as unknown as Vec4Node).toVar();
        const grid = vec2(textureSize(soft, int(0))).toVar();
        // I campioni si stringono al disco più largo che arriva qui: sparsi sempre sul raggio massimo, sulle sfocature piccole ne servirebbero tre.
        const wide = reach.toVar();
        Loop(SCOUTS, ({ i }) => {
          const [isMiddle, isOuter] = [step(3.5, float(i)), step(9.5, float(i))];
          const a = float(i).add(spin).mul(mix(mix(float(Math.PI / 2), float(Math.PI / 3), isMiddle), float(Math.PI / 5), isOuter));
          const r = mix(mix(float(MAX * 0.35), float(MAX * 0.62), isMiddle), float(MAX * 0.95), isOuter).toVar();
          const { w } = read(around(r as unknown as FloatNode, a as unknown as FloatNode));
          // Dietro una cosa nitida non si vede niente: lì contano solo i dischi di ciò che le sta davanti.
          wide.assign(max(wide, abs(w).mul(step(r.mul(0.8), abs(w))).mul(max(step(w, own), step(0.0012, reach)))));
        });
        wide.assign(wide.mul(1.08).clamp(0.0016, MAX));
        /** Tre strati, come lastre di vetro: ciò che sta davanti a questo punto, la superficie a cui appartiene, ciò che ha dietro. */
        const [ahead, same, behind] = [vec4(0).toVar(), vec4(0).toVar(), vec4(0).toVar()];
        const [veil, body, gaps] = [float(0).toVar(), float(0).toVar(), float(0).toVar()];
        Loop(TAPS, ({ i }) => {
          // Un po' più fitti in mezzo, perché anche un disco piccolo ne prenda abbastanza: ognuno conta quanto l'anello che copre.
          const t = float(i).add(spin).div(TAPS).toVar();
          const ring = t.pow(CROWD * 2 - 1).toVar();
          const r = t.pow(CROWD).mul(wide).toVar();
          const at = around(r as unknown as FloatNode, float(i).add(spin.mul(1.3)).mul(TURN) as unknown as FloatNode);
          const tap = read(at);
          // A cavallo di una figura e del suo sfondo la lettura inventa una via di mezzo: chiara come l'una, sfocata come l'altro.
          // Davanti al fuoco invece la via di mezzo fa comodo: ammorbidisce gli orli.
          If(own.sub(tap.w).greaterThan(0.0015).and(tap.w.greaterThan(-0.001)), () => {
            const pure = read(at.mul(grid).floor().add(0.5).div(grid) as unknown as Vec2Node);
            tap.assign(mix(pure, tap, isOne(pure.w, tap.w)));
          });
          const size = abs(tap.w).toVar();
          const light = vec4(tap.xyz, 1).mul(glow(tap.xyz as unknown as Vec3Node)).mul(ring).toVar();
          const isHit = (disc: FloatNode): FloatNode => smoothstep(r.sub(SOFT * 2.5), r.add(SOFT * 0.5), disc) as unknown as FloatNode;
          const isAhead = smoothstep(0.0008, 0.003, own.sub(tap.w)).toVar();
          const isBehind = smoothstep(0.0008, 0.003, tap.w.sub(own)).toVar();
          // Un disco è tanto più trasparente quanto più è largo.
          const front = isHit(size as unknown as FloatNode).mul(smoothstep(0.0018, 0.0055, size)).mul(isAhead).mul(wide.div(size.add(SOFT)).pow(2)).toVar();
          ahead.addAssign(light.mul(front));
          veil.addAssign(ring.mul(front));
          const inside = isHit(reach as unknown as FloatNode).toVar();
          const isSame = inside.mul(isAhead.add(isBehind).oneMinus()).toVar();
          same.addAssign(light.mul(isSame));
          body.addAssign(ring.mul(isSame));
          gaps.addAssign(ring.mul(inside).mul(isBehind));
          behind.addAssign(light.mul(isHit(max(size, reach) as unknown as FloatNode)).mul(isBehind));
        });
        /** Il peso di tutto il disco. */
        const whole = TAPS / (CROWD * 2);
        const surface = same.rgb.div(max(same.a, 0.0001)).toVar();
        const back = behind.rgb.div(max(behind.a, 0.0001)).toVar();
        const cover = body.div(max(body.add(gaps), 0.0001)).toVar();
        const solid = cover.mul(glow(surface as unknown as Vec3Node)).add(0.0001).toVar();
        const seen = cover.oneMinus().mul(glow(back as unknown as Vec3Node)).mul(smoothstep(0, 0.3, behind.a)).toVar();
        // Un filo più sottile di un punto della copia non ha campioni suoi: lì resta il fotogramma com'è.
        const isFound = smoothstep(0, 0.3, same.a.add(behind.a));
        const base = mix(here, surface.mul(solid).add(back.mul(seen)).div(solid.add(seen)), isSoft.mul(isFound)).toVar();
        If(rim.greaterThan(0.01), () => {
          // Lo sfondo si legge un pixel più in là: quello accanto, su un orlo inclinato, è già mezzo figura.
          const [thing, wall] = [color(uv.add(way) as unknown as Vec2Node).rgb.toVar(), color(uv.sub(way.mul(2)) as unknown as Vec2Node).rgb.toVar()];
          const jump = thing.sub(wall).toVar();
          const gap = dot(jump, jump).toVar();
          // Quanta figura c'è nel pixel lo dice il suo colore, che è una miscela dei due vicini. La distanza dice solo se è più o meno di metà,
          // e decide da sola quando i due colori sono uguali.
          const blend = dot(raw.sub(wall), jump).div(max(gap, 0.00001)).clamp(isFront.mul(0.5), isFront.mul(0.25).add(0.75));
          const share = mix(isFront, blend, smoothstep(0, 0.002, gap)).toVar();
          const figure = mix(thing, raw, smoothstep(0.7, 1, share)).toVar();
          // Alla pari una luce fortissima coprirebbe anche col suo quarto di pixel, e la scaletta resterebbe.
          const [a, b] = [share.div(glow(figure as unknown as Vec3Node)).toVar(), share.oneMinus().div(glow(base as unknown as Vec3Node)).toVar()];
          base.assign(mix(mix(base, here, isFront), figure.mul(a).add(base.mul(b)).div(a.add(b)), rim));
        });
        const clear = min(veil.div(whole), 1).oneMinus().mul(glow(base as unknown as Vec3Node)).toVar();
        here.assign(base.mul(clear).add(ahead.rgb.div(whole)).div(clear.add(ahead.a.div(whole))));
      });
      return here;
    });
    return blurred() as unknown as Vec3Node;
  }

  /** La copia piccola si rifà solo quando il diaframma è aperto. */
  set(aperture: number, focus: number): void {
    this.aperture.value = aperture;
    this.focus.value = focus;
    if (this.copy) this.copy.autoUpdate = aperture > 0.0004;
  }

  dispose(): void {
    this.copy?.dispose();
  }
}
