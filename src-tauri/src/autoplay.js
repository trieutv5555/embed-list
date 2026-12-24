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
