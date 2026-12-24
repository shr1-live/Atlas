/**
 * The heart of Atlas while you talk: rings of an instrument that turn against each other, and in the middle a ball of a few thousand light points that breathes. The
 * loudness of a voice (the person's or Atlas') stands on the inner ring as bars. The layers lie at different heights and lean
 * towards the pointer. No picture and no library: two small shaders. The owner chose these two together (2026-12-24).
 */
export type Mood = "calm" | "listening" | "thinking" | "speaking" | "off";

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size; uniform float time, flow, loud, life, busy, fine; uniform vec2 lean;
out vec4 color;
const float TAU = 6.2831853;
const vec3 ICE = vec3(.66, .80, 1.);

float hash(float n) { return fract(sin(n) * 43758.5453); }
/** A voice in 72 bars: neighbours move together, each at its own pace. */
float voice(float k) { return pow(.5 + .5 * sin(flow * (17. + 9. * hash(k)) + k * 1.7), 2.) * (.35 + .65 * hash(k * 3.1)) * (.55 + .45 * sin(k * .52 - flow * 11.)); }
/** One ring out of n pieces; "part" is how much of it is drawn. Layers lie at different heights, so they shift against each other. */
vec3 ring(vec2 q, float high, float r0, float w, float pace, float n, float part) {
  q += lean * high; float r = length(q), a = atan(q.y, q.x) + time * pace * (1. + busy * 2.2), px = 1.6 / size.x;
  float gap = abs(fract(a / TAU * n) - .5), cut = 1. - smoothstep(part * .5 - .004 * n, part * .5, gap);
  return ICE * (1. - smoothstep(w, w + px * 2.5, abs(r - r0))) * cut;
}

