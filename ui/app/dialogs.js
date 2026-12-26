"use strict";
// Hộp thoại thêm, sửa, xoá, nhập và xuất file.
// ---------- Hộp thoại ----------
function open(dlg) {
  dlg.returnValue = "cancel"; dlg.showModal(); place();
  return new Promise((ok) => dlg.addEventListener("close", () => { place(); ok(dlg.returnValue); }, { once: true }));
}
// Enter trong ô nhập bấm nút đầu tiên của form (Huỷ/Xoá), nên phải chỉ định nút chính.
for (const f of document.querySelectorAll("dialog form"))
  f.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.target.tagName !== "INPUT") return;
    e.preventDefault(); f.querySelector('button[value="ok"]').click();
  });

let parsed = [], parseSeq = 0;
$("addText").addEventListener("input", async () => {
  const n = ++parseSeq, r = await invoke("parse_links", { text: $("addText").value });
  if (n !== parseSeq) return;
  parsed = r; $("addCount").textContent = r.length ? `Tìm thấy ${r.length} link` : ""; $("addOk").disabled = !r.length;
});
$("add").onclick = async () => {
  $("addText").value = ""; $("addCount").textContent = ""; $("addOk").disabled = true; heads.addHdr.set();
  $("addGroup").value = $("group").value.startsWith("g:") ? $("group").value.slice(2) : "";
  parsed = [];
  if ((await open($("addDlg"))) === "ok") addEntries(parsed, $("addGroup").value.trim(), heads.addHdr.get());
};
async function edit(i) {
  $("eName").value = i.name; $("eUrl").value = i.url; $("eGroup").value = i.group; heads.eHdr.set(i); $("eMode").value = i.mode;
  const r = await open($("editDlg"));
  if (r === "ok") {
    let url = $("eUrl").value.trim();
    if (url !== i.url) i.stream = "";
    Object.assign(i, { name: $("eName").value.trim(), url, group: $("eGroup").value.trim(), ...heads.eHdr.get(), mode: $("eMode").value });
  } else if (r === "delete") {
    if (play?.item === i) stop();
    items = items.filter((x) => x !== i);
  } else return;
  refresh(); save();
}
$("clear").onclick = async () => {
  $("askText").textContent = `Xoá ${shown.length} mục đang hiện trong danh sách? Không hoàn tác được.`;
  if ((await open($("askDlg"))) !== "ok") return;
  const gone = new Set(shown);
  if (play && gone.has(play.item)) stop();
  items = items.filter((i) => !gone.has(i));
  refresh(); save();
};
async function importEntries(list) {
  if (!list.length) return toast("Không tìm thấy link nào trong file");
  $("impText").textContent = `Tìm thấy ${list.length.toLocaleString("vi")} link.`;
  $("impGroup").value = ""; heads.impHdr.set(); heads.impHdr.hint = () => originOf(list[0].url);
  if ((await open($("impDlg"))) === "ok") addEntries(list, $("impGroup").value.trim(), heads.impHdr.get());
}
$("import").onclick = () => invoke("import_file").then((l) => l && importEntries(l)).catch((e) => toast(String(e)));
$("export").onclick = () => {
  if (!shown.length) return toast("Danh sách đang trống");
  invoke("export_file", { items: shown.map((i) => ({ name: i.name, url: i.url, group: host(i.url), referer: i.referer || "", user_agent: i.user_agent || "" })) })
    .then((ok) => ok && toast(`Đã xuất ${shown.length} mục`)).catch((e) => toast(String(e)));
};
listen("tauri://drag-drop", ({ payload }) => {
  if (payload.paths?.length && !document.querySelector("dialog[open]")) invoke("import_dropped", { paths: payload.paths }).then(importEntries).catch((e) => toast(String(e)));
});
