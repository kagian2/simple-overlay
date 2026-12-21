// The 3D load: a ray-marched furry torus, all in one fragment shader. Heavier levels march
// more steps, add noise octaves (the fur) and render above screen resolution.

const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform int uSteps;
uniform int uOct;
out vec4 o;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= uOct) break;
    s += a * noise(p);
    p = p * 2.07 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

vec3 spin(vec3 p) {
  p.xz *= rot(uTime * 0.45);
  p.xy *= rot(uTime * 0.28);
  return p;
}
float fur(vec3 p) { return fbm(p * 7.0 + vec3(0.0, uTime * 0.7, 0.0)); }
float map(vec3 p) {
  p = spin(p);
  vec2 q = vec2(length(p.xz) - 1.15, p.y);
  float d = length(q) - 0.42;
  return d - 0.16 * fur(p);
}
vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.0025, 0.0);
  return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
}
float shadow(vec3 ro, vec3 rd) {
  float res = 1.0, t = 0.03;
  int n = uSteps / 4;
  for (int i = 0; i < 200; i++) {
    if (i >= n) break;
    float h = map(ro + rd * t);
    res = min(res, 10.0 * h / t);
    t += clamp(h * 0.7, 0.02, 0.2);
    if (res < 0.01 || t > 4.0) break;
  }
  return clamp(res, 0.0, 1.0);
}
float ao(vec3 p, vec3 n) {
  float s = 0.0, w = 1.0;
  for (int i = 1; i <= 5; i++) {
    float h = 0.05 * float(i);
    s += w * (h - map(p + n * h));
    w *= 0.6;
  }
  return clamp(1.0 - 2.5 * s, 0.0, 1.0);
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y;
  vec3 ro = vec3(0.0, 0.0, 3.6);
  vec3 rd = normalize(vec3(uv, -1.7));
  vec3 bg = mix(vec3(0.03, 0.05, 0.07), vec3(0.09, 0.13, 0.16), uv.y * 0.5 + 0.5);

  float t = 0.0;
  bool hit = false;
  for (int i = 0; i < 1000; i++) {
    if (i >= uSteps) break;
    float d = map(ro + rd * t);
    if (d < 0.0015) { hit = true; break; }
    t += d * 0.55;
    if (t > 7.0) break;
  }

  vec3 col = bg;
  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = normalAt(p);
    vec3 l = normalize(vec3(0.6, 0.8, 0.5));
    float f = fur(spin(p));
    vec3 base = mix(vec3(0.95, 0.42, 0.12), vec3(1.0, 0.82, 0.35), f);
    float dif = max(dot(n, l), 0.0) * shadow(p + n * 0.01, l);
    float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    float occ = ao(p, n);
    col = base * (0.18 + 1.1 * dif) * occ + rim * vec3(0.35, 0.6, 0.7) * occ;
    col += pow(max(dot(reflect(-l, n), -rd), 0.0), 24.0) * 0.25;
  }
  col = pow(col, vec3(0.4545));
  o = vec4(col, 1.0);
}`;

// ---- VRAM test: fill textures with a known pattern, read tiles back, compare ----

const FILL = `#version 300 es
precision highp float;
precision highp int;
uniform uint uSeed;
uniform uint uIdx;
out vec4 o;
uint mixh(uint h) {
  h ^= h >> 16; h *= 0x7feb352du;
  h ^= h >> 15; h *= 0x846ca68bu;
  h ^= h >> 16;
  return h;
}
void main() {
  uvec2 c = uvec2(gl_FragCoord.xy);
  uint h = mixh(c.x * 1664525u + c.y * 1013904223u + uSeed * 2654435761u + uIdx * 97u);
  o = vec4(float(h & 255u), float((h >> 8) & 255u), float((h >> 16) & 255u), float((h >> 24) & 255u)) / 255.0;
}`;

function mixh(h: number) {
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h;
}
function expected(x: number, y: number, seed: number, idx: number) {
  const s = (Math.imul(x, 1664525) + Math.imul(y, 1013904223) + Math.imul(seed, 2654435761 | 0) + Math.imul(idx, 97)) >>> 0;
  return mixh(s);
}

function compile(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader error");
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, "p");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link error");
  return p;
}

export const LEVELS = [
  { name: "Light", steps: 64, oct: 3, scale: 0.75 },
  { name: "Medium", steps: 120, oct: 5, scale: 1 },
  { name: "Heavy", steps: 200, oct: 7, scale: 1 },
  { name: "Extreme", steps: 320, oct: 9, scale: 1.5 },
];

export class Engine {
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  u: { res: WebGLUniformLocation | null; time: WebGLUniformLocation | null; steps: WebGLUniformLocation | null; oct: WebGLUniformLocation | null };
  level = LEVELS[1];
  lost = false;

  // VRAM
  fillProg: WebGLProgram | null = null;
  fbo: WebGLFramebuffer | null = null;
  textures: WebGLTexture[] = [];
  readonly texSize = 4096; // 64 MB each
  seed = 1;
  verifyAt = 0;
  passes = 0;
  vramErrors = 0;
  allocFailed = false;

  constructor(public canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
    if (!gl) throw new Error("This PC's graphics driver doesn't offer WebGL 2");
    this.gl = gl;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
    this.prog = compile(gl, VERT, FRAG);
    this.u = {
      res: gl.getUniformLocation(this.prog, "uRes"),
      time: gl.getUniformLocation(this.prog, "uTime"),
      steps: gl.getUniformLocation(this.prog, "uSteps"),
      oct: gl.getUniformLocation(this.prog, "uOct"),
    };
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  resize() {
    const s = (window.devicePixelRatio || 1) * this.level.scale;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * s));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * s));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  draw(time: number) {
    const gl = this.gl;
    this.resize();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.prog);
    gl.uniform2f(this.u.res, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u.time, time);
    gl.uniform1i(this.u.steps, this.level.steps);
    gl.uniform1i(this.u.oct, this.level.oct);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Adds one 64 MB texture. Returns false when the card is full or the target is met. */
  allocate(targetMb: number): boolean {
    if (this.allocFailed || this.textures.length * 64 >= targetMb) return false;
    const gl = this.gl;
    if (!this.fillProg) {
      this.fillProg = compile(gl, VERT, FILL);
      this.fbo = gl.createFramebuffer();
    }
    while (gl.getError() !== gl.NO_ERROR) { /* clear */ }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.texSize, this.texSize);
    if (gl.getError() !== gl.NO_ERROR) {
      gl.deleteTexture(tex);
      this.allocFailed = true;
      return false;
    }
    this.textures.push(tex);
    this.fill(this.textures.length - 1);
    return true;
  }

  private bindTex(i: number) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.textures[i], 0);
  }

  private fill(i: number) {
    const gl = this.gl;
    this.bindTex(i);
    gl.viewport(0, 0, this.texSize, this.texSize);
    gl.useProgram(this.fillProg);
    gl.uniform1ui(gl.getUniformLocation(this.fillProg!, "uSeed"), this.seed);
    gl.uniform1ui(gl.getUniformLocation(this.fillProg!, "uIdx"), i);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Reads back a few tiles of the next texture and checks every byte. */
  verifyStep(tiles = 4) {
    if (!this.textures.length) return;
    const gl = this.gl;
    const i = this.verifyAt;
    this.bindTex(i);
    const T = 128;
    const buf = new Uint8Array(T * T * 4);
    for (let k = 0; k < tiles; k++) {
      const x0 = Math.floor(Math.random() * (this.texSize - T));
      const y0 = Math.floor(Math.random() * (this.texSize - T));
      gl.readPixels(x0, y0, T, T, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      for (let y = 0; y < T; y++) {
        for (let x = 0; x < T; x++) {
          const h = expected(x0 + x, y0 + y, this.seed, i);
          const o = (y * T + x) * 4;
          if (buf[o] !== (h & 255) || buf[o + 1] !== ((h >>> 8) & 255) || buf[o + 2] !== ((h >>> 16) & 255) || buf[o + 3] !== (h >>> 24)) {
            this.vramErrors++;
          }
        }
      }
    }
    this.verifyAt++;
    if (this.verifyAt >= this.textures.length) {
      // Full sweep done: rewrite everything with a new pattern.
      this.verifyAt = 0;
      this.passes++;
      this.seed = (this.seed * 7 + 3) >>> 0;
      for (let j = 0; j < this.textures.length; j++) this.fill(j);
    }
  }

  get vramMb() {
    return this.textures.length * 64;
  }

  dispose() {
    const gl = this.gl;
    this.textures.forEach((t) => gl.deleteTexture(t));
    this.textures = [];
  }
}
