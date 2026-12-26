import { abs, cos, float, Fn, If, Loop, max, min, mix, rtt, sin, smoothstep, sqrt, step, textureSize, uniform, vec2, vec4 } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers } from '../../engine/worlds/types';

/**
 * L'obiettivo vero: nei dettagli mette a fuoco una cosa e il resto si scioglie in dischi di luce.
 * Due copie del fotogramma a un quarto della misura: la prima tiene insieme il colore e quanto è fuori fuoco, la seconda sparge i campioni
 * sul disco. Lì il disco è largo pochi punti, quindi i campioni lo coprono tutto e non serve sporcarli di grana per nascondere i buchi.
 * La composizione finale sceglie, punto per punto, tra il fotogramma nitido e quello sciolto.
 */
const TAPS = 44;
/** Angolo aureo: i campioni coprono il disco senza disegnare righe. */
const TURN = 2.39996;
/** Raggio massimo della sfocatura, in altezze di schermo. */
const MAX = 0.021;
/** Quanto sono più piccole le copie. */
const SMALL = 0.25;
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

interface Copy {
  autoUpdate: boolean;
  dispose(): void;
}

export class Lens {
  /** 0 = tutto a fuoco. */
  readonly aperture = uniform(0);
  /** Distanza dalla camera di ciò che è nitido, in unità della scena. */
  readonly focus = uniform(7);
  private copies: readonly Copy[] = [];

