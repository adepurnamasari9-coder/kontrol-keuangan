/* Penghubung aplikasi ke Google Sheets lewat Apps Script.
   Tidak ada URL, PIN, atau data keuangan yang disimpan di file ini. */
(() => {
  const URL_KEY = "kk_url", ok = u => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u);
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
  let url = store.get(URL_KEY), token = null, state = null, queue = [], flushing = null, gate = null, lastLoad = 0, hiddenAt = 0;
  const subs = [];
  const uid = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);

  async function post(body) {
    let r;
    try { r = await (await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) })).json(); }
    catch { throw { code: "net", message: "Server tidak bisa dihubungi. Cek internet dan URL Web App." }; }
    if (!r.ok) throw { code: r.code, message: r.pesan };
    return r;
  }
  async function call(body) {
    if (!token) await unlock();
    try { return await post({ ...body, t: token }); }
    catch (e) { if (e.code !== "auth") throw e; token = null; await unlock(); return post({ ...body, t: token }); }
  }

  /* layar PIN dan sambungan */
  function unlock() {
    if (gate) return gate.done;
    const el = document.createElement("div"); el.id = "gate";
    el.innerHTML = `<style>#gate{position:fixed;inset:0;z-index:50;background:#0f172a;color:#f8fafc;display:grid;place-items:center;padding:24px;overflow:auto}#gate form{width:min(340px,100%);display:grid;gap:12px;text-align:center}#gate img{width:96px;height:96px;border-radius:22px;margin:0 auto}#gate h2{margin:0;font-size:24px}#gate p{margin:0;color:#a3b1c6}#gate .err{color:#f87171;min-height:24px}#gate input{text-align:center;min-height:52px}#gate .pin{font-size:28px;letter-spacing:.35em}</style>
      <form autocomplete="off"><img src="icons/icon-192.png" alt=""><h2></h2><p class="info"></p><input id="gateIn" required><p class="err" role="alert"></p><button class="main"></button><button type="button" class="link">Ganti URL Web App</button></form>`;
    document.body.append(el);
    const q = s => el.querySelector(s), inp = q("input"); let finish;
    gate = { done: new Promise(r => finish = r) };
    const draw = () => {
      const pin = !!url;
      q("h2").textContent = pin ? "Masukkan PIN" : "Hubungkan ke spreadsheet";
      q(".info").textContent = pin ? "6 angka yang dibuat di spreadsheet." : "Tempel URL Web App dari Apps Script. Cukup sekali di perangkat ini.";
      q("button.main").textContent = pin ? "Buka" : "Hubungkan"; q("button.link").hidden = !pin;
      inp.type = pin ? "password" : "url"; inp.inputMode = pin ? "numeric" : "url"; inp.className = pin ? "pin" : ""; inp.maxLength = pin ? 6 : 300;
      inp.setAttribute("aria-label", pin ? "PIN" : "URL Web App"); inp.placeholder = pin ? "" : "https://script.google.com/…/exec"; inp.value = ""; inp.focus();
    };
    let busy = false;
    async function submit(e) {
      e?.preventDefault(); if (busy) return; const v = inp.value.trim(); q(".err").textContent = "";
      if (!url) {
        if (!ok(v)) return q(".err").textContent = "URL harus diawali https://script.google.com/macros/s/ dan diakhiri /exec.";
        url = v; store.set(URL_KEY, v); return draw();
      }
      if (!/^\d{6}$/.test(v)) return q(".err").textContent = "PIN terdiri dari 6 angka.";
      busy = true; q("button.main").disabled = true; q("button.main").textContent = "Memeriksa…";
      try { token = (await post({ a: "login", pin: v })).t; el.remove(); gate = null; finish(); }
      catch (err) { q(".err").textContent = err.message; inp.value = ""; inp.focus(); }
      busy = false; q("button.main").disabled = false; q("button.main").textContent = "Buka";
    }
    q("form").addEventListener("submit", submit);
    inp.addEventListener("input", () => { if (url && inp.value.length === 6) submit(); });
    q("button.link").onclick = () => { url = null; store.set(URL_KEY, null); q(".err").textContent = ""; draw(); };
    draw();
    return gate.done;
  }

  /* data */
  const meta = { fromCache: false, hasPendingWrites: false };
  const snap = (c, id) => { const d = state[c][id]; return { id, exists: !!d, data: () => d, metadata: meta }; };
  const fire = () => subs.forEach(f => f());
  async function load() { const r = await call({ a: "data" }); if (!queue.length && !flushing) { state = r.data; lastLoad = Date.now(); fire(); } }
  async function flush() {
    await new Promise(r => setTimeout(r, 30));
    try {
      while (queue.length) {
        const part = queue.splice(0, 200);
        try { await call({ a: "write", ops: part.map(o => ({ p: o.p, d: o.d })) }); part.forEach(o => o.yes()); }
        catch (e) { part.forEach(o => o.no(e)); queue.splice(0).forEach(o => o.no(e)); setTimeout(() => load().catch(() => {}), 0); }
      }
    } finally { flushing = null; }
  }
  function write(p, d) {
    const [c, id] = p.split("/");
    if (d) state[c][id] = JSON.parse(JSON.stringify(d)); else delete state[c][id];
    const done = new Promise((yes, no) => queue.push({ p, d, yes, no }));
    if (!flushing) flushing = flush();
    fire();
    return done;
  }
  const doc = p => { const [c, id] = p.split("/"); return { id, path: p, set: d => write(p, d), delete: () => write(p, null), get: async () => snap(c, id), onSnapshot(f) { const g = () => f(snap(c, id)); subs.push(g); g(); return () => {}; } }; };
  const db = { doc, collection: c => ({ doc: id => doc(c + "/" + (id || uid())), onSnapshot(f) { const g = () => f({ docs: Object.keys(state[c]).map(id => snap(c, id)), metadata: meta }); subs.push(g); g(); return () => {}; } }) };
  const downloads = { async save({ filename, data }) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" })); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); } };

  const photo = { save: (img, name) => call({ a: "photo", img, name }).then(r => r.data.id) };

  let first;
  async function open() {
    for (;;) try { await load(); return db; }
    catch (e) { const n = document.getElementById("notice"); n.textContent = (e.message || "Data gagal dimuat.") + " Mencoba lagi…"; n.hidden = false; await new Promise(r => setTimeout(r, 5000)); }
  }
  window.claude = { use: async n => n === "db" ? (first ||= open()) : n === "downloads" ? downloads : n === "photo" ? photo : null };

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!state) return;
    if (Date.now() - hiddenAt > 15 * 60000) token = null;                 // minta PIN lagi setelah 15 menit ditinggal
    if (!token || Date.now() - lastLoad > 60000) load().catch(() => {});
  });
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
