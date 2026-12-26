// Chạy trong giao diện tivi trên máy ảo. Phím remote do tests/android/run.sh bấm thật bằng adb.
(async () => {
  const B = "http://127.0.0.1:8790", w = (ms) => new Promise((r) => setTimeout(r, ms)), say = (t) => console.log("SMOKE " + t), ev = (c) => window.tvEval(c);
  while (!window.tvEval) await w(200);
  await w(1500);
  say("khởi động " + /Chrome\/[\d.]+/.exec(navigator.userAgent)[0] + " " + innerWidth + "x" + innerHeight);
  if (!ev("data.sources.length")) {
    say(ev(`importText(${JSON.stringify(JSON.stringify({ settings: { sources: [{ list: B + "/api/phim-moi", name: "API thử" }] } }))},"auto")`));
    return location.reload();
  }
  await w(3000);
  say("CHỤP kho " + ev("feed && feed.list.length") + " phim");
  // Chờ run.sh dùng remote mở phim đầu tiên.
  const t0 = Date.now();
  while (Date.now() - t0 < 90000 && !ev("!!(watching && watching.started && watching.time > 2)")) await w(300);
  say((ev("!!(watching && watching.started)") ? "ĐƯỢC" : "HỎNG") + " mở phim bằng remote: " + ev("watching ? watching.item.title + ' ' + watching.time + ' ' + video.videoWidth + 'x' + video.videoHeight + ' phụ đề ' + $('cue').textContent : 'không phát'") + ` sau ${((Date.now() - t0) / 1000).toFixed(1)}s ` + ev("log.join(' ; ')"));
  say("CHỤP xem"); await w(7000);
  ev("stop()"); await w(800);
  for (const [name, i] of [["phải bấm giữa khung", { url: B + "/bam-play" }], ["quảng cáo 28 giây chạy trước phim", { url: B + "/qc-phim" }], ["ảnh giả BMP, đuôi .vl", { url: B + "/bmp.vl" }], ["trang web POST ajax.php", { url: B + "/video/phim-ajax-1/3235/" }]]) {
    const t = Date.now();
    window.smokeItem = { name, ...i };
    ev("start(window.smokeItem)");
    while (Date.now() - t < 60000 && !ev("!!(watching && watching.started)")) await w(200);
    say(`${ev("!!(watching && watching.started)") ? "ĐƯỢC" : "HỎNG"} ${name} sau ${((Date.now() - t) / 1000).toFixed(1)}s ${ev("$('pmid').textContent")}`);
    ev("watching && stop()"); await w(800);
  }
  // Trang web có con trỏ: run.sh bấm OK giữa khung.
  ev(`start({name:"web",url:"${B}/bmp.vl"})`); await w(1500);
  window.smokeItem = { name: "web", url: B + "/bam-play" }; ev("openWeb(window.smokeItem)");
  say("CHỤP trang web"); await w(9000);
  const t = Date.now();
  while (Date.now() - t < 20000 && !ev("!!(watching && watching.started)")) await w(200);
  say((ev("!!(watching && watching.started)") ? "ĐƯỢC" : "HỎNG") + " bấm trong trang bằng con trỏ rồi tự chuyển sang trình phát");
  const lan = await (await fetch(location.origin + "/tv/lan-open")).json();
  say((/^\d{6}$/.test(lan.pin) && lan.ip ? "ĐƯỢC" : "HỎNG") + " mở cổng nhập từ máy khác " + lan.ip + ":" + lan.port);
  say("XONG");
})();
