// Array sizes follow BONES in skeleton.ts.
uniform vec3  uBone[20];     // both ends of each bone, world units: image plane, then toward the camera
uniform float uBoneR[10];
uniform float uZFig, uFigDepth, uFigAccel, uFigVmax;
uniform float uStrayShare, uStrayStart, uStrayEnd;
uniform float uRelStart, uRelSpan, uRelGamma, uRelJitter, uRushStart, uRushGain;

// Distance risen toward the camera, tau seconds after coming loose.
float figRise(float tau){
  tau = max(tau, 0.0);
  float tAcc = uFigVmax / uFigAccel;
  return tau < tAcc ? 0.5 * uFigAccel * tau * tau
                    : 0.5 * uFigVmax * tAcc + uFigVmax * (tau - tAcc);
}

void main(){
  int  b = int(aA.x);
  vec3 a = uBone[2 * b], c = uBone[2 * b + 1];
  float reach = length(c - a);
  vec3 d = (c - a) / reach;

  // Lines fill a solid limb, but are placed across it as the camera sees it: aA.z always runs
  // side to side on screen, so the outline stays an outline however the limb turns.
  vec3 side = normalize(vec3(-d.y, d.x, 0.0) + vec3(1e-4, 0.0, 0.0));
  vec3 deep = cross(d, side);
  float cap = max(max(-aA.y, aA.y - 1.0), 0.0) * reach / uBoneR[b];          // into a rounded end
  float thick = sqrt(max(1.0 - aA.z * aA.z - cap * cap, 0.0)) * uFigDepth * (hash11(aB.y + 3.0) * 2.0 - 1.0);
  vec3 p = a + d * aA.y * reach + (side * aA.z + deep * thick) * uBoneR[b];

  // Core lines (coreness 1) let go first, the outline last.
  float tRel = uRelStart + uRelSpan * pow(clamp(1.0 - aB.z, 0.0, 1.0), uRelGamma) + uRelJitter * aB.w;
  // A small share, spread evenly over the body, leaves early, one at a time.
  if (aB.w < uStrayShare) tRel = min(tRel, mix(uStrayStart, uStrayEnd, aB.w / uStrayShare));

  // Near the end the figure's clock runs ever faster, so what is left lets go and climbs faster.
  float rush  = max(uTime - uRushStart, 0.0);
  float clock = uTime + 0.5 * uRushGain * rush * rush;
  float rise  = figRise(clock - tRel);

  // The body is solid, but every line lies flat to the camera.
  emitLine(vec3(p.xy, uZFig - p.z - rise), aA.w, aB.x + atan(d.y, d.x), aB.y);
}
