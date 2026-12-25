in vec2 vLocal; in float vHalfLen; in float vAlpha;
uniform float uWidthPx;
out vec4 o;
void main(){                                 // round-capped segment, premultiplied white
  vec2  q = vec2(max(abs(vLocal.x) - vHalfLen, 0.0), vLocal.y);
  float d = length(q) - 0.5 * uWidthPx;
  o = vec4(clamp(0.5 - d, 0.0, 1.0) * vAlpha);
}
