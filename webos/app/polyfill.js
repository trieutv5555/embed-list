// Những hàm mà Chromium 68 của webOS 5 chưa có và phần dùng chung với bản Windows cần tới.
(function () {
  var def = function (o, k, f) { if (!o[k]) Object.defineProperty(o, k, { value: f, configurable: true, writable: true }); };
  def(Array.prototype, "flat", function (d) { d = d === undefined ? 1 : d; return this.reduce(function (a, x) { return a.concat(Array.isArray(x) && d > 0 ? x.flat(d - 1) : [x]); }, []); });
  def(Array.prototype, "flatMap", function (f, t) { return this.map(f, t).flat(); });
  var at = function (i) { i = Math.trunc(i) || 0; return this[i < 0 ? i + this.length : i]; };
  def(Array.prototype, "at", at); def(String.prototype, "at", at);
  def(Object, "fromEntries", function (it) { var o = {}; Array.from(it).forEach(function (p) { o[p[0]] = p[1]; }); return o; });
  def(String.prototype, "replaceAll", function (a, b) { return a instanceof RegExp ? this.replace(a, b) : this.split(a).join(typeof b === "function" ? b(a) : b); });
  def(String.prototype, "matchAll", function (re) { var r = new RegExp(re.source, re.flags), s = String(this), out = [], m; while ((m = r.exec(s))) { out.push(m); if (m[0] === "") r.lastIndex++; } return out[Symbol.iterator](); });
  def(Element.prototype, "replaceChildren", function () { this.textContent = ""; this.append.apply(this, arguments); });
})();
