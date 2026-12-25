uniform sampler2D uAccum;
out vec4 o;
void main(){ o = vec4(vec3(texelFetch(uAccum, ivec2(gl_FragCoord.xy), 0).r), 1.0); }
