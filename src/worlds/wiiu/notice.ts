import * as THREE from 'three/webgpu';
import { circlePoints } from '../../engine/artifacts/kit';
import type { SlotName } from '../../engine/palette';
import type { WorldPalette } from '../../engine/worlds/shading';
import { Cutter, type Workshop } from './cutter';
import { type Cut, enamel, ENAMEL_AT, MOTIF_AT, MOTIFS } from './motifs';
import type { Objective, Tier } from './objectives';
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
/** Le stesse misure sul cartiglio in scena: dal centro del foglio, in unità, e quanto è piccola la medaglia. */
export const COIN = { x: (MEDAL[0] / W - 0.5) * NOTICE.w, y: (0.5 - MEDAL[1] / H) * NOTICE.h, scale: (MEDAL[2] / W) * NOTICE.w };

const NUNITO = 'Nunito, "Segoe UI", sans-serif';
const SMALL = `800 58px ${NUNITO}`;

/** Medaglia da sbloccare: stesse sagome, solo cartoncino bianco e grigio. */
const BLANK: Partial<Record<SlotName, string>> = { chalk: '#FBF7EC', accent: '#EDEBE3', cream: '#F4EFE0' };

/**
 * La medaglia della notifica è una moneta di cartoncino: da un lato a colori, dall'altro ancora grigia.
 * Le sagome sono quelle dell'oggetto, in piccolo.
 */
export function buildCoin(shop: Workshop, parent: THREE.Object3D, palette: WorldPalette, { motif, tier }: Objective): THREE.Mesh {
  const cutter = new Cutter();
  const [light, dark] = TIERS[tier];
  const { scale } = COIN;
  const ring = (radius: number): Pt[] => circlePoints(radius, 56);
  cutter.sheet(ring(1.15), { top: light, foot: dark, low: -1.5, high: 1, back: '#C3C8C7' }, { depth: 0.2, holes: [ring(0.9)], rim: 0.04, scale });
  cutter.sheet(ring(1.02), { top: '#8E9AA0' }, { depth: 0.06, scale });
  for (const isBlank of [false, true]) {
    // Il lato grigio guarda indietro: si gira tutto di mezzo giro attorno all'asse verticale.
    const side = isBlank ? -1 : 1;
    const rot = [0, isBlank ? Math.PI : 0, 0] as const;
    const into = ([y, z]: readonly [number, number]): Cut => (points, slot, height, holes = [], depth = 0.045) => {
      const color = isBlank ? (BLANK[slot] ?? '#C3C8C7') : palette[slot];
      cutter.sheet(points, { top: color }, { depth, holes, rim: 0.008, scale, at: [0, y * scale, side * (z + height + 0.08) * scale], rot });
    };
    enamel(into(ENAMEL_AT), isBlank);
    MOTIFS[motif](into(MOTIF_AT));
  }
  const coin = shop.put(cutter, parent, [COIN.x, COIN.y, 0.13]);
  coin.visible = false;
  return coin;
}

const WAVES = waveRow(5, 1, -1);

export function createNotice(): { texture: THREE.CanvasTexture; paint(objective: Objective): void } {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = Math.round((1024 * H) / W);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.scale(canvas.width / W, canvas.height / H);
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
  const paint = ({ title, tier, points }: Objective): void => {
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
