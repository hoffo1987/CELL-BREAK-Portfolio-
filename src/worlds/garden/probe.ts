import type { Grid } from './grid';

/** Dove un raggio ha incontrato qualcosa: tutto in cubi fini. */
interface Probe {
  distance: number;
  x: number;
  y: number;
  z: number;
  kind: number;
}
export const createProbe = (): Probe => ({ distance: Infinity, x: 0, y: 0, z: 0, kind: 0 });

/** Un raggio in cubi, con la direzione lunga uno. */
export interface Beam {
  from: { x: number; y: number; z: number };
  way: { x: number; y: number; z: number };
}

/**
 * Cammina nella griglia di cubo in cubo fino al primo che non è aria. Costa qualche centinaio di letture, contro i centomila
 * triangoli della geometria: per questo la mano cerca qui e non nelle mesh.
 */
export function walk(g: Grid, { from, way }: Beam, hit: Probe): boolean {
  hit.distance = Infinity;
  const safe = (v: number): number => (Math.abs(v) < 1e-6 ? 1e-6 : v);
  const [dx, dy, dz] = [safe(way.x), safe(way.y), safe(way.z)];
  const [ax, bx] = [(g.ox - from.x) / dx, (g.ox + g.sx - from.x) / dx];
  const [ay, by] = [(g.oy - from.y) / dy, (g.oy + g.sy - from.y) / dy];
  const [az, bz] = [(g.oz - from.z) / dz, (g.oz + g.sz - from.z) / dz];
  const near = Math.max(0, Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz)) + 1e-4;
  const far = Math.min(Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz));
  if (near >= far) return false;

  let t = near;
  let [x, y, z] = [Math.floor(from.x + dx * t), Math.floor(from.y + dy * t), Math.floor(from.z + dz * t)];
  const [sx, sy, sz] = [Math.sign(dx), Math.sign(dy), Math.sign(dz)];
  let nx = (x + (sx > 0 ? 1 : 0) - from.x) / dx;
  let ny = (y + (sy > 0 ? 1 : 0) - from.y) / dy;
  let nz = (z + (sz > 0 ? 1 : 0) - from.z) / dz;
  while (t < far) {
    const kind = g.get(x, y, z);
    if (kind !== 0) {
      hit.distance = t;
      hit.x = x;
      hit.y = y;
      hit.z = z;
      hit.kind = kind;
      return true;
    }
    if (nx < ny && nx < nz) {
      t = nx;
      x += sx;
      nx += sx / dx;
    } else if (ny < nz) {
      t = ny;
      y += sy;
      ny += sy / dy;
    } else {
      t = nz;
      z += sz;
      nz += sz / dz;
    }
  }
  return false;
}
