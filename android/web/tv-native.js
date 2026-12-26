"use strict";
// Nối giao diện tivi (webos/app/tv.js) với phần Java: thay dịch vụ nền của webOS, thẻ video và khung trang web.
(() => {
  const BASE = location.origin + "/tv";
  // ---------- Dịch vụ nền ----------
  window.PalmServiceBridge = class { call() { setTimeout(() => this.onservicecallback(JSON.stringify({ port: 1, base: BASE, node: "Android" })), 0); } };
  const webFetch = window.fetch;
  window.fetch = (url, o = {}) => {
    if (!String(url).startsWith(BASE + "/")) return webFetch(url, o);
    const p = url.slice(BASE.length + 1), a = o.body ? JSON.parse(o.body) : {};
    const job = p === "fetch" ? nativeCall("http", a) : nativeCall(p.replace("-", "_"), a);
    return job.then((r) => r || {}, (e) => ({ error: String(e) })).then((r) => ({ json: () => r }));
  };
  window.webOSSystem = { close: () => nativeCall("exit") };

  // ---------- Trình phát ----------
  const v = document.createElement("div");
  let id = 0, time = 0, dur = NaN, paused = true, ready = 0, error = null, w = 0, h = 0;
  const fire = (n) => v.dispatchEvent(new Event(n));
  const unpack = (s) => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/")))));
  const prop = (k, get, set) => Object.defineProperty(v, k, { get, set });
  prop("currentTime", () => time, (t) => { time = t; nativeCall("player_seek", { t, absolute: true }); });
  prop("duration", () => dur); prop("paused", () => paused); prop("readyState", () => ready); prop("networkState", () => (id && !ready ? 2 : 1));
  prop("videoWidth", () => w); prop("videoHeight", () => h); prop("error", () => error);
  v.canPlayType = () => "maybe";
  v.play = () => { if (ready) nativeCall("player_play"); return Promise.resolve(); };
  v.pause = () => { if (ready) nativeCall("player_pause"); };
  v.load = () => {
    const src = v.firstChild && v.firstChild.src;
    time = 0; dur = NaN; ready = 0; error = null; w = h = 0; paused = true;
    if (!src) { id = 0; return nativeCall("player_close"); }
    const mine = ++seq, a = unpack(src.split("/m/")[1].split("/")[0]), headers = { "User-Agent": a.a || navigator.userAgent };
    if (a.r) headers.Referer = a.r;
    id = mine; paused = false;
    nativeCall("player_open", { id, url: a.u, headers, start: 0 }).catch((e) => { if (id === mine) { error = { code: 4, message: String(e) }; fire("error"); } });
  };
  let seq = 0;
  function player(e) {
    if (!id || e.id !== id) return;
    if (e.event === "file-loaded") { ready = 4; dur = e.duration || Infinity; w = e.w; h = e.h; return fire("loadedmetadata"); }
    if (e.event === "end-file") {
      if (e.reason === "eof") return fire("ended");
      error = { code: 4, message: "ExoPlayer không phát được" };
      return fire("error");
    }
    if (e.name === "time-pos") { time = e.data; fire("timeupdate"); }
    else if (e.name === "pause" && paused !== e.data) { paused = e.data; fire(paused ? "pause" : "play"); }
    else if (e.name === "buffering" && ready) fire(e.data ? "waiting" : "playing");
  }

  // ---------- Trang web ----------
  let page = null;
  const close = (r) => { const p = page; page = null; clearTimeout(p.timer); p.finder.stop(); nativeCall("embed_close"); p.done(r); };
  const peek = (...a) => (tidy ??= Finder.polite((url, h) => nativeCall("peek", { url, referer: h.referer || "", origin: h.origin || "", userAgent: h.user_agent || "" }), Finder.net))(...a); // finder.js nạp sau file này.
  let tidy = null;
  const openPage = (i, hidden, skip) => new Promise((done) => {
    if (page) close(null);
    const id = ++seq, mine = () => page && page.id === id;
    const finder = Finder.session({ page: i.url, peek, dig: Site.links, skip: new Set(skip), onFound: (s) => { if (mine()) close(s); } });
    if (!hidden) finder.touched();
    page = { id, finder, done };
    if (hidden) page.timer = setTimeout(() => { if (mine()) close(null); }, 16000);
    nativeCall("embed_open", { id, url: i.url, referer: i.referer || "", userAgent: i.user_agent || "", hidden, ads: Finder.ADS }).catch(() => { if (mine()) close(null); });
  });
  const request = (p) => { if (page && p.id === page.id) page.finder.request({ ...p, user_agent: p.ua || "" }); };
  window.NativeTV = {
    video: v,
    sniff: (i, skip) => openPage(i, true, skip),
    cancel: () => { if (page) close(null); },
    peek,
    web: (i, skip) => openPage(i, false, skip),
    phone: () => nativeCall("switch_ui"),
    info: () => nativeCall("app_info"),
    install: (u) => nativeCall("update_install", u),
    onUpdate: () => {},
  };
  window.__native = (name, p) => {
    if (name === "mpv") player(p);
    else if (name === "update") NativeTV.onUpdate(p);
    else if (name === "request") request(p);
    else if ((name === "embed-closed" || name === "embed-error") && page && p.id === page.id) close(null);
  };

  // ---------- Phím và bàn phím ----------
  window.__key = (code, repeat) => {
    if (code === 179) code = paused ? 415 : 19;
    const e = new Event("keydown", { bubbles: true, cancelable: true });
    e.keyCode = code; e.repeat = repeat;
    (document.activeElement || document.body).dispatchEvent(e);
  };
  document.addEventListener("focusin", (e) => { if (e.target.tagName === "INPUT") setTimeout(() => nativeCall("keyboard"), 50); });
  document.addEventListener("click", (e) => { if (e.target.tagName === "INPUT" && document.activeElement === e.target) nativeCall("keyboard"); });
  document.documentElement.classList.add("android");
})();
