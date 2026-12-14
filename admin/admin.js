// Obsign admin: log in once, then every save uses the session cookie (no password per edit).
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const TEXT_FIELDS = ["ca", "buyUrl"];
  const FLAGS = ["launched"];
  const form = $("cfg-form");

  async function api(path, body) {
    const opts = body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    const r = await fetch(path, { credentials: "same-origin", ...opts });
    const j = await r.json().catch(() => ({ ok: false, error: `server answered ${r.status}` }));
    return { status: r.status, ...j };
  }
  function say(el, text, kind) { el.textContent = text; el.className = `msg ${kind || ""}`; }

  function show(view) {
    $("login").hidden = view !== "login";
    $("editor").hidden = view !== "editor";
    $("logout").hidden = view !== "editor";
    if (view === "login") $("pw").focus();
  }

  function fill(cfg, live) {
    for (const k of TEXT_FIELDS) form.elements[k].value = cfg[k] || "";
    for (const f of FLAGS) form.elements[f].checked = !!cfg.flags?.[f];
    $("state").textContent = live ? `Site now: LAUNCHED, token UI on (CA ${cfg.ca.slice(0, 6)}...${cfg.ca.slice(-4)})` : "Site now: pre-launch, no ticker / CA / buy button";
    $("state").className = `state ${live ? "on" : ""}`;
    $("updated").textContent = cfg.updatedAt ? `Last saved ${new Date(cfg.updatedAt).toLocaleString()}` : "Not saved yet (showing defaults).";
  }

  async function loadEditor() {
    const r = await api("/api/config");
    if (!r.admin) return show("login");
    fill(r.admin, r.launched);
    show("editor");
  }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    btn.disabled = true;
    say($("login-msg"), "Checking...");
    const r = await api("/api/admin/login", { password: $("pw").value }).catch(() => ({ ok: false, error: "network error" }));
    btn.disabled = false;
    if (!r.ok) return say($("login-msg"), r.error || "login failed", "bad");
    $("pw").value = "";
    say($("login-msg"), "");
    await loadEditor();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    const body = { flags: {} };
    for (const k of TEXT_FIELDS) body[k] = form.elements[k].value.trim();
    for (const f of FLAGS) body.flags[f] = form.elements[f].checked;
    btn.disabled = true;
    say($("cfg-msg"), "Saving...");
    const r = await api("/api/admin/config", body).catch(() => ({ ok: false, error: "network error" }));
    btn.disabled = false;
    if (r.status === 401) { say($("login-msg"), "Session expired. Log in again.", "bad"); return show("login"); }
    if (!r.ok) return say($("cfg-msg"), r.error || "save failed", "bad");
    const live = r.config.flags.launched && /^0x[0-9a-fA-F]{40}$/.test(r.config.ca);
    fill(r.config, live);
    say($("cfg-msg"), live ? "Saved. The site shows the token now." : "Saved. The site stays pre-launch.", "ok");
  });

  $("logout").addEventListener("click", async () => {
    await api("/api/admin/logout", {}).catch(() => {});
    say($("cfg-msg"), "");
    show("login");
  });

  api("/api/admin/session")
    .then((s) => {
      if (!s.ready) say($("login-msg"), "Admin is not configured on this server.", "bad");
      return s.ok ? loadEditor() : show("login");
    })
    .catch(() => show("login"));
})();
