"use strict";
// Cầu nối với phần Java. Giả làm cầu nối của iOS để dùng lại nguyên ios/web-src/ios.js.
(() => {
  const wait = new Map();
  let n = 0;
  window.nativeCall = (cmd, args = {}) => new Promise((ok, no) => {
    wait.set(++n, [ok, no]);
    AndroidNative.post(n, JSON.stringify({ cmd, args }));
  });
  window.__reply = (id, good, v) => { const w = wait.get(id); wait.delete(id); if (w) w[good ? 0 : 1](v); };
  window.webkit = { messageHandlers: { native: { postMessage: (s) => { const { cmd, args } = JSON.parse(s); return nativeCall(cmd, args); } } } };
})();
