import { clamp01, type Params } from './params';
import { mulberry32 } from './rng';
import { BONES, flatPose } from './skeleton';

export const FIGURE_STRIDE = 8; // bone, u, s, len, yaw, seed, coreness, rand

const SHELL_SHARE = 0.35; // share of lines laid in the outer band, so the outline reads
const SHELL_BAND = 0.2;

/** 1 on the bone's axis, 0 on its surface, negative outside. */
function coreness(x: number, y: number, bones: Float32Array, i: number): number {
  const [ax, ay, bx, by] = bones.subarray(i * 4, i * 4 + 4);
  const dx = bx - ax, dy = by - ay;
  const u = clamp01(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
  return 1 - Math.hypot(x - ax - u * dx, y - ay - u * dy) / BONES[i].radius;
}

/** Lines spread evenly over the body and bound to bones, so they follow the pose. */
export function buildFigure(p: Params): Float32Array {
  const rnd = mulberry32(p.seed ^ 0xf16);
  const rest = flatPose();
  const boxes = BONES.map((b) => 2 * b.radius * (b.length + 2 * b.radius));
  const total = boxes.reduce((a, b) => a + b, 0);
  const data = new Float32Array(p.figLines * FIGURE_STRIDE);

  for (let n = 0; n < p.figLines; n++) {
    const shell = rnd() < SHELL_SHARE;
    for (;;) {
      let pick = rnd() * total, i = 0;
      while (i < BONES.length - 1 && pick >= boxes[i]) pick -= boxes[i++];
      const { length, radius } = BONES[i];
      const along = rnd() * (length + 2 * radius) - radius;
      const s = rnd() * 2 - 1;

      const [ax, ay, bx, by] = rest.subarray(i * 4, i * 4 + 4);
      const dx = (bx - ax) / length, dy = (by - ay) / length;
      const x = ax + dx * along - dy * s * radius;
      const y = ay + dy * along + dx * s * radius;

      // Where bones overlap, the first one owns the point. This keeps joints from
      // doubling up, and measures coreness against the whole body, not one limb.
      const depths = BONES.map((_, j) => coreness(x, y, rest, j));
      if (depths.findIndex((c) => c >= 0) !== i) continue;
      const core = Math.max(...depths);
      if (shell && core > SHELL_BAND) continue;

      data.set([
        i, along / length, s, p.lenMin + rnd() * (p.lenMax - p.lenMin),
        rnd() * Math.PI, rnd() * 1000, core, rnd(),
      ], n * FIGURE_STRIDE);
      break;
    }
  }
  return data;
}

/** When the figure's first and last lines let go, in film seconds. Mirrors tRel in figure.vert. */
export function letGo(p: Params): { first: number; last: number } {
  const d = buildFigure(p);
  let first = Infinity, last = -Infinity;
  for (let i = 0; i < d.length; i += FIGURE_STRIDE) {
    const core = clamp01(d[i + 6]), rand = d[i + 7];
    let t = p.relStart + p.relSpan * (1 - core) ** p.relGamma + p.relJitter * rand;
    if (rand < p.strayShare) {
      t = Math.min(t, p.strayStart + (p.strayEnd - p.strayStart) * (rand / p.strayShare));
    }
    first = Math.min(first, t);
    last = Math.max(last, t);
  }
  // Undo the figure's clock, which runs fast after rushStart.
  const film = (clock: number) => clock <= p.rushStart || p.rushGain === 0 ? clock
    : p.rushStart + (Math.sqrt(1 + 2 * p.rushGain * (clock - p.rushStart)) - 1) / p.rushGain;
  return { first: film(first), last: film(last) };
}