  /** Il fotogramma visto attraverso l'obiettivo. */
  picture({ color, depth, uv, texel }: Pick<WorldBuffers, 'color' | 'depth' | 'uv' | 'texel'>): Vec3Node {
    const { aperture, focus } = this;
    /** Raggio del disco di un punto a quella distanza: negativo se sta davanti al fuoco, positivo se sta dietro. */
    const disc = (z: FloatNode): FloatNode => z.sub(focus).div(max(z, 0.05)).mul(aperture).clamp(-MAX, MAX) as unknown as FloatNode;
    /** Quanto conta la sfocatura di un punto: sotto il pixel e mezzo è nitido, da quattro in su c'è solo la copia, che più fine non è. */
    const blurry = (off: FloatNode): FloatNode => smoothstep(0.0015, 0.0046, abs(off)) as unknown as FloatNode;

    const gather = Fn(() => {
      // Qui `texel` è un pixel della copia, e un suo quarto è un pixel del fotogramma: quattro letture a cavallo ne coprono sedici.
      const spots = CORNERS.map(([x, y]) => uv.add(texel.mul(vec2(x * 0.25, y * 0.25))) as unknown as Vec2Node);
      const offs = spots.map((at) => disc(depth(at)).toVar());
      const nearest = min(min(offs[0]!, offs[1]!), min(offs[2]!, offs[3]!)).toVar();
      const isEdge = step(nearest, -0.0008).toVar();
      const sum = vec4(0).toVar();
      const weight = float(0).toVar();
      spots.forEach((at, i) => {
        const off = offs[i]!;
        // Ciò che è a fuoco non deve sciogliersi in quello che gli sta attorno. Sul bordo di una cosa sfocata davanti si tiene solo lei:
        // la media tra lei e lo sfondo sembrerebbe a fuoco.
        const w = blurry(off as unknown as FloatNode).mul(mix(1, smoothstep(0.004, 0.001, off.sub(nearest)), isEdge)).add(0.002);
        sum.addAssign(vec4(min(color(at).rgb, 9), off).mul(w));
        weight.addAssign(w);
      });
      return sum.div(weight);
    });
    const copy = rtt(gather(), null, null, { resolutionScale: SMALL });
    const soft = copy as unknown as THREE.TextureNode;

    /** Colore sciolto e, nel quarto canale, quanto è coperto da ciò che sta davanti al fuoco. */
    const spread = Fn(() => {
      const here = (soft.sample(uv) as unknown as Vec4Node).toVar();
      const own = here.w;
      const isClose = step(own, -0.0008).toVar();
      const front = vec4(here.xyz, 1).mul(0.001).toVar();
      const back = vec4(here.xyz, 1).mul(0.02).toVar();
      const veil = float(0).toVar();
      const ratio = texel.x.div(texel.y);
      Loop(TAPS, ({ i }) => {
        const r = sqrt(float(i).add(0.5).div(TAPS)).mul(MAX).toVar();
        const a = float(i).mul(TURN);
        const tap = (soft.sample(uv.add(vec2(cos(a).mul(ratio), sin(a)).mul(r)) as unknown as Vec2Node) as unknown as Vec4Node).toVar();
        const size = abs(tap.w).toVar();
        // I punti accesi pesano di più: è così che nascono i dischi di luce.
        const light = max(tap.x, max(tap.y, tap.z)).mul(0.5).add(1).toVar();
        const isFront = smoothstep(0.0008, 0.0036, tap.w.negate()).toVar();
        // Una cosa sfocata davanti sparge la sua luce su tutto il disco: copre un po' anche fuori dal suo bordo, e un po' meno dentro.
        const cover = smoothstep(r.sub(0.0028), r.add(0.0006), size).mul(isFront).div(size.div(MAX).pow(2).max(0.05)).toVar();
        veil.addAssign(cover);
        front.addAssign(vec4(tap.xyz, 1).mul(cover.mul(light)));
        // Ciò che sta dietro non può sporcare il nitido davanti: il suo disco non supera quello di qui.
        const reach = mix(size, min(size, abs(own)), smoothstep(0, 0.002, tap.w.sub(own)));
        // Dietro a una cosa sfocata che copre tutto non si vede niente: si prende quello che le sta attorno.
        const seen = mix(smoothstep(r.sub(0.0028), r.add(0.0006), reach), r.div(MAX).mul(-0.8).add(1), isClose);
        back.addAssign(vec4(tap.xyz, 1).mul(seen.mul(light).mul(isFront.oneMinus())));
      });
      veil.assign(min(veil.div(TAPS), 1));
      const near = front.rgb.div(front.a);
      return vec4(mix(near, mix(back.rgb.div(back.a), near, veil), blurry(own as unknown as FloatNode)), veil);
    });
    const melt = rtt(spread(), null, null, { resolutionScale: SMALL });
    const melted = melt as unknown as THREE.TextureNode;
    this.copies = [copy, melt];

    const final = Fn(() => {
      const here = color(uv).rgb.toVar();
      If(aperture.greaterThan(0.0004), () => {
        const own = blurry(disc(depth(uv))).toVar();
        // I quattro punti della copia qui attorno, letti al centro: il filtro li mescolerebbe attraverso i bordi.
        const grid = vec2(textureSize(melted, 0)).toVar();
        const place = uv.mul(grid).sub(0.5).toVar();
        const base = place.floor().toVar();
        const lean = place.sub(base).toVar();
        const sum = vec4(0).toVar();
        for (const [x, y] of CORNERS) {
          const at = base.add(vec2(x * 0.5 + 1, y * 0.5 + 1)).div(grid) as unknown as Vec2Node;
          const tap = (melted.sample(at) as unknown as Vec4Node).toVar();
          const off = (soft.sample(at) as unknown as Vec4Node).w.toVar();
          const share = (x > 0 ? lean.x : lean.x.oneMinus()).mul(y > 0 ? lean.y : lean.y.oneMinus());
          // Un punto nitido si copre di quanto lo copre ciò che ha davanti; uno sfocato lascia perdere i vicini nitidi, se no gli resta un alone.
          const cover = max(own, max(tap.w, blurry(off as unknown as FloatNode).mul(step(off, 0))));
          sum.addAssign(vec4(mix(here, tap.xyz, cover), 1).mul(share).mul(mix(1, blurry(off as unknown as FloatNode), own).add(0.002)));
        }
        here.assign(sum.rgb.div(sum.a));
      });
      return here;
    });
    return final() as unknown as Vec3Node;
  }

  /** Le copie si rifanno solo quando il diaframma è aperto. */
  update(aperture: number, focus: number): void {
    this.aperture.value = aperture;
    this.focus.value = focus;
    for (const copy of this.copies) copy.autoUpdate = aperture > 0.0004;
  }

  dispose(): void {
    for (const copy of this.copies) copy.dispose();
  }
}
