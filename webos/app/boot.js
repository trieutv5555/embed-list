// Viết bằng ES5 để chạy được cả trên tivi quá cũ: có lỗi thì hiện chữ thay vì màn hình đen.
window.boot = (function () {
  var box = document.getElementById("boot"), done = false, errors = [];
  var chrome = Number((/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1] || 0);
  function show(t) { box.style.display = "block"; box.textContent = t + "\n\nChromium " + (chrome || "?") + "\n" + navigator.userAgent; }
  window.onerror = function (m, f, l, c) {
    var e = m + " (" + String(f).split("/").pop() + ":" + l + ":" + c + ")";
    errors.push(e);
    if (!done && !old) show("App không khởi động được. Chụp màn hình này gửi lại giúp mình.\n\n" + errors.join("\n"));
  };
  var old = chrome > 0 && chrome < 66;
  if (old) show("Tivi này chạy webOS 4 trở xuống nên chưa dùng được bản này (cần webOS 5 trở lên).\nChụp màn hình này gửi lại giúp mình.");
  return { errors: errors, chrome: chrome, old: old, ready: function () { done = true; if (!old) box.style.display = "none"; } };
})();
