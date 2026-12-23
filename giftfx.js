// Group City gift viewer (v15.28, style A): soft gradient in the gift's colour with a faint pattern of the gift around it
// (like Telegram). Swipe left / right to look through gifts; the gift floats gently and tilts a little while you drag.
// GiftFX.open(list, index, { render: function (gift, box, close) {...} })  — list items need {emoji, gift|name, gid|id}
// GiftFX.color(id) gives a gift's colour (used for the My Gifts tiles too). New gifts get a purple glow unless added to COLORS.
(function () {
  var COLORS = { rose: "#ff3b5c", heart: "#ff4d8d", choco: "#c27a3a", teddy: "#f0a35e", diamond: "#39c6ff", crown: "#ffc83d" };
  function color(id) { return COLORS[String(id || "")] || "#a78bfa"; }
  var CSS = [
    ".gfxbg{position:fixed;inset:0;z-index:40;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center;animation:gfxfade .2s ease-out}",
    "@keyframes gfxfade{from{opacity:0}to{opacity:1}}",
    ".gfxsh{width:100%;max-width:560px;max-height:92vh;overflow:auto;background:var(--bg,#fff);border-radius:22px 22px 0 0;padding:0 0 calc(14px + env(safe-area-inset-bottom));animation:gfxup .25s ease-out}",
    "@keyframes gfxup{from{transform:translateY(40%)}to{transform:none}}",
    ".gfxstage{position:relative;height:230px;overflow:hidden;border-radius:22px 22px 0 0;touch-action:pan-y;user-select:none;-webkit-user-select:none;transition:background .35s}",
    ".gfxpat{position:absolute;inset:0;pointer-events:none}",
    ".gfxpat span{position:absolute;font-size:17px;line-height:1;opacity:.2;transform:translate(-50%,-50%)}",
    ".gfxitem{position:absolute;left:50%;top:50%;width:150px;height:150px;margin:-75px 0 0 -75px;display:flex;align-items:center;justify-content:center;perspective:600px}",
    ".gfxemo{font-size:100px;line-height:1;display:block;filter:drop-shadow(0 10px 14px rgba(0,0,0,.18));animation:gfxfloat 3.4s ease-in-out infinite}",
    "@keyframes gfxfloat{0%,100%{translate:0 0}50%{translate:0 -6px}}",
    ".gfxdots{display:flex;justify-content:center;gap:5px;padding:12px 0 0;min-height:18px}",
    ".gfxdots i{width:5px;height:5px;border-radius:3px;background:var(--hint,#999);opacity:.35;transition:all .25s}",
    ".gfxdots i.on{width:14px;opacity:.9;background:var(--text,#222)}",
    ".gfxname{font-size:19px;font-weight:700;text-align:center;padding:8px 16px 0}",
    // My Gifts tiles: a soft tint in the gift's colour
    ".mgcell{background:linear-gradient(180deg,var(--gcs,var(--card)),var(--card))}",
    ".mgcell .mgemo{display:inline-block;filter:drop-shadow(0 3px 4px rgba(0,0,0,.12))}"
  ].join("\n");
  function addCss() { if (document.getElementById("gfx-css")) return; var s = document.createElement("style"); s.id = "gfx-css"; s.textContent = CSS; document.head.appendChild(s); }
  function mk(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function rgba(hex, a) { var n = parseInt(hex.slice(1), 16); return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")"; }
  function tint(el, id) { el.style.setProperty("--gcs", rgba(color(id), .16)); }
  function mix(hex, t) { var n = parseInt(hex.slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255; return "rgb(" + Math.round(r + (255 - r) * t) + "," + Math.round(g + (255 - g) * t) + "," + Math.round(b + (255 - b) * t) + ")"; }
  function haptic(k) { try { var h = window.Telegram && Telegram.WebApp && Telegram.WebApp.HapticFeedback; if (h) h.impactOccurred(k || "light"); } catch (e) {} }
  function open(list, index, opts) {
    addCss(); opts = opts || {};
    if (!list || !list.length) return;
    var i = Math.max(0, Math.min(list.length - 1, index || 0));
    var bg = mk("div", "gfxbg"), sh = mk("div", "gfxsh");
    var stage = mk("div", "gfxstage"), pat = mk("div", "gfxpat"), item = mk("div", "gfxitem"), emo = mk("span", "gfxemo");
    item.appendChild(emo); stage.appendChild(pat); stage.appendChild(item);
    var dots = mk("div", "gfxdots"), name = mk("div", "gfxname"), body = mk("div");
    sh.appendChild(stage); sh.appendChild(dots); sh.appendChild(name); sh.appendChild(body);
    bg.appendChild(sh); document.body.appendChild(bg);
    function close() { bg.remove(); document.removeEventListener("keydown", key); }
    bg.onclick = function (e) { if (e.target === bg) close(); };
    function key(e) { if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); else if (e.key === "Escape") close(); }
    document.addEventListener("keydown", key);
    var RINGS = [[30, 8, 0], [44, 12, .3], [58, 16, .6]];   // faint pattern of the gift around it (like Telegram)
    function pattern(e) {
      pat.textContent = "";
      RINGS.forEach(function (r) {
        for (var k = 0; k < r[1]; k++) {
          var a = 2 * Math.PI * k / r[1] + r[2], x = 50 + r[0] * Math.cos(a), y = 50 + r[0] * 1.15 * Math.sin(a);
          if (y < -5 || y > 105) continue;
          var sp = mk("span", null, e); sp.style.left = x + "%"; sp.style.top = y + "%"; pat.appendChild(sp);
        }
      });
    }
    function show(dir) {
      var g = list[i], c = color(g.gid || g.id), e = g.emoji || "🎁";
      stage.style.background = "radial-gradient(ellipse at 50% 50%," + mix(c, .82) + " 0%," + mix(c, .62) + " 60%," + mix(c, .45) + " 100%)";
      emo.textContent = e; pattern(e);
      item.style.transition = "none"; item.style.transform = dir ? "translateX(" + (dir * 50) + "px)" : "none"; item.style.opacity = dir ? "0" : "1";
      requestAnimationFrame(function () { item.style.transition = "transform .3s ease-out,opacity .3s"; item.style.transform = "none"; item.style.opacity = "1"; });
      name.textContent = g.gift || g.name || "Gift";
      dots.textContent = "";
      if (list.length > 1 && list.length <= 12) for (var d = 0; d < list.length; d++) dots.appendChild(mk("i", d === i ? "on" : ""));
      body.textContent = "";
      if (opts.render) opts.render(g, body, close, function (removed) {   // refresh(removed): call after a gift leaves the list
        if (removed) { list.splice(i, 1); if (!list.length) { close(); return; } if (i >= list.length) i = list.length - 1; }
        show(0);
      });
    }
    function go(d) { var n = i + d; if (n < 0 || n >= list.length) { back(); return; } i = n; haptic("light"); show(d); }
    function back() { item.style.transition = "transform .35s ease-out"; item.style.transform = "none"; }

    // drag: the gift follows the finger with a light tilt; let go past 60 px = next / previous gift
    var sx = 0, dx = 0, drag = false;
    stage.addEventListener("pointerdown", function (e) { drag = true; sx = e.clientX; dx = 0; item.style.transition = "none"; try { stage.setPointerCapture(e.pointerId); } catch (x) {} });
    stage.addEventListener("pointermove", function (e) {
      if (!drag) return;
      dx = e.clientX - sx;
      item.style.transform = "translateX(" + dx * .5 + "px) rotateY(" + Math.max(-18, Math.min(18, dx / 6)) + "deg)";
    });
    function up() { if (!drag) return; drag = false; if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1); else back(); }
    stage.addEventListener("pointerup", up); stage.addEventListener("pointercancel", up);
    show(0);
    return { close: close };
  }
  window.GiftFX = { open: open, color: color, tint: tint, css: addCss };
})();