void main() {
  vec2 q = (2. * gl_FragCoord.xy - size) / min(size.x, size.y);
  float breath = 1. + .012 * sin(time * 1.5) + loud * .035; q /= breath;
  float px = 1.6 / size.x; vec3 c = vec3(0.);
  // the outer instrument
  c += ring(q, .060, .945, .003, .10, 3., .74) * .75;
  c += ring(q, .045, .895, .010, -.21, 2., .30) * .95;
  c += ring(q, .030, .800, .009, .33, 5., .40) * (.70 + busy * .3);
  if (fine > .5) {
    c += ring(q, .038, .842, .002, .05, 1., 2.) * .5;
    vec2 t = q + lean * .038; float r = length(t), x = (atan(t.y, t.x) + time * .05) / TAU * 120., big = step(.8, fract(x / 5.));
    c += ICE * (1. - smoothstep(.10, .20, abs(fract(x) - .5))) * smoothstep(0., px * 2., r - .852) * smoothstep(0., px * 2., .866 + big * .014 - r) * .7;
  }
  // the voice: bars that stand on the inner ring
  vec2 v = q + lean * .012; float r = length(v), a = atan(v.y, v.x), n = fine > .5 ? 96. : 48., x = (a + TAU * .25) / TAU * n, k = floor(x);
  float m = min(k, n - 1. - k), h = .022 + .010 * sin(time * 2. + m * .6) + loud * .20 * voice(m);       // left and right the same, like a mirror
  float bar = (1. - smoothstep(.24, .34, abs(fract(x) - .5))) * smoothstep(-px, px, r - .560) * smoothstep(-px, px, .560 + h - r);
  c += mix(vec3(.36, .56, 1.), vec3(1.), smoothstep(.58, .74, r) + loud * .25) * bar;
  c += ICE * (1. - smoothstep(.002, .002 + px * 2.5, abs(r - .540))) * .8;
  // a light that goes round: slow while it waits, fast while it works
  float sweep = fract((a + time * (.55 + busy * 3.2)) / TAU);
  c += vec3(.55, .74, 1.) * pow(sweep, 10.) * smoothstep(.80, .78, r) * smoothstep(.55, .58, r) * (.13 + busy * .40);
  // sparks that run on the rings
  for (int i = 0; i < 4; i++) { float f = float(i), b = time * (.5 + f * .23) * (mod(f, 2.) < 1. ? 1. : -1.) * (1. + busy) + f * 2.1, R = f < 2. ? .945 : .80; vec2 d = q + lean * .05 - R * vec2(cos(b), sin(b)); c += vec3(.9, .96, 1.) * .00042 / (dot(d, d) + .00035); }
  // the core beats, and lights up with the voice
  float beat = .5 + .5 * sin(time * 2.1), core = exp(-r * r * (15. - loud * 6.)) * (.20 + .06 * beat + loud * .42);
  c += mix(vec3(.45, .66, 1.), vec3(1.), exp(-r * r * 60.) * .6) * core;
  c += vec3(.30, .48, 1.) * exp(-r * r * 3.2) * (.10 + loud * .30);
  c = mix(vec3(dot(c, vec3(.3, .5, .2))) * .5, c, life);
  color = vec4(c, clamp(max(c.r, max(c.g, c.b)), 0., 1.));
}`;

/** The ball of light points in the middle. They lie on a sphere, breathe with a slow noise, and jump outwards with the voice. */
const DUST = `#version 300 es
precision highp float;
in vec4 dot4; uniform float time, flow, loud, busy, life, px; uniform vec2 lean; out float bright, white;
vec3 hash(vec3 p) { p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return -1. + 2. * fract(sin(p) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
  return mix(mix(mix(dot(hash(i), f), dot(hash(i + vec3(1,0,0)), f - vec3(1,0,0)), u.x), mix(dot(hash(i + vec3(0,1,0)), f - vec3(0,1,0)), dot(hash(i + vec3(1,1,0)), f - vec3(1,1,0)), u.x), u.y),
             mix(mix(dot(hash(i + vec3(0,0,1)), f - vec3(0,0,1)), dot(hash(i + vec3(1,0,1)), f - vec3(1,0,1)), u.x), mix(dot(hash(i + vec3(0,1,1)), f - vec3(0,1,1)), dot(hash(i + vec3(1,1,1)), f - vec3(1,1,1)), u.x), u.y), u.z);
}
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
void main() {
  vec3 n = dot4.xyz; float own = dot4.w;
  float swell = noise(n * 1.6 + vec3(0., flow * 1.3, flow * .7)), wave = .5 + .5 * sin(acos(clamp(n.y, -1., 1.)) * 6. - flow * 15.);
  float r = .405 + swell * .085 + .010 * sin(time * 1.5) + loud * (.02 + .13 * wave * (.35 + .65 * own));
  float free = step(.965, own), way = fract(own * 91. + time * .10); r += free * (.03 + .20 * way);      // a few leave and fade
  vec3 p = n * r; p.xz *= turn(time * (.20 + busy * .8) + lean.x * 6.); p.yz *= turn(.34 + .10 * sin(time * .3) + lean.y * 6.);
  float z = 1. / (2.4 - p.z); gl_Position = vec4(p.xy * z * 2.2 - lean * .02, 0., 1.);
  float front = smoothstep(-.45, .45, p.z);
  bright = (.08 + .92 * front * front) * (.62 + .38 * sin(time * (1.4 + own * 4.) + own * 40.)) * (.50 + .9 * max(0., swell + .25) + loud) * mix(1., 1. - way, free) * life;
  white = clamp(.42 + swell * 1.5 + loud * .55, 0., 1.);
  gl_PointSize = max(1., px * (.0040 + .0052 * front + .0042 * own * front) * (1. + loud * .35));
}`;
const DUST_COLOR = `#version 300 es
precision mediump float; in float bright, white; out vec4 color;
void main() { float a = smoothstep(1., .15, length(gl_PointCoord - .5) * 2.) * bright; color = vec4(mix(vec3(.30, .52, 1.), vec3(.92, .96, 1.), white) * a, a * .5); }`;

function build(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const s = gl.createShader(kind);
    if (!s) return null;
    gl.shaderSource(s, text);
    gl.compileShader(s);
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}
function feed(gl: WebGL2RenderingContext, program: WebGLProgram, name: string, data: Float32Array<ArrayBuffer>, size: number) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, name);
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
  return vao;
}
/** Points spread evenly over a sphere (golden angle), each with a number of its own. */
function points(n: number) {
  const d = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const own = Math.sin(i * 12.9898) * 43758.5453;
    d.set([Math.cos(i * 2.399963) * r, y, Math.sin(i * 2.399963) * r, own - Math.floor(own)], i * 4);
  }
  return d;
}

const LIFE: Record<Mood, number> = { calm: 1, listening: 1, thinking: 1, speaking: 1, off: 0.45 };

/** Draws until the returned function is called. null: this browser cannot, so the page shows the drawn rings instead. */
export function startOrb(canvas: HTMLCanvasElement, level: () => number, mood: () => Mood, still: boolean, onLost: () => void = () => undefined): (() => void) | null {
  const gl = canvas.getContext?.("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" }) as WebGL2RenderingContext | null;
  if (!gl) return null;
  const rings = build(gl, VERTEX, FRAGMENT);
  const dust = build(gl, DUST, DUST_COLOR);
  if (!rings || !dust) return null;
  const sheet = feed(gl, rings, "p", new Float32Array([-1, -1, 3, -1, -1, 3]), 2);
  const N = canvas.clientWidth > 120 ? 5200 : 1400;
  const ball = feed(gl, dust, "dot4", points(N), 4);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  const names = ["size", "time", "flow", "loud", "life", "busy", "fine", "lean", "px"];
  const where = (p: WebGLProgram) => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)]));
  const parts = [{ program: rings, vao: sheet, u: where(rings), draw: () => gl.drawArrays(gl.TRIANGLES, 0, 3) }, { program: dust, vao: ball, u: where(dust), draw: () => gl.drawArrays(gl.POINTS, 0, N) }];

  let time = 2;
  let flow = 3;
  let loud = 0;
  let life = LIFE[mood()];
  let busy = 0;
  const lean = { x: 0, y: 0, toX: 0, toY: 0 };
  let last = 0;
  let id = 0;
  let seen = true;
  function draw() {
    const scale = Math.min(Math.max(window.devicePixelRatio || 1, 2), 2.5); // at least double, so the lines stay fine on every screen
    const px = Math.max(1, Math.min(640, Math.round(canvas.clientWidth * scale)));
    if (canvas.width !== px || canvas.height !== px) canvas.width = canvas.height = px;
    gl!.viewport(0, 0, px, px);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    for (const { program, vao, u, draw: go } of parts) {
      gl!.useProgram(program);
      gl!.bindVertexArray(vao);
      gl!.uniform2f(u.size, px, px);
      gl!.uniform1f(u.px, px);
      gl!.uniform1f(u.time, time);
      gl!.uniform1f(u.fine, canvas.clientWidth > 120 ? 1 : 0); // small: only the large parts
      gl!.uniform1f(u.flow, flow);
      gl!.uniform1f(u.loud, loud);
      gl!.uniform1f(u.life, life);
      gl!.uniform1f(u.busy, busy);
      gl!.uniform2f(u.lean, lean.x, lean.y);
      go();
    }
  }
  function frame(now: number) {
    id = requestAnimationFrame(frame);
    if (!seen) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const m = mood();
    const v = Math.min(1, level() * 1.8);
    loud += (v - loud) * (1 - Math.exp(-dt * (v > loud ? 18 : 4))); // up fast, down slowly, like breath
    life += (LIFE[m] - life) * (1 - Math.exp(-dt * 3));
    busy += ((m === "thinking" ? 1 : 0) - busy) * (1 - Math.exp(-dt * 4));
    lean.x += (lean.toX - lean.x) * (1 - Math.exp(-dt * 5));
    lean.y += (lean.toY - lean.y) * (1 - Math.exp(-dt * 5));
    const pace = m === "off" ? 0.35 : 1;
    time += dt * (1 + loud * 0.6) * pace;
    flow += dt * (0.13 + busy * 0.16 + loud * 0.35) * pace;
    draw();
  }
  const move = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left - r.width / 2) / window.innerWidth;
    const y = (e.clientY - r.top - r.height / 2) / window.innerHeight;
    lean.toX = -x * 1.1; // it looks towards the pointer
    lean.toY = -y * 0.9;
  };
  const lost = () => {
    cancelAnimationFrame(id);
    onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  const eye = typeof IntersectionObserver === "function" ? new IntersectionObserver(([x]) => (seen = x.isIntersecting)) : null;
  eye?.observe(canvas);
  if (still) draw();
  else {
    window.addEventListener("pointermove", move, { passive: true });
    id = requestAnimationFrame(frame);
  }
  return () => {
    cancelAnimationFrame(id);
    eye?.disconnect();
    window.removeEventListener("pointermove", move);
    canvas.removeEventListener("webglcontextlost", lost);
    gl.getExtension("WEBGL_lose_context")?.loseContext(); // a browser allows only about 16 at a time; the canvas is not used again
  };
}
