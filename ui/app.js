"use strict";
// Khởi động, nạp sau cùng. Các phần nằm trong ui/app, dùng chung biến với nhau nên phải nạp đúng thứ tự ghi trong index.html.
$("ads").onchange = (e) => { settings.ads = e.target.checked; save(); };
$("next").onchange = (e) => { settings.next = e.target.checked; save(); };
new ResizeObserver(draw).observe($("list"));
addEventListener("contextmenu", (e) => { if (!/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault(); });

(async () => {
  try {
    const d = await invoke("load_library");
    if (d) { items = d.items || []; Object.assign(settings, d.settings); }
  } catch (e) { toast("Không đọc được danh sách đã lưu: " + e); }
  nextId = items.reduce((m, i) => Math.max(m, i.id), 0) + 1;
  $("ads").checked = settings.ads; $("next").checked = settings.next; $("volume").value = settings.volume;
  await watched.load(); listRecents();
  listSources(); refresh(); showTab();
  if (settings.tab === "api") browse();
})();
