"use strict";
// Nguồn phim đang mở và cách tải trang của nó.
// ---------- Kho phim (API) ----------
let searchTimer = 0, movie = null, episodes = [], allEpisodes = [], listTop = 0;
let feed = { list: [], at: 0, page: 0, pages: 0, total: 0, busy: false, end: true, error: "" };
const source = () => settings.sources.find((s) => s.id === settings.source);
const srcHead = () => ({ referer: source()?.referer || (feed.html ? originOf(source().list) : ""), userAgent: source()?.user_agent || browserUA });
const getPage = async (url) => MovieApi.read(await invoke("fetch_text", { url, ...srcHead() }));
/** Tải trang cho nguồn trang web, có `body` thì gửi POST. Referer là trang dẫn tới nó, trừ khi người dùng đặt Referer riêng. */
const siteGet = (own, ua, start, alive) => (url, referer, body) => Finder.net.run(url, () => invoke("fetch_text", { url, body, referer: own || (referer ? pageReferer(referer, url) : originOf(start)), userAgent: ua || browserUA }), alive);
/** Như trình duyệt: khác tên miền thì chỉ gửi phần gốc. */
const pageReferer = (from, to) => (originOf(from) === originOf(to) ? from : originOf(from));

