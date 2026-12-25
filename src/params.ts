/** Every tunable. Pixel sizes are quoted at REF_HEIGHT and scale with frame height. */
export const REF_HEIGHT = 1080;
export const ASPECT = 16 / 9;

export const params = {
  seed: 929,
  duration: 38,
  fps: 60,

  fov: 50, // vertical, degrees
  zClip: 1,
  zFar: 40,
  zFade: 0.5,

  lambda0: 22, // opening coverage; sets the field line count
  // [seconds, coverage at the centre]: the white hold and the thinning rate.
  // A steady ratio per second gives an even pace; a steep first step reads as a rush of speed.
  // Only the shape matters: values are taken relative to the first one.
  cover: [[0, 22], [5, 7.5], [10, 2.8], [16, 0.95], [20, 0.35], [24, 0.06], [27, 0]] as [number, number][],

  lenMin: 0.17, // world units
  lenMax: 0.41,
  widthPx: 2,
  minLenPx: 4,

  shakeAmp: 0.03, // world units
  shakeHz: 12,
  yawAmp: 0.15, // radians
  yawHz: 8,
  yawDrift: 0, // radians / second
  zCalm: 10, // nearer than this the shake dies away, reaching none at zClip; capped at zFig - 3

  // Lines further out tend to leave first, on a log curve from the corner inward.
  edgeStart: 3, // seconds
  edgeEnd: 22,
  edgeStrength: 2, // 0 = no preference for the edges
  edgeCurve: 9, // higher keeps the thinning closer to the rim
  edgeKeep: 0.08, // odds of staying at the very corner, at strength 1; never zero
  edgePull: 4, // how hard a leaving line is pulled past the camera

  zFig: 12,
  figDepth: 1, // how solid the figure is; 0 lays it flat in one plane
  figHeightFrac: 0.55, // of frame height
  figLines: 1976, // the year it starts

  flailAmp: 1, // multiplier on every joint, body turn and drift
  flailHz: 0.06, // slow: a full swing takes about 1 / flailHz seconds

  // Lines peel off the figure from before the field runs out until the dissolve is under way,
  // so the stream slows but never stops.
  strayShare: 0.3, // of the figure's lines
  strayStart: 16.442, // seconds; first line letting go to black = 18,262 ms, a day each for 50 years
  strayEnd: 30,

  // Dissolve: the core lets go first and the outline last.
  relStart: 26, // seconds
  relSpan: 9,
  relGamma: 1, // shape of the core-to-shell order
  relJitter: 1, // seconds
  // One arm reaches out a little toward the camera, just too late: half the core has gone by 29 s.
  reachStart: 28.8, // seconds
  reachEnd: 31.4,
  reachAmt: 0.55, // 0 = no reach, 1 = arm fully outstretched
  figAccel: 1, // a loose line's acceleration toward the camera, world units / s^2
  figVmax: 2.5735, // its top speed, world units / s; last line letting go to black = 2,026 ms
  rushStart: 28, // from here the remaining lines let go and climb ever faster
  rushGain: 0.3, // speed gained per second, as a multiple of normal speed
};

export type Params = typeof params;

export const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);

/** Focal length in NDC units: 1 / tan(fov / 2). */
export const focal = (p: Params) => 1 / Math.tan((p.fov * Math.PI) / 360);
