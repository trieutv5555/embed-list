// Kịch bản trên Windows, chạy trong giao diện thật của bản debug (biến môi trường SMOKE_JS). Kết quả gửi về server.py.
addEventListener("load", async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), B = "http://127.0.0.1:8790";
  const say = (t) => invoke("fetch_text", { url: B + "/state?" + encodeURIComponent(t), referer: "", userAgent: "x", body: null }).catch(() => {});
  onerror = (m) => say("HỎNG lỗi trong trang: " + m);
  await wait(4000);
  const now = () => JSON.stringify({ kieu: play?.stage, giay: play?.time, dai: play?.duration, link: play?.stream?.url, loi: $("message").textContent, nhac: $("noticeText").textContent });
  const step = async (name, ok, sec = 45) => {
    const t = Date.now(); let r = false, found = 0;
    while (!(r = !!ok()) && Date.now() - t < sec * 1000) { if (!found && play?.stage === "mpv") found = Date.now() - t; await wait(50); }
    await say(`${r ? "ĐƯỢC" : "HỎNG"} ${name}, tìm link ${(found / 1000).toFixed(1)} giây, xong sau ${((Date.now() - t) / 1000).toFixed(1)} giây ${now()}`);
  };
  const film = () => play?.stage === "mpv" && play.loaded && play.time > 1 && play.duration > 180;
  let n = 0;
  for (const [name, i, ok] of [
    ["trang embed có khung khác tên miền", { url: "http://localhost:8790/embed/1" }],
    ["quảng cáo 28 giây chạy trước phim", { url: B + "/qc-phim" }],
    ["phải bấm Play, luồng không đuôi", { url: B + "/bam-play" }],
    ["đuôi .vl", { url: B + "/vl" }],
    ["trang web POST ajax.php", { url: B + "/video/phim-ajax-1/3235/", page: true }],
    ["trang chỉ có video ngắn thì không phát", { url: B + "/ngan" }, () => play?.stage === "sniff" && /8\d giây/.test($("noticeText").textContent)],
    ["link người dùng dán, video 88 giây vẫn phát", { url: B + "/ngan.m3u8", referer: B + "/" }, () => play?.stage === "mpv" && play.loaded && play.time > 1],
  ]) {
    start({ id: "t" + ++n, name, referer: "", user_agent: "", ...i }, 0);
    await step(name, ok ?? film);
    stop(); await wait(1000);
  }
  say("XONG");
});
