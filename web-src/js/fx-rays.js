// God-ray shimmer and dust in the light over the hero image. One full-screen fragment shader on a WebGL1 canvas
// that the page blends with `screen`. 30 fps cap, 0.75x resolution, paused off-screen and in hidden tabs.
const FRAG = `precision mediump float;
uniform vec2 uRes; uniform float uT; uniform vec2 uO; uniform float uS;
float h(float n){return fract(sin(n)*43758.5453);}
float nz(float x){float i=floor(x),f=fract(x);return mix(h(i),h(i+1.),f*f*(3.-2.*f));}
void main(){
  vec2 p=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
  vec2 d=p-uO; float ang=atan(d.x,d.y); float r=length(d)/uS;
  float a=ang*15.;
  float b=nz(a+uT*.05)*.6+nz(a*2.3-uT*.07)*.4; b=b*b*b;
  float cone=smoothstep(.7,.0,abs(ang));
  float fall=smoothstep(1500.,320.,r)*smoothstep(120.,420.,r);
  float shimmer=.7+.3*sin(uT*.5+a*.37);
  float rays=b*cone*fall*shimmer*.30;
  vec2 q=p/uS; q.y-=uT*7.; q.x+=sin(uT*.21+q.y*.012)*10.;
  vec2 cell=floor(q/26.); vec2 f=fract(q/26.)-.5;
  float rn=h(dot(cell,vec2(12.9898,78.233)));
  vec2 off=vec2(h(rn*91.7)-.5,h(rn*37.3)-.5)*.7;
  float m=smoothstep(.075,.0,length(f-off))*step(.86,rn);
  float tw=.45+.55*sin(uT*(.8+rn*1.6)+rn*40.);
  float dust=m*tw*cone*smoothstep(1350.,240.,r);
  gl_FragColor=vec4(vec3(.84,.9,.87)*rays+vec3(.96,.93,.86)*dust*.85,1.);
}`;
const VERT = `attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;

export function mountRays(canvas) {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return false;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr); gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const U = (n) => gl.getUniformLocation(pr, n);
  const uRes = U("uRes"), uT = U("uT"), uO = U("uO"), uS = U("uS");
  const K = 0.75;
  function size() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * K); canvas.height = Math.round(h * K);
    gl.viewport(0, 0, canvas.width, canvas.height);
    // same maths as object-fit: cover; object-position: 50% 30% on the 1920x1080 hero, so the light source sits where
    // the image's window is (above the crown), whatever the viewport shape
    const s = Math.max(w / 1920, h / 1080) * K;
    const ox = (canvas.width - 1920 * s) * 0.5, oy = (canvas.height - 1080 * s) * 0.3;
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform2f(uO, ox + 960 * s, oy - 260 * s);
    gl.uniform1f(uS, s);
  }
  size();
  addEventListener("resize", size);
  let on = true, last = 0;
  const t0 = performance.now();
  new IntersectionObserver(([e]) => { on = e.isIntersecting; if (on) requestAnimationFrame(loop); }).observe(canvas);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && on) requestAnimationFrame(loop); });
  function loop(now) {
    if (!on || document.hidden) return;
    if (now - last >= 33) {
      last = now;
      gl.uniform1f(uT, (now - t0) / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  return true;
}
