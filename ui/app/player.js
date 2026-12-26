"use strict";
// Sự kiện từ trình phát: thời gian, chất lượng, tiếng, phụ đề.
listen("mpv", ({ payload: e }) => {
  const p = play;
  if (!p || p.stage !== "mpv" || e.id !== p.id) return;
  if (e.event === "file-loaded") { clearTimeout(p.timer); p.loaded = true; message(""); sendSubs(p);
    if (p.resume > 30 && !p.retriedAt) {
      notice("Xem tiếp từ " + fmt(p.resume)); $("toWeb").hidden = true; $("restart").hidden = false;
      setTimeout(() => { if (play === p && !$("restart").hidden) notice(""); }, 8000);
    }
    return;
  }
  if (e.event === "reopen") return giveUpAfter(p, 30000);
  if (e.event === "exit") return recover(p);
  if (e.event === "end-file") {
    // Máy không có thiết bị âm thanh: mpv vẫn báo "error" dù đã phát hết phim.
    const ended = p.duration && p.time > p.duration - 5;
    if (e.reason === "error" && !ended) return recover(p);
    if (e.reason !== "eof" && !ended) return;
    // Hết sớm hơn nhiều so với thời lượng: link hết hạn giữa chừng.
    if (p.duration && p.time < p.duration - 15) return recover(p);
    track(p, true); p.time = p.duration;
    if (settings.next && p.duration && neighbour(1)) return go(1);
    return fail("Đã phát xong.");
  }
  const v = e.data;
  switch (e.name) {
    case "time-pos": if (v != null) { p.time = v; clock(); lookAhead(p); if (Math.abs(v - (p.trackedAt ?? 0)) >= 5) track(p); } break;
    case "duration": p.duration = v || 0; clock(); break;
    case "pause": p.paused = !!v; $("pause").textContent = v ? "Phát" : "Tạm dừng"; if (v) wake(); break;
    case "volume": if (v != null && !dragging) $("volume").value = v; break;
    case "mute": $("mute").classList.toggle("muted", !!v); $("mute").title = (v ? "Bật" : "Tắt") + " tiếng (M)"; break;
    case "seekable": p.seekable = !!v; clock(); break;
    case "track-list": tracks(v || []); break;
  }
});

const fmt = (t) => {
  t = Math.max(0, Math.floor(t));
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};
let dragging = false;
let shownAt = "";
function clock() {
  const p = play;
  // Chỉ vẽ lại khi số giây đổi, và không vẽ gì khi thanh điều khiển đang ẩn.
  const at = [p.id, Math.floor(p.time), p.duration, p.seekable].join();
  if (at === shownAt || document.body.classList.contains("idle")) return;
  shownAt = at;
  $("seekLine").hidden = !(p.duration && p.seekable);
  if (dragging) return;
  $("now").textContent = fmt(p.time); $("total").textContent = fmt(p.duration);
  $("seek").value = p.duration ? (p.time / p.duration) * 1000 : 0;
}

function tracks(list) {
  const p = play, of = (t) => list.filter((x) => x.type === t && !x.image);
  const show = (id, opts, on) => { $(id).replaceChildren(...opts); $(id).hidden = !on; };
  const lang = (x) => x.title || x.lang || "Kênh " + x.id;

  // Chất lượng: luôn hiện mức đang xem, khoá lại nếu luồng chỉ có một mức.
  p.videos = of("video").sort((a, b) => (b["demux-h"] || 0) - (a["demux-h"] || 0) || (b["hls-bitrate"] || 0) - (a["hls-bitrate"] || 0));
  p.audios = of("audio");
  const same = (x) => p.videos.filter((v) => v["demux-h"] === x["demux-h"]).length > 1;
  const rate = (x) => (x["hls-bitrate"] / 1e6).toFixed(1) + " Mb/s";
  const level = (x) => !x["demux-h"] ? x.title || (x["hls-bitrate"] ? rate(x) : "Hình " + x.id) : x["demux-h"] + "p" + (same(x) && x["hls-bitrate"] ? " " + rate(x) : "");
  show("vid", p.videos.map((x) => new Option(level(x), x.id, false, !!x.selected)), p.videos.length > 0);
  $("vid").disabled = p.videos.length < 2;
  $("vid").title = p.videos.length < 2 ? "Luồng này chỉ có một mức chất lượng" : "Chất lượng";

  // Mỗi mức HLS kèm một bản tiếng riêng, chỉ liệt kê tiếng thuộc mức đang xem.
  const cur = p.videos.find((x) => x.selected);
  const mine = p.audios.filter((a) => !cur || !a["hls-bitrate"] || a["hls-bitrate"] === cur["hls-bitrate"]);
  const audio = mine.length ? mine : p.audios;
  show("aid", audio.map((x) => new Option(lang(x), x.id, false, !!x.selected)), audio.length > 1);

  const subs = of("sub");
  show("sid", [new Option("Không phụ đề", "no", false, !subs.some((x) => x.selected)), ...subs.map((x) => new Option(lang(x), x.id, false, !!x.selected))], subs.length > 0);

  // Giữ mức đã chọn cho phim sau: lấy mức cao nhất không vượt quá.
  if (cur && !p.levelSet) {
    p.levelSet = true;
    const want = settings.quality && p.videos.length > 1 && (p.videos.find((x) => (x["demux-h"] || 0) <= settings.quality) || p.videos.at(-1));
    if (want && want["demux-h"] !== cur["demux-h"]) setLevel(want.id);
  }
}
function setLevel(id) {
  const v = play.videos.find((x) => x.id === id), old = play.audios.find((x) => x.selected);
  mpv("set_property", "vid", id);
  // Đổi cả tiếng theo, nếu không mpv vẫn tải ngầm mức cũ.
  const a = play.audios.filter((x) => x["hls-bitrate"] && x["hls-bitrate"] === v["hls-bitrate"]);
  const pick = a.find((x) => x.lang === old?.lang) || a[0];
  if (pick && pick !== old) mpv("set_property", "aid", pick.id);
}

