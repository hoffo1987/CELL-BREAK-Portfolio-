import * as THREE from 'three/webgpu';
import { SHADOW_LAYER } from './ombre';

/** La luce delle lanterne nel gioco. */
const LANTERN = new THREE.Color(1, 0.75, 0.43);

/** Mezza apertura del cono della lanterna. */
const LAMP_ANGLE = 1.02;

type Point = readonly [x: number, y: number, z: number];
const MOON: Point = [-5, 6.5, -4.5];

/** Come si illumina un'inquadratura. Dove manca qualcosa vale il riposo. */
export interface Mood {
  /** La lanterna: intensità da brace e da accesa. */
  lamp: readonly [ember: number, full: number];
  /** Il punto senza ombre che la accompagna. */
  spill: readonly [ember: number, full: number];
  /** Il caldo che il prato rimanda. */
  bounce: readonly [ember: number, full: number];
  sky: number;
  moon: number;
  /** Da dove viene la luna, dove con quella di sempre un'ombra cadrebbe male. */
  moonFrom?: Point;
  /** Quanto si accendono finestre e focolari anche a lanterna spenta. */
  panes: number;
  /** Quanto si vede l'alone attorno alla fiamma. */
  halo: number;
  exposure: number;
  /** L'unica luce con le ombre può scendere dal gancio e andare dove serve: un falò, una candela, un taglio radente. */
  key?: { from: Point; to: Point; angle: number; power: number };
  /** Una seconda luce senza ombre, di un altro colore. */
  guest?: { at: Point; color: string; power: number };
}

const REST_MOOD: Mood = { lamp: [5, 20], spill: [0.9, 4.3], bounce: [0.5, 3.5], sky: 1.7, moon: 1.5, panes: 0, halo: 1, exposure: 1.22 };

const glow = ([ember, full]: readonly [number, number], level: number): number => ember + (full - ember) * level;

export interface Lights {
  group: THREE.Group;
  /** La luce ospite: chi conduce la scena può spostarla o abbassarla dopo `update`. */
  readonly guest: THREE.PointLight;
  /** Valori di questo fotogramma, per i materiali. */
  readonly now: { panes: number; halo: number; exposure: number };
  /** `flame` e `down`: dov'è la fiamma e dove punta la lanterna. `level` 0-1: quanto è accesa. */
  update(flame: THREE.Vector3, down: THREE.Vector3, level: number, flicker: number, dt: number, weight: (name: string) => number): void;
  dispose(): void;
}

