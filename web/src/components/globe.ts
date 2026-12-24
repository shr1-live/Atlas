/**
 * The living globe: a small planet whose mountains move, drawn by the graphics card. Its height lines are the same idea as the map
 * behind the page. It turns and breathes all the time; the loudness of a voice (the person's or Atlas') lifts the mountains and
 * sends rings outwards. No picture and no library: one shader.
 */
export type Mood = "calm" | "listening" | "thinking" | "speaking" | "off";

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size; uniform float spin, flow, loud, life, busy; uniform vec2 lean;
out vec4 color;

vec3 hash(vec3 p) { p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return -1. + 2. * fract(sin(p) * 43758.5453); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(mix(dot(hash(i), f), dot(hash(i + vec3(1,0,0)), f - vec3(1,0,0)), u.x), mix(dot(hash(i + vec3(0,1,0)), f - vec3(0,1,0)), dot(hash(i + vec3(1,1,0)), f - vec3(1,1,0)), u.x), u.y),
             mix(mix(dot(hash(i + vec3(0,0,1)), f - vec3(0,0,1)), dot(hash(i + vec3(1,0,1)), f - vec3(1,0,1)), u.x), mix(dot(hash(i + vec3(0,1,1)), f - vec3(0,1,1)), dot(hash(i + vec3(1,1,1)), f - vec3(1,1,1)), u.x), u.y), u.z);
}
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
vec3 place(vec3 p) { p.yz *= turn(.42 + lean.y); p.xz *= turn(spin + lean.x); return p; }
/** Height of the land at a point of the globe, about -1 to 1. */
float land(vec3 n) { return noise(n * 1.35 + vec3(0., flow, 0.)) * 1.45 + noise(n * 2.7 - vec3(flow * .8, 0., flow * .5)) * (.24 + loud * .26); }

void main() {
  vec2 q = (2. * gl_FragCoord.xy - size) / min(size.x, size.y);
  float radius = .56 + .012 * sin(flow * 5.) + loud * .075, rough = .055 + loud * .085;
  vec3 from = vec3(q * .92, 2.), dir = normalize(vec3(q * -.04, -1.));
  float far = 2. - 1.1, h = 0.; bool hit = false; vec3 at = from; float near = 9.;
  for (int i = 0; i < 40; i++) {
    at = from + dir * far;
    float len = length(at);
    h = land(place(at / max(len, .001)));
    float gap = len - radius - rough * h;
    if (gap < .0015) { hit = true; break; }
    if (gap < near) near = gap;
    far += gap * .6;
    if (far > 3.1) break;
  }
  float edge = length(q * .92);
  vec3 c = vec3(0.); float a = 0.;
  // a soft light around it, stronger with the voice
  float glow = exp(-max(0., edge - radius) * (7. - loud * 3.)) * (.34 + loud * .5) * life;
  c += vec3(.36, .50, 1.) * glow; a += glow * .75;
  // rings run outwards like a voice in the air
  for (int i = 0; i < 3; i++) {
    float f = fract(flow * (.9 + busy) + float(i) / 3.), r = radius + .04 + f * .40;
    float ring = smoothstep(.012, 0., abs(edge - r - .015 * noise(vec3(q * 3., flow * 3. + float(i))))) * pow(1. - f, 1.6) * (.16 + loud * 1.1) * life;
    c += vec3(.72, .81, 1.) * ring; a += ring;
  }
  if (hit) {
    vec3 n0 = normalize(at), e = vec3(.02, 0., 0.);
    vec3 slope = vec3(land(place(normalize(n0 + e.xyy))), land(place(normalize(n0 + e.yxy))), land(place(normalize(n0 + e.yyx)))) - h;
    vec3 n = normalize(n0 - (slope - dot(slope, n0) * n0) * rough / .02 * 1.25);
    float sun = max(0., dot(n, normalize(vec3(-.55, .7, .62)))), shine = pow(max(0., dot(reflect(dir, n), normalize(vec3(-.55, .7, .62)))), 28.);
    float rim = pow(1. - max(0., dot(n, -dir)), 2.4);
    vec3 body = mix(vec3(.045, .085, .30), vec3(.19, .33, .86), clamp(h * .75 + .45, 0., 1.)) * (.42 + sun * 1.05);
    float k = h * 5.2, w = clamp(fwidth(k), .015, .5), line = 1. - smoothstep(w * .5, w * 1.5, min(fract(k), 1. - fract(k)));
    float main = 1. - smoothstep(w * .8, w * 1.9, abs(k - floor(k / 3. + .5) * 3.));
    body = mix(body, vec3(.80, .87, 1.) * (.55 + sun * .6), clamp(line * .42 + main * .38, 0., 1.) * (1. - rim * .75));
    // light inside, seen through the thin places; it beats slowly
    body += vec3(.22, .42, 1.) * pow(max(0., dot(n0, -dir)), 5.) * smoothstep(.15, -.55, h) * (.30 + .10 * sin(flow * 9.) + loud * 1.2);
    body += vec3(.55, .68, 1.) * rim * (.75 + loud) + vec3(1.) * shine * .55;
    // while Atlas works, a light goes round the globe
    float g = place(n0).x * .5 + atan(n0.y, n0.x); body += vec3(.7, .82, 1.) * busy * pow(max(0., cos(g - flow * 14.)), 10.) * .6;
    c = mix(vec3(dot(body, vec3(.3, .5, .2))) * .55, body, life); a = 1.;
  }
  else { float side = 1. - smoothstep(0., .011, near); c = mix(c, vec3(.42, .56, 1.) * life, side * .8); a = max(a, side * .9); }   // a clean edge
  color = vec4(c, clamp(a, 0., 1.));
}`;

const LIFE: Record<Mood, number> = { calm: 1, listening: 1, thinking: 1, speaking: 1, off: 0.45 };

/** Draws until the returned function is called. null: this browser cannot, so the page shows the drawn rings instead. */
export function startGlobe(canvas: HTMLCanvasElement, level: () => number, mood: () => Mood, still: boolean, onLost: () => void = () => undefined): (() => void) | null {
  const gl = canvas.getContext?.("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" }) as WebGL2RenderingContext | null;
  if (!gl) return null;
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const s = gl.createShader(kind);
    if (!s) return null;
    gl.shaderSource(s, text);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(gl.getAttribLocation(program, "p"));
  gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(["size", "spin", "flow", "loud", "life", "busy", "lean"].map((n) => [n, gl.getUniformLocation(program, n)]));

  let spin = 0.6;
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
    gl!.uniform2f(u.size, px, px);
    gl!.uniform1f(u.spin, spin);
    gl!.uniform1f(u.flow, flow);
    gl!.uniform1f(u.loud, loud);
    gl!.uniform1f(u.life, life);
    gl!.uniform1f(u.busy, busy);
    gl!.uniform2f(u.lean, lean.x, lean.y);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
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
    spin += dt * (0.32 + busy * 1.1 + loud * 0.5) * pace;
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
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext(); // a browser allows only about 16 at a time; the canvas is not used again
  };
}
