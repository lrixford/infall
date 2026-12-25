import { ASPECT, clamp01, focal, REF_HEIGHT, type Params } from './params';
import { mulberry32 } from './rng';
import { footprint, nearFade, OFF_FRAME } from './timeline';

const MARGIN = 1.05; // lines are laid slightly past the frame edge
const MAX_LINES = 2 ** 23; // bounds memory at extreme settings; must stay below INDEX
const INDEX = 2 ** 25, BUCKETS = 2 ** 27; // for the sort keys
export const FIELD_STRIDE = 6; // x, y, z0, len, yaw, seed

export interface Field {
  data: Float32Array;
  count: number;
  /** Lines that can still be on screen. They are always the first ones in the buffer. */
  aliveAt(rise: number): number;
}

const depthOf = (u: number, p: Params) =>
  Math.cbrt(p.zClip ** 3 + u * (p.zFar ** 3 - p.zClip ** 3)); // uniform volume density

/** Line count giving coverage lambda0 at t = 0, from the footprint of a sample. */
function countFor(p: Params): number {
  const SAMPLE = 200_000;
  const rnd = mulberry32(p.seed ^ 0x5eed);
  let area = 0;
  for (let i = 0; i < SAMPLE; i++) {
    const z = depthOf(rnd(), p);
    area += footprint(z, p.lenMin + rnd() * (p.lenMax - p.lenMin), p) * nearFade(z, p);
  }
  const laidPixels = REF_HEIGHT * REF_HEIGHT * ASPECT * MARGIN * MARGIN;
  return Math.min(Math.round((p.lambda0 * laidPixels) / (area / SAMPLE)), MAX_LINES);
}

/**
 * The rise at which a line has left the frame for good. Lateral position is fixed and
 * depth only shrinks, so its radius on screen only grows, and being pulled past the
 * camera early only grows it faster.
 */
function exitRise(x: number, y: number, z0: number, len: number, p: Params): number {
  const reach = len / 2 + p.shakeAmp * 2;
  return z0 - Math.max(((Math.hypot(x, y) - reach) * focal(p)) / OFF_FRAME, p.zClip);
}

export function buildField(p: Params): Field {
  const count = countFor(p);
  const rnd = mulberry32(p.seed);
  const lines = new Float32Array(count * FIELD_STRIDE);
  const exits = new Float64Array(count);
  const tan = 1 / focal(p);

  for (let i = 0, o = 0; i < count; i++) {
    const z0 = depthOf(rnd(), p);
    const hy = z0 * tan * MARGIN;
    const x = (rnd() * 2 - 1) * hy * ASPECT;
    const y = (rnd() * 2 - 1) * hy;
    const len = p.lenMin + rnd() * (p.lenMax - p.lenMin);
    lines[o++] = x;
    lines[o++] = y;
    lines[o++] = z0;
    lines[o++] = len;
    lines[o++] = rnd() * Math.PI;
    lines[o++] = rnd() * 1000; // kept small so the shader hash stays well conditioned
    exits[i] = exitRise(x, y, z0, len, p);
  }

  // Order by exit, last to leave first, so that lines already gone are a skippable tail.
  // Packing (exit, index) into one double lets the fast native numeric sort do the work.
  const bucket = (e: number) => Math.floor(clamp01((p.zFar - e) / (2 * p.zFar)) * BUCKETS);
  const keys = exits.map((e, i) => bucket(e) * INDEX + i).sort();
  const data = new Float32Array(lines.length);
  for (let i = 0; i < count; i++) {
    const from = (keys[i] % INDEX) * FIELD_STRIDE;
    for (let j = 0; j < FIELD_STRIDE; j++) data[i * FIELD_STRIDE + j] = lines[from + j];
  }

  return {
    data,
    count,
    aliveAt(rise) {
      const end = (bucket(rise) + 1) * INDEX;
      let lo = 0, hi = count;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (keys[mid] < end) lo = mid + 1; else hi = mid;
      }
      return lo;
    },
  };
}
