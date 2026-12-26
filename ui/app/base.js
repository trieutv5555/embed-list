"use strict";
// Nền: gọi Rust, dữ liệu đang mở, thông báo, ô Referer và User-Agent.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);
const REVEAL_MS = 8000;

// ---------- Dữ liệu ----------
let items = [], shown = [], sel = null;
let settings = { volume: 80, ads: true, next: true, sources: [], source: 0, tab: "mine", quality: 0 };
let nextId = 1, saveTimer = 0;

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    invoke("save_library", { data: { version: 1, items, settings } })
      .catch((e) => toast("Không lưu được danh sách: " + e));
  }, 300);
}

let toastTimer = 0;
function toast(msg) {
  $("toast").textContent = msg;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 4000);
}

/** Thêm vào danh sách. `head` (referer, user_agent) dùng cho mục chưa ghi sẵn giá trị riêng. */
function addEntries(list, group = "", head = {}) {
  const have = new Map(items.map((i) => [i.url, i]));
  let added = 0, changed = 0;
  for (const e of list) {
    const old = have.get(e.url);
    if (old) {
      // Nhập lại link cũ kèm Referer/User-Agent mới: cập nhật cho mục đang có.
      const up = Object.entries(head).filter(([k, v]) => v && old[k] !== v);
      if (up.length) { Object.assign(old, Object.fromEntries(up)); changed++; }
      continue;
    }
    const n = { id: nextId++, name: e.name, url: e.url, stream: e.stream || "", ...(e.page && { page: true }), ...(e.movie && { key: e.key, movie: e.movie, epName: e.epName, title: e.title }), group: group || e.group,
      referer: e.referer || head.referer || "", user_agent: e.user_agent || head.user_agent || "", fav: false, mode: "auto" };
    items.push(n); have.set(n.url, n);
    added++;
  }
  const dup = list.length - added - changed;
  toast(list.length ? [`Đã thêm ${added} mục`, changed && `cập nhật ${changed}`, dup && `bỏ qua ${dup} link trùng`].filter(Boolean).join(", ") : "Không tìm thấy link nào");
  if (added || changed) { refresh(); save(); }
}

// ---------- Ô chọn Referer và User-Agent, dùng chung cho các hộp thoại ----------
const browserUA = navigator.userAgent;
const chromeV = /Chrome\/(\d+)/.exec(browserUA)?.[1] ?? "140";
const UAS = {
  "Chrome Windows": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeV}.0.0.0 Safari/537.36`,
  "Chrome Android": `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeV}.0.0.0 Mobile Safari/537.36`,
  "Safari iPhone": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
};
function fixReferer(v) {
  v = v.trim();
  if (!v) return "";
  try { return new URL(/^https?:\/\//i.test(v) ? v : "https://" + v).href; } catch { return v; }
}
function headerBox(id) {
  const root = $(id);
  const line = (text, placeholder) => {
    const l = document.createElement("label"), c = document.createElement("input");
    c.type = "checkbox"; l.append(c, text);
    const f = document.createElement("div"), i = document.createElement("input");
    f.className = "field"; i.placeholder = placeholder; i.setAttribute("aria-label", text); i.spellcheck = false; f.append(i);
    const sync = () => { f.hidden = !c.checked; };
    c.onchange = () => { sync(); if (c.checked) { if (!i.value) i.value = box.guess(i); i.focus(); } };
    root.append(l, f);
    return { c, i, f, sync };
  };
  const box = { guess: (i) => (i === ua.i ? UAS["Chrome Windows"] : box.hint()), hint: () => "" };
  const ref = line("Gửi Referer riêng", "https://trang-goc.com/"), ua = line("Gửi User-Agent riêng", "Mozilla/5.0 ...");
  const pick = document.createElement("select");
  pick.setAttribute("aria-label", "Mẫu User-Agent");
  pick.append(new Option("Chọn mẫu", ""), ...Object.keys(UAS).map((k) => new Option(k, k)));
  pick.onchange = () => { if (pick.value) ua.i.value = UAS[pick.value]; pick.value = ""; };
  ua.f.append(pick);
  box.set = (h = {}) => {
    for (const [l, v] of [[ref, h.referer], [ua, h.user_agent]]) { l.i.value = v || ""; l.c.checked = !!v; l.sync(); }
  };
  box.get = () => ({ referer: ref.c.checked ? fixReferer(ref.i.value) : "", user_agent: ua.c.checked ? ua.i.value.trim() : "" });
  return box;
}
const heads = Object.fromEntries(["addHdr", "eHdr", "sHdr", "impHdr"].map((id) => [id, headerBox(id)]));
const originOf = (u) => { try { return new URL(u).origin + "/"; } catch { return ""; } };
heads.addHdr.hint = () => originOf(parsed[0]?.url);
heads.eHdr.hint = () => originOf($("eUrl").value.trim());
heads.sHdr.hint = () => originOf($("sList").value.trim());

