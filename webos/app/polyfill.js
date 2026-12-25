// Những hàm mà Chromium 53 (webOS 4) và 68 (webOS 5) chưa có và phần dùng chung với bản Windows cần tới.
(function () {
  var def = function (o, k, f) { if (!o[k]) Object.defineProperty(o, k, { value: f, configurable: true, writable: true }); };
  def(Array.prototype, "flat", function (d) { d = d === undefined ? 1 : d; return this.reduce(function (a, x) { return a.concat(Array.isArray(x) && d > 0 ? x.flat(d - 1) : [x]); }, []); });
  def(Array.prototype, "flatMap", function (f, t) { return this.map(f, t).flat(); });
  var at = function (i) { i = Math.trunc(i) || 0; return this[i < 0 ? i + this.length : i]; };
  def(Array.prototype, "at", at); def(String.prototype, "at", at);
  def(Object, "fromEntries", function (it) { var o = {}; Array.from(it).forEach(function (p) { o[p[0]] = p[1]; }); return o; });
  def(String.prototype, "replaceAll", function (a, b) { return a instanceof RegExp ? this.replace(a, b) : this.split(a).join(typeof b === "function" ? b(a) : b); });
  def(String.prototype, "matchAll", function (re) { var r = new RegExp(re.source, re.flags), s = String(this), out = [], m; while ((m = r.exec(s))) { out.push(m); if (m[0] === "") r.lastIndex++; } return out[Symbol.iterator](); });
  var own = function (o) { return Object.keys(o); };
  def(Object, "entries", function (o) { return own(o).map(function (k) { return [k, o[k]]; }); });
  def(Object, "values", function (o) { return own(o).map(function (k) { return o[k]; }); });
  var pad = function (s, n, c) { c = c === undefined ? " " : String(c); n -= s.length; var p = ""; while (c && p.length < n) p += c; return p.slice(0, Math.max(0, n)); };
  def(String.prototype, "padStart", function (n, c) { return pad(this, n, c) + this; });
  def(String.prototype, "padEnd", function (n, c) { return this + pad(this, n, c); });
  var nodes = function (a) { var f = document.createDocumentFragment(); Array.from(a).forEach(function (x) { f.appendChild(x instanceof Node ? x : document.createTextNode(String(x))); }); return f; };
  [Element.prototype, Document.prototype, DocumentFragment.prototype].forEach(function (p) {
    def(p, "append", function () { this.appendChild(nodes(arguments)); });
    def(p, "prepend", function () { this.insertBefore(nodes(arguments), this.firstChild); });
  });
  [Element.prototype, CharacterData.prototype].forEach(function (p) {
    def(p, "before", function () { if (this.parentNode) this.parentNode.insertBefore(nodes(arguments), this); });
    def(p, "after", function () { if (this.parentNode) this.parentNode.insertBefore(nodes(arguments), this.nextSibling); });
    def(p, "replaceWith", function () { if (this.parentNode) this.parentNode.replaceChild(nodes(arguments), this); });
  });
  def(Promise.prototype, "finally", function (f) { return this.then(function (v) { return Promise.resolve(f()).then(function () { return v; }); }, function (e) { return Promise.resolve(f()).then(function () { throw e; }); }); });
  def(Element.prototype, "replaceChildren", function () { this.textContent = ""; this.append.apply(this, arguments); });
})();
