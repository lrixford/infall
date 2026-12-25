import { buildField, FIELD_STRIDE, type Field } from './field';
import { buildFigure, FIGURE_STRIDE } from './figure';
import { Accumulator, LineBatch, Program } from './gl';
import { ASPECT, focal, REF_HEIGHT, type Params } from './params';
import { BONES, figureScale, poseAt } from './skeleton';
import { buildTimeline, CORNER, edgeAt, type Timeline } from './timeline';
import common from './shaders/common.glsl?raw';
import fieldVert from './shaders/field.vert?raw';
import figureVert from './shaders/figure.vert?raw';
import lineFrag from './shaders/line.frag?raw';
import resolveVert from './shaders/resolve.vert?raw';
import resolveFrag from './shaders/resolve.frag?raw';

/** Draws the film at any time t. A frame depends only on t, the params and the size. */
export class Renderer {
  field!: Field;
  timeline!: Timeline;
  /** Layers to draw. The film uses both; checks look at them one at a time. */
  layers = { field: true, figure: true };
  /** Draw off-screen lines too. Only for checking that skipping them changes nothing. */
  drawAll = false;
  private readonly gl: WebGL2RenderingContext;
  private readonly fieldProgram: Program;
  private readonly figureProgram: Program;
  private readonly resolveProgram: Program;
  private readonly fieldLines: LineBatch;
  private readonly figureLines: LineBatch;
  private readonly accum: Accumulator;
  private figureCount = 0;

  constructor(readonly canvas: HTMLCanvasElement, private readonly p: Params) {
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.fieldProgram = new Program(gl, common + fieldVert, lineFrag);
    this.figureProgram = new Program(gl, common + figureVert, lineFrag);
    this.resolveProgram = new Program(gl, resolveVert, resolveFrag);
    this.fieldLines = new LineBatch(gl, FIELD_STRIDE);
    this.figureLines = new LineBatch(gl, FIGURE_STRIDE);
    this.accum = new Accumulator(gl);
    this.rebuild();
  }

  /** Re-lay the lines. Needed when a param that affects layout or coverage changes. */
  rebuild(): void {
    this.field = buildField(this.p);
    this.retime();
    this.fieldLines.upload(this.field.data);
    this.figureLines.upload(buildFigure(this.p));
    this.figureCount = this.p.figLines;
  }

  /** Re-solve the motion. Enough when only the coverage keys change. */
  retime(): void {
    this.timeline = buildTimeline(this.p);
  }

  setHeight(height: number): void {
    this.canvas.height = height;
    this.canvas.width = Math.round(height * ASPECT);
    this.accum.resize(this.canvas.width, height);
  }

  render(t: number): void {
    const { gl } = this;
    if (gl.isContextLost()) throw new Error('The WebGL context was lost. Reload the page.');
    // White over white is order-independent in exact arithmetic, but in 8 bits the
    // per-blend rounding is not, and soft edges can stall just short of white. Hence
    // accumulating in half floats and converting once at the end.
    this.drawLines(t, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, this.accum.texture);
    this.resolveProgram.use();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Average number of lines stacked over a pixel, measured by adding them up. */
  measureCoverage(t: number): number {
    const { gl } = this;
    this.drawLines(t, gl.ONE);
    const { width, height } = this.canvas;
    const px = new Float32Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, px);
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += px[i];
    return sum / (width * height);
  }

  /** The displayed frame, RGBA8. */
  readPixels(): Uint8Array {
    const { gl } = this;
    const { width, height } = this.canvas;
    const px = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  }

  private drawLines(t: number, dstFactor: GLenum): void {
    const { gl, p } = this;
    const { width, height } = this.canvas;
    const scale = height / REF_HEIGHT;
    const rise = this.timeline.riseAt(t);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accum.fbo);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, dstFactor);

    const shared = {
      uTime: t, uFocal: focal(p), uRes: [width, height] as [number, number],
      uWidthPx: p.widthPx * scale, uMinLenPx: p.minLenPx * scale,
      uShakeAmp: p.shakeAmp, uShakeHz: p.shakeHz,
      uYawAmp: p.yawAmp, uYawHz: p.yawHz, uYawDrift: p.yawDrift,
      uZClip: p.zClip, uZFade: p.zFade,
      uZCalm: Math.min(p.zCalm, p.zFig - 3), // the figure itself always shakes in full
    };
    if (this.layers.field) {
      this.fieldProgram.use();
      this.fieldProgram.set({
        ...shared, uRise: rise, uEdge: edgeAt(t, p), uEdgeCurve: p.edgeCurve,
        uEdgeKeep: p.edgeKeep, uEdgePull: p.edgePull, uCorner: CORNER,
      });
      this.fieldLines.draw(this.drawAll ? this.field.count : this.field.aliveAt(rise));
    }
    if (this.layers.figure) {
      const size = figureScale(p);
      this.figureProgram.use();
      this.figureProgram.set({
        ...shared, uZFig: p.zFig, uFigDepth: p.figDepth, uFigAccel: p.figAccel, uFigVmax: p.figVmax,
        uStrayShare: p.strayShare, uStrayStart: p.strayStart, uStrayEnd: p.strayEnd,
        uRelStart: p.relStart, uRelSpan: p.relSpan, uRelGamma: p.relGamma, uRelJitter: p.relJitter,
        uRushStart: p.rushStart, uRushGain: p.rushGain,
      });
      this.figureProgram.setBones(
        poseAt(t, p).map((v) => v * size),
        Float32Array.from(BONES, (b) => b.radius * size),
      );
      this.figureLines.draw(this.figureCount);
    }
  }
}
