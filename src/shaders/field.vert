uniform float uRise;
uniform float uEdge, uEdgeCurve, uEdgeKeep, uEdgePull, uCorner;

void main(){
  vec3  P = vec3(aA.xy, aA.z - uRise);
  float r = length(P.xy) * uFocal / max(P.z, 1e-3);          // from centre, in half frame heights

  // Lines further out tend to leave first, but none is certain to. The odds of staying climb
  // on a log curve from the corner of the frame inward: steep at the rim, nearly flat by the
  // centre. uEdge raises the stakes over time.
  float inward = clamp(1.0 - r / uCorner, 0.0, 1.0);
  float stay   = mix(uEdgeKeep, 1.0, log(1.0 + uEdgeCurve * inward) / log(1.0 + uEdgeCurve));

  // Each line draws its own luck. Once the odds pass it, it is pulled up past the camera.
  float luck = clamp(hash11(aB.y + 7.0), 1e-4, 1.0);
  float past = max(log(luck) - uEdge * log(stay), 0.0);
  P.z *= exp(-uEdgePull * past * past / (past + 0.25));      // eases in, then keeps pulling

  emitLine(P, aA.w, aB.x, aB.y);
}
