import{a as N}from"./c-chunk-MN7DF7SW.js";import{a as D}from"./c-chunk-5WEB2W7I.js";var te=Math.PI*2,C=11,n=()=>(C=C*16807%2147483647)/2147483647,u=N.length,ae=`
uniform vec4 uB[${u}];   // px, py (stage px), dir, sig
uniform vec4 uB2[${u}];  // spread, light weight (level x 1 or 1.6), amp, 1 = shaft switched off by the quality tier
uniform vec2 uView;       // stage W, H in css px
float beamAt(int i, vec2 p) {
  vec4 b = uB[i]; vec2 d = p - b.xy; float s = sin(b.z), c = cos(b.z);
  float along = d.x * s + d.y * c;
  if (along <= 0.) return 0.;
  float perp = d.x * c - d.y * s, r = along / uView.y, sig = b.w * (1. + uB2[i].x * r);
  float a = atan(perp, along) / sig;
  return exp(-a * a) * smoothstep(.02, .24, r) * (1. - .6 * smoothstep(.45, 1.4, r));
}`,K=`#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`,ue=`#version 300 es
precision highp float;
${ae}
uniform int uMode;        // 0..7 beam, 8 = streak A, 9 = streak B, 10 = bounce
uniform vec4 uTile;       // x, y, w, h in atlas px
uniform vec3 uRgb;
uniform float uNarrow;
uniform highp sampler2D uNoise; // R32F 256 x 4: streak A (two tables), streak B (two tables)
out vec4 o;
float n1(int row, float x) {
  float i = floor(x), f = x - i;
  int a = int(mod(i, 256.)), b = int(mod(i + 1., 256.));
  float va = texelFetch(uNoise, ivec2(a, row), 0).r, vb = texelFetch(uNoise, ivec2(b, row), 0).r;
  return va + (vb - va) * f * f * (3. - 2. * f);
}
void main() {
  vec2 q = (gl_FragCoord.xy - uTile.xy) / uTile.zw;   // 0..1 across the tile, v = 0 is the top of the stage
  vec2 p = q * uView;
  float a = 0.;
  if (uMode < 8) a = beamAt(uMode, p) * uB2[uMode].z;
  else if (uMode < 10) {
    int r0 = uMode == 8 ? 0 : 2;
    float ang = atan(p.x - uB[0].x, p.y - uB[0].y), c = beamAt(0, p);
    float v = n1(r0, ang * 46. + 10.) * .65 + n1(r0 + 1, ang * 113. + 40.) * .35; v = v * v * v;
    a = v * c * 1.1;
  } else {
    float dx = (p.x - uView.x * .5) / (uView.x * (uNarrow > .5 ? .5 : .3)), dy = (p.y - uView.y * .8) / (uView.y * .3);
    a = exp(-(dx * dx + dy * dy) * 1.6) * .2;
  }
  o = vec4(uRgb, floor(clamp(a, 0., 1.) * 255. + .5) / 255.);
}`,T=u+3,fe=`#version 300 es
precision highp float;
uniform sampler2D uAtlas;
uniform vec4 uL[${T}];   // origin x, y, sway (rad), x scale
uniform float uLa[${T}]; // alpha
uniform vec4 uT[${T}];   // tile x, y, w, h in atlas uv
uniform vec2 uView, uRes, uTexel;
out vec4 o;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uRes * uView;
  vec4 acc = vec4(0.);
  for (int i = 0; i < ${T}; i++) {
    float al = uLa[i];
    if (al < .004) continue;
    vec4 L = uL[i];
    vec2 d = p - L.xy; float c = cos(L.z), s = sin(L.z);
    vec2 q = vec2(d.x * c + d.y * s, -d.x * s + d.y * c); q.x /= L.w; q += L.xy;
    vec2 uv = q / uView;
    if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) continue;
    vec4 t = uT[i];
    vec4 tx = texture(uAtlas, t.xy + clamp(uv * t.zw, uTexel * .5, t.zw - uTexel * .5));
    acc += vec4(tx.rgb * tx.a, tx.a) * min(1., al);
  }
  o = min(acc, vec4(1.));
}`,ce=`#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec2 uRes;
out vec4 o;
void main() { o = texture(uTex, gl_FragCoord.xy / uRes); }`,le=`#version 300 es
precision highp float;
${ae}
in vec4 aA; // beam, depth z, kind (0 sharp, 1 glow, 2 bokeh), gold
in vec4 aB; // r, o, phase, twinkle speed
in vec4 aC; // seed, life (s), time offset, front (1 = big soft mote near the edges, not tied to a beam)
in vec2 aD; // front: start x, y (stage px)
uniform float uTime, uK;
uniform vec2 uRes;
out float vKind, vGold, vA;
uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float hf(uint x) { return float(hu(x) & 0xffffffu) / 16777216.; }
void hide() { gl_Position = vec4(2., 2., 0., 1.); gl_PointSize = 0.; vA = 0.; }
void main() {
  vKind = aA.z; vGold = aA.w;
  float t = uTime, z = aA.y, sp = .35 + (1. - z) * .9, ph = aB.z;
  vec2 p;
  if (aC.w > .5) {
    // big soft motes in front: they drift like the others at 0.6x speed and wrap top/bottom
    float sp6 = sp * .6, T0 = 0.;
    p = aD;
    p.x += 30. * sp6 * (-.03 / .11) * (cos(.11 * t + ph) - cos(.11 * T0 + ph));
    p.y += 30. * sp6 * (.035 * t + 1.2857 * (cos(.0042 * aD.x + .07 * t) - cos(.0042 * aD.x)) - .8 * (cos(.003 * aD.y - .05 * t) - cos(.003 * aD.y)));
    p.y = mod(p.y + 30., uView.y + 70.) - 30.;
    float a = aB.y * (.6 + .4 * sin(t * aB.w + ph));
    float r = aB.x * (aA.z > 1.5 ? 1. : 3.);
    vec2 c = p / uView * 2. - 1.;
    gl_Position = vec4(c.x, -c.y, 0., 1.);
    gl_PointSize = 2. * r * uK; vA = max(0., a);
    return;
  }
  int bi = int(aA.x + .5);
  if (uB2[bi].w > .5) { hide(); return; } // a shaft that is switched off (quality tier)
  // each mote lives a cycle of aC.y seconds, then reappears somewhere else in its beam (as the old respawn did)
  float life = aC.y, u = t + aC.z, cyc = floor(u / life), age = u - cyc * life, T0 = t - age;
  uint h = uint(aC.x) * 2654435761u + uint(cyc) * 40503u;
  vec4 b = uB[bi]; float s = sin(b.z), c = cos(b.z);
  float along = (.18 + sqrt(hf(h)) * 1.05) * uView.y, sig = b.w * (1. + uB2[bi].x * along / uView.y);
  float u1 = max(hf(h + 1u), 1e-6), u2 = hf(h + 2u);
  float g = sqrt(-2. * log(u1)) * cos(6.2831853 * u2);
  float ang = clamp(g * sig * ((bi == 0 && hf(h + 3u) < .4) ? 2.2 : .85), -1.2, 1.2), perp = tan(ang) * along;
  vec2 p0 = b.xy + along * vec2(s, c) + perp * vec2(c, -s);
  // drift: the old per-frame random walk + air currents, integrated in closed form
  float f1 = .25 + hf(h + 4u) * .45, f2 = .5 + hf(h + 5u) * .6, q1 = hf(h + 6u) * 6.283, q2 = hf(h + 7u) * 6.283;
  vec2 wander = sp * 5. * vec2(sin(f1 * t + q1) - sin(f1 * T0 + q1) + .6 * (sin(f2 * t + q2) - sin(f2 * T0 + q2)),
                               sin(f2 * t + q1) - sin(f2 * T0 + q1) + .6 * (sin(f1 * t + q2) - sin(f1 * T0 + q2)));
  p = p0 + wander;
  p.x += 30. * sp * (-.03 / .11) * (cos(.11 * t + ph) - cos(.11 * T0 + ph));
  p.y += 30. * sp * (.035 * age + 1.2857 * (cos(.0042 * p0.x + .07 * t) - cos(.0042 * p0.x + .07 * T0)) - .8 * (cos(.003 * p0.y - .05 * t) - cos(.003 * p0.y - .05 * T0)));
  if (p.y > uView.y + 30. || p.y < -30. || p.x < -40. || p.x > uView.x + 40.) { hide(); return; }
  float own = beamAt(bi, p);
  if (own < .002) { hide(); return; }
  float fade = clamp(age / 1.7, 0., 1.) * clamp((life - age) / 1.7, 0., 1.);
  // light here = every beam's contribution, so motes are brighter where beams cross
  float L = 0.;
  for (int i = 0; i < ${u}; i++) { float w = uB2[i].y; if (w > .01) L += (i == bi ? own : beamAt(i, p)) * w; }
  float tw = .55 + .45 * sin(t * aB.w + ph);
  float gl = L > .5 ? pow(max(0., sin(t * aB.w * 1.7 + ph * 3.)), 12.) * min(1.5, L) * 1.4 : 0.;
  float a = aB.y * fade * min(1.15, .1 + L * .95) * tw + gl * aB.y;
  if (a < .012) { hide(); return; }
  float r = aB.x * (aA.z > 1.5 ? 1. : 3.) * (1. + gl * .6);
  vec2 cc = p / uView * 2. - 1.;
  gl_Position = vec4(cc.x, -cc.y, 0., 1.);
  gl_PointSize = 2. * r * uK; vA = min(1., a);
}`,de=`#version 300 es
precision mediump float;
in float vKind, vGold, vA;
out vec4 o;
vec4 grad3(float d, vec4 c0, float s, vec4 c1, vec4 c2) { return d < s ? mix(c0, c1, d / s) : mix(c1, c2, (d - s) / (1. - s)); }
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  if (d >= 1. || vA <= 0.) discard;
  vec4 c;
  if (vKind > 1.5) { // bokeh: a soft disc with a brighter rim
    vec4 a0 = vec4(1., .886, .706, .5), a1 = vec4(1., .886, .706, .56), a2 = vec4(1., .863, .667, .72), a3 = vec4(1., .863, .667, 0.);
    c = d < .7 ? mix(a0, a1, d / .7) : d < .86 ? mix(a1, a2, (d - .7) / .16) : mix(a2, a3, (d - .86) / .14);
  } else if (vKind > .5) c = grad3(d, vec4(1., .973, .91, 1.), .18, vec4(1., .886, .667, .55), vec4(.863, .627, .314, 0.));
  else if (vGold > .5) c = grad3(d, vec4(1., .886, .667, 1.), .36, vec4(.925, .706, .376, .6), vec4(.863, .627, .314, 0.));
  else c = grad3(d, vec4(1., .973, .91, 1.), .32, vec4(1., .886, .667, .55), vec4(.863, .627, .314, 0.));
  o = vec4(c.rgb * c.a, c.a) * vA;
}`,me=(m,b)=>{let e=.72+.28*(.5+.5*Math.sin(b*m.br[0]+m.br[1])*Math.sin(b*m.br[0]*.53+m.br[1]*1.7));if(!m.fade)return e;let[E,v,f]=m.fade,y=((b/E+v)%1+1)%1,g=y<f?Math.sin(Math.PI*y/f):0;return e*Math.pow(g,.8)};async function pe(m,{count:b=1300}={}){let e=m.getContext("webgl2",{alpha:!0,premultipliedAlpha:!0,antialias:!1,depth:!1,stencil:!1,preserveDrawingBuffer:!1});if(!e)return null;let E={dpr:1.25,motes:1,shafts:!0},[v,f,y,g]=await Promise.all([D(e,K,ue,["p"]),D(e,K,fe,["p"]),D(e,K,ce,["p"]),D(e,le,de,["aA","aB","aC","aD"])]),X=e.createVertexArray();e.bindVertexArray(X),e.bindBuffer(e.ARRAY_BUFFER,e.createBuffer()),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW),e.enableVertexAttribArray(0),e.vertexAttribPointer(0,2,e.FLOAT,!1,0,0);let Y=new Float32Array(256*4);for(let[o,t]of[[0,5],[2,9]]){C=t;for(let i=0;i<512;i++)Y[o*256+i]=n()}let $=e.createTexture();e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,$),e.texImage2D(e.TEXTURE_2D,0,e.R32F,256,4,0,e.RED,e.FLOAT,Y),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.NEAREST),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.NEAREST),C=17;let p=N.map(o=>({...o})),re=()=>{let o=n()*p.reduce((t,i)=>t+i.motes,0);for(let t=0;t<p.length;t++)if(o-=p[t].motes,o<=0)return t;return 0},R=Math.round(b*1.3),q=Math.max(5,Math.round(R/60)),z=new Float32Array((R+q)*14);for(let o=0;o<R;o++){let t=n()<.06?n()*.1:.1+n()*.9,i=re(),s,r,l;t<.1?(s=2,r=5+n()*9,l=.035+n()*.05):t<.36?(s=1,r=1.3+n()*2,l=.42+n()*.35):(s=0,r=.7+n()*1.1,l=.8+n()*.2);let a=18+n()*30;z.set([i,t,s,n()<.42?1:0,r,l,n()*te,.6+n()*2.2,Math.floor(n()*1e6),a,n()*a,0,0,0],o*14)}let I=[];for(let o=0;o<q;o++){let t=n()<.7?2:1,i=t===2?9+n()*14:1.6+n()*1.6,s=t===2?.03+n()*.035:.5,r=n()<.5,l=r?n()*.24:.76+n()*.24,a=.08+n()*.8;I.push([l,a]),z.set([0,.02,t,0,i,s,n()*te,.5+n(),0,1,0,1,0,0],(R+o)*14)}let W=e.createVertexArray();e.bindVertexArray(W);let H=e.createBuffer();e.bindBuffer(e.ARRAY_BUFFER,H),e.bufferData(e.ARRAY_BUFFER,z,e.STATIC_DRAW),[[0,4,0],[1,4,16],[2,4,32],[3,2,48]].forEach(([o,t,i])=>{e.enableVertexAttribArray(o),e.vertexAttribPointer(o,t,e.FLOAT,!1,56,i)}),e.bindVertexArray(null);let O=e.createTexture(),oe=e.createFramebuffer(),G=e.createTexture(),Q=e.createFramebuffer(),c=0,x=0,L=1,w=0,F=0,P=0,S=0,h=0,A=0,M=0,_=0,j=0,J=new Float32Array(T*4),Z=(o,t,i)=>{e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,o),e.texImage2D(e.TEXTURE_2D,0,e.RGBA8,t,i,0,e.RGBA,e.UNSIGNED_BYTE,null),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE)},ee=(o,t)=>{let i=new Float32Array(u*4),s=new Float32Array(u*4);p.forEach((r,l)=>{i.set([r.px,r.py,r.dir,r.sig],l*4);let a=t==null?1:r.lv,d=E.shafts||!r.fade;s.set([r.spread,d&&a>.01?a*(r.id==="main"?1:1.6):0,r.amp,d?0:1],l*4)}),e.uniform4fv(o.uB,i),e.uniform4fv(o.uB2,s),e.uniform2f(o.uView,c,x)};function ie(o,t,i,s){s&&(E=s),c=Math.max(1,Math.round(o)),x=Math.max(1,Math.round(t)),L=Math.min(E.dpr,i||1,Math.sqrt(35e5/(c*x))),w=Math.round(c*L),F=Math.round(x*L),m.width=w,m.height=F,P=Math.max(1,w>>1),S=Math.max(1,F>>1),Z(G,P,S),e.bindFramebuffer(e.FRAMEBUFFER,Q),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,G,0);let r=c/x<1;for(let a of p)a.px=a.x*c,a.py=a.y*x,a.sig=N.find(d=>d.id===a.id).sig*(r?1.35:1);h=Math.min(300,Math.round(c/5)),A=Math.max(1,Math.round(h*x/c)),M=h*4,_=A*3,Z(O,M,_),e.bindFramebuffer(e.FRAMEBUFFER,oe),e.framebufferTexture2D(e.FRAMEBUFFER,e.COLOR_ATTACHMENT0,e.TEXTURE_2D,O,0),e.disable(e.BLEND),e.useProgram(v.p),e.bindVertexArray(X),ee(v.u,null),e.activeTexture(e.TEXTURE1),e.bindTexture(e.TEXTURE_2D,$),e.uniform1i(v.u.uNoise,1),e.uniform1f(v.u.uNarrow,r?1:0),e.enable(e.SCISSOR_TEST);for(let a=0;a<T;a++){let d=a%4*h,V=Math.floor(a/4)*A;e.viewport(d,V,h,A),e.scissor(d,V,h,A),e.uniform1i(v.u.uMode,a),e.uniform4f(v.u.uTile,d,V,h,A);let k=a<u?p[a].rgb:a<u+2?[255,226,178]:[255,160,88];e.uniform3f(v.u.uRgb,k[0]/255,k[1]/255,k[2]/255),e.drawArrays(e.TRIANGLES,0,3),J.set([d/M,V/_,h/M,A/_],a*4)}e.disable(e.SCISSOR_TEST),e.bindFramebuffer(e.FRAMEBUFFER,null),e.bindBuffer(e.ARRAY_BUFFER,H);let l=new Float32Array(I.flatMap(([a,d])=>[a*c,d*x]));for(let a=0;a<I.length;a++)e.bufferSubData(e.ARRAY_BUFFER,((R+a)*14+12)*4,l.subarray(a*2,a*2+2));j=Math.round(b*Math.min(1.3,Math.max(.45,c*x/(1440*900)))*E.motes)}let ne=performance.now()/1e3,B=new Float32Array(T),U=new Float32Array(T*4);function se(o){let t=o-ne+8;for(let s of p)s.lv=me(s,t);let i=p[0];for(let s=0;s<u;s++){let r=p[s];U.set([r.px,r.py,Math.sin(t*.045+r.br[1])*(r.fade?.03:.012),r.id==="main"?.95+.08*r.lv:1],s*4),B[s]=!E.shafts&&r.fade?0:r.lv}U.set([i.px,i.py,Math.sin(t*.05)*.018,.94+.08*i.lv],u*4),B[u]=(.4+.35*(.5+.5*Math.sin(t*.23)))*i.lv,U.set([i.px,i.py,-Math.sin(t*.04+2)*.022,1.04-.06*i.lv],(u+1)*4),B[u+1]=(.35+.35*(.5+.5*Math.sin(t*.19+2.1)))*i.lv,U.set([0,0,0,1],(u+2)*4),B[u+2]=.7+.3*Math.sin(t*.21+.8),e.bindFramebuffer(e.FRAMEBUFFER,Q),e.viewport(0,0,P,S),e.disable(e.BLEND),e.useProgram(f.p),e.bindVertexArray(X),e.activeTexture(e.TEXTURE0),e.bindTexture(e.TEXTURE_2D,O),e.uniform1i(f.u.uAtlas,0),e.uniform4fv(f.u.uL,U),e.uniform1fv(f.u.uLa,B),e.uniform4fv(f.u.uT,J),e.uniform2f(f.u.uView,c,x),e.uniform2f(f.u.uRes,P,S),e.uniform2f(f.u.uTexel,1/M,1/_),e.drawArrays(e.TRIANGLES,0,3),e.bindFramebuffer(e.FRAMEBUFFER,null),e.viewport(0,0,w,F),e.clearColor(0,0,0,0),e.clear(e.COLOR_BUFFER_BIT),e.enable(e.BLEND),e.blendFunc(e.ONE,e.ONE),e.useProgram(y.p),e.bindTexture(e.TEXTURE_2D,G),e.uniform1i(y.u.uTex,0),e.uniform2f(y.u.uRes,w,F),e.drawArrays(e.TRIANGLES,0,3),e.useProgram(g.p),e.bindVertexArray(W),ee(g.u,t),e.uniform1f(g.u.uTime,t),e.uniform1f(g.u.uK,L),e.drawArrays(e.POINTS,0,j),e.drawArrays(e.POINTS,R,q)}return{resize:ie,frame:se,gl:e}}export{pe as a};
