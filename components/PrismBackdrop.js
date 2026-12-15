import { useEffect, useRef, useState } from 'react';

const VERT_SRC = `attribute vec2 a_pos; void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;
const FRAG_SRC = `
precision highp float;
uniform vec2 u_res; uniform float u_time; uniform vec2 u_mouse; uniform float u_intensity;
float hash21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){
  vec2 i=floor(p), f=fract(p), u=f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1.0,0.0)),u.x), mix(hash21(i+vec2(0.0,1.0)),hash21(i+vec2(1.0,1.0)),u.x), u.y);
}
float fbm(vec2 p){
  float v=0.0, a=0.5; mat2 rot=mat2(0.80,0.60,-0.60,0.80);
  for(int i=0;i<4;i++){ v+=a*vnoise(p); p=rot*p*1.92+vec2(1.7,9.2); a*=0.5; }
  return v;
}
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 mOff = (u_mouse - 0.5) * vec2(0.14, 0.08);
  float xNorm = (uv.x - 0.5) * 2.0;
  float hY = 0.355 + 0.082 * xNorm * xNorm;
  float distAbove = uv.y - hY;
  float px = 1.0 / u_res.y;
  float belowMask = smoothstep(-px * 1.5, px * 2.2, distAbove);
  float t = u_time;
  vec2 p = vec2((uv.x - 0.5) * aspect * 1.25, max(distAbove, 0.0) * 1.45) - mOff;
  vec2 q = vec2(fbm(p*1.15 + vec2(t*0.085, -t*0.055)), fbm(p*1.15 + vec2(5.2 - t*0.065, 1.3 + t*0.075)));
  vec2 r = vec2(fbm(p*1.35 + 1.85*q + vec2(1.7 + t*0.05, 9.2 - t*0.04)), fbm(p*1.35 + 1.85*q + vec2(8.3 - t*0.06, 2.8 + t*0.045)));
  float flow = fbm(p*1.05 + 1.55*r + vec2(t*0.03, -t*0.025));
  float horizDist = abs(distAbove);
  float totalLight = (exp(-horizDist*5.2)*0.92 + exp(-horizDist*2.15)*smoothstep(0.18,0.85,flow)*0.88 + exp(-horizDist*1.05)*smoothstep(0.32,0.92,r.x)*0.45) * u_intensity;
  vec3 palette = mix(vec3(0.06,0.72,0.96), vec3(0.10,0.86,0.56), smoothstep(0.15,0.55,q.y));
  palette = mix(palette, vec3(0.98,0.74,0.22), smoothstep(0.45,0.85,flow));
  palette = mix(palette, vec3(0.96,0.34,0.48), smoothstep(0.48,0.88,r.x)*0.75);
  palette = mix(palette, vec3(0.56,0.32,0.96), smoothstep(0.55,0.92,r.y)*0.65);
  palette += vec3(0.92,0.96,1.0) * exp(-horizDist*11.5) * (0.42 + 0.38*flow) * 0.52;
  float rimLine = exp(-abs(distAbove) / (px * 1.45));
  vec3 finalCol = palette * totalLight * belowMask + mix(palette*1.25, vec3(0.88,0.94,1.0), 0.42) * rimLine * 0.58 * u_intensity;
  gl_FragColor = vec4(max(finalCol, 0.0), 1.0);
}
`;

export default function PrismBackdrop({ active = true }) {
  const canvasRef = useRef(null);
  const [silOpacity, setSilOpacity] = useState(0.1);

  useEffect(() => {
    if (!active || !canvasRef.current) return undefined;
    const canvas = canvasRef.current;
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return undefined;

    const compile = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(prog); gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uMouse = gl.getUniformLocation(prog, 'u_mouse');
    const uIntensity = gl.getUniformLocation(prog, 'u_intensity');
    const mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };

    const onMove = (e) => {
      mouse.tx = e.clientX / Math.max(window.innerWidth, 1);
      mouse.ty = 1 - e.clientY / Math.max(window.innerHeight, 1);
    };
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      canvas.width = window.innerWidth * dpr; canvas.height = window.innerHeight * dpr;
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onMove, { passive: true });

    let raf, sim = 14, last = performance.now();
    const loop = (now) => {
      const dt = Math.min((now - last) * 0.001, 0.05); last = now;
      sim += dt * 0.42;
      mouse.x += (mouse.tx - mouse.x) * 0.04;
      mouse.y += (mouse.ty - mouse.y) * 0.04;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, sim);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.uniform1f(uIntensity, 1.0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
    };
  }, [active]);

  return (
    <>
      <canvas ref={canvasRef} style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', zIndex: 0, pointerEvents: 'none' }} />
      <div style={{ position: 'fixed', inset: 0, zIndex: 1, pointerEvents: 'none', opacity: silOpacity, mixBlendMode: 'screen' }}>
        <svg viewBox="0 0 1440 900" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" fill="none">
          <g transform="translate(70,120)">
            <rect x="92" y="95" width="196" height="122" rx="14" stroke="#7dd3fc" strokeWidth="1.8" fill="#7dd3fc" fillOpacity="0.14"/>
            <rect x="288" y="112" width="58" height="88" rx="4" stroke="#fff" strokeWidth="1.6" fill="#fff" fillOpacity="0.16"/>
            <polygon points="346,104 404,84 404,228 346,208" stroke="#fbbf24" strokeWidth="1.7" fill="#fbbf24" fillOpacity="0.14"/>
          </g>
          <g transform="translate(1020,90)">
            <circle cx="180" cy="180" r="150" stroke="#6ee7b7" strokeWidth="1.8"/>
            <circle cx="180" cy="180" r="65" stroke="#f472b6" strokeWidth="1.5"/>
          </g>
        </svg>
      </div>
    </>
  );
}