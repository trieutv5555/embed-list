// Chạy trong mọi khung của trang embed: báo về app các link mà trang tải.
(() => {
  if (location.href === "about:blank") return;
  const send = (url, type, status, xhr) => {
    try {
      const u = new URL(url, location.href).href;
      if (!u.startsWith("http")) return;
      window.webkit.messageHandlers.sniff.postMessage({ url: u, type: type || "", status: status || 0, referer: location.origin + "/", origin: xhr ? location.origin : "", ua: navigator.userAgent });
    } catch {}
  };
  const f = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input?.url ?? String(input);
    send(url, "", 0, true);
    const r = f.apply(this, arguments);
    r.then((x) => { if (x.type !== "opaque") send(url, x.headers.get("content-type"), x.status, true); }, () => {});
    return r;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    send(url, "", 0, true);
    this.addEventListener("load", () => send(url, this.getResponseHeader("content-type"), this.status, true));
    return open.apply(this, arguments);
  };
  for (const C of [HTMLMediaElement, HTMLSourceElement, HTMLTrackElement]) {
    const d = Object.getOwnPropertyDescriptor(C.prototype, "src");
    if (d?.set) Object.defineProperty(C.prototype, "src", { ...d, set(v) { send(v); d.set.call(this, v); } });
  }
  const setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (k, v) {
    if (/^src$/i.test(k) && /^(VIDEO|SOURCE|TRACK)$/.test(this.tagName)) send(v);
    return setAttr.apply(this, arguments);
  };
  // Lúc dò luồng thì không phát ra tiếng.
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!navigator.userActivation?.isActive) this.muted = true;
    return play.apply(this, arguments);
  };
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => send(e.name))).observe({ type: "resource", buffered: true }); } catch {}
  setInterval(() => document.querySelectorAll("video,video source").forEach((v) => { const s = v.currentSrc || v.src; if (s) send(s); }), 1000);
})();
