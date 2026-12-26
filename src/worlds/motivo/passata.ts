import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import * as THREE from 'three/webgpu';
import { abs, acesFilmicToneMapping, float, Fn, floor, fract, hash, length, max, mix, screenSize, smoothstep, step, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers, WorldWipe } from '../../engine/worlds/types';

/** Quanto vale il cuore di una fiamma: di più, all'alone non serve. */
const COLMO = 14;

/** Dal fotogramma grezzo a quello che si vede: alone, peso nelle ombre, grana, e il nero di quando la luna tocca terra. */
export function creaPassata(faro: THREE.UniformNode<'vec4', THREE.Vector4>, isFermo: boolean) {
  const buio = uniform(0);
  /** Attorno a cosa si chiude il nero: dove la pagina lascia la corona, in pixel quadrati dal centro dello schermo in giù. */
  const centro = uniform(new THREE.Vector2());
  const lampo = uniform(0);
  const grana = uniform(0);
  /** Quanto i bordi si chiudono attorno a ciò che si guarda da vicino, 0-1. */
  const stringe = uniform(0);

  const compose = ({ source, uv: at, color }: WorldBuffers, keep: <T extends { dispose(): void }>(cosa: T) => T): Vec3Node => {
    // Un riflesso largo un pixel sull'ottone può valere centinaia di fiamme: senza tetto l'alone ne farebbe un faro.
    const alone = keep(bloom(source.min(COLMO) as unknown as THREE.TextureNode, 0.34, 0.62, 0.9)) as unknown as THREE.TextureNode;
    return Fn(() => {
      const c = color(at).rgb.add(alone.rgb).toVar();
      const p = squareUv(at);
      const vignetta = smoothstep(1.5, 0.35, length(p)).mul(stringe.mul(0.2).add(0.42)).add(stringe.mul(-0.2).add(0.58));
      c.mulAssign(vignetta);
      // L'occhio di bue: dentro il cerchio un filo di luce in più, fuori il palco si abbassa.
      const cerchio = smoothstep(faro.z.mul(1.07), faro.z.mul(0.95), length(p.sub(faro.xy)));
      c.mulAssign(mix(float(1), mix(vec3(0.3, 0.33, 0.4), vec3(1.2, 1.13, 1.02), cerchio), faro.w));
      // Il colpo di luce dell'urto moltiplica: sommato sarebbe un velo, e chi vola via sbiadirebbe.
      c.mulAssign(vec3(1, 0.86, 0.66).mul(lampo).add(1));
      const film = vec3(acesFilmicToneMapping(c, float(1.12)) as unknown as Vec3Node).toVar();
      const lum = film.dot(vec3(0.2126, 0.7152, 0.0722));
      film.assign(mix(vec3(lum), film, 1.16).max(0));
      // Un po' di peso nelle ombre, come nel gioco.
      film.assign(mix(film, film.mul(film).mul(float(3).sub(film.mul(2))), 0.36));
      const g = hash(at.x.mul(screenSize.x).floor().add(at.y.mul(screenSize.y).floor().mul(1931)).add(grana.mul(17))).sub(0.5);
      film.mulAssign(g.mul(0.07).add(1));
      // Il nero della caduta si chiude attorno alla corona, come una palpebra.
      const chiuso = isFermo
        ? smoothstep(0, 1, buio)
        : smoothstep(0, 0.35, buio.mul(1.5).sub(float(1.1).sub(length(p.sub(centro))).max(0).mul(0.85)));
      return film.mul(chiuso.oneMinus()).max(0);
    })() as unknown as Vec3Node;
  };

  /** La corona si allarga dal centro a scatti, un dente per volta, e lascia passare la notte. */
  const wipe = (at: Vec2Node, progress: FloatNode): WorldWipe => {
    const p = squareUv(at);
    const passo = progress.mul(9);
    const scatto = floor(passo).add(smoothstep(0.35, 0.9, fract(passo))).div(9);
    const r = length(p).toVar();
    const raggio = mix(-0.3, 1.55, scatto.mul(scatto).mul(0.45).add(scatto.mul(0.55))).toVar();
    const angolo = p.y.atan(p.x).toVar();
    const giro = angolo.add(scatto.mul(1.4)).toVar();
    const dente = smoothstep(-0.3, 0.3, giro.mul(28).sin());
    const dentro = raggio.sub(0.165).add(dente.mul(0.026));
    const mask = step(r, raggio);
    const anello = step(r, raggio).mul(step(dentro, r));
    // Doghe di legno tra due bordi d'ottone: è la corona vista da sopra, coi chiodi e le fughe.
    const quota = r.sub(dentro).div(0.165).toVar();
    const luce = smoothstep(0.35, 1, giro.mul(3).sin().mul(0.5).add(0.5)).mul(0.6).add(0.4);
    const doga = giro.mul(24 / (Math.PI * 2)).toVar();
    const fuga = smoothstep(0.03, 0.055, abs(fract(doga).sub(0.5)).sub(0.5).negate());
    const legno = vec3(0.19, 0.075, 0.045).mul(hash(floor(doga)).mul(0.5).add(0.7)).mul(fuga.mul(0.8).add(0.2));
    const bordo = max(smoothstep(0.2, 0.17, abs(quota.sub(0.16)).mul(1.35)), smoothstep(0.07, 0.05, abs(quota.sub(0.93))));
    const chiodo = smoothstep(0.012, 0.007, length(vec2(fract(doga).sub(0.5).mul(r).mul(0.26), r.sub(raggio.sub(0.062)))));
    const ottone = vec3(0.62, 0.35, 0.12).mul(luce).mul(smoothstep(0, 0.1, abs(quota.sub(0.16))).mul(0.35).add(0.65));
    const colore = mix(legno.mul(luce.mul(0.6).add(0.5)), ottone, max(bordo, chiodo).clamp(0, 1));
    const ombra = smoothstep(0.16, 0, r.sub(raggio)).mul(step(raggio, r)).mul(0.55).mul(smoothstep(0, 0.06, progress)).mul(smoothstep(1, 0.94, progress));
    return { mask: mask as unknown as FloatNode, front: vec4(colore.mul(anello), max(anello, ombra)) as unknown as Vec4Node };
  };

  return { buio, centro, lampo, grana, stringe, compose, wipe };
}
