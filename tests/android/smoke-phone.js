// Chạy trong giao diện điện thoại trên máy ảo: phát thử từng kiểu link, in kết quả ra logcat.
(async () => {
  const B = "http://127.0.0.1:8790", w = (ms) => new Promise((r) => setTimeout(r, ms)), say = (t) => console.log("SMOKE " + t);
  await w(3000);
  say("khởi động " + /Chrome\/[\d.]+/.exec(navigator.userAgent)[0] + " " + innerWidth + "x" + innerHeight);
  // Mục Cài đặt, mã QR và tìm trong phim đã tải.
  settings.sources = [{ id: 1, name: "Kho", list: B + "/kho", detail: "", search: "", item: "", referer: "", user_agent: "" }]; settings.source = 1; listSources(); settings.tab = "api"; showTab(); browse();
  for (let i = 0; i < 50 && movies().length < 5; i++) await w(200);
  $("search").value = "kho 1"; $("search").dispatchEvent(new Event("input")); await w(600);
  say((feed.list.length > 5 && movies().length > 0 && movies().length < feed.list.length ? "ĐƯỢC" : "HỎNG") + ` tìm trong phim đã tải: ${movies().length}/${feed.list.length}, ${$("statusText").textContent}`);
  resetSearch(); $("settings").click(); await w(300); $("srcQr").click(); await w(1500);
  let back = null; try { const px = $("qrCode").getContext("2d").getImageData(0, 0, $("qrCode").width, $("qrCode").height); back = Share.collector().add(jsQR(px.data, px.width, px.height).data).sources; } catch (e) { say("lỗi " + e); }
  say((back && back[0].list === B + "/kho" ? "ĐƯỢC" : "HỎNG") + " tạo mã QR rồi đọc lại"); say("CHỤP mã QR"); await w(6000);
  $("qrDlg").close(); setTab("mine");
  const cases = [
    ["m3u8 đòi Referer", { url: B + "/hls/master.m3u8", referer: B + "/" }],
    ["trang embed, mở ngầm", { url: "http://localhost:8790/embed/1" }],
    ["phải bấm giữa khung mới gọi luồng không đuôi", { url: B + "/bam-play" }],
    ["quảng cáo 28 giây chạy trước phim", { url: B + "/qc-phim" }],
    ["trang web POST ajax.php", { url: B + "/video/phim-ajax-1/3235/", page: true }],
    ["ảnh giả BMP, đuôi .vl", { url: B + "/bmp.vl" }],
  ];
  let n = 0;
  for (const [name, i] of cases) {
    const t0 = Date.now();
    start({ id: "t" + ++n, name, referer: "", user_agent: "", ...i }, 0);
    while (Date.now() - t0 < 60000 && !(play && play.loaded && play.time > 2)) await w(200);
    say(`${play && play.loaded && play.time > 2 ? "ĐƯỢC" : "HỎNG"} ${name}: ${play ? play.stage : "dừng"} ${play && play.time} giây/${play && play.duration}, sau ${((Date.now() - t0) / 1000).toFixed(1)}s, ${$("message").textContent} chất lượng ${$("vid").options.length}`);
    if (n === 1) { say("CHỤP phát"); await w(6000); mpv("seek", 60, "absolute"); await w(3000); say((play.time > 58 ? "ĐƯỢC" : "HỎNG") + " tua tới " + play.time); }
    if (n < cases.length) { stop(); await w(800); }
  }
  start({ id: "ngan", name: "ngắn", referer: "", user_agent: "", url: B + "/ngan" }, 0); await w(14000);
  say((play && play.stage !== "mpv" && /8\d giây/.test($("noticeText").textContent) ? "ĐƯỢC" : "HỎNG") + " trang chỉ có video ngắn thì không phát: " + $("noticeText").textContent);
  stop(); await w(500); $("settings").click(); await w(200); $("setDlg").close();
  // Camera của máy ảo là hình giả: chỉ cần mở được.
  openQr(true); for (let i = 0; i < 60 && !(camera && camera.stream && $("qrVideo").videoWidth); i++) await w(250);
  say((camera && camera.stream && $("qrVideo").videoWidth ? "ĐƯỢC" : "HỎNG") + " mở camera để quét: " + $("qrText").textContent); $("qrDlg").close();
  start({ id: "cuoi", name: "cuối", url: B + "/hls/master.m3u8", referer: B + "/", user_agent: "" }, 0); await w(5000);
  say("CHỤP cuối"); await w(6000);
  say("XONG");
})();
