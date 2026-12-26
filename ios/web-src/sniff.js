// Chạy trong mọi khung của trang embed: báo về app các link mà trang tải, kèm nội dung danh sách phát và JSON.
(() => {
  if (location.href === "about:blank") return;
  const send = (url, kind, type, status, xhr, body) => {
    try {
      const u = new URL(url, location.href).href;
      if (!u.startsWith("http")) return;
      window.webkit.messageHandlers.sniff.postMessage({ url: u, kind, type: type || "", status: status || 0, referer: location.origin + "/", origin: xhr ? location.origin : "", ua: navigator.userAgent, body: body || "" });
    } catch {}
  };
  /** Chỉ gửi danh sách phát và JSON nhỏ, thứ khác không cần. */
  const keep = (t) => {
    const h = t.slice(0, 2000).replace(/^\ufeff?\s*/, "");
    return h.startsWith("#EXTM3U") || h.includes("<MPD") ? t.slice(0, 2 << 20) : /^[[{]/.test(h) && t.length < 200000 ? t : "";
  };
  /** Nội dung đáng đọc: chữ, hoặc không rõ loại nhưng nhỏ. Không đụng vào các đoạn phim. */
  const worth = (type, size) => /mpegurl|dash|json|text\/plain|xml/i.test(type || "") ? !(size > 2 << 20) : (!type || /octet-stream/i.test(type)) && size > 0 && size < 300000;
  const say = (url, res, status, size, read) => {
    const type = res || "";
    if (!worth(type, size)) return send(url, "xhr", type, status, true);
    Promise.resolve().then(read).then((t) => send(url, "xhr", type, status, true, keep(t || "")), () => send(url, "xhr", type, status, true));
  };
  const f = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input?.url ?? String(input), get = /^get$/i.test(init?.method ?? input?.method ?? "GET");
    if (get) send(url, "xhr", "", 0, true);
    const r = f.apply(this, arguments);
    r.then((x) => {
      if (x.type === "opaque" || (!get && !/json/i.test(x.headers.get("content-type")))) return;
      let copy;
      try { copy = x.clone(); } catch { return; }
      say(url, x.headers.get("content-type"), x.status, Number(x.headers.get("content-length") || -1), () => copy.text());
    }, () => {});
    return r;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    const get = /^get$/i.test(m);
    if (get) send(url, "xhr", "", 0, true);
    this.addEventListener("load", () => {
      const type = this.getResponseHeader("content-type");
      if (!get && !/json/i.test(type)) return;
      const r = this.response, size = Number(this.getResponseHeader("content-length") || -1);
      say(url, type, this.status, size, () => (typeof r === "string" ? r : r instanceof ArrayBuffer ? new TextDecoder().decode(r) : this.responseType === "json" ? JSON.stringify(r) : ""));
    });
    return open.apply(this, arguments);
  };
  for (const C of [HTMLMediaElement, HTMLSourceElement, HTMLTrackElement]) {
    const d = Object.getOwnPropertyDescriptor(C.prototype, "src");
    if (d?.set) Object.defineProperty(C.prototype, "src", { ...d, set(v) { send(v, "media"); d.set.call(this, v); } });
  }
  const setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (k, v) {
    if (/^src$/i.test(k) && /^(VIDEO|SOURCE|TRACK)$/.test(this.tagName)) send(v, "media");
    return setAttr.apply(this, arguments);
  };
  // Lúc dò luồng thì không phát ra tiếng.
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!navigator.userActivation?.isActive) this.muted = true;
    return play.apply(this, arguments);
  };
  send(location.href, "doc");
  const kinds = { img: "img", image: "img", css: "asset", link: "asset", script: "asset", iframe: "doc", frame: "doc", video: "media", audio: "media", source: "media" };
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { const k = kinds[e.initiatorType] || "xhr"; if (k !== "img" && k !== "asset") send(e.name, k); })).observe({ type: "resource", buffered: true }); } catch {}
  const told = new Set();
  setInterval(() => document.querySelectorAll("video,video source").forEach((v) => { const s = v.currentSrc || v.src; if (s && !told.has(s)) { told.add(s); send(s, "media"); } }), 500);
})();
