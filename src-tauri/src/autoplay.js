// Chạy trong mọi khung của trang embed: thử bấm phát giúp để trang tải luồng video.
(() => {
  if (location.href === "about:blank") return;

  // Phụ đề thường chỉ là một biến trong mã trang. Tải thử để app nhìn thấy link, kể cả trong iframe lồng nhau.
  const seen = new Set();
  const findSubs = () => {
    for (const s of document.querySelectorAll("script:not([src]), track[src]")) {
      const text = s.tagName === "TRACK" ? `"${s.src}"` : s.textContent.replaceAll("\\/", "/");
      for (const m of text.matchAll(/["'`]([^"'`\s<>\\$]+\.(?:vtt|srt|ass)(?:\?[^"'`\s<>\\$]*)?)["'`]/gi)) {
        if (seen.size >= 30 || seen.has(m[1])) continue;
        seen.add(m[1]);
        try { fetch(m[1], { mode: "no-cors" }).catch(() => {}); } catch {}
      }
    }
  };
  document.addEventListener("DOMContentLoaded", findSubs);

  // Nhiều trang chỉ tạo trình phát sau khi được bấm. Không bấm nếu video đã có hoặc người dùng đã tự thao tác.
  const CLICK = true;
  const busy = () => navigator.userActivation?.hasBeenActive || [...document.querySelectorAll("video")].some((v) => v.currentSrc || v.src);
  const press = () => {
    if (busy() || innerWidth < 200 || innerHeight < 120) return;
    const big = document.querySelector(".jw-icon-display, .vjs-big-play-button, .plyr__control--overlaid, .btn-play, .play-btn, .play-button, .playbtn, .player-play, #play, #btn-play, #playButton");
    // Giữa khung chỉ bấm trong iframe của trình phát, hoặc trang gần như trống: trang phim đầy đủ thì dễ bấm nhầm sang phim khác.
    const alone = window !== top || document.body?.scrollHeight <= innerHeight * 1.4; // Trên iPhone, 100vh cao hơn vùng nhìn thấy.
    const el = big?.offsetWidth ? big : alone ? document.elementFromPoint(innerWidth / 2, innerHeight / 2) : null;
    const a = el?.closest?.("a[href]");
    if (!el || el.tagName === "IFRAME" || (a && !/^(#|javascript:)/i.test(a.getAttribute("href")))) return;
    const r = el.getBoundingClientRect(), at = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const n of ["pointerdown", "mousedown", "pointerup", "mouseup"]) el.dispatchEvent(new PointerEvent(n, at));
    el.click?.();
  };
  if (CLICK) addEventListener("load", () => [1000, 3000].forEach((ms) => setTimeout(press, ms)));

  let tries = 0;
  const timer = setInterval(() => {
    if (++tries > 12) return clearInterval(timer);
    try {
      if (typeof window.jwplayer === "function") window.jwplayer().play?.();
    } catch {}
    try {
      const players = window.videojs?.getPlayers?.() ?? {};
      for (const p of Object.values(players)) p?.play?.()?.catch?.(() => {});
    } catch {}
    for (const v of document.querySelectorAll("video")) {
      if (!v.paused) return clearInterval(timer);
      try { v.play()?.catch?.(() => {}); } catch {}
    }
  }, 700);
})();
