const HEADER = '#version 300 es\nprecision highp float;\nprecision highp int;\n';

export class Program {
  private readonly handle: WebGLProgram;
  private readonly locations = new Map<string, WebGLUniformLocation | null>();

  constructor(private readonly gl: WebGL2RenderingContext, vert: string, frag: string) {
    const handle = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, HEADER + src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`Shader: ${gl.getShaderInfoLog(shader)}`);
      }
      gl.attachShader(handle, shader);
    }
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      throw new Error(`Link: ${gl.getProgramInfoLog(handle)}`);
    }
    this.handle = handle;
  }

  use(): void { this.gl.useProgram(this.handle); }

  private location(name: string): WebGLUniformLocation | null {
    if (!this.locations.has(name)) {
      this.locations.set(name, this.gl.getUniformLocation(this.handle, name));
    }
    return this.locations.get(name)!;
  }

  /** Set float / vec2 uniforms by name. */
  set(values: Record<string, number | [number, number]>): void {
    for (const [name, v] of Object.entries(values)) {
      const loc = this.location(name);
      if (typeof v === 'number') this.gl.uniform1f(loc, v);
      else this.gl.uniform2f(loc, v[0], v[1]);
    }
  }

  /** Set the bone uniforms: both ends of each (vec3, vec3) and radii. */
  setBones(ends: Float32Array, radii: Float32Array): void {
    this.gl.uniform3fv(this.location('uBone'), ends);
    this.gl.uniform1fv(this.location('uBoneR'), radii);
  }
}

/** A unit quad instanced over interleaved line data: vec4 at location 1, the rest at 2. */
export class LineBatch {
  private readonly vao: WebGLVertexArrayObject;
  private readonly instances: WebGLBuffer;

  constructor(private readonly gl: WebGL2RenderingContext, stride: number) {
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.instances = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    for (const [loc, size, offset] of [[1, 4, 0], [2, stride - 4, 16]]) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, offset);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);
  }

  upload(data: Float32Array): void {
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.instances);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.STATIC_DRAW);
  }

  draw(count: number): void {
    if (count === 0) return;
    this.gl.bindVertexArray(this.vao);
    this.gl.drawArraysInstanced(this.gl.TRIANGLE_STRIP, 0, 4, count);
    this.gl.bindVertexArray(null);
  }
}

/** Single-channel half-float accumulation target. */
export class Accumulator {
  readonly fbo: WebGLFramebuffer;
  readonly texture: WebGLTexture;

  constructor(private readonly gl: WebGL2RenderingContext) {
    if (!gl.getExtension('EXT_color_buffer_float')) {
      throw new Error('This GPU cannot render to float textures (EXT_color_buffer_float).');
    }
    this.fbo = gl.createFramebuffer()!;
    this.texture = gl.createTexture()!;
  }

  resize(width: number, height: number): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, width, height, 0, gl.RED, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0);
  }
}
