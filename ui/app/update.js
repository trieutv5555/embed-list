"use strict";
// Mục Cập nhật trong Cài đặt.
let appInfo = null, fresh = null, updating = false;
const upSay = (t) => { $("upText").textContent = t; };

function showUpdate() {
  if (!appInfo) return;
  $("upBtn").hidden = !appInfo.kind; $("upBtn").disabled = updating;
  $("upBtn").textContent = fresh ? "Cập nhật lên " + fresh.version : "Kiểm tra cập nhật";
  $("upBtn").classList.toggle("primary", !!fresh);
  $("settings").classList.toggle("dot", !!fresh);
  $("settings").title = fresh ? "Cài đặt (có bản mới " + fresh.version + ")" : "Cài đặt";
}
async function checkUpdate() {
  fresh = Update.pick(await invoke("fetch_text", { url: Update.API, referer: "", userAgent: "EmbedList/" + appInfo.version }), appInfo);
  showUpdate();
  return fresh;
}
$("upBtn").onclick = async () => {
  if (updating) return;
  updating = true; showUpdate();
  try {
    if (!fresh) {
      upSay("Đang kiểm tra…");
      upSay(await checkUpdate() ? `Đang dùng bản ${appInfo.version}. Đã có bản ${fresh.version}.` : `Bản ${appInfo.version} là mới nhất.`);
    } else {
      upSay("Đang tải…");
      await invoke("update_install", { url: fresh.url, size: fresh.size, sha256: fresh.sha256 });
      upSay(appInfo.kind === "apk" ? "Đã tải xong. Bấm đồng ý trong hộp hỏi của Android để cài." : "Đang cài, app sẽ tự mở lại…");
    }
  } catch (e) { upSay("Không cập nhật được: " + Update.why(e)); }
  updating = false; showUpdate();
};
listen("update", ({ payload: p }) => {
  if (p.error) { upSay(p.error); return; }
  upSay(`Đang tải ${Math.floor((p.done / p.total) * 100)}% của ${(p.total / 1048576).toFixed(0)} MB…`);
});
(async () => {
  try { appInfo = await invoke("app_info"); } catch { return; }
  if (!appInfo) return;
  upSay(`Đang dùng bản ${appInfo.version}.` + (appInfo.note ? " " + appInfo.note : ""));
  showUpdate();
  // Lặng lẽ xem có bản mới không, chờ app mở xong đã. Có thì chấm xanh trên nút Cài đặt, không tự cài.
  if (appInfo.kind) setTimeout(() => checkUpdate().then((f) => f && upSay(`Đang dùng bản ${appInfo.version}. Đã có bản ${f.version}.`)).catch(() => {}), 5000);
})();