export function buildLights(moods: Readonly<Record<string, Mood>>): Lights {
  const group = new THREE.Group();
  const moon = new THREE.DirectionalLight('#9FB6FF', REST_MOOD.moon);
  moon.position.fromArray(MOON);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  // L'ombra della luna è tenue e quasi ferma: si ridisegna ogni tanto, non a ogni fotogramma.
  moon.shadow.autoUpdate = false;
  Object.assign(moon.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 2, far: 16 });
  moon.shadow.camera.layers.set(SHADOW_LAYER);
  moon.shadow.bias = -0.0014;
  moon.shadow.normalBias = 0.022;
  const sky = new THREE.HemisphereLight('#3A4E78', '#10131C', REST_MOOD.sky);
  /** La lanterna: un cono con le ombre verso il borgo, un punto senza ombre per tutto il resto. */
  const lamp = new THREE.SpotLight(LANTERN, 0, 0, LAMP_ANGLE, 0.75, 1.35);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1536, 1536);
  lamp.shadow.camera.far = 7;
  lamp.shadow.camera.layers.set(SHADOW_LAYER);
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.01;
  lamp.shadow.radius = 3;
  const spill = new THREE.PointLight(LANTERN, 0, 9, 1.7);
  /** Il prato illuminato rimanda un po' di caldo su ciò che guarda chi guarda: dado, targa, miniature. */
  const bounce = new THREE.PointLight('#FFC58A', 0, 6, 1.4);
  bounce.position.set(0.5, -0.1, 3.1);
  const guest = new THREE.PointLight('#FFFFFF', 0, 5, 1.6);
  group.add(moon, moon.target, sky, lamp, lamp.target, spill, bounce, guest);

  const now = { panes: 0, halo: 1, exposure: REST_MOOD.exposure };
  const names = Object.keys(moods);
  const tones = new Map(names.map((name) => [name, new THREE.Color(moods[name]!.guest?.color ?? '#000000')]));
  const at = new THREE.Vector3();
  let moonAge = 1;

  return {
    group,
    guest,
    now,
    update(flame, down, level, flicker, dt, weight) {
      moonAge += dt;
      if (moonAge > 0.12) {
        moonAge = 0;
        moon.shadow.needsUpdate = true;
      }
      let rest = 1;
      for (const name of names) rest -= weight(name);
      rest = Math.max(0, rest);
      let power = glow(REST_MOOD.lamp, level) * rest;
      let near = glow(REST_MOOD.spill, level) * rest;
      let back = glow(REST_MOOD.bounce, level) * rest;
      let angle = LAMP_ANGLE * rest;
      let guestPower = 0;
      sky.intensity = REST_MOOD.sky * rest;
      moon.intensity = REST_MOOD.moon * rest;
      moon.position.fromArray(MOON).multiplyScalar(rest);
      now.panes = REST_MOOD.panes * rest;
      now.halo = REST_MOOD.halo * rest;
      now.exposure = REST_MOOD.exposure * rest;
      lamp.position.copy(flame).multiplyScalar(rest);
      lamp.target.position.copy(flame).addScaledVector(down, 2).multiplyScalar(rest);
      /** Quanto sono lontani fra loro i posti fra cui la luce sta viaggiando: media dei quadrati, a cui si toglie il quadrato della media. */
      let spread = flame.lengthSq() * rest;
      for (const name of names) {
        const w = weight(name);
        if (w <= 0) continue;
        const mood = moods[name]!;
        power += (mood.key ? mood.key.power : glow(mood.lamp, level)) * w;
        near += glow(mood.spill, level) * w;
        back += glow(mood.bounce, level) * w;
        sky.intensity += mood.sky * w;
        moon.intensity += mood.moon * w;
        moon.position.addScaledVector(at.fromArray(mood.moonFrom ?? MOON), w);
        now.panes += mood.panes * w;
        now.halo += mood.halo * w;
        now.exposure += mood.exposure * w;
        angle += (mood.key?.angle ?? LAMP_ANGLE) * w;
        spread += (mood.key ? at.fromArray(mood.key.from) : flame).lengthSq() * w;
        if (mood.key) {
          lamp.position.addScaledVector(at, w);
          lamp.target.position.addScaledVector(at.fromArray(mood.key.to), w);
        } else {
          lamp.position.addScaledVector(flame, w);
          lamp.target.position.addScaledVector(at.copy(flame).addScaledVector(down, 2), w);
        }
        // Una sola ospite per volta: vince l'inquadratura più vicina, e a metà strada è spenta.
        if (mood.guest && w > 0.5) {
          guest.position.fromArray(mood.guest.at);
          guest.color.copy(tones.get(name)!);
          guestPower = mood.guest.power * (w * 2 - 1);
        }
      }
      // Fra un posto e l'altro va in linea retta e può passare a un dito dal dado o da un tetto: quando vola basso si abbassa.
      const low = Math.min(1, Math.max(0, (0.1 - lamp.position.y) / 0.6));
      power /= 1 + Math.max(0, spread - lamp.position.lengthSq()) * low * 3;
      lamp.angle = angle;
      lamp.shadow.camera.near = Math.min(0.35, lamp.position.distanceTo(lamp.target.position) * 0.1);
      lamp.intensity = power * flicker;
      spill.position.copy(flame);
      spill.intensity = near * flicker;
      bounce.intensity = back * flicker;
      guest.intensity = guestPower * flicker;
    },
    dispose() {
      moon.dispose();
      lamp.dispose();
    },
  };
}
