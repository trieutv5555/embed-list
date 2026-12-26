"use strict";
// Chia sẻ nguồn phim bằng mã QR: hiện mã, quét bằng camera, hoặc đọc từ ảnh.
const loaded = {};
/** Thư viện vẽ và đọc mã khá lớn: chỉ nạp khi mở màn hình này. */
const need = (name) => (loaded[name] ??= new Promise((ok, no) => {
  const s = document.createElement("script");
  s.src = `vendor/${name}.js`; s.onload = ok; s.onerror = () => { delete loaded[name]; no("Thiếu file " + name); };
  document.head.append(s);
}));

let qrCodes = [], qrAt = 0, qrTimer = 0, qrSeq = 0, camera = null, gather = null;
const qrSay = (t) => { $("qrText").textContent = t; };

async function openQr(scan) {
  const n = ++qrSeq;
  try { await Promise.all([need("fflate"), need("qrcode"), need("jsqr")]); } catch (e) { return toast(String(e)); }
  if (n !== qrSeq || document.querySelector("dialog[open]")) return;
  gather = Share.collector();
  showCodes();
  const closed = open($("qrDlg"));
  if (scan) $("qrScan").click();
  await closed;
  qrSeq++; clearInterval(qrTimer); stopCamera();
}
$("srcQr").onclick = () => openQr(false);
$("srcScan").onclick = () => openQr(true);

function showCodes() {
  stopCamera(); clearInterval(qrTimer);
  const list = settings.sources;
  $("qrScan").hidden = false; $("qrShow").hidden = true;
  $("qrCode").hidden = !list.length; $("qrCopy").hidden = !list.length || !navigator.clipboard?.write || !!window.webkit?.messageHandlers;
  if (!list.length) return qrSay("Máy này chưa có nguồn nào để chia sẻ. Bấm Quét mã để nhận nguồn từ máy khác.");
  try { qrCodes = Share.pack(list); } catch (e) { $("qrCode").hidden = true; return qrSay(e.message); }
  qrAt = 0;
  const draw = () => { Share.paint($("qrCode"), qrCodes[qrAt]); qrAt = (qrAt + 1) % qrCodes.length; };
  draw();
  if (qrCodes.length > 1) qrTimer = setInterval(draw, 1200);
  qrSay(`Mã này chứa ${list.length} nguồn` + (qrCodes.length > 1 ? `, chia thành ${qrCodes.length} mã tự đổi. Giữ máy quét cho tới khi đủ.` : ".") + " Trên máy nhận: mở Cài đặt, chọn Chia sẻ, nhận bằng mã QR, rồi bấm Quét mã.");
}

// ---------- Nhận ----------
/** Một dòng chữ vừa đọc được từ mã. Trả về true khi đã xong việc. */
async function gotCode(text) {
  const tv = Share.tvLink(text);
  if (tv) { stopCamera(); await sendToTv(tv); return true; }
  let r;
  try { r = gather.add(text); } catch (e) { scanNote(e.message); return false; }
  if (!r) { scanNote("Đây không phải mã nguồn phim của Embed List"); return false; }
  if (!r.sources) { scanNote(`Đã nhận ${r.have}/${r.total} mã, giữ nguyên máy…`); return false; }
  stopCamera();
  takeSources(r.sources);
  return true;
}
function takeSources(list) {
  const first = !settings.sources.length, added = Share.merge(settings.sources, list);
  if (added.length) {
    if (first) settings.source = added[0].id;
    hintCache.clear(); listSources(); save();
    if (first && settings.tab === "api") { resetSearch(); showTab(); browse(); }
  }
  $("qrDlg").close();
  const same = list.length - added.length;
  toast(added.length ? `Đã thêm ${added.length} nguồn: ${added.map((s) => s.name).join(", ").slice(0, 120)}` + (same ? `. ${same} nguồn đã có sẵn` : "") : list.length ? "Máy này đã có đủ các nguồn đó" : "Mã này không có nguồn nào");
}
/** Tivi không có camera: điện thoại quét mã trên tivi rồi gửi nguồn của mình sang. */
async function sendToTv({ url, pin }) {
  const sources = settings.sources.map(({ id, ...s }) => s);
  if (!sources.length) { $("qrDlg").close(); return toast("Máy này chưa có nguồn nào để gửi sang tivi"); }
  qrSay("Đang gửi sang tivi…");
  let note;
  try { await invoke("fetch_text", { url, body: JSON.stringify({ pin, as: "auto", text: JSON.stringify({ settings: { sources } }) }), referer: "", userAgent: browserUA }); note = `Đã gửi ${sources.length} nguồn sang tivi`; }
  catch (e) { note = /403/.test(String(e)) ? "Mã trên tivi đã hết hạn. Mở lại màn hình Nhập trên tivi rồi quét lại" : "Không gửi được. Kiểm tra điện thoại và tivi có chung Wi-Fi không"; }
  $("qrDlg").close(); toast(note);
}

