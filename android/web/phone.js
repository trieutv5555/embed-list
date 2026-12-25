"use strict";
// Phần riêng của giao diện điện thoại Android, nạp sau app.js.
/** Nút Back: đóng hộp thoại, dừng phim, rồi quay lại danh sách. Trả về false khi không còn gì để đóng. */
window.__back = () => {
  const d = [...document.querySelectorAll("dialog[open]")].pop();
  if (d) { d.close("cancel"); return true; }
  if (play) { stop(); return true; }
  if (movie && $("back").offsetParent) { $("back").click(); return true; }
  return false;
};
