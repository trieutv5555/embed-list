// Kịch bản trên máy ảo iPhone, chạy trong giao diện thật (bản Debug nhận qua SMOKE_JS). Mỗi bước chờ tới khi đạt hoặc hết giờ.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), B = "http://127.0.0.1:8790";
  const say = (t) => window.webkit.messageHandlers.native.postMessage(JSON.stringify({ cmd: "http", args: { url: B + "/state?" + encodeURIComponent(t), accept: "*/*" } }));
  const now = () => JSON.stringify({ the: mode(), kieu: play?.stage, giay: play?.time, dai: play?.duration, tu: play?.resume, loi: $("message").textContent, nhac: $("noticeText").textContent });
  window.onerror = (m) => say("HỎNG lỗi trong trang: " + m);
  const step = async (name, ok, sec = 60) => {
    const t = Date.now(); let r = false;
    while (!(r = !!ok()) && Date.now() - t < sec * 1000) await wait(200);
    say(`${r ? "ĐƯỢC" : "HỎNG"} ${name}, sau ${((Date.now() - t) / 1000).toFixed(1)} giây ${now()}`);
    return r;
  };
  const rowsNow = () => document.querySelectorAll(".row"), playing = (from = 1) => play?.stage === "mpv" && play.loaded && play.time > from;
  await step("giao diện mở được, thấy phim", () => mode() === "movies" && rowsNow().length > 5);
  $("settings").click(); await step("mở Cài đặt, thấy phiên bản", () => $("setDlg").open && /Đang dùng bản \d/.test($("upText").textContent) && $("upBtn").hidden);
  $("srcQr").click(); let codes = null;
  await step("tạo mã QR rồi đọc lại", () => { try { const c = $("qrCode"), px = c.getContext("2d").getImageData(0, 0, c.width, c.height); codes = Share.collector().add(jsQR(px.data, px.width, px.height).data); return codes.sources.length === settings.sources.length; } catch { return false; } }, 15);
  say("CHỤP qr"); await wait(2000);
  $("qrScan").click(); await step("không có camera thì báo rõ", () => /không có camera/.test($("qrText").textContent), 15); $("qrDlg").close();
  rowsNow()[0].click(); await step("vào phim thấy các tập", () => mode() === "eps" && rowsNow().length === 3);
  rowsNow()[0].click(); await step("bắt luồng từ trang ngầm rồi phát", playing);
  say("CHỤP phat"); await wait(3000);
  mpv("seek", 60, "absolute"); await wait(500); await step("tua tới 60", () => playing(61));
  const first = play.item.id; go(1); await step("chuyển tập", () => play?.item.id !== first && playing());
  stop(); setTab("recent"); await step("thẻ Đang xem", () => mode() === "recent" && rowsNow().length > 0);
  for (const [t, u] of [["quảng cáo 28 giây chạy trước phim", "/qc-phim"], ["phải bấm Play, luồng không đuôi", "/bam-play"]]) {
    start({ id: u, name: t, url: B + u, referer: "", user_agent: "" }, 0); await step(t, () => playing() && play.duration > 180);
  }
  start({ id: "ngan", name: "ngắn", url: B + "/ngan", referer: "", user_agent: "" }, 0); await step("trang chỉ có video ngắn thì không phát", () => play?.stage === "sniff" && /8\d giây/.test($("noticeText").textContent), 20);
  start({ id: "bmp", name: "Ảnh giả", url: B + "/bmp.vl", referer: "", user_agent: "" }, 0); await step("ảnh giả BMP, đuôi .vl, qua trạm chuyển tiếp", playing);
  say("CHỤP bmp"); mpv("seek", 6, "absolute"); await wait(300); await step("tua trong luồng qua trạm", () => playing(6.5));
  await step("phát hết luồng qua trạm", () => !play && /Đã phát xong/.test($("message").textContent), 40);
  say("XONG");
})();
