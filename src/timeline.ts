import { ASPECT, clamp01, focal, REF_HEIGHT, type Params } from './params';

/** Monotone cubic (PCHIP) through [x, y] points, clamped outside their range. */
function pchip(pts: [number, number][]): (x: number) => number {
  const n = pts.length;
  const h: number[] = [], d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(pts[i + 1][0] - pts[i][0]);
    d.push((pts[i + 1][1] - pts[i][1]) / h[i]);
  }
  const m = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) continue;
    const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
    m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
  }
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  return (x) => {
    if (x <= pts[0][0]) return pts[0][1];
    if (x >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0;
    while (x > pts[i + 1][0]) i++;
    const s = (x - pts[i][0]) / h[i], s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * pts[i][1] + (s3 - 2 * s2 + s) * h[i] * m[i]
      + (3 * s2 - 2 * s3) * pts[i + 1][1] + (s3 - s2) * h[i] * m[i + 1];
  };
}

/** Alpha of a line at depth z. Mirrors the smoothstep in common.glsl. */
export function nearFade(z: number, p: Params): number {
  const s = clamp01((z - p.zClip) / p.zFade);
  return s * s * (3 - 2 * s);
}

/** Pixel area at REF_HEIGHT of a round-capped line of world length len at depth z. */
export function footprint(z: number, len: number, p: Params): number {
  const px = Math.max((len * focal(p) * REF_HEIGHT) / 2 / z, p.minLenPx);
  return px * p.widthPx + (Math.PI / 4) * p.widthPx ** 2;
}

/** Distance from the centre to a corner, in half frame heights. */
export const CORNER = Math.hypot(1, ASPECT);
/** Radius that is always outside the frame, corners included. */
export const OFF_FRAME = CORNER * 1.08;

/** How strongly the edges are favoured to leave at time t. */
export function edgeAt(t: number, p: Params): number {
  const s = clamp01((t - p.edgeStart) / (p.edgeEnd - p.edgeStart));
  return p.edgeStrength * s * s * (3 - 2 * s);
}

export interface Timeline {
  /** Target field coverage at time t, at the frame centre. */
  lambdaAt(t: number): number;
  /** Distance the field has moved toward the camera at time t. */
  riseAt(t: number): number;
}

/**
 * Coverage drives motion: lambda(t) is art-directed, rise(t) is solved from it.
 *
 * The simple closed form, coverage ~ zR^2 - zClip^2, ignores the round caps, the
 * length floor and the near fade. This integrates the real footprint instead, so
 * the frame hits the keyed coverage. It also keeps the last lines moving: the
 * closed form brings the field to a standstill just in front of the camera.
 */
export function buildTimeline(p: Params): Timeline {
  const STEPS = 8192, LENS = 16;
  const dz = (p.zFar - p.zClip) / STEPS;
  const cum = new Float64Array(STEPS + 1); // coverage of a slab ending at step i
  for (let i = 0; i < STEPS; i++) {
    const z = p.zClip + (i + 0.5) * dz;
    let area = 0;
    for (let j = 0; j < LENS; j++) {
      area += footprint(z, p.lenMin + ((j + 0.5) / LENS) * (p.lenMax - p.lenMin), p);
    }
    cum[i + 1] = cum[i] + z * z * area * nearFade(z, p);
  }

  // sqrt(lambda) is interpolated so that rise velocity is continuous.
  const root = pchip(p.cover.map(([t, l]) => [t, Math.sqrt(l)]));
  const ratio = (t: number) => root(t) ** 2 / p.cover[0][1];

  return {
    lambdaAt: (t) => p.lambda0 * ratio(t),
    riseAt(t) {
      const target = ratio(t) * cum[STEPS];
      if (target <= 0) return p.zFar - p.zClip;
      let lo = 0, hi = STEPS;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < target) lo = mid; else hi = mid;
      }
      const zR = p.zClip + (lo + (target - cum[lo]) / (cum[hi] - cum[lo])) * dz;
      return p.zFar - zR;
    },
  };
}
