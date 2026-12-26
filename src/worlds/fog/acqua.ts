import * as THREE from 'three/webgpu';
import {
  cameraPosition,
  exp,
  float,
  Fn,
  floor,
  fract,
  length,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  reflector,
  sin,
  smoothstep,
  step,
  texture,
  uniformArray,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Vec2Node, Vec3Node, Vec4Node } from '../../engine/worlds/types';
import { type Aria, colore, type Tieni } from './aria';
import { PELO } from './mappa';

/** Ciò che si specchia sta anche su questo strato: la seconda ripresa salta pavimento, nebbia e minuzie. */
export const RIFLESSO = 3;
const CERCHI = 6;
/** Visto di taglio un riflesso si allunga, non si accartoccia: si muove poco di lato e molto in su e in giù. */
const SCIOGLIE = vec2(0.4, 1.15);

/** L'acqua nera del Santuario: uno specchio fermo che si rompe a texel interi, e sotto si intravedono le lastre affondate. */
export class Acqua {
  readonly mesh: THREE.Mesh;
  private readonly specchio = reflector({ resolutionScale: 0.4, bounces: false });
  /** x, z in blocchi, età in secondi, forza. */
  private readonly cerchi = Array.from({ length: CERCHI }, () => new THREE.Vector4(0, 0, 99, 0));
  private prossimo = 0;

  constructor(aria: Aria, tieni: Tieni, private readonly isCalma: boolean) {
    this.specchio.target.rotateX(-Math.PI / 2);
    const p = floor(positionLocal.xz.mul(16)).add(0.5).div(16) as unknown as Vec2Node;
    const { time, mappaNubi } = aria;
    const lontano = length(positionWorld.sub(cameraPosition));

    const cerchi = uniformArray(this.cerchi, 'vec4');
    const onde = Fn(() => {
      const larghe = texture(mappaNubi, p.mul(0.045).add(vec2(time.mul(0.012), time.mul(0.007)))).rg;
      const fini = texture(mappaNubi, p.mul(0.19).sub(vec2(time.mul(0.016), time.mul(0.011)))).gr;
      const spinta = larghe.add(fini.mul(0.5)).sub(0.75).mul(0.036).toVar();
      const cresta = smoothstep(0.012, 0.05, length(spinta)).mul(0.018).toVar();
      for (let i = 0; i < CERCHI; i++) {
        const c = cerchi.element(i) as unknown as Vec4Node;
        const da = p.sub(c.xy);
        const r = length(da);
        const fuori = r.sub(c.z.mul(3.4));
        const resta = exp(c.z.mul(-0.75)).mul(c.w);
        spinta.addAssign(da.div(r.max(0.1)).mul(sin(fuori.mul(5))).mul(exp(fuori.mul(fuori).mul(-0.8))).mul(resta).mul(0.11));
        // Tre creste, una dentro l'altra, prendono la luce della Luna. Nascono sottili: da vicino e di taglio sarebbero fasce di quadretti.
        const nasce = smoothstep(0, 0.45, c.z).mul(smoothstep(0.2, 2.4, lontano));
        cresta.addAssign(exp(fract(fuori.div(-1.15)).sub(0.06).abs().mul(-24)).mul(step(fuori, 0)).mul(step(-3.45, fuori)).mul(exp(fuori.mul(0.7))).mul(resta).mul(nasce));
      }
      return vec3(spinta, cresta);
    })().toVar() as unknown as Vec3Node;
    const cresta = onde.z;

    const occhio = normalize(cameraPosition.sub(positionWorld));
    const radente = pow(float(1).sub(occhio.y.max(0)), 3);
    // Lontano le increspature si sommano: lo specchio torna quasi intero.
    const scarto = onde.xy.mul(SCIOGLIE).mul(smoothstep(16, 1.5, lontano).mul(0.85).add(0.15));
    const riflesso = this.specchio.sample((this.specchio.uvNode as unknown as Vec2Node).add(scarto)).rgb as unknown as Vec3Node;

    const materiale = tieni(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
    materiale.fog = false;
    materiale.outputNode = aria.nebbia;
    materiale.colorNode = vec4(
      riflesso.mul(mix(0.5, 1, radente)).add(mix(colore('#07070C'), colore('#0D0306'), aria.cremisi)).add(colore('#8F8BAA').mul(cresta)),
      mix(0.72, 0.99, radente),
    );
    const geometria = tieni(new THREE.PlaneGeometry(130, 120));
    // Le coordinate locali restano in blocchi del Santuario: si sposta la geometria, non l'oggetto.
    geometria.rotateX(-Math.PI / 2).translate(20, 0, 6);
    this.mesh = new THREE.Mesh(geometria, materiale);
    this.mesh.position.y = PELO;
    this.mesh.renderOrder = 1;
    this.mesh.add(this.specchio.target);
  }

  /** La seconda ripresa copia la camera del motore ma vede solo ciò che si specchia. */
  guarda(camera: THREE.Camera): void {
    this.specchio.reflector.getVirtualCamera(camera).layers.set(RIFLESSO);
  }

  /** Un cerchio nell'acqua, in blocchi. Con il movimento ridotto resta ferma. */
  tocca(x: number, z: number, forza: number): void {
    if (this.isCalma) return;
    this.cerchi[this.prossimo]!.set(x, z, 0, forza);
    this.prossimo = (this.prossimo + 1) % CERCHI;
  }

  update(dt: number): void {
    for (const cerchio of this.cerchi) cerchio.z = Math.min(99, cerchio.z + dt);
  }

  dispose(): void {
    this.specchio.reflector.dispose();
  }
}
