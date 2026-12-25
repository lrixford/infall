layout(location=0) in vec2 aCorner;   // quad corner in [-1,1]^2: x along line, y across
layout(location=1) in vec4 aA;        // field: x, y, z0, len | figure: bone, u, s, len
layout(location=2) in vec4 aB;        // yaw0, seed | figure also: coreness, rand

uniform float uTime, uFocal, uWidthPx, uMinLenPx;
uniform vec2  uRes;
uniform float uShakeAmp, uShakeHz, uYawAmp, uYawHz, uYawDrift;
uniform float uZClip, uZFade, uZCalm;

out vec2  vLocal;      // px from line centre, in the line's own frame
out float vHalfLen;
out float vAlpha;

float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float vnoise(float x){                       // smooth value noise in [-1,1]
  float i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash11(i), hash11(i + 1.0), f) * 2.0 - 1.0;
}

// Every line stays parallel to the image plane: it can move, lengthen and turn, never tilt.
void emitLine(vec3 P, float len, float yaw, float seed){
  float shake = smoothstep(uZClip, uZCalm, P.z);   // settles to nothing at the camera
  P.xy += shake * uShakeAmp * vec2(vnoise(uTime * uShakeHz + seed * 17.0),
                           vnoise(uTime * uShakeHz + seed * 29.0 + 5.0));
  yaw  += shake * uYawAmp * vnoise(uTime * uYawHz + seed * 41.0)
        + uYawDrift * uTime * (hash11(seed) * 2.0 - 1.0);

  float pxPerWorld = uFocal / P.z * 0.5 * uRes.y;
  vec2  centre  = P.xy * pxPerWorld;                       // px from screen centre
  float halfLen = 0.5 * max(len * pxPerWorld, uMinLenPx);
  float halfW   = 0.5 * uWidthPx;

  vec2 dir = vec2(cos(yaw), sin(yaw));
  vec2 nrm = vec2(-dir.y, dir.x);
  vec2 local = aCorner * vec2(halfLen + halfW + 1.0, halfW + 1.0);   // 1 px AA pad
  vec2 px = centre + dir * local.x + nrm * local.y;

  vLocal = local; vHalfLen = halfLen;
  vAlpha = smoothstep(uZClip, uZClip + uZFade, P.z);
  gl_Position = P.z > uZClip ? vec4(px / (0.5 * uRes), 0.0, 1.0)
                             : vec4(2.0, 2.0, 2.0, 1.0);    // cull
}
