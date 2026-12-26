import * as THREE from 'three/webgpu';
import {
  abs, atan, float, floor, Fn, fract, length, max, min, mix, screenCoordinate, screenSize, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { hexToLinear } from '../../engine/palette';
import { squareUv } from '../../engine/worlds/shading';
import type { FloatNode, Vec2Node, Vec3Node, Vec4Node, WorldBuffers, WorldWipe } from '../../engine/worlds/types';
import { RAGGI } from './cielo';
import { sorte } from './lastre';

/**
 * Dalle due lastre alla carta: registro, grana, punti scoperti, rulli d'inchiostro. E il foglio di «Senza 3D»:
 * il mondo rimpicciolisce, attorno compaiono i margini con i segni di registro, e da quel momento è solo una stampa ferma.
 */

export type Stampa = ReturnType<typeof preparaStampa>;

/** Raggio di un rullo, in pixel di uno schermo alto 800. */
const ROTOLO = 48;
/** Quanto si riduce il quadro quando diventa un foglio sul tavolo. */
const RIDOTTO = 0.74;
/** In `w` ogni pezzo ha un numero sotto 9; da qui in su è un solco fatto a mano, e il resto dice quanto è profondo. */
export const SOLCO = 20;
const E_SOLCO = 14;

/** `tavola`: 0-1, quanto il mondo è smontato. */
export function preparaStampa(grana: THREE.Texture, centro: { value: THREE.Vector2 } & Vec2Node, grande: { value: number } & FloatNode, tavola: FloatNode) {
  const u = {
    carta: uniform(new THREE.Vector3()),
    tinta: uniform(new THREE.Vector3()),
    tintaPrima: uniform(new THREE.Vector3()),
    /** Cambiando arena si ristampa la sola tinta: davanti al rullo c'è ancora la vecchia, dietro la nuova. 1 = passato. */
    rullo: uniform(1),
    /** Il rullo del nero, quello che ricopre i solchi fatti a mano: 1 = passato. */
    rulloNero: uniform(1),
    /** La lastra della tinta non cade mai due volte nello stesso punto: a ogni colpo cambia fuori registro. */
    fuoriRegistro: uniform(new THREE.Vector2()),
    /** Quanto è lontana dal suo posto la lastra nera, mentre scende. */
    scende: uniform(new THREE.Vector2()),
    /** Quanto preme: 0 = la lastra nera non ha ancora toccato, 1 = ha preso tutta. */
    pressione: uniform(1),
    copia: uniform(new THREE.Vector2()),
    /** 0 = si è dentro la stampa, 1 = la si guarda sul tavolo. */
    foglio: uniform(0),
    /** 1 = l'immagine è quella tirata una volta sola. */
    ferma: uniform(0),
    /** Lo spazio libero sullo schermo: centro e metà dei lati, in pixel veri. */
    finestra: uniform(new THREE.Vector4(1100, 400, 300, 300)),
    /** Metà dei lati della stampa quando è un foglio sul tavolo, in pixel veri. */
    mezza: uniform(new THREE.Vector2(220, 200)),
    storto: uniform(0),
  };
  const nero = vec3(...hexToLinear('#0a0a0c'));
  /** Un rullo parte appena fuori dal quadro che la scheda lascia libero, così risponde subito, ed esce a destra del tutto, scia compresa. */
  const corsa = (quanto: FloatNode): FloatNode => {
    const parte = u.finestra.x.sub(u.finestra.z).sub(grande.mul(ROTOLO * 1.4));
    return mix(parte, screenSize.x.add(grande.mul(ROTOLO * 4)), quanto) as unknown as FloatNode;
  };
  const fronteNero = corsa(u.rulloNero as unknown as FloatNode);

  /** La tiratura: una copia delle lastre fatta una volta, che poi non si muove più. */
  const tiratura = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const copiatore = new THREE.NodeMaterial();
  const torchio = new THREE.QuadMesh(copiatore);

  function compose(buffers: WorldBuffers): Vec3Node {
    // I solchi fatti a mano non entrano nella copia: ciò che c'era sotto è rimasto scritto.
    const visto = texture(buffers.source.value, uv());
    copiatore.fragmentNode = vec4(visto.xyz, visto.w.mul(step(visto.w, E_SOLCO)));
    return Fn(() => {
      // ------------------------------------------------------------ dal pixel al punto della stampa
      const g0 = u.finestra.xy;
      const scala = mix(1, RIDOTTO, u.foglio);
      const lontano = screenCoordinate.xy.sub(g0).toVar();
      /** Coordinate dritte sul foglio, in pixel dal suo centro. */
      const sul = vec2(lontano.x.mul(u.storto.cos()).add(lontano.y.mul(u.storto.sin())), lontano.y.mul(u.storto.cos()).sub(lontano.x.mul(u.storto.sin()))).toVar();
      const dove = sul.div(scala).add(g0).toVar();

      const grano = dove.div(grande).add(u.copia).div(256);
      const g = texture(grana, grano).toVar();
      // La lama non va mai dritta: ogni bordo ondeggia di un pixel o due.
      const pixel = buffers.texel.mul(grande);
      const at = dove.mul(buffers.texel).add(texture(grana, grano.mul(0.45)).b.sub(0.5).mul(vec2(5, -4)).mul(pixel)).toVar();
      const lastra = (punto: Vec2Node): Vec4Node => {
        const viva = buffers.color(punto);
        const qui = mix(viva, texture(tiratura.texture, punto), u.ferma);
        return vec4(qui.xyz, mix(qui.w, viva.w, step(E_SOLCO, viva.w))) as unknown as Vec4Node;
      };
      const suNera = at.add(pixel.mul(u.scende)).toVar();
      const qui = lastra(suNera as unknown as Vec2Node).toVar();
      const lastraNera = qui.x.toVar();
      const suTinta = lastra(at.add(pixel.mul(u.fuoriRegistro)) as unknown as Vec2Node).toVar();
      const lastraTinta = suTinta.y.toVar();

      // Nero contro nero: un solco separa i pezzi, largo dove capita e a tratti niente.
      const accanto = lastra(suNera.add(pixel.mul(vec2(3, 2.4)).mul(mix(g.b, g.b.mul(0.3).add(0.75), tavola))) as unknown as Vec2Node).toVar();
      const confine = step(0.04, abs(accanto.w.sub(qui.w))).toVar();
      lastraNera.mulAssign(float(1).sub(confine.mul(step(1.95, accanto.z.add(qui.z)))));
      // Smontato è una tavola tecnica: anche dove non c'è nero una riga gira attorno a ogni pezzo. Non attorno a ciò che vola, che ha i numeri più bassi.
      const chiari = step(accanto.x.add(qui.x), 0.5).mul(step(0.1, min(accanto.w, qui.w))).mul(step(accanto.w, E_SOLCO));
      lastraNera.assign(max(lastraNera, confine.mul(chiari).mul(step(g.g.add(0.02), tavola))));
      // Il solco di chi guarda toglie tutto fino alla carta. Dove era già carta scopre la tinta: si vede dappertutto.
      lastraNera.mulAssign(step(qui.w, E_SOLCO));
      lastraTinta.assign(mix(lastraTinta, step(suTinta.x.add(suTinta.y), 0.5), step(E_SOLCO, suTinta.w)));

      // ------------------------------------------------------------ rulli
      const x = screenCoordinate.x;
      const raggio = grande.mul(ROTOLO).toVar();
      const striscia = texture(grana, vec2(x.mul(0.035), screenCoordinate.y).div(grande).div(256)).b.toVar();
      const fronteTinta = corsa(u.rullo as unknown as FloatNode).toVar();
      const dietro = x.sub(fronteTinta).toVar();
      // Subito dietro il rullo l'inchiostro non è ancora steso: resta la carta, a strisce.
      const stende = step(dietro, 0).mul(step(striscia, dietro.div(raggio.mul(3)).add(1).mul(0.62))).mul(step(u.rullo, 0.999));
      const tinta = mix(u.tinta, u.tintaPrima, step(0, dietro)).toVar();
      lastraTinta.mulAssign(float(1).sub(stende));
      const bagnato = x.sub(fronteNero).toVar();
      const velo = step(bagnato, 0).mul(step(striscia, bagnato.div(raggio.mul(3.6)).add(1).mul(0.7))).mul(step(u.rulloNero, 0.999));
      lastraNera.assign(max(lastraNera, velo));

      // ------------------------------------------------------------ inchiostro su carta
      // Il bordo dell'inchiostro è rosicchiato dalla carta, e dentro ai pieni resta qualche punto scoperto.
      const morso = g.g.sub(0.5).mul(0.16);
      const scoperto = g.b.mul(g.b).mul(0.06).add(0.008);
      const presa = smoothstep(scoperto, scoperto.add(0.025), g.g);
      // Finché la lastra nera non preme davvero, prendono solo i punti alti della carta.
      const soglia = mix(1.05, -0.12, u.pressione);
      const tocca = smoothstep(soglia, soglia.add(0.1), g.g.mul(0.55).add(g.b.mul(0.45)));
      const neri = smoothstep(0.2, 0.8, lastraNera.add(morso)).mul(presa).mul(tocca).toVar();
      const tinte = smoothstep(0.2, 0.8, lastraTinta.sub(morso)).mul(float(1).sub(smoothstep(0.955, 0.975, g.g))).toVar();

      // ------------------------------------------------------------ il foglio sul tavolo
      const orlo = g.b.sub(0.5).mul(7).mul(grande);
      const stampa = mix(screenSize.xy.mul(1.3), u.mezza, u.foglio).toVar();
      const margine = min(grande.mul(40), u.finestra.w.mul(0.2)).toVar();
      const dentro = step(max(abs(sul.x).sub(stampa.x), abs(sul.y).sub(stampa.y)), orlo.mul(0.4)).toVar();
      // Rimpicciolendo, il quadro finisce prima del foglio: oltre l'ultimo pixel non c'è lastra, resta carta.
      const oltre = max(max(dove.x.negate(), dove.x.sub(screenSize.x)), max(dove.y.negate(), dove.y.sub(screenSize.y)));
      dentro.mulAssign(step(oltre, mix(1, abs(orlo).negate(), step(0.001, u.foglio))));
      const suFoglio = step(max(abs(sul.x).sub(stampa.x), abs(sul.y).sub(stampa.y)), margine.add(orlo.mul(0.25))).toVar();
      const cade = sul.sub(vec2(11, 15).mul(grande));
      const ombra = step(max(abs(cade.x).sub(stampa.x), abs(cade.y).sub(stampa.y)), margine);
      neri.mulAssign(dentro);
      tinte.mulAssign(dentro);
      // Un segno di registro a metà di ogni margine: un cerchio e una croce, neri.
      const lati = abs(sul).sub(stampa).sub(margine.mul(0.52)).toVar();
      const segno = (p: Vec2Node): FloatNode => {
        const d = length(p);
        const linea = grande.mul(0.9);
        const croce = step(min(abs(p.x), abs(p.y)), linea).mul(step(d, grande.mul(13)));
        return max(croce, step(abs(d.sub(grande.mul(7.5))), linea)) as unknown as FloatNode;
      };
      const registri = max(segno(vec2(lati.x, sul.y) as unknown as Vec2Node), segno(vec2(sul.x, lati.y) as unknown as Vec2Node));
      // I campioni dei due inchiostri, in basso a sinistra: prima da soli, poi uno sull'altro.
      const campione = vec2(sul.x.add(stampa.x).sub(grande.mul(11)), sul.y.sub(stampa.y).sub(margine.mul(0.52))).div(grande.mul(10)).toVar();
      const inFila = step(abs(campione.y), 1);
      const quadretto = (da: number, a: number): FloatNode => inFila.mul(step(da, campione.x)).mul(step(campione.x, a)) as unknown as FloatNode;
      const segni = max(registri, quadretto(1.4, 3.4)).mul(suFoglio).mul(float(1).sub(dentro)).mul(step(0.5, u.foglio));
      neri.assign(max(neri, segni.mul(presa)));
      tinte.assign(max(tinte, quadretto(-1, 2.2).mul(suFoglio).mul(float(1).sub(dentro)).mul(step(0.5, u.foglio))));

      const colore = u.carta.mul(g.r.sub(0.5).mul(0.16).add(1)).toVar();
      colore.assign(mix(colore, tinta.mul(g.b.sub(0.5).mul(0.14).add(1)), tinte));
      colore.assign(mix(colore, nero, neri));
      // Il tavolo è inchiostrato nella tinta; il foglio ci fa un'ombra dura, come tutto qui.
      const tavolo = mix(tinta.mul(g.b.sub(0.5).mul(0.2).add(1)), nero, max(ombra, float(1).sub(presa)));
      colore.assign(mix(tavolo, colore, suFoglio));

      // ------------------------------------------------------------ i cilindri, sopra a tutto
      const cilindro = (da: FloatNode, passa: FloatNode, inchiostro: Vec3Node): void => {
        const v = da.div(raggio).toVar();
        const tondo = v.mul(v).oneMinus().max(0).sqrt().toVar();
        // Ciò che sporge è più vicino a chi guarda: i colpi girano attorno al rullo e si piegano ad arco, di più verso l'alto e il basso.
        const riga = screenCoordinate.y.sub(screenSize.y.mul(0.5)).mul(tondo.mul(0.14).oneMinus()).div(grande.mul(8.5)).add(striscia.mul(0.5)).toVar();
        const quale = sorte(floor(riga) as unknown as FloatNode).toVar();
        /** 0 in mezzo a un colpo, 1 tra due. */
        const lato = abs(fract(riga).sub(0.5)).mul(2);
        // La luce viene da sinistra: la lama entra netta ed esce in punta, mai due volte allo stesso modo.
        // Dall'altra parte il nero si infittisce, fino a un filo di riflesso.
        const colpo = v.add(quale.mul(0.24).add(0.66)).toVar();
        const luce = smoothstep(0, 0.1, colpo).mul(smoothstep(fract(quale.mul(7)).mul(0.62).add(0.26), 0.08, colpo)).mul(0.86)
          .add(smoothstep(0.12, 0, abs(v.sub(0.85))).mul(quale).mul(0.5));
        const ombra = smoothstep(fract(quale.mul(5)).mul(0.5).sub(0.12), 0.8, v);
        // La gomma gira: i punti dove l'inchiostro non ha preso corrono sulla superficie più in fretta del rullo.
        const giro = v.clamp(-0.99, 0.99).asin().mul(raggio).add(da.sub(x));
        const pelle = texture(grana, vec2(giro.mul(0.6), screenCoordinate.y).div(grande).div(256)).g;
        const gomma = mix(inchiostro, nero, step(lato, ombra)).toVar();
        gomma.assign(mix(gomma, u.carta, max(step(lato.add(0.02), luce), step(0.945, pelle))));
        gomma.assign(mix(gomma, nero, step(0.955, abs(v))));
        const gira = step(passa, 0.999);
        // Davanti fa ombra sul foglio, dura e sbreccata come le altre.
        colore.assign(mix(colore, nero, step(1, v).mul(step(v, striscia.mul(0.3).add(1.22))).mul(gira)));
        colore.assign(mix(colore, gomma, step(abs(v), 1).mul(gira)));
      };
      cilindro(dietro as unknown as FloatNode, u.rullo as unknown as FloatNode, u.tinta as unknown as Vec3Node);
      cilindro(bagnato as unknown as FloatNode, u.rulloNero as unknown as FloatNode, nero as unknown as Vec3Node);
      return colore;
    })() as unknown as Vec3Node;
  }

  function wipe(at: Vec2Node, progress: FloatNode): WorldWipe {
    // Colpi di sgorbia dal bordo del foglio verso il centro: dove passano, sotto c'è già la stampa nuova.
    const c = centro.div(screenSize);
    const p = squareUv(at).sub(vec2(c.x.sub(0.5).mul(screenSize.x.div(screenSize.y)), c.y.sub(0.5))) as unknown as Vec2Node;
    const giro = fract(atan(p.x, p.y).div(Math.PI * 2).add(0.5)).mul(RAGGI * 5);
    const avanza = progress.mul(1.35).sub(sorte(floor(giro) as unknown as FloatNode).mul(0.35)).clamp(0, 1);
    const spalla = abs(fract(giro).sub(0.5)).mul(2);
    const oltre = length(p).div(2.2).clamp(0, 0.9).sub(mix(1, -0.35, avanza)).sub(spalla.mul(spalla).mul(0.3));
    const mask = step(0, oltre) as unknown as FloatNode;
    const truciolo = mask.mul(step(oltre, 0.035)).mul(step(avanza, 0.9999));
    return { mask, front: vec4(u.carta.mul(truciolo), truciolo) as unknown as Vec4Node };
  }

  /** Da un punto dello schermo, tra -1 e 1, ai pixel veri dal centro del foglio, lungo i suoi lati. */
  function sulFoglio(p: { x: number; y: number }, dimensioni: THREE.Vector2): [number, number] {
    const [x, y] = [((p.x + 1) * dimensioni.x) / 2 - u.finestra.value.x, ((1 - p.y) * dimensioni.y) / 2 - u.finestra.value.y];
    const [c, s] = [Math.cos(u.storto.value), Math.sin(u.storto.value)];
    return [x * c + y * s, y * c - x * s];
  }

  return {
    u,
    /** Dov'è arrivato il rullo del nero, in pixel veri dal bordo sinistro dello schermo. */
    fronteNero,
    /** Lo spazio che la scheda lascia libero, in pixel veri: centro e metà dei lati. Il foglio di «Senza 3D» ci sta dentro. */
    inquadra(x: number, y: number, mezzoLargo: number, mezzoAlto: number): void {
      u.finestra.value.set(x, y, mezzoLargo, mezzoAlto);
      const largo = Math.min(mezzoLargo * 0.74, mezzoAlto * 1.02);
      u.mezza.value.set(largo, Math.min(mezzoAlto * 0.74, largo * 0.92));
    },
    /** Il mondo è diventato un foglio di carta: non c'è più niente da toccare, solo da incidere. */
    get isFoglio(): boolean {
      return u.foglio.value > 0.5;
    },
    /** Vero dove c'è una stampa da incidere: attorno, sul margine e sul tavolo, la sgorbia non toglie niente. */
    siIncide(p: THREE.Vector2, dimensioni: THREE.Vector2): boolean {
      if (!this.isFoglio) return true;
      const [x, y] = sulFoglio(p, dimensioni);
      return Math.abs(x) < u.mezza.value.x && Math.abs(y) < u.mezza.value.y;
    },
    /** Da un punto dello schermo al punto della lastra che ci si vede, tra -1 e 1: diverso solo quando il quadro è un foglio sul tavolo. */
    inLastra(p: THREE.Vector3, dimensioni: THREE.Vector2): void {
      if (u.foglio.value < 0.01) return;
      const [x, y] = sulFoglio(p, dimensioni);
      const scala = 1 + (RIDOTTO - 1) * u.foglio.value;
      p.x = ((x / scala + u.finestra.value.x) * 2) / dimensioni.x - 1;
      p.y = 1 - ((y / scala + u.finestra.value.y) * 2) / dimensioni.y;
    },
    compose,
    wipe,
    /** Tira la copia che resterà ferma: le lastre dell'ultimo fotogramma. */
    tira(renderer: THREE.WebGPURenderer, dimensioni: THREE.Vector2): void {
      tiratura.setSize(dimensioni.x, dimensioni.y);
      const prima = renderer.getRenderTarget();
      renderer.setRenderTarget(tiratura);
      torchio.render(renderer);
      renderer.setRenderTarget(prima);
    },
    dispose(): void {
      tiratura.dispose();
      copiatore.dispose();
    },
  };
}