// ---------- Camera ----------
const nativeScan = () => !!window.NATIVE_SCAN; // iPhone: khung quét của hệ thống, trang trong app không mở được camera.
function scanNote(t) { if (camera?.native) invoke("scan_note", { text: t }).catch(() => {}); else qrSay(t); }
function stopCamera() {
  const c = camera; camera = null;
  if (!c) return;
  if (c.native) invoke("scan_close").catch(() => {});
  c.stream?.getTracks().forEach((t) => t.stop());
  $("qrVideo").srcObject = null; $("qrVideo").hidden = true;
}
$("qrScan").onclick = async () => {
  clearInterval(qrTimer); stopCamera();
  const c = camera = { native: nativeScan() };
  if (c.native) {
    try { await invoke("scan_open"); } catch (e) { if (camera === c) { camera = null; qrSay(String(e)); } }
    return;
  }
  $("qrCode").hidden = $("qrCopy").hidden = $("qrScan").hidden = true; $("qrShow").hidden = false;
  qrSay("Đang mở camera…");
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw { name: "NotFoundError" };
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } } });
    if (camera !== c) return s.getTracks().forEach((t) => t.stop());
    c.stream = s;
    const v = $("qrVideo"); v.srcObject = s; v.hidden = false; await v.play();
    qrSay("Đưa mã QR vào khung hình.");
    watch(c, v);
  } catch (e) {
    if (camera !== c) return;
    stopCamera();
    qrSay(e?.name === "NotAllowedError" ? "Chưa được phép dùng camera. Bật quyền camera cho app, hoặc bấm Chọn ảnh." : "Không mở được camera trên máy này. Hãy chụp mã rồi bấm Chọn ảnh" + (window.webkit?.messageHandlers ? "." : ", hoặc dán ảnh bằng Ctrl+V."));
  }
};
async function watch(c, v) {
  const can = document.createElement("canvas"), g = can.getContext("2d", { willReadFrequently: true });
  let last = "", turn = 0;
  while (camera === c) {
    const w = v.videoWidth, h = v.videoHeight, side = Math.min(w, h);
    if (w) {
      // Lần lượt đọc ô vuông ở giữa với vài độ nét rồi cả khung hình (mã nằm lệch): cỡ này không ra thì cỡ khác ra.
      const mid = [(w - side) / 2, (h - side) / 2, side, side], [box, max] = [[mid, 900], [[0, 0, w, h], 960], [mid, 640], [[0, 0, w, h], 1280]][turn++ % 4];
      const text = readFrom(v, box, max, can, g);
      if (text && text !== last) { last = text; if (await gotCode(text)) return; }
    }
    await new Promise((ok) => setTimeout(ok, 60));
  }
}
function readFrom(img, [x, y, w, h], max, can, g, invert = "dontInvert") {
  const k = Math.min(1, max / Math.max(w, h));
  can.width = Math.round(w * k); can.height = Math.round(h * k);
  g.drawImage(img, x, y, w, h, 0, 0, can.width, can.height);
  return jsQR(g.getImageData(0, 0, can.width, can.height).data, can.width, can.height, { inversionAttempts: invert })?.data;
}
listen("scan", ({ payload }) => {
  if (!camera?.native) return;
  if (payload.closed) { camera = null; return; }
  gotCode(payload.text);
});

// ---------- Từ ảnh ----------
async function readImages(files) {
  const list = [...files].filter((f) => f.type.startsWith("image/"));
  if (!list.length) return;
  stopCamera(); clearInterval(qrTimer);
  let found = 0;
  for (const f of list) {
    const url = URL.createObjectURL(f), img = new Image(), can = document.createElement("canvas"), g = can.getContext("2d", { willReadFrequently: true });
    try {
      await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
      // Ảnh chụp màn hình rõ nét, ảnh chụp bằng máy hay mờ: thử vài cỡ.
      let text;
      for (const max of [1600, 1000, 2400, 700]) if ((text = readFrom(img, [0, 0, img.naturalWidth, img.naturalHeight], max, can, g, "attemptBoth"))) break;
      if (text) { found++; if (await gotCode(text)) return; }
    } catch { /* File này không phải ảnh đọc được. */ }
    finally { URL.revokeObjectURL(url); }
  }
  if (!found) qrSay("Không thấy mã QR nào trong ảnh. Hãy chụp gần và rõ hơn.");
}
$("qrPick").onclick = () => $("qrFile").click();
$("qrFile").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; readImages(f); };
$("qrDlg").addEventListener("paste", (e) => readImages(e.clipboardData.files));
$("qrShow").onclick = showCodes;
$("qrCopy").onclick = async () => {
  try {
    // Ảnh gửi đi không tự đổi được, nên gói hết vào một mã dày.
    const all = Share.pack(settings.sources, 4200);
    if (all.length > 1) return qrSay("Có quá nhiều nguồn để nằm trong một ảnh. Hãy quét trực tiếp trên màn hình.");
    const c = Share.paint(document.createElement("canvas"), all[0]);
    const png = await new Promise((ok) => c.toBlob(ok, "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    qrSay("Đã chép ảnh mã QR. Dán vào Zalo hoặc nơi khác để gửi. Máy nhận lưu ảnh rồi bấm Chọn ảnh.");
  } catch { qrSay("Không chép được ảnh. Hãy chụp màn hình thay thế."); }
};
