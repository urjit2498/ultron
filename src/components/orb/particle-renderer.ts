// WebGL (1.0, for the widest device support) renderer for the particle orb: one draw call for ~6–20k
// additive points plus one for the filament lines. All motion happens in the vertex shader.

import type { OrbParams } from "./particle-params";

// 3D simplex noise: Ian McEwan and Stefan Gustavson, "webgl-noise" (MIT licence).
const NOISE = `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+10.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.0-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;vec4 s1=floor(b1)*2.0+1.0;vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.5-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m=m*m;
  return 105.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const VERTEX = `
precision highp float;
attribute vec4 aParticle; // xyz on/inside the unit sphere, w = per-particle random
uniform float uTime, uExpand, uChurn, uSwirl, uLevel, uBreath, uPointSize, uScale, uLine, uAspect;
varying float vHeat, vAlpha, vRim;
${NOISE}
mat3 rotY(float a){float c=cos(a),s=sin(a);return mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c);}
mat3 rotX(float a){float c=cos(a),s=sin(a);return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c);}
void main(){
  vec3 p = aParticle.xyz;
  float r = length(p);
  float rnd = fract(aParticle.w);
  // Inner particles swirl faster (thinking pulls the cloud into a vortex).
  p = rotY(uTime * (0.12 + uSwirl * (1.2 - r))) * p;
  // Churn: displace along 3D noise so the outline breathes and morphs.
  vec3 q = p * 1.35 + vec3(0.0, uTime * 0.35, 0.0);
  vec3 n = vec3(snoise(q), snoise(q + 19.1), snoise(q + 37.7));
  // A second, finer octave makes the outline wispy rather than a clean ball.
  vec3 q2 = p * 3.1 - vec3(uTime * 0.5, 0.0, uTime * 0.2);
  vec3 n2 = vec3(snoise(q2 + 5.3), snoise(q2 + 11.7), snoise(q2 + 23.9));
  p += (n * (0.12 + 0.26 * r) + n2 * 0.07 * r) * uChurn;
  // Size: state expansion, breathing, and the live audio level rippling the surface.
  float ripple = uLevel * (0.25 + 0.35 * r) * (0.75 + 0.5 * snoise(p * 3.0 + uTime));
  p *= 1.0 + uExpand + uBreath + ripple;
  p = rotX(0.35) * p;
  float depth = 1.0 / (2.6 - p.z);
  gl_Position = vec4(p.x * depth * uScale / uAspect, p.y * depth * uScale, 0.0, 1.0);
  float twinkle = 0.65 + 0.35 * sin(uTime * (1.5 + rnd * 3.0) + rnd * 40.0);
  vHeat = clamp(1.0 - r * 1.05, 0.0, 1.0);
  // The shell glows too, so the outline reads as a sphere of embers, not just a hot dot.
  vRim = smoothstep(0.55, 1.0, r);
  // Most dots are faint; about one in ten is a bright spark. That reads as a dotted ember sphere
  // instead of summing into a solid disc.
  float spark = step(0.9, rnd);
  vAlpha = mix(twinkle * (0.2 + 0.9 * vHeat * vHeat + 0.45 * vRim + spark * 0.9) * (0.7 + 0.6 * depth), 0.55 * (1.0 - fract(aParticle.w)), uLine);
  gl_PointSize = uPointSize * (0.55 + rnd * 0.7 + spark * 0.9) * (0.75 + vHeat * 0.8) * depth * 2.2;
}`;

const FRAGMENT = `
precision highp float;
uniform float uIntensity, uAmber, uLine;
varying float vHeat, vAlpha, vRim;
void main(){
  float a = 1.0;
  if (uLine < 0.5) {
    vec2 d = gl_PointCoord - 0.5;
    a = smoothstep(0.5, 0.15, length(d)); // crisp dot with a soft edge
  }
  vec3 deep = vec3(0.32, 0.02, 0.05);
  vec3 red = vec3(0.898, 0.141, 0.231);   // #E5243B
  vec3 hot = vec3(1.0, 0.92, 0.88);
  vec3 amber = vec3(0.91, 0.69, 0.29);
  vec3 c = mix(deep, red, max(smoothstep(0.0, 0.45, vHeat), vRim * 0.95));
  c = mix(c, hot, smoothstep(0.62, 1.0, vHeat));
  c = mix(c, amber * (0.6 + 0.6 * vHeat), uAmber);
  float alpha = a * vAlpha * uIntensity;
  gl_FragColor = vec4(c * alpha, alpha);
}`;

export type Renderer = { draw(time: number, params: OrbParams, level: number): void; resize(width: number, height: number, dpr: number): void; dispose(): void };

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader compile failed");
  return shader;
}

/** Returns null when WebGL isn't available, so the caller can fall back to the CSS orb. */
export function createRenderer(canvas: HTMLCanvasElement, particles: Float32Array, filaments: Float32Array): Renderer | null {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" });
  if (!gl) return null;

  let program: WebGLProgram;
  try {
    program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn("ULTRON orb: shader link failed, using the CSS orb", gl.getProgramInfoLog(program));
      return null;
    }
  } catch (error) {
    console.warn("ULTRON orb: shader compile failed, using the CSS orb", error instanceof Error ? error.message : error);
    return null;
  }
  gl.useProgram(program);

  const upload = (data: Float32Array) => {
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return buffer;
  };
  const pointBuffer = upload(particles);
  const lineBuffer = upload(filaments);
  const attr = gl.getAttribLocation(program, "aParticle");
  const u = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    time: u("uTime"),
    expand: u("uExpand"),
    churn: u("uChurn"),
    swirl: u("uSwirl"),
    level: u("uLevel"),
    breath: u("uBreath"),
    pointSize: u("uPointSize"),
    scale: u("uScale"),
    line: u("uLine"),
    aspect: u("uAspect"),
    intensity: u("uIntensity"),
    amber: u("uAmber"),
  };

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE); // additive glow
  gl.disable(gl.DEPTH_TEST);

  let pointPx = 2;
  let aspect = 1;
  const bind = (buffer: WebGLBuffer) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr, 4, gl.FLOAT, false, 0, 0);
  };

  return {
    resize(width, height, dpr) {
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
      aspect = width / Math.max(1, height);
      // Point size scales with the canvas so small and large orbs look alike.
      pointPx = Math.max(1.4, (Math.min(width, height) * dpr) / 300);
    },
    draw(time, params, level) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const breath = params.breathe * Math.sin(time * Math.PI * 2 * params.breatheHz);
      const flicker = params.flicker > 0 ? 1 - params.flicker * Math.max(0, Math.sin(time * 23) * Math.sin(time * 7.3)) : 1;
      gl.uniform1f(uniforms.time, time * params.speed * 3);
      gl.uniform1f(uniforms.expand, params.expand);
      gl.uniform1f(uniforms.churn, params.churn);
      gl.uniform1f(uniforms.swirl, params.swirl);
      gl.uniform1f(uniforms.level, level * params.levelGain);
      gl.uniform1f(uniforms.breath, breath);
      gl.uniform1f(uniforms.scale, 1.55);
      gl.uniform1f(uniforms.aspect, aspect);
      gl.uniform1f(uniforms.intensity, params.intensity * flicker);
      gl.uniform1f(uniforms.amber, params.amber);

      gl.uniform1f(uniforms.line, 0);
      gl.uniform1f(uniforms.pointSize, pointPx);
      bind(pointBuffer);
      gl.drawArrays(gl.POINTS, 0, particles.length / 4);

      gl.uniform1f(uniforms.line, 1);
      bind(lineBuffer);
      gl.drawArrays(gl.LINES, 0, filaments.length / 4);
    },
    dispose() {
      gl.deleteBuffer(pointBuffer);
      gl.deleteBuffer(lineBuffer);
      gl.deleteProgram(program);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
