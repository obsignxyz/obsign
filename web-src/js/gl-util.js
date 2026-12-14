// PERF 1: build WebGL programs WITHOUT blocking the main thread. Asking for COMPILE_STATUS / LINK_STATUS right after
// linkProgram makes the page wait for the GPU process (Lighthouse saw 150-430 ms tasks at start-up). With
// KHR_parallel_shader_compile the driver compiles in the background and we poll COMPLETION_STATUS between tasks.
const nextTask = () => new Promise((r) => setTimeout(r, 16));

export async function linkProgram(gl, vs, fs, attrs = []) {
  const ext = gl.getExtension("KHR_parallel_shader_compile");
  const mk = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
  const v = mk(gl.VERTEX_SHADER, vs), f = mk(gl.FRAGMENT_SHADER, fs);
  const p = gl.createProgram();
  gl.attachShader(p, v); gl.attachShader(p, f);
  attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
  gl.linkProgram(p);
  if (ext) for (let i = 0; i < 600 && !gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR); i++) await nextTask();
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getShaderInfoLog(v) || gl.getShaderInfoLog(f) || gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ""); u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}

/** Decodes + downscales an <img> OFF the main thread (from its bytes in the HTTP cache) and returns its pixels.
 *  Drawing the element straight into a canvas decodes it on the main thread, and reading back a GPU canvas waits on
 *  the GPU process; this does neither. */
export async function smallPixels(img, w, h) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  try {
    const bm = await createImageBitmap(await (await fetch(img.currentSrc || img.src)).blob(), { resizeWidth: w, resizeHeight: h, resizeQuality: "medium" });
    g.drawImage(bm, 0, 0, w, h); bm.close();
  } catch { g.drawImage(img, 0, 0, w, h); }
  return g.getImageData(0, 0, w, h).data;
}
