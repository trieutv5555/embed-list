"use strict";
// Nút bấm, phím tắt, âm lượng, toàn màn hình.
// ---------- Điều khiển ----------
const mpv = (...cmd) => { if (play?.stage === "mpv") invoke("mpv_command", { cmd }); };
$("pause").onclick = () => mpv("cycle", "pause");
$("mute").onclick = () => mpv("cycle", "mute");
$("stop").onclick = stop;
$("swap").onclick = () => openWeb();
$("toWeb").onclick = () => openWeb();
$("vid").onchange = (e) => {
  const id = +e.target.value, top = play.videos[0]?.id === id;
  settings.quality = top ? 0 : play.videos.find((x) => x.id === id)["demux-h"] || 0;
  setLevel(id); save(); e.target.blur();
};
for (const id of ["aid", "sid"])
  $(id).onchange = (e) => { mpv("set_property", id, e.target.value === "no" ? "no" : +e.target.value); e.target.blur(); };
$("seek").addEventListener("input", (e) => { dragging = true; $("now").textContent = fmt((e.target.value / 1000) * play.duration); });
$("seek").addEventListener("change", (e) => {
  dragging = false; shownAt = "";
  if (!play) return;
  play.time = (e.target.value / 1000) * play.duration;
  mpv("seek", play.time, "absolute"); e.target.blur();
});
function volume(v) {
  settings.volume = Math.max(0, Math.min(100, Math.round(v)));
  $("volume").value = settings.volume;
  mpv("set_property", "volume", settings.volume); save();
}
$("volume").addEventListener("input", (e) => { dragging = true; volume(+e.target.value); });
$("volume").addEventListener("change", (e) => { dragging = false; e.target.blur(); });

let idleTimer = 0;
function wake() {
  document.body.classList.remove("idle");
  clearTimeout(idleTimer);
  if (fullscreen && play?.stage === "mpv")
    idleTimer = setTimeout(() => { if (!play?.paused) document.body.classList.add("idle"); }, 2500);
}
async function setFull(on) {
  fullscreen = on;
  document.body.classList.toggle("fs", on);
  wake();
  await invoke("set_fullscreen", { on });
  place();
}
$("full").onclick = () => setFull(!fullscreen);
listen("embed-fullscreen", ({ payload }) => {
  if (play && play.stage !== "mpv") setFull(!!payload);
});

let clickTimer = 0;
listen("video-input", ({ payload: { kind, value } }) => {
  if (kind === "move") wake();
  else if (kind === "wheel") { volume(settings.volume + value * 5); wake(); }
  else if (kind === "dblclick") { clearTimeout(clickTimer); clickTimer = -1; setFull(!fullscreen); }
  else if (kind === "click") {
    // Lần nhả chuột thứ hai của cú nhấp đúp không tính là một lần bấm.
    if (clickTimer === -1) { clickTimer = 0; return; }
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { clickTimer = 0; mpv("cycle", "pause"); }, 300);
  }
});
addEventListener("mousemove", wake);
addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]") || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  const act = {
    " ": () => mpv("cycle", "pause"), f: () => play && setFull(!fullscreen), m: () => mpv("cycle", "mute"),
    n: () => go(1), p: () => go(-1), PageDown: () => go(1), PageUp: () => go(-1),
    Escape: () => fullscreen && setFull(false),
    ArrowLeft: () => mpv("seek", -10), ArrowRight: () => mpv("seek", 10),
    ArrowUp: () => volume(settings.volume + 5), ArrowDown: () => volume(settings.volume - 5),
  }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!act || (e.key === " " && e.target.tagName === "BUTTON")) return;
  e.preventDefault(); act(); wake();
});

