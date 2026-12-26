"use strict";
// Thay cho phần Rust: nhận đúng các lệnh và sự kiện mà ui/app đang dùng, chuyển sang Swift.
(() => {
  const listeners = {};
  const emit = (name, payload) => (listeners[name] || []).forEach((f) => f({ payload }));
  const native = async (cmd, args = {}) => {
    try { return await window.webkit.messageHandlers.native.postMessage(JSON.stringify({ cmd, args })); }
    catch (e) { throw String(e?.message ?? e); }
  };
  const box = (b) => { const k = devicePixelRatio; return b && { x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k }; };
  const http = (url, a, accept) => {
    if (!/^https?:\/\//i.test(url)) throw "Chỉ mở được link http hoặc https";
    return native("http", { url, referer: a.referer || "", userAgent: a.userAgent || "", accept, body: a.body || "" });
  };
  async function text(url, a, accept) {
    const r = await http(url, a, accept);
    if (r.status < 200 || r.status >= 300) throw `Máy chủ trả về lỗi ${r.status}`;
    return r.text;
  }

  // Trạng thái của lần phát hiện tại.
  let cur = null, sniff = null;
  function sendTracks() {
    const c = cur;
    if (!c) return;
    const video = c.levels.length > 1
      ? [{ id: 100, type: "video", title: "Tự động", selected: c.vid === 100 }, ...c.levels.map((l, n) => ({ id: n + 1, type: "video", "demux-h": l.h, "hls-bitrate": l.rate, selected: c.vid === n + 1 }))]
      : c.levels.map((l) => ({ id: 1, type: "video", "demux-h": l.h, selected: true }));
    const sub = c.subs.map((s, n) => ({ id: n + 1, type: "sub", title: s.title, selected: c.sid === n + 1 }));
    emit("mpv", { id: c.id, event: "property-change", name: "track-list", data: [...video, ...sub] });
  }
  async function command([name, a, b, title]) {
    const c = cur;
    if (!c) return;
    if (name === "seek") return native("player_seek", { t: a, absolute: b === "absolute" });
    if (name === "cycle" && a === "pause") return native("player_toggle");
    if (name === "sub-add") {
      const list = Core.cues(await text(a, { referer: c.stream.referer, userAgent: c.stream.user_agent }, "*/*"));
      if (cur !== c || !list.length) return;
      c.subs.push({ title, cues: list });
      if (b === "select") { c.sid = c.subs.length; await native("player_subs", { cues: list }); }
      return sendTracks();
    }
    if (name !== "set_property") return;
    if (a === "sid") {
      c.sid = b === "no" ? 0 : b;
      await native("player_subs", { cues: c.subs[c.sid - 1]?.cues ?? [] });
      return sendTracks();
    }
    if (a === "vid") {
      const l = c.levels[b - 1];
      c.vid = l ? b : 100;
      await native("player_quality", { h: l?.h ?? 0, rate: l?.rate ?? 0 });
      return sendTracks();
    }
  }

  const commands = {
    load_library: async () => { const s = await native("load"); return s ? JSON.parse(s) : null; },
    save_library: ({ data }) => native("save", { text: JSON.stringify(data) }),
    parse_links: async ({ text }) => Core.parse(text),
    import_file: async () => { const s = await native("pick"); return s == null ? null : Core.parse(s); },
    export_file: ({ items }) => native("share", { name: "embed-list.m3u", text: Core.toM3u(items) }),
    fetch_text: (a) => text(a.url, a, "application/json,text/html;q=0.9,*/*;q=0.8"),
    find_subs: async (a) => Core.subtitlesIn(await text(a.url, a, "text/html"), a.url),
    probe: async (a) => (await http(a.url, a, "*/*")).status,
    poster: async (a) => {
      const s = atob(await native("poster", a)), b = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
      return b.buffer;
    },
    embed_open: async (a) => {
      sniff = { id: a.id, col: Core.collector() };
      await native("embed_open", { ...a, bounds: box(a.bounds), ads: a.blockAds ? Core.ADS : [] });
    },
    embed_place: ({ bounds }) => native("embed_place", { bounds: box(bounds) }),
    embed_close: async ({ id }) => { if (sniff && sniff.id <= id) sniff = null; await native("embed_close"); },
    mpv_play: async ({ id, stream, start }) => {
      cur = { id, stream, levels: [], subs: [], vid: 100, sid: 0 };
      const headers = {};
      for (const [k, v] of [["Referer", stream.referer], ["User-Agent", stream.user_agent], ["Origin", stream.origin]]) if (v) headers[k] = v;
      await native("player_open", { id, url: stream.url, headers, start });
    },
    mpv_command: ({ cmd }) => command(cmd),
    mpv_stop: async ({ id }) => { if (cur && cur.id > id) return; cur = null; await native("player_close"); },
    video_place: ({ bounds }) => native("player_place", { bounds: box(bounds) }),
    set_fullscreen: async () => {},
    app_info: () => native("app_info"),
    update_install: (a) => native("update_install", a),
    scan_open: () => native("scan_open"),
    scan_note: ({ text }) => native("scan_note", { text }),
    scan_close: () => native("scan_close"),
  };

  // iPhone quét mã bằng Swift; Android mở camera ngay trong trang.
  window.NATIVE_SCAN = !window.AndroidNative;

  // Swift gọi hàm này khi có sự kiện.
  window.__native = (name, p) => {
    if (name === "request") {
      const s = sniff;
      if (!s || p.id !== s.id) return;
      if (Core.isSubtitle(p.url)) return emit("sub-found", { id: s.id, url: p.url });
      const wait = s.col.add({ url: p.url, referer: p.referer || "", origin: p.origin || "", user_agent: p.ua || "" }, p.type || "", p.status || 0);
      if (wait) setTimeout(() => { const stream = s.col.take(wait > 1000); if (stream) emit("stream-found", { id: s.id, stream }); }, wait);
      return;
    }
    if (name === "levels") {
      if (cur?.id !== p.id) return;
      const seen = new Map();
      for (const l of p.levels) if (l.h > 0 && (seen.get(l.h)?.rate ?? 0) < l.rate) seen.set(l.h, l);
      cur.levels = [...seen.values()].sort((a, b) => b.h - a.h);
      return sendTracks();
    }
    emit(name, p);
  };

  window.__TAURI__ = {
    core: { invoke: async (cmd, args = {}) => { if (!commands[cmd]) throw "Thiếu lệnh " + cmd; return commands[cmd](args); } },
    event: { listen: async (name, f) => { (listeners[name] ||= []).push(f); return () => {}; } },
  };
  document.addEventListener("DOMContentLoaded", () => {
    document.body.classList.add("ios");
    const l = document.createElement("link");
    l.rel = "stylesheet"; l.href = "ios.css";
    document.head.append(l);
  });
})();
