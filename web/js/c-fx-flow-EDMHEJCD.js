import{a as O,b as U}from"./c-chunk-5WEB2W7I.js";import{b as I,c as L,e as D}from"./c-chunk-5BBGRZT2.js";var K=Math.PI*2,_=()=>new Promise(a=>setTimeout(a,0));async function $(a,m,v){let u=Math.max(8,Math.round(200*a.naturalHeight/a.naturalWidth)),G=await U(a,200,u),s=200*u,f=new Float32Array(s),W=new Float32Array(s);for(let e=0;e<s;e++){let i=G[e*4],o=G[e*4+1],c=G[e*4+2];f[e]=(.3*i+.59*o+.11*c)/255,W[e]=Math.max(0,f[e]-.12)*(.55+Math.max(0,(i-c)/255)*3)}let t=(e,i)=>{let o=new Float32Array(s);for(let c=0;c<2;c++){for(let n=0;n<u;n++){let x=0,g=0;for(let l=-i;l<200+i;l++)l+i<200&&(x+=e[n*200+l+i],g++),l-i-1>=0&&(x-=e[n*200+l-i-1],g--),l>=0&&l<200&&(o[n*200+l]=x/g)}for(let n=0;n<200;n++){let x=0,g=0;for(let l=-i;l<u+i;l++)l+i<u&&(x+=o[(l+i)*200+n],g++),l-i-1>=0&&(x-=o[(l-i-1)*200+n],g--),l>=0&&l<u&&(e[l*200+n]=x/g)}}return e};await _(),t(f,1),await _();let h=new Float32Array(s),d=new Float32Array(s),y=new Float32Array(s);for(let e=1;e<u-1;e++)for(let i=1;i<199;i++){let o=e*200+i,c=f[o-200+1]+2*f[o+1]+f[o+200+1]-f[o-200-1]-2*f[o-1]-f[o+200-1],n=f[o+200-1]+2*f[o+200]+f[o+200+1]-f[o-200-1]-2*f[o-200]-f[o-200+1];h[o]=c*c,d[o]=n*n,y[o]=c*n}for(let e of[h,d,y])await _(),t(e,4);await _(),t(W,1),await _();let A=new Float32Array(s),p=new Float32Array(s),M=new Float32Array(s),P=u/200;for(let e=0;e<u;e++)for(let i=0;i<200;i++){let o=e*200+i,c=h[o],n=d[o],x=y[o],g=.5*Math.atan2(2*x,c-n),l=-Math.sin(g),R=Math.cos(g),r=Math.sqrt((c-n)**2+4*x*x)/(c+n+1e-6),C=i/200-v[0],F=(e/u-v[1])*P,S=Math.hypot(C,F)+1e-6,N=m==="out"?C/S:-F/S,k=m==="out"?F/S:C/S;l*N+R*k<0&&(l=-l,R=-R);let B=Math.min(1,r*1.6);l=l*B+N*(1-B)*.6,R=R*B+k*(1-B)*.6;let z=Math.hypot(l,R)+1e-6;A[o]=l/z,p[o]=R/z,M[o]=r}await _();let w=new Float32Array(s),E=0;for(let e=0;e<s;e++){let i=m==="swirl"&&e/200>u*.72?.3:1;E+=W[e]*W[e]*(.4+M[e])*i,w[e]=E}return{GW:200,GH:u,fx:A,fy:p,cdf:w,total:E}}var b=48,H=202;async function V(a,m,{NT:v,speed:T,light:u}){let G=7,s=()=>(G=G*16807%2147483647)/2147483647,f=(h,d)=>{let y=Math.min(a.GW-1,Math.max(0,h*a.GW|0));return Math.min(a.GH-1,Math.max(0,d*a.GH|0))*a.GW+y},W=m.naturalWidth/m.naturalHeight,t=new Float32Array((b+1)*v*2);for(let h=0;h<v;h++){h%64===63&&await _();let d,y;if(u&&s()<.07)d=u[0]+(s()-.5)*.02,y=u[1]+(s()-.5)*.03;else{let o=s()*a.total,c=0,n=a.cdf.length-1;for(;c<n;){let x=c+n>>1;a.cdf[x]<o?c=x+1:n=x}d=(c%a.GW+s())/a.GW,y=((c/a.GW|0)+s())/a.GH}let A=f(d,y),p=a.fx[A],M=a.fy[A],P=!1,w=(.35+s()*s()*1.6)*T,E=.0011,e=h*(b+1)*2,i=0;for(let o=0;o<=H;o++){if(o>=i*H/(b-1)-1e-6&&i<b&&(t[e+i*2]=P?-9:d,t[e+i*2+1]=P?-9:y,i++),P)continue;A=f(d,y);let c=a.fx[A],n=a.fy[A];c*p+n*M<0&&(c=-c,n=-n),p+=(c-p)*.25,M+=(n-M)*.25;let x=Math.hypot(p,M)||1;p/=x,M/=x,d+=p*w*E,y+=M*w*E*W,(d<-.02||d>1.02||y<-.02||y>1.02)&&(P=!0)}t[e+b*2]=w,t[e+b*2+1]=0}return t}var Y=`#version 300 es
precision highp float;
in vec4 aA; // seed, life (s), time offset, kind (0 mote, 1 bokeh)
in vec4 aB; // bokeh: u0, v, r, o
in vec4 aC; // bokeh: phase, twinkle, speed, -
uniform highp sampler2D uPaths;
uniform float uTime, uK, uSize, uTrail, uNT;
uniform vec2 uView;            // canvas css px
uniform vec4 uCover;           // oX, oY, dW, dH (object-fit: cover of the photo)
out float vGold, vA, vKind;
uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float hf(uint x) { return float(hu(x) & 0xffffffu) / 16777216.; }
void hide() { gl_Position = vec4(2., 2., 0., 1.); gl_PointSize = 0.; vA = 0.; }
void place(vec2 p, float r) { vec2 c = p / uView * 2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.); gl_PointSize = 2. * r * uK; }
void main() {
  float t = uTime;
  vKind = aA.w;
  if (aA.w > .5) { // big soft motes in front, drifting sideways
    if (uTrail > .5) { hide(); return; }
    float u = -.08 + mod(aB.x + .08 + aC.z * 30. * t, 1.16);
    vGold = 0.; vA = aB.w * (.6 + .4 * sin(t * aC.y + aC.x));
    place(vec2(u, aB.y) * uView, aB.z);
    return;
  }
  float life = aA.y, uu = t + aA.z, cyc = floor(uu / life), age = uu - cyc * life;
  uint h = uint(aA.x) * 2654435761u + uint(cyc) * 40503u;
  int k = int(hf(h) * uNT);
  float sp = texelFetch(uPaths, ivec2(${b}, k), 0).r;
  if (uTrail > .5 && sp <= .9) { hide(); return; }
  float f = age * 30. / (${H}. / ${b-1}.);
  int i0 = int(floor(f)); float fr = f - float(i0);
  vec2 s0 = texelFetch(uPaths, ivec2(i0, k), 0).rg, s1 = texelFetch(uPaths, ivec2(min(i0 + 1, ${b-1}), k), 0).rg;
  if (s0.x < -5. || s1.x < -5.) { hide(); return; } // the old mote left the photo here and respawned
  vec2 uv = mix(s0, s1, fr);
  float r = (.7 + hf(h + 1u) * hf(h + 2u) * 2.4) * uSize, tw = 1. + hf(h + 3u) * 3., ph = hf(h + 4u) * 6.2831853, o = .35 + hf(h + 5u) * .6;
  vGold = hf(h + 6u) < .55 ? 1. : 0.;
  float lf = sin(3.14159265 * min(1., age / life));
  float twk = .55 + .45 * sin(t * tw + ph);
  float gl = pow(max(0., sin(t * tw * .7 + ph * 2.)), 16.);
  float a = o * lf * twk + gl * .5 * lf;
  if (a < .02) { hide(); return; }
  vec2 p = uCover.xy + uv * uCover.zw;
  float rr = r * 3. * (1. + gl * .5);
  if (uTrail > .5) { // fast motes leave a short trail behind them
    vec2 d = (s1 - s0) * vec2(1., uCover.w / uCover.z); d = length(d) > 0. ? normalize(d) : vec2(0.);
    p -= d * sp * 7.; rr *= .8; a *= .4;
  }
  vA = min(1., a);
  place(p, rr);
}`,j=`#version 300 es
precision mediump float;
in float vGold, vA, vKind;
out vec4 o;
vec4 grad3(float d, vec4 c0, float s, vec4 c1, vec4 c2) { return d < s ? mix(c0, c1, d / s) : mix(c1, c2, (d - s) / (1. - s)); }
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  if (d >= 1. || vA <= 0.) discard;
  vec4 c;
  if (vKind > .5) {
    vec4 a0 = vec4(1., .886, .69, .38), a1 = vec4(1., .871, .667, .44), a2 = vec4(1., .839, .627, .6), a3 = vec4(1., .839, .627, 0.);
    c = d < .72 ? mix(a0, a1, d / .72) : d < .88 ? mix(a1, a2, (d - .72) / .16) : mix(a2, a3, (d - .88) / .12);
  } else if (vGold > .5) c = grad3(d, vec4(1., .91, .729, 1.), .3, vec4(.941, .745, .424, .62), vec4(.839, .588, .275, 0.));
  else c = grad3(d, vec4(1., .98, .933, 1.), .28, vec4(1., .894, .698, .55), vec4(.863, .667, .353, 0.));
  o = vec4(c.rgb * c.a, c.a) * vA;
}`;function X(a,m){let v=a.getBoundingClientRect(),T=v.width,u=v.height,G=m.naturalWidth,s=m.naturalHeight,f=Math.max(T/G,u/s),W=G*f,t=s*f,h=getComputedStyle(m).objectPosition.split(" ").map(d=>d.endsWith("%")?parseFloat(d)/100:.5);return{W:T,H:u,dW:W,dH:t,oX:(T-W)*h[0],oY:(u-t)*(h[1]??.5)}}function Q(a,m,v){let T=()=>{let t=X(m.parentElement,a),h=t.dW*.16;Object.assign(m.style,{left:`${t.oX+v[0]*t.dW-h/2}px`,top:`${t.oY+v[1]*t.dH-h/2}px`,width:`${h}px`,height:`${h}px`})};T();let u=0;addEventListener("resize",()=>{clearTimeout(u),u=setTimeout(T,150)});let G=[],s=480,f=60;for(let t=0;t<=s;t++){let h=t/s*f,d=.5+.3*Math.sin(h*1.3)*Math.sin(h*.47+1)+.08*Math.sin(h*7.1)*Math.sin(h*3.3);G.push({offset:t/s,opacity:Math.max(0,Math.min(1,d)).toFixed(3)})}let W=m.animate(G,{duration:f*1e3,iterations:1/0});new IntersectionObserver(([t])=>t.isIntersecting?W.play():W.pause()).observe(m.parentElement)}async function Z(a,m,{count:v=700,bokeh:T=10,sense:u="swirl",center:G=[.5,.5],speed:s=1,light:f=null,size:W=1}={}){let t=a.getContext("webgl2",{alpha:!0,premultipliedAlpha:!0,antialias:!1,depth:!1,stencil:!1});if(!t)return!1;let h=await $(m,u,G),d=v>400?1024:512,y=await V(h,m,{NT:d,speed:s,light:f}),A=await O(t,Y,j,["aA","aB","aC"]);t.useProgram(A.p);let p=r=>A.u[r],M=t.createTexture();t.bindTexture(t.TEXTURE_2D,M),t.texImage2D(t.TEXTURE_2D,0,t.RG32F,b+1,d,0,t.RG,t.FLOAT,y),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MIN_FILTER,t.NEAREST),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MAG_FILTER,t.NEAREST),t.uniform1i(p("uPaths"),0),t.uniform1f(p("uNT"),d),t.uniform1f(p("uSize"),W);let P=13,w=()=>(P=P*16807%2147483647)/2147483647,E=new Float32Array((v+T)*12);for(let r=0;r<v;r++){let C=2.2+w()*4.5;E.set([Math.floor(w()*1e6),C,w()*C,0],r*12)}for(let r=0;r<T;r++)E.set([0,1,0,1,w(),.1+w()*.85,16+w()*26,.05+w()*.07,w()*K,.3+w()*.5,12e-5+w()*2e-4,0],(v+r)*12);t.bindBuffer(t.ARRAY_BUFFER,t.createBuffer()),t.bufferData(t.ARRAY_BUFFER,E,t.STATIC_DRAW);for(let r=0;r<3;r++)t.enableVertexAttribArray(r),t.vertexAttribPointer(r,4,t.FLOAT,!1,48,r*16);t.enable(t.BLEND),t.blendFunc(t.ONE,t.ONE);let e=a.parentElement,i=v;function o(){let r=X(e,m),C=I(),F=Math.min(C.dpr,devicePixelRatio||1);a.width=Math.round(r.W*F),a.height=Math.round(r.H*F),t.viewport(0,0,a.width,a.height),t.uniform1f(p("uK"),F),t.uniform2f(p("uView"),r.W,r.H),t.uniform4f(p("uCover"),r.oX,r.oY,r.dW,r.dH),i=Math.round(v*Math.max(.5,C.motes))}let c=p("uTime"),n=p("uTrail"),x=performance.now()/1e3;function g(r){t.clearColor(0,0,0,0),t.clear(t.COLOR_BUFFER_BIT),t.uniform1f(c,r-x),t.uniform1f(n,1),t.drawArrays(t.POINTS,0,i),t.uniform1f(n,0),t.drawArrays(t.POINTS,0,i),t.drawArrays(t.POINTS,v,T)}o();let l=0;addEventListener("resize",()=>{clearTimeout(l),l=setTimeout(o,150)}),L(o);let R=D(e,g);return a.addEventListener("webglcontextlost",r=>{r.preventDefault(),R.stop(),a.classList.remove("on")}),a.classList.add("on"),!0}export{Z as mountFlow,Q as mountGlow};
