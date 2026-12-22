import * as THREE from 'three/webgpu';
import { circlePoints } from '../../engine/artifacts/kit';
import type { SlotName } from '../../engine/palette';
import type { WorldPalette } from '../../engine/worlds/shading';
import { type Cut, enamel, ENAMEL_AT, MOTIF_AT, MOTIFS } from './motifs';
import type { Motif, Objective, Tier } from './objectives';
import { type Pt, waveRow } from './shapes';

/**
 * Il cartiglio dello sblocco, con le misure e i colori di Notification.cs: la medaglia sul mare, titolo, rarità, punti.
 * Le righe piccole sono più grandi che nell'originale: su un telefono il cartiglio è largo 320 pixel.
 */

export const NOTICE = { w: 2.6, h: 0.671 };
const W = 1240;
const H = 320;
const SEA = 340;
/** Dove comincia il foglio di pergamena, 0-1. */
export const NOTICE_SHEET = (SEA + 8) / W;

/** Colori chiaro e scuro di ogni rarità, da `TierColors`. */
const TIERS: Record<Tier, readonly [string, string]> = {
  bronzo: ['#F0B274', '#964E20'],
  argento: ['#ECF2F8', '#708094'],
  oro: ['#FFE270', '#C4840E'],
};

/** Centro della medaglia nel riquadro di mare e pixel per unità. */
const MEDAL = [SEA / 2, H / 2 - 8, 106] as const;

const NUNITO = 'Nunito, "Segoe UI", sans-serif';
const SMALL = `800 58px ${NUNITO}`;

/** La faccia della medaglia, strato per strato dal basso: le stesse sagome dell'oggetto. */
const layersOf = (motif: Motif): { points: Pt[]; slot: SlotName; z: number; holes: Pt[][] }[] => {
  const layers: ReturnType<typeof layersOf> = [];
  const into = ([y, z]: readonly [number, number]): Cut => (points, slot, height, holes = []) => {
    const raised = (list: Pt[]): Pt[] => list.map(([px, py]) => [px, py + y]);
    layers.push({ points: raised(points), slot, z: z + height, holes: holes.map(raised) });
  };
  enamel(into(ENAMEL_AT));
  MOTIFS[motif](into(MOTIF_AT));
  return layers.sort((a, b) => a.z - b.z);
};

const WAVES = waveRow(5, 1, -1);

export function createNotice(palette: WorldPalette): { texture: THREE.CanvasTexture; paint(objective: Objective): void } {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  const pill = (x: number, y: number, w: number, h: number): void => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
  };
  const star = (cx: number, cy: number, r: number): void => {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const d = i % 2 === 0 ? r : r * 0.46;
      ctx.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
    }
    ctx.closePath();
  };

  /** Una sagoma del mondo di carta, con i suoi fori, centrata in (x, y): `k` pixel per unità. */
  const trace = (outlines: readonly (readonly Pt[])[], x: number, y: number, k: number): void => {
    ctx.beginPath();
    for (const outline of outlines) {
      outline.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(x + px * k, y - py * k) : ctx.lineTo(x + px * k, y - py * k)));
      ctx.closePath();
    }
    ctx.fill('evenodd');
  };
  const rays = (light: string): void => {
    ctx.fillStyle = `${light}66`;
    for (let i = 0; i < 12; i++) {
      const at = (da: number): Pt => [Math.sin((i * Math.PI) / 6 + da) * 1.9, Math.cos((i * Math.PI) / 6 + da) * 1.9];
      trace([[[0, 0], at(-0.13), at(0.13)]], ...MEDAL);
    }
  };
  const medal = (motif: Motif, light: string, dark: string): void => {
    const [x, y, k] = MEDAL;
    const metal = ctx.createLinearGradient(x - k, y - k, x + k, y + k);
    metal.addColorStop(0, light);
    metal.addColorStop(1, dark);
    ctx.save();
    ctx.shadowColor = '#04213F80';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = metal;
    trace([circlePoints(1.15, 72)], ...MEDAL);
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;
    for (const { points, slot, holes } of layersOf(motif)) {
      ctx.fillStyle = palette[slot];
      trace([points, ...holes], ...MEDAL);
    }
    ctx.restore();
    // Il filo scuro tiene l'anello staccato dal mare e dallo smalto.
    ctx.strokeStyle = dark;
    ctx.lineWidth = 4;
    for (const r of [0.9, 1.15]) {
      ctx.beginPath();
      ctx.arc(x, y, r * k, 0, 7);
      ctx.stroke();
    }
  };

  const paint = ({ motif, title, tier, points }: Objective): void => {
    const [light, dark] = TIERS[tier];
    const sheet = ctx.createLinearGradient(0, 0, 0, H);
    sheet.addColorStop(0, '#FFFDF6');
    sheet.addColorStop(1, '#F7F1E1');
    ctx.fillStyle = sheet;
    ctx.fillRect(0, 0, W, H);
    const sea = ctx.createLinearGradient(0, 0, 0, H);
    sea.addColorStop(0, '#0096CE');
    sea.addColorStop(1, '#044688');
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, SEA, H);
    ctx.fillStyle = '#F0C250';
    ctx.fillRect(SEA, 0, 8, H);

    // Le onde corrono in basso, come nella notifica vera.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, SEA, H);
    ctx.clip();
    if (tier !== 'bronzo') rays(light);
    ctx.fillStyle = '#0B5E9E';
    trace([WAVES.body], SEA / 2, H - 14, 46);
    ctx.fillStyle = '#FCF2D6';
    for (const crest of WAVES.foam) trace([crest], SEA / 2, H - 14, 46);
    ctx.strokeStyle = '#FFFFFF80';
    ctx.lineWidth = 3;
    for (const [bx, by, r] of [[30, 214, 7], [306, 60, 9], [38, 66, 5], [312, 190, 6]] as const) {
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, 7);
      ctx.stroke();
    }
    ctx.restore();
    medal(motif, light, dark);

    const x = SEA + 58;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#005C9E';
    ctx.font = SMALL;
    ctx.fillText('OBIETTIVO SBLOCCATO', x, 84);
    ctx.fillStyle = '#343A40';
    let size = 82;
    do ctx.font = `800 ${size--}px ${NUNITO}`;
    while (ctx.measureText(title).width > W - x - 40);
    ctx.fillText(title, x, 172);

    ctx.font = SMALL;
    const name = tier.toUpperCase();
    const width = ctx.measureText(name).width + 60;
    pill(x, 204, width, 74);
    ctx.fillStyle = light;
    ctx.fill();
    ctx.strokeStyle = dark;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#2E201A';
    ctx.fillText(name, x + 30, 262);
    star(x + width + 56, 241, 34);
    ctx.fillStyle = '#F0C250';
    ctx.fill();
    ctx.strokeStyle = '#8C5A1C';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = '#5F5A50';
    ctx.fillText(`+${points} punti`, x + width + 104, 262);
    texture.needsUpdate = true;
  };
  return { texture, paint };
}
