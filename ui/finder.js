"use strict";
// Chọn link phát. Một bộ duy nhất cho Windows, iPhone, Android và tivi: phần máy chỉ báo request của trang ngầm và tải thử vài KB (`peek`).
//
// Không tin đuôi link: mỗi ứng viên được xem nội dung thật rồi chấm điểm. Dừng khi đủ bằng chứng, chưa đủ thì đợi trang yên ắng.
const Finder = (() => {
  const MIN = 180;                 // Ngắn hơn 3 phút: quảng cáo, xem trước, trailer.
  const SURE = 80, FAIR = 50;      // Đủ chắc thì dừng ngay; tạm được thì đợi thêm một lúc yên ắng.
  const QUIET = { fair: 900, weak: 2500 }, CAP = { fair: 4000, weak: 6000 };
  const ADS = ["doubleclick.net", "googlesyndication.com", "googleadservices.com", "googletagservices.com", "popads.net", "popcash.net",
    "propellerads.com", "propellerclick.com", "exoclick.com", "exosrv.com", "exdynsrv.com", "juicyads.com", "adsterra.com", "adsterratech.com",
    "onclickads.net", "onclickalgo.com", "hilltopads.net", "trafficjunky.net", "taboola.com", "outbrain.com", "mgid.com", "clickadu.com",
    "monetag.com", "adnxs.com", "amazon-adsystem.com"];
  const AD_HOST = /(^|[.-])(ads?|adserver|adservice|vast|vpaid|banner|track(er|ing)?|stats?|pixel|beacon|preroll|analytics)\d*[.-]/i;
  const AD_PATH = /(^|[\/_.-])(ads?|adv|vast|vpaid|pre-?roll|mid-?roll|post-?roll|trailers?|teasers?|previews?|thumb(nail)?s?|sprites?|storyboards?|samples?|intro|banners?|track(er|ing)?|pixel|beacon)([\/_.-]|\d*\.|$)/i;

  const toUrl = (u) => { try { return new URL(u); } catch { return null; } };
  const web = (u) => !!u && /^https?:$/.test(u.protocol);
  const key = (u) => u.split("#")[0];
  const isAd = (url) => { const h = toUrl(url)?.hostname; return !!h && ADS.some((a) => h === a || h.endsWith("." + a)); };
  const extOf = (p) => (p.split("/").pop().match(/\.([^.]*)$/)?.[1] ?? "").toLowerCase();

  /** Đoán theo link và Content-Type, chỉ để biết link nào đáng xem: "manifest", "file" hoặc null. */
  function classify(url, type = "") {
    const u = toUrl(url);
    // YouTube dùng giao thức riêng, link tách lẻ không phát được.
    if (!web(u) || isAd(url) || u.hostname.endsWith("googlevideo.com")) return null;
    const p = u.pathname.toLowerCase(), ct = type.toLowerCase();
    if (/mpegurl|dash\+xml/.test(ct) || p.includes(".m3u8") || p.endsWith(".mpd") || p.endsWith(".vl")) return "manifest";
    const ext = extOf(p);
    if (/^(ts|m4s|aac|m4a|vtt|key|jpg|png|gif)$/.test(ext) || /\/seg|\/frag|init\.mp4/.test(p)) return null;
    return /^(mp4|mkv|webm|flv)$/.test(ext) || /^video\/(mp4|webm|x-matroska)$/.test(ct.split(";")[0]) ? "file" : null;
  }
  const subPath = (p) => /\.(vtt|srt|ass)$/i.test(p) && !/thumb|sprite|storyboard|preview/i.test(p);
  /** Một file phụ đề trọn vẹn, không phải đoạn phụ đề của HLS hay ảnh xem trước. */
  function isSubtitle(url) {
    const u = toUrl(url);
    if (!web(u) || !subPath(u.pathname)) return false;
    const stem = u.pathname.toLowerCase().split("/").pop().replace(/\.[^.]*$/, "");
    return !u.pathname.toLowerCase().includes("/seg") && !stem.includes("seg") && !/\d{3}$/.test(stem);
  }
  const STATIC = /^(js|mjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|json|map|wasm|html?|php|aspx?|m4s|ts|aac|m4a|mp3|vtt|srt|ass|key|txt|xml)$/;

  // ---------- Đọc nội dung ----------
  /** `head`: phần đầu của file, mỗi byte một ký tự. Trả về { kind, seconds, live, ... }, có `bad` nếu không dùng được. */
  function read(head, url, type = "", size = -1) {
    const t = head.replace(/^(?:\u00ef\u00bb\u00bf|\ufeff)?\s*/, "");
    if (t.startsWith("#EXTM3U")) return hls(t, url, head.length >= 2 << 20);
    if (/<MPD[\s>]/.test(t.slice(0, 2000))) return dash(t);
    const b = (i) => head.charCodeAt(i), u32 = (i) => ((b(i) << 24) | (b(i + 1) << 16) | (b(i + 2) << 8) | b(i + 3)) >>> 0;
    if (/^(ftyp|styp|moov)$/.test(head.slice(4, 8))) {
      const at = head.indexOf("mvhd");
      let seconds = null;
      if (at > 0) {
        const v1 = b(at + 4) === 1, scale = u32(at + (v1 ? 24 : 16)), n = v1 ? u32(at + 28) * 4294967296 + u32(at + 32) : u32(at + 20);
        if (scale && n && n !== 0xffffffff) seconds = n / scale;
      }
      if (head.slice(4, 8) === "styp" || (at < 0 && head.includes("moof"))) return { kind: "file", bad: "chỉ là một đoạn phim" };
      // Không ghi độ dài mà file quá nhỏ: phần mở đầu của luồng hoặc đoạn xem trước.
      return { kind: "file", seconds, bad: seconds === null && size > 0 && size < 3 << 20 ? "file quá nhỏ" : "" };
    }
    if (head.startsWith("\x1a\x45\xdf\xa3") || head.startsWith("FLV\x01")) return { kind: "file", seconds: null, bad: size > 0 && size < 3 << 20 ? "file quá nhỏ" : "" };
    return { kind: "none", bad: /^<(!doctype|html|head|body|script)/i.test(t) ? "là trang web" : "không phải video" };
  }
  function hls(t, url, cut) {
    const lines = t.split(/\r?\n/), abs = (s) => { try { return new URL(s, url).href; } catch { return ""; } };
    if (/KEYFORMAT="(?!identity")|#EXT-X-MOUFLON/i.test(t)) return { kind: "hls", bad: "bị khoá bản quyền" };
    if (t.includes("#EXT-X-STREAM-INF")) {
      const variants = [], media = [];
      let next = false;
      for (const raw of lines) {
        const l = raw.trim();
        if (l.startsWith("#EXT-X-STREAM-INF")) next = true;
        else if (l.startsWith("#EXT-X-MEDIA") || l.startsWith("#EXT-X-I-FRAME")) { const u = /URI="([^"]+)"/.exec(l)?.[1]; if (u) media.push(abs(u)); }
        else if (l && !l.startsWith("#") && next) { variants.push(abs(l)); next = false; }
      }
      return variants.length ? { kind: "hls", master: true, variants, media, seconds: null } : { kind: "hls", bad: "danh sách rỗng" };
    }
    let seconds = 0;
    const segs = [];
    for (const raw of lines) {
      const l = raw.trim();
      if (l.startsWith("#EXTINF:")) seconds += parseFloat(l.slice(8)) || 0;
      else if (l && !l.startsWith("#")) segs.push(l);
    }
    if (t.includes("#EXT-X-I-FRAMES-ONLY")) return { kind: "hls", bad: "chỉ có ảnh xem trước" };
    if (!segs.length) return { kind: "hls", bad: "danh sách rỗng" };
    if (segs.every((s) => /\.(vtt|webvtt|srt)(\?|$)/i.test(s))) return { kind: "hls", bad: "là phụ đề, không phải video" };
    const audio = segs.every((s) => /\.(aac|mp3|m4a|ac3)(\?|$)/i.test(s));
    const live = !cut && !t.includes("#EXT-X-ENDLIST") && !/#EXT-X-PLAYLIST-TYPE:\s*VOD/i.test(t);
    return { kind: "hls", seconds: live ? null : seconds, live, audio, segs: segs.slice(0, 4).map(abs) };
  }
  function dash(t) {
    if (/urn:uuid:(edef8ba9|9a04f079|94ce86fb)/i.test(t)) return { kind: "dash", bad: "bị khoá bản quyền" };
    const m = /mediaPresentationDuration="P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?"/.exec(t), live = /type="dynamic"/.test(t);
    return { kind: "dash", live, seconds: m && !live ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : null };
  }

  /** Xem một link là gì. Danh sách nhiều chất lượng không ghi độ dài nên xem thêm một bản con. `look(url)` trả về { status, type, size, url, head }. */
  async function inspect(look, url) {
    const r = await look(url);
    if (r.status < 200 || r.status >= 300) return { kind: "none", status: r.status, bad: "máy chủ trả lỗi " + r.status };
    const i = read(r.head, r.url || url, r.type, r.size);
    if (!i.master) return i;
    try {
      const x = await look(i.variants[0]);
      if (x.status >= 400) return { ...i, broken: true };
      const v = read(x.head, x.url || i.variants[0], x.type, x.size);
      if (v.bad) return v.kind === "hls" ? { ...i, bad: v.bad } : { ...i, broken: true };
      return { ...i, seconds: v.seconds, live: v.live, segs: v.segs };
    } catch { return i; }
  }

  // ---------- Chấm điểm ----------
  const tooShort = (i, min) => !i.live && i.seconds != null && i.seconds < min;
  /** Điểm của một ứng viên đã xem nội dung. Dưới 0 là bỏ. `c`: { url, info, seen, playing, asked, near, html }. */
  function score(c, min = MIN) {
    const i = c.info, u = toUrl(c.url);
    if (!u || i.bad || tooShort(i, min)) return -1;
    if (i.given) return 100;    // Người dùng đưa thẳng link luồng.
    let n = i.kind === "hls" || i.kind === "dash" ? 60 : i.kind === "file" ? 50 : c.seen ? 40 : 20;
    if (i.live) n += 10;
    else if (i.seconds != null) n += i.seconds >= 1200 ? 25 : i.seconds >= 600 ? 12 : 4;
    if (i.master) n += 5;
    if (i.broken) n -= 30;
    if (i.audio) n -= 40;
    if (c.playing) n += 15;     // Trang đang tải các đoạn của chính luồng này.
    if (c.asked) n += 12;       // Xuất hiện sau khi người dùng bấm Play hoặc chọn máy chủ.
    if (c.near) n += 5;         // Do trang phim hoặc khung trình phát gọi.
    if (c.html) n += 5;         // Trang khai báo thẳng là nguồn phát.
    if (AD_HOST.test(u.hostname + ".")) n -= 40;
    if (AD_PATH.test(u.pathname)) n -= 25;
    return n;
  }

  /**
   * Lọc các link đọc được từ mã trang: bỏ link hỏng, giả, quá ngắn; xếp link đáng tin lên trước.
   * `all`: cần đủ cả danh sách; không thì trả lời ngay khi link đầu đã chắc.
   */
  async function check(list, look, { min = MIN, all = false } = {}) {
    const jobs = list.slice(0, 8).map(async (s, n) => {
      let info;
      try { info = await inspect(look, s.url); } catch { return null; }
      const c = { ...s, info, near: true, html: true, n };
      c.score = score(c, min);
      return c.score < 0 ? null : c;
    });
    if (!all && jobs.length > 1) {
      const first = await jobs[0];
      if (first?.score >= SURE) return [first];
    }
    // Cùng loại thì giữ thứ tự của trang, thường là các mức chất lượng.
    return (await Promise.all(jobs)).filter(Boolean).sort((a, b) => (Math.abs(a.score - b.score) > 9 ? b.score - a.score : a.n - b.n));
  }

  /**
   * Cổng chung cho mọi request app tự gửi khi tìm link, để không dồn dập vào máy chủ nào: mỗi máy chủ tối đa `host` request cùng lúc
   * và `burst` request trong `span` ms, tất cả cộng lại tối đa `total` cùng lúc và `all` trong `span` ms. Quá thì xếp hàng.
   * Máy chủ báo 429 thì ngừng gửi tới đó `rest` ms. `alive()` trả về false khi không cần kết quả nữa: bỏ luôn, không gửi.
   */
  const GONE = "Không cần nữa";
  function gate({ total = 4, host = 2, burst = 6, all = 12, span = 5000, rest = 30000, now = Date.now } = {}) {
    const hosts = new Map(), queue = [];
    let busy = 0, sent = [], timer = 0;
    const of = (h) => { if (!hosts.has(h)) hosts.set(h, { busy: 0, sent: [], until: 0 }); return hosts.get(h); };
    function pump() {
      clearTimeout(timer);
      const t = now(), fresh = (l) => l.filter((x) => t - x < span);
      sent = fresh(sent);
      let wake = Infinity;
      for (let n = 0; n < queue.length;) {
        const q = queue[n], h = of(q.host);
        if (!q.alive()) { queue.splice(n, 1); q.no(GONE); continue; }
        if (h.until > t) { queue.splice(n, 1); q.no(`Máy chủ báo quá nhiều request, thử lại sau ${Math.ceil((h.until - t) / 1000)} giây`); continue; }
        h.sent = fresh(h.sent);
        if (h.sent.length >= burst) wake = Math.min(wake, h.sent[0] + span - t);
        if (sent.length >= all) wake = Math.min(wake, sent[0] + span - t);
        if (busy >= total || h.busy >= host || h.sent.length >= burst || sent.length >= all) { n++; continue; }
        queue.splice(n, 1);
        busy++; h.busy++; h.sent.push(t); sent.push(t);
        const done = () => { busy--; h.busy--; pump(); };
        q.job().then((r) => { if (r?.status === 429) h.until = now() + rest; q.ok(r); done(); }, (e) => { if (/\b429\b/.test(String(e?.message ?? e))) h.until = now() + rest; q.no(e); done(); });
      }
      if (hosts.size > 200) for (const [k, h] of hosts) if (!h.busy && h.until < t && !fresh(h.sent).length) hosts.delete(k);
      if (wake < Infinity) timer = setTimeout(pump, Math.max(wake, 20));
    }
    return { run: (url, job, alive = () => true) => new Promise((ok, no) => { queue.push({ host: toUrl(url)?.host ?? "", job: async () => job(), alive, ok, no }); pump(); }) };
  }
  /** Tải thử qua cổng, nhớ kết quả 30 giây để bước đọc mã trang và bước bắt request không hỏi lại cùng một link. */
  function polite(peek, net) {
    const memo = new Map();
    const ask = (url, h = {}, alive) => {
      const k = [key(url), h.referer, h.origin, h.cookie].join("\n"), old = memo.get(k), t = Date.now();
      // Lần tìm trước bị bỏ dở lúc còn xếp hàng: lần này tự hỏi lại.
      if (old && t - old.at < 30000) return old.r.catch((e) => { if (e !== GONE) throw e; return ask(url, h, alive); });
      for (const [x, v] of memo) if (t - v.at >= 30000 || memo.size > 30) memo.delete(x);
      const r = net.run(url, () => peek(url, h), alive);
      memo.set(k, { at: t, r });
      r.catch(() => { if (memo.get(k)?.r === r) memo.delete(k); });
      return r;
    };
    return ask;
  }

  /** Nhớ kết quả tải thử trong một lần tìm: cùng một link không tải hai lần, tối đa 4 link cùng lúc. */
  function looker(peek, headers) {
    const memo = new Map(), wait = [], early = new Map(), known = new Set();
    let busy = 0;
    const run = () => { while (busy < 4 && wait.length) { busy++; wait.shift()(); } };
    const look = (url, h) => {
      const k = key(url);
      if (!memo.has(k)) memo.set(k, new Promise((ok, no) => {
        early.set(k, ok);
        wait.push(() => Promise.resolve(peek(url, h ?? headers)).then(ok, no).finally(() => { busy--; run(); }));
        run();
      }));
      return memo.get(k);
    };
    /** Nội dung trang đã tải sẵn: khỏi hỏi máy chủ lần nữa, dùng được cả với link chỉ cho tải một lần. */
    look.know = (url, r) => { const k = key(url); known.add(k); early.get(k)?.(r); memo.set(k, Promise.resolve(r)); };
    look.known = (url) => known.has(key(url));
    look.has = (url) => memo.has(key(url));
    return look;
  }

  /**
   * Một lần tìm. Đưa request của trang ngầm vào `request`, link đọc từ mã trang vào `offer`; khi đủ bằng chứng thì gọi `onFound(stream, candidate)`.
   * `dig(text, url)`: các link phát nằm trong một đoạn JSON. `bodies`: phần máy có gửi kèm nội dung trả lời hay không.
   */
  function session({ page, peek, dig = () => [], onFound, onSub = () => {}, skip = new Set(), min = MIN, bodies = false, now = Date.now }) {
    const all = new Map(), children = new Set(), segs = new Map(), hosts = new Set([toUrl(page)?.hostname]), odd = new Set();
    const look = looker((u, h) => peek(u, h, () => !over && !look.known(u)));
    const pool = [];
    let tested = 0, quota = 16, busy = 0, waiting = 0, last = now(), over = false, timer = 0, asked = false, order = 0;

    const headers = (c) => ({ referer: c.referer, origin: c.origin, cookie: c.cookie, user_agent: c.user_agent });
    const nearBy = (c) => { const h = toUrl(c.referer)?.hostname; return !h || hosts.has(h); };
    const value = (c) => score({ ...c, near: nearBy(c) }, min);
    const ready = () => [...all.values()].filter((c) => c.info && !c.failed && !children.has(key(c.url)) && value(c) >= 0).sort((a, b) => value(b) - value(a) || a.order - b.order);

    function decide() {
      clearTimeout(timer);
      if (over) return;
      const best = ready()[0];
      if (!best) return;
      const v = value(best), n = now(), // Link tới trước mà chưa xem xong có thể là danh sách gốc của link đang dẫn đầu.
        open = [...all.values()].some((c) => !c.info && (c.checking || tested < quota) && (c.kind === "manifest" || c.order < best.order) && !children.has(key(c.url)));
      const tier = v >= FAIR ? "fair" : "weak";
      let due = v >= SURE ? (open ? best.at + 500 : n) : Math.min(Math.max(last, best.at) + QUIET[tier], best.at + CAP[tier]);
      if (v < SURE && open) due = Math.min(Math.max(due, n + 150), best.at + CAP[tier]);
      if (due > n) { timer = setTimeout(decide, due - n); return; }
      over = true;
      onFound(stream(best), best);
    }
    const stream = (c) => ({ url: c.url, referer: c.referer || "", origin: c.origin || "", cookie: c.cookie || "", user_agent: c.user_agent || "" });

    /** Mỗi lúc xem 3 link, link có đuôi quen và link mới nhất đi trước, để link rác không chiếm lượt của phim. Cả lần tìm có hạn mức. */
    function verify(c) {
      if (over || c.checking || c.info) return;
      if (look.has(c.url)) return void test(c);
      if (!pool.includes(c)) pool.push(c);
      feed();
    }
    function feed() {
      while (!over && busy < 3 && tested < quota && pool.length) {
        pool.sort((a, b) => (a.kind === "odd") - (b.kind === "odd") || b.order - a.order);
        const c = pool.shift();
        if (c.checking || c.info) continue;
        busy++;
        test(c).finally(() => { busy--; feed(); });
      }
    }
    async function test(c) {
      if (c.checking || c.info || over) return;
      if (!look.has(c.url)) tested++;
      c.checking = true;
      let info;
      try { info = await inspect(async (u) => {
        const r = await look(u, headers(c));
        // Biết ngay các bản con, để không chọn nhầm một bản con trong lúc còn đang xem danh sách gốc.
        if (u === c.url && r.head?.includes("#EXT-X-STREAM-INF")) for (const v of read(r.head, r.url || u).variants ?? []) children.add(key(v));
        return r;
      }, c.url); }
      catch { info = { kind: "none", late: true }; }
      // Trang tải được mà app hỏi lại thì bị từ chối (link dùng một lần, đòi cookie riêng): vẫn giữ, nhưng ít tin hơn.
      if (info.kind === "none" && c.seen && (info.status >= 400 || info.late)) info = { kind: "none" };
      else if (info.late && !c.seen) info = { kind: "none", bad: "máy chủ không trả lời" };
      c.info = info; c.at = now();
      for (const u of [...(info.variants ?? []), ...(info.media ?? [])]) children.add(key(u));
      for (const u of info.segs ?? []) segs.set(key(u), c);
      decide();
    }
    /** Đợi trang nhận xong nội dung để dùng ké. Trang đang gọi dồn thì trả lời về chậm hơn, đợi lâu hơn. */
    const later = (f) => { waiting++; setTimeout(() => { waiting--; f(); }, Math.min(700 + 100 * Math.max(0, waiting - 4), 3000)); };
    function add(e, kind, extra = {}) {
      const k = key(e.url);
      if (skip.has(e.url) || children.has(k)) return null;
      let c = all.get(k);
      if (!c) all.set(k, (c = { url: e.url, kind, order: order++, asked, info: null, ...extra }));
      // Header ở bước phản hồi đầy đủ hơn (có cookie).
      for (const f of ["referer", "origin", "cookie", "user_agent"]) if (e[f]) c[f] = e[f];
      if (e.status >= 200 && e.status < 300) c.seen = true;
      last = now();
      return c;
    }

    return {
      get over() { return over; },
      /** { url, type, status, referer, origin, cookie, user_agent, kind: "doc"|"img"|"asset"|"xhr"|"media", body } */
      request(e) {
        if (over || !web(toUrl(e.url))) return;
        if (isSubtitle(e.url)) return onSub(e.url);
        if (isAd(e.url)) return;
        const k = key(e.url), type = (e.type || "").toLowerCase(), own = segs.get(k);
        if (own && !own.playing) { own.playing = true; return decide(); }
        if (e.kind === "doc") { hosts.add(toUrl(e.url).hostname); last = now(); return; }
        const c0 = all.get(k);
        if (e.status >= 400) { if (c0 && !c0.seen) { c0.info = { kind: "none", bad: "máy chủ trả lỗi " + e.status }; c0.at = now(); decide(); } return; }
        const text = e.body ? e.body.replace(/^(?:\u00ef\u00bb\u00bf|\ufeff)?\s*/, "") : "", list = text.startsWith("#EXTM3U") || /^<(\?xml|MPD)/.test(text) && /<MPD[\s>]/.test(text.slice(0, 2000));
        if (list) look.know(e.url, { status: 200, type, size: -1, url: e.url, head: e.body });
        else if (/^[[{]/.test(text)) {
          for (const u of dig(e.body, e.url)) { const c = add({ url: u, referer: e.referer, user_agent: e.user_agent }, "manifest", { html: true }); if (c) verify(c); }
          return;
        }
        const kind = list ? "manifest" : classify(e.url, type);
        if (kind) {
          const c = add(e, kind);
          if (!c || c.info || c.checking) return;
          // Trang sắp nhận được nội dung này: đợi một nhịp để dùng luôn, khỏi tải lần hai.
          if (bodies && !e.status && !list && e.kind !== "media") later(() => verify(c)); else verify(c);
          return;
        }
        // Link không đuôi hoặc đuôi lạ do trang gọi ngầm: tải thử xem có phải danh sách phát không.
        if (e.kind && e.kind !== "xhr" && e.kind !== "media" || STATIC.test(extOf(toUrl(e.url).pathname)) || /html|json|javascript|css|^image\/(?!bmp)|font|mp2t|^audio/.test(type)) { odd.add(k); return; }
        const tryOdd = () => { if (over || odd.has(k)) return; odd.add(k); const c = add(e, "odd"); if (c) verify(c); };
        if (e.status || e.kind === "media") tryOdd(); else if (bodies) later(tryOdd); else tryOdd();
      },
      /** Link đã xem xong ở nơi khác, đọc từ mã của trang `code`. */
      offer(s, code) {
        if (over || skip.has(s.url)) return;
        const c = add(s, "manifest", { html: true });
        if (!c) return;
        c.info = s.info; c.at = now(); c.code = code;
        for (const u of [...(s.info.variants ?? []), ...(s.info.media ?? [])]) children.add(key(u));
        decide();
      },
      /** Từ lúc này, request mới là do người dùng bấm trong trang. */
      touched() { asked = true; quota += 10; feed(); },
      /** Link vừa chọn phát không được: đưa link tốt kế tiếp, null nếu hết. */
      next(url) {
        const c = all.get(key(url)); if (c) c.failed = true;
        const b = ready()[0];
        if (b) return stream(b);
        // Danh sách gốc chỉ cho tải một lần: thử thẳng bản con mà trang đang phát.
        const v = !c?.info?.variants || c.split ? null : (c.split = true, c.info.variants.at(-1));
        return v ? { ...stream(c), url: v } : null;
      },
      /** Vì sao chưa chọn được gì, để nói cho người dùng. */
      why() {
        const bad = [...all.values()].filter((c) => c.info && value(c) < 0), short = bad.find((c) => !c.info.bad);
        if (short) return `Chỉ thấy video dài ${Math.round(short.info.seconds)} giây, có thể là quảng cáo.`;
        return bad.some((c) => /khoá/.test(c.info.bad)) ? "Luồng của trang này bị khoá, chỉ xem được trong trang." : "";
      },
      stop() { over = true; clearTimeout(timer); },
    };
  }

  return { ADS, MIN, SURE, FAIR, isAd, classify, isSubtitle, read, inspect, score, check, looker, gate, polite, net: gate(), session };
})();
if (typeof module !== "undefined") module.exports = { Finder };
