// Chạy trong giao diện điện thoại trên máy ảo: phát thử từng kiểu link, in kết quả ra logcat.
(async () => {
  const B = "http://127.0.0.1:8790", w = (ms) => new Promise((r) => setTimeout(r, ms)), say = (t) => console.log("SMOKE " + t);
  await w(3000);
  say("khởi động " + /Chrome\/[\d.]+/.exec(navigator.userAgent)[0] + " " + innerWidth + "x" + innerHeight);
  const cases = [
    ["m3u8 đòi Referer", { url: B + "/hls/master.m3u8", referer: B + "/" }],
    ["trang embed, mở ngầm", { url: "http://localhost:8790/embed/1" }],
    ["phải bấm giữa khung mới gọi luồng không đuôi", { url: B + "/bam-play" }],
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
  say("CHỤP cuối"); await w(6000);
  say("XONG");
})();
