// Group City v15 — Feed tab: posts with photos (up to 4) or one video (up to 3 minutes) and text,
// plus Like, Comment and Gift (City Coins). Server: api/posts.js. Uses the bridge window.GCX from app.js.
(function () {
  "use strict";
  var X = null, $ = null, el = null;
  var VIDEO_SEC = 180, VIDEO_MAX = 50 * 1024 * 1024, VIDEO_PICK_MAX = 600 * 1024 * 1024, ADMIN_VIDEO_MAX = 500 * 1024 * 1024, ADMIN_SHRINK_SEC = 900, IMG_SIDE = 1600, TEXT_MAX = 2000, COMMENT_MAX = 500, MORE_AT = 320;
  var S = { list: [], more: true, busy: false, at: 0, err: "", q: "", gifts: null, ready: false, missing: "" };
  var np = null;   // new post draft {text, media:[{t, file, url, w, h, d}], busy}
  var cm = null;   // open comments {post}
  var PAGE_TTL = 60 * 1000;
  // v15.16: show posts and comments at once — last feed is kept on the phone, comments are kept per post,
  // and grey "shadow" cards show while the first load runs (no more "No posts yet" / "Loading…" flash)
  var CACHE_N = 15, CM_CACHE = {}, CM_REQ = {};
  function feedKey() { var c = X && X.getChat && X.getChat(), id = c && c.user && c.user.id; return id ? "gcfeed1:" + id : ""; }
  function saveFeed() { var k = feedKey(); if (!k) return; try { localStorage.setItem(k, JSON.stringify({ at: Date.now(), list: S.list.slice(0, CACHE_N) })); } catch (e) {} }
  function readFeed() {
    var k = feedKey(); if (!k) return false;
    try { var d = JSON.parse(localStorage.getItem(k) || "null"); if (d && Array.isArray(d.list) && d.list.length) { S.list = d.list; S.cached = true; return true; } } catch (e) {}
    return false;
  }
  function skel(n) {
    var w = el("div", "plist pskel");
    for (var i = 0; i < n; i++) {
      var c = el("div", "pcard sk");
      c.innerHTML = '<div class="phead"><i class="sk-av"></i><div class="sk-lines"><i class="sk-l w40"></i><i class="sk-l w20"></i></div></div>' +
        '<div class="sk-txt"><i class="sk-l w90"></i><i class="sk-l w60"></i></div><i class="sk-media"></i><div class="sk-acts"><i class="sk-l w15"></i><i class="sk-l w15"></i><i class="sk-l w15"></i></div>';
      w.appendChild(c);
    }
    return w;
  }
  function cmSkel(n) {
    var w = el("div", "cmskel");
    for (var i = 0; i < n; i++) { var r = el("div", "cmrow sk"); r.innerHTML = '<i class="sk-av sm"></i><div class="sk-bub"><i class="sk-l w30"></i><i class="sk-l w' + (i % 2 ? "60" : "90") + '"></i></div>'; w.appendChild(r); }
    return w;
  }
  // start loading comments early (finger down on the Comment button) and share the request
  function fetchComments(id) {
    if (CM_REQ[id]) return CM_REQ[id];
    var pr = api("/api/posts?view=comments&id=" + id).then(function (d) {
      delete CM_REQ[id];
      if (d && d.ok) CM_CACHE[id] = d.comments || [];
      return d;
    }, function (e) { delete CM_REQ[id]; throw e; });
    CM_REQ[id] = pr; return pr;
  }

  function svg(path, cls) { return '<svg class="' + (cls || "") + '" viewBox="0 0 24 24" aria-hidden="true">' + path + "</svg>"; }
  var IC = {
    heart: '<path d="M12 20.3s-7.5-4.4-7.5-10.1A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.5 2.6c0 5.7-7.5 10.1-7.5 10.1z"/>',
    cmt: '<path d="M4 5.5h16a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-5 3.5v-3.5H4A1.5 1.5 0 0 1 2.5 16V7A1.5 1.5 0 0 1 4 5.5z"/>',
    gift: '<rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5v8h14v-8M12 8.5v12M12 8.5S10.5 4 8 4.5 6.5 8.5 12 8.5zM12 8.5S13.5 4 16 4.5s1.5 4-4 4z"/>',
    photo: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="8.5" cy="10" r="2"/><path d="m21 16-5-5-9 8.5"/>',
    video: '<rect x="2.5" y="6" width="13.5" height="12" rx="2.5"/><path d="m16 10.5 5.5-3.5v10L16 13.5z"/>',
    more: '<circle cx="12" cy="5" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="19" r="1.9"/>',
    back: '<path d="M20 12H5M11 5.5 4.5 12l6.5 6.5"/>',
    send: '<path d="M3.5 11.6 20 4.2l-5.6 16-3-6.7z"/><path d="m11.4 13.5 4-4"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'
  };
  var REVEAL = {};   // v15.35: 18+ posts opened with 👁 this session
  function t(s) { return String(s == null ? "" : s); }
  function api(path, body) { return X.chatApi(path, body ? { body: body } : undefined); }
  function err401(d) { if (d && d._status === 401) { X.chatExpired(); return true; } return false; }
  function toast(m, bad) {
    var o = document.getElementById("pf-toast"); if (o) o.remove();
    var d = el("div", "pf-toast" + (bad ? " bad" : ""), m); d.id = "pf-toast"; document.body.appendChild(d);
    setTimeout(function () { d.classList.add("out"); setTimeout(function () { d.remove(); }, 300); }, 2600);
  }
  function dur(s) { s = Math.round(Number(s) || 0); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); }
  function rnd() { var a = "abcdefghijklmnopqrstuvwxyz0123456789", o = ""; for (var i = 0; i < 16; i++) o += a[Math.floor(Math.random() * a.length)]; return o; }

  // ---------- screens (created once) ----------
  function buildScreens() {
    var npS = el("section", "screen pscr hide"); npS.id = "v-npost"; npS.setAttribute("aria-label", "New post");
    npS.innerHTML =
      '<div class="pshead"><button class="back" id="np-back" type="button" aria-label="Close">' + svg(IC.x) + '</button><div class="pstitle">New post</div>' +
      '<button class="pspost" id="np-go" type="button">Post</button></div>' +
      '<div class="psbody"><div class="npwho" id="np-who"></div>' +
      '<textarea id="np-text" maxlength="' + TEXT_MAX + '" rows="5" placeholder="What\'s on your mind?"></textarea>' +
      '<div class="npmedia" id="np-media"></div>' +
      '<div class="npbar"><span class="nphint" id="np-hint">Up to 4 photos or 1 video (max 3 min)</span></div>' +
      '<div class="npadd"><button type="button" id="np-photo">' + svg(IC.photo) + '<span>Photo</span></button><button type="button" id="np-video">' + svg(IC.video) + '<span>Video</span></button></div>' +
      '<div class="npopt"><button type="button" class="npchip" id="np-sens">🔞 18+</button><button type="button" class="npchip" id="np-paid">🔒 Paid</button>' +
      '<span class="npprice hide" id="np-pricebox"><input id="np-price" type="number" inputmode="numeric" min="1" max="10000" placeholder="Price"><span>🪙</span></span></div>' +
      '<div class="nphint hide" id="np-ohint"></div>' +
      '<div class="npprog hide" id="np-prog"><div class="npprog-b"><i id="np-prog-i"></i></div><span id="np-prog-t">Uploading…</span></div>' +
      '<div class="msg err hide" id="np-msg"></div></div>' +
      '<input id="np-fphoto" type="file" accept="image/jpeg,image/png,image/webp,image/*" multiple class="hide">' +
      '<input id="np-fvideo" type="file" accept="video/mp4,video/webm,video/quicktime,video/*" class="hide">';
    document.body.appendChild(npS);

    var cS = el("section", "screen pscr hide"); cS.id = "v-cmt"; cS.setAttribute("aria-label", "Comments");
    cS.innerHTML =
      '<div class="pshead"><button class="back" id="cm-back" type="button" aria-label="Back">' + svg(IC.back) + '</button><div class="pstitle" id="cm-title">Comments</div></div>' +
      '<div class="psbody cmlist" id="cm-list"></div>' +
      '<div class="cmbar"><textarea id="cm-text" rows="1" maxlength="' + COMMENT_MAX + '" placeholder="Write a comment…"></textarea>' +
      '<button class="cmsend" id="cm-send" type="button" aria-label="Send">' + svg(IC.send) + '</button></div>';
    document.body.appendChild(cS);

    // v15.30: someone's profile (tap a post's name / photo)
    var uS = el("section", "screen pscr hide"); uS.id = "v-upf"; uS.setAttribute("aria-label", "Profile");
    uS.innerHTML = '<div class="pshead"><button class="back" id="upf-back" type="button" aria-label="Back">' + svg(IC.back) + '</button><div class="pstitle" id="upf-title">Profile</div></div>' +
      '<div class="psbody" id="upf-body"></div>';
    document.body.appendChild(uS);

    var vS = el("section", "screen pview hide"); vS.id = "v-pimg"; vS.setAttribute("aria-label", "Photo");
    vS.innerHTML = '<button class="sbtn pvx" id="pi-close" type="button" aria-label="Close">' + svg(IC.x) + '</button><img id="pi-img" alt="">';
    document.body.appendChild(vS);

    $("np-back").onclick = function () { X.goBack(); };
    $("upf-back").onclick = function () { X.goBack(); };
    $("np-go").onclick = submitPost;
    $("np-photo").onclick = function () { if (!npBusy()) $("np-fphoto").click(); };
    $("np-video").onclick = function () { if (!npBusy()) $("np-fvideo").click(); };
    $("np-fphoto").onchange = function () { addPhotos(this.files); this.value = ""; };
    $("np-fvideo").onchange = function () { addVideo(this.files && this.files[0]); this.value = ""; };
    $("np-text").addEventListener("input", npCheck);
    $("np-sens").onclick = function () { if (!np || np.busy) return; np.sens = !np.sens; npOpts(); };
    $("np-paid").onclick = function () { if (!np || np.busy) return; np.paid = !np.paid; npOpts(); if (np.paid) setTimeout(function () { try { $("np-price").focus(); } catch (e) {} }, 50); };
    $("np-price").addEventListener("input", npCheck);
    $("cm-back").onclick = function () { X.goBack(); };
    $("cm-send").onclick = sendComment;
    $("cm-text").addEventListener("input", function () { var a = $("cm-text"); a.style.height = "auto"; a.style.height = Math.min(a.scrollHeight, 120) + "px"; });
    $("pi-close").onclick = function () { X.goBack(); };
    vS.onclick = function (e) { if (e.target === vS || e.target.id === "pi-img") X.goBack(); };
  }

  // ---------- feed ----------
  function feedBox() { return $("feed"); }
  function show(ok) {
    var f = feedBox(); if (!f) return;
    f.classList.toggle("hide", !ok);
    if (!ok) return;
    if (!S.list.length && !S.at) readFeed();
    if (!f.firstChild) render();
    if (S.cached || !S.list.length || Date.now() - S.at > PAGE_TTL) load(true);
  }
  function load(fresh) {
    if (S.busy || !X.chatReady()) return;
    if (!fresh && !S.more) return;
    S.busy = true; S.err = ""; renderMore();
    var last = !fresh && S.list.length ? S.list[S.list.length - 1].id : 0;
    api("/api/posts" + (last ? "?before=" + last : "")).then(function (d) {
      S.busy = false;
      if (err401(d)) return;
      if (!d.ok) { S.err = d.message || "Couldn't load posts."; render(); return; }
      var ps = Array.isArray(d.posts) ? d.posts : [];
      S.missing = d.needSql || "";
      if (fresh) S.list = ps; else ps.forEach(function (p) { if (!S.list.some(function (q) { return q.id === p.id; })) S.list.push(p); });
      S.more = !!d.more; S.at = Date.now(); S.cached = false;
      if (fresh) saveFeed();
      render(); tryPin();
    }).catch(function () { S.busy = false; S.err = "Couldn't connect. Check your connection."; render(); });
  }
  // v15.14: a shared post link (startapp=post_<id>) shows that post at the top of the feed
  function tryPin() {
    var id = S.pinId; if (!id || !X || !X.chatReady() || S.pinBusy) return;
    S.pinBusy = true;
    api("/api/posts?id=" + id).then(function (d) {
      S.pinBusy = false; S.pinId = 0;
      if (err401(d)) return;
      if (!d.ok || !d.post) { toast(d.message || "This post was deleted.", true); return; }
      S.list = [d.post].concat(S.list.filter(function (q) { return q.id !== d.post.id; }));
      render();
      var c = cardOf(d.post.id); if (c) { c.scrollIntoView({ block: "start" }); c.classList.add("hl"); setTimeout(function () { c.classList.remove("hl"); }, 2500); }
    }).catch(function () { S.pinBusy = false; });
  }
  // shareable link with a preview card (name, text, photo) that opens the post in the Mini App
  function postLink(p) {
    var app = (X.appLink && X.appLink("post_" + p.id)) || "";
    return location.origin + "/api/share?id=" + p.id + (app ? "&a=" + encodeURIComponent(app) : "");
  }
  function copyText(txt, okMsg) {
    var done = function () { toast(okMsg || "Copied."); };
    var fallback = function () {
      try { var ta = document.createElement("textarea"); ta.value = txt; ta.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); done(); }
      catch (e) { toast("Couldn't copy.", true); }
    };
    try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, fallback); else fallback(); } catch (e) { fallback(); }
  }
  function sharePost(p) {
    var link = postLink(p), txt = (p.text ? p.text.slice(0, 120) + (p.text.length > 120 ? "…" : "") : "📸 Post by " + p.name) + "\n\nGroup City";
    if (X.inTg) { X.open("https://t.me/share/url?url=" + encodeURIComponent(link) + "&text=" + encodeURIComponent(txt)); return; }
    if (navigator.share) { navigator.share({ title: "Group City", text: txt, url: link }).catch(function () {}); return; }
    copyText(link, "Link copied.");
  }
  function postMenu(p) {
    var bg = el("div", "sheetbg"), sh = el("div", "sheet cmsheet");
    function close() { bg.remove(); }
    function item(label, fn, danger) { var b = el("button", "cmsi" + (danger ? " danger" : ""), label); b.type = "button"; b.onclick = function () { close(); fn(); }; sh.appendChild(b); }
    item("🔗 Copy link", function () { copyText(postLink(p), "Link copied."); });
    item("📤 Share", function () { sharePost(p); });
    if (!p.mine) item("🚩 Report", function () { reportPost(p); });
    if ((p.mine || X.isAdmin()) && p.media && p.media.length) {
      if (p.sens) { if (X.isAdmin() || p.sens === 1) item("🔞 Remove 18+", function () { setSens(p, false); }); }
      else item("🔞 Mark 18+", function () { setSens(p, true); });
    }
    if (p.mine || X.isAdmin()) item("🗑️ Delete", function () { delPost(p); }, true);
    item("Cancel", function () {});
    bg.appendChild(sh); document.body.appendChild(bg);
    bg.onclick = function (e) { if (e.target === bg) close(); };
  }
  function match(p) {
    var q = S.q.trim().toLowerCase(); if (!q) return true;
    return (t(p.name) + "\n" + t(p.text)).toLowerCase().indexOf(q) >= 0;
  }
  // v15.13: a playing video keeps playing when the feed is redrawn (same element is moved, not rebuilt)
  var keepMedia = {}, vidPos = {};
  function render() {
    var f = feedBox(); if (!f) return;
    keepMedia = {};
    Array.prototype.forEach.call(f.querySelectorAll(".pcard[data-id]"), function (c) { var m = c.querySelector(".pmwrap"); if (m) keepMedia[c.getAttribute("data-id")] = m; });
    f.textContent = "";
    if (!S.q.trim()) f.appendChild(composer());
    if (S.missing) { var m = el("div", "msg err", "Admin: " + S.missing); m.style.margin = "10px 12px"; f.appendChild(m); }
    var list = el("div", "plist"); list.id = "feed-list";
    var shown = S.list.filter(match);
    shown.forEach(function (p) { list.appendChild(card(p)); });
    f.appendChild(list);
    if (!shown.length && !S.q.trim() && !S.err && (S.busy || !S.at)) f.appendChild(skel(3));
    else if (!shown.length && !S.busy) {
      var e = el("div", "empty");
      if (S.err) { e.appendChild(el("b", null, "Couldn't load posts")); e.appendChild(document.createTextNode(S.err)); var b = el("button", "big", "Try again"); b.type = "button"; b.onclick = function () { load(true); }; e.appendChild(b); }
      else if (S.q.trim()) e.textContent = "No posts found";
      else { e.appendChild(el("b", null, "No posts yet")); e.appendChild(document.createTextNode("Be the first to share a photo or video!")); }
      f.appendChild(e);
    }
    var mo = el("div", "pmore"); mo.id = "feed-more"; f.appendChild(mo);
    renderMore();
  }
  function renderMore() {
    var mo = $("feed-more"); if (!mo) return;
    mo.textContent = "";
    if (S.busy) { mo.appendChild(el("span", "spin")); return; }
    if (S.more && S.list.length && !S.q.trim()) { var b = el("button", "pill", "Load more"); b.type = "button"; b.onclick = function () { load(false); }; mo.appendChild(b); }
  }
  // load the next page when the bottom comes into view
  window.addEventListener("scroll", function () {
    if (!X || X.current() !== "msg" || X.top() || S.busy || !S.more || S.q.trim()) return;
    if (window.innerHeight + window.scrollY > document.body.scrollHeight - 600) load(false);
  }, { passive: true });

  function meAvatar(cls) {
    var c = X.getChat(), u = (c && c.user) || {}, m = X.getMyProf();
    var name = m && m.first_name ? (m.first_name + " " + (m.last_name || "")).trim() : ((u.first_name || "") + " " + (u.last_name || "")).trim() || "Me";
    return X.uAvatar({ u: X.myU(), pv: m && m.v, photo: u.photo_url || (m && m.tg_photo) || "", name: name }, cls);
  }
  function composer() {
    var c = el("div", "pcomp");
    c.appendChild(meAvatar("av pfav"));
    var b = el("button", "pcin", "What's on your mind?"); b.type = "button"; b.onclick = function () { openNew(); };
    c.appendChild(b);
    var ph = el("button", "pcic"); ph.type = "button"; ph.setAttribute("aria-label", "Photo"); ph.innerHTML = svg(IC.photo); ph.onclick = function () { openNew("photo"); };
    var vi = el("button", "pcic"); vi.type = "button"; vi.setAttribute("aria-label", "Video"); vi.innerHTML = svg(IC.video); vi.onclick = function () { openNew("video"); };
    c.appendChild(ph); c.appendChild(vi);
    return c;
  }

  function card(p, own) {
    var c = el("article", "pcard"); c.setAttribute("data-id", p.id);
    var h = el("div", "phead");
    h.appendChild(X.uAvatar({ u: p.u, pv: p.pv, photo: p.photo, name: p.name }, "av pfav"));
    var w = el("div", "pwho"); w.appendChild(el("div", "pnm", p.name)); w.appendChild(el("div", "ptime", X.listTime(p.at)));
    h.appendChild(w);
    if (p.u && !(UP.u === p.u && X.top() === "v-upf")) {   // v15.30: tap the photo / name → their profile
      h.firstChild.classList.add("ptap"); w.classList.add("ptap");
      h.firstChild.onclick = w.onclick = function () { openUser(p); };
      var pf = function () { if (X.chatReady()) prefetchUser(p.u); };
      h.firstChild.addEventListener("pointerdown", pf, { passive: true }); w.addEventListener("pointerdown", pf, { passive: true });
    }
    var m = el("button", "pmenu"); m.type = "button"; m.setAttribute("aria-label", "More"); m.innerHTML = svg(IC.more);
    m.onclick = function () { postMenu(p); };   // Copy link · Share · Delete (own post / admin)
    h.appendChild(m);
    c.appendChild(h);
    if (p.text) {
      var tx = el("div", "ptext"), long = p.text.length > MORE_AT;
      tx.textContent = long ? p.text.slice(0, MORE_AT).replace(/\s+\S*$/, "") + "… " : p.text;
      if (long) { var sm = el("button", "psee", "See more"); sm.type = "button"; sm.onclick = function () { tx.textContent = p.text; }; tx.appendChild(sm); }
      c.appendChild(tx);
    }
    if (p.media && p.media.length) {
      var old = own ? null : keepMedia[String(p.id)], key = JSON.stringify(p.media) + "|" + (p.sens ? 1 : 0) + (p.locked ? "L" : "");
      if (old && old.getAttribute("data-k") === key) { c.appendChild(old); delete keepMedia[String(p.id)]; }
      else { var mb = p.locked ? lockBox(p) : mediaBox(p.media, p.id); mb.classList.add("pmwrap"); mb.setAttribute("data-k", key); if (!p.locked && p.sens && !REVEAL[p.id]) sensCover(mb, p); c.appendChild(mb); }
      var tg = c.querySelector(".pmwrap .ppaid"); if (tg) tg.remove();
      if (p.price && !p.locked && (p.mine || p.paid)) { var pt = el("span", "ppaid" + (p.media.some(function (m) { return m.t === "video"; }) ? " v" : ""), (p.mine ? "🔒 " : "🔓 ") + X.fmt(p.price) + " 🪙"); c.querySelector(".pmwrap").appendChild(pt); }
      var mw = c.querySelector(".pmwrap"), ob = mw && mw.querySelector(".pviews"); if (ob) ob.remove();
      if (mw) mw.appendChild(viewBadge(p, "pviews" + (p.media.some(function (m) { return m.t === "video"; }) ? " top" : "")));   // video: top-right, so it doesn't cover the player buttons
    } else { var vr = el("div", "pvrow"); vr.appendChild(viewBadge(p, "pviews inl")); c.appendChild(vr); }   // text-only post: bottom-right under the text
    watchView(c, p);
    var a = el("div", "pacts");
    var lk = actBtn(IC.heart, p.likes, "Like"); lk.classList.toggle("on", !!p.liked);
    lk.onclick = function () { like(p, lk); };
    var cb = actBtn(IC.cmt, p.comments, "Comment"); cb.onclick = function () { openComments(p); };
    cb.addEventListener("pointerdown", function () { if (X.chatReady()) fetchComments(p.id).catch(function () {}); }, { passive: true });
    var gb = actBtn(IC.gift, p.gifts, "Gift"); gb.classList.add("gift"); gb.onclick = function () { openGift(p); };
    a.appendChild(lk); a.appendChild(cb); a.appendChild(gb);
    // v15.29: City Coins total no longer shown next to Gift (owner asked)
    c.appendChild(a);
    return c;
  }
  // v15.18: 👁 view count (once per person, like Telegram). A post counts when half of it stays on screen for 1 s.
  // v15.35: paid post not unlocked yet — the server sent no links, only what kind of media it is
  function lockBox(p) {
    var v = p.media.filter(function (m) { return m.t === "video"; })[0], n = p.media.length;
    var b = el("div", "pmedia plock");
    var m0 = p.media[0] || {};
    if (m0.w && m0.h) b.style.aspectRatio = Math.max(1.1, Math.min(1.9, m0.w / m0.h)).toFixed(3);
    var inner = el("div", "plock-in");
    var ic = el("div", "plock-ic"); ic.innerHTML = svg(IC.lock); inner.appendChild(ic);
    inner.appendChild(el("div", "plock-t", v ? "Video" + (v.d ? " · " + dur(v.d) : "") : (n > 1 ? n + " photos" : "Photo")));
    var btn = el("button", "plock-b", "Unlock for " + X.fmt(p.price) + " 🪙"); btn.type = "button";
    btn.onclick = function (e) { e.stopPropagation(); askUnlock(p, btn); };
    inner.appendChild(btn);
    b.appendChild(inner);
    return b;
  }
  function askUnlock(p, btn) {
    if (!X.chatReady()) return;
    X.dialog({ icon: "🔓", title: "Unlock this post?", text: X.fmt(p.price) + " City Coins go to " + p.name + ". You can see it any time after.", ok: "Unlock" }, function (yes) {
      if (!yes) return;
      btn.disabled = true;
      api("/api/posts", { action: "unlock", id: p.id }).then(function (d) {
        btn.disabled = false;
        if (err401(d)) return;
        if (d.ok && d.post) {
          if (d.balance != null) X.setBal(d.balance);
          Object.keys(d.post).forEach(function (k) { p[k] = d.post[k]; });
          [S.list, MY.list].forEach(function (l) { l.forEach(function (q) { if (q !== p && q.id === p.id) Object.keys(d.post).forEach(function (k) { q[k] = d.post[k]; }); }); });
          REVEAL[p.id] = 1; refreshCard(p); saveFeed(); X.haptic(); toast("Unlocked 🔓");
          return;
        }
        if (d.error === "balance") {
          if (d.balance != null) X.setBal(d.balance);
          var need = Math.max(1, p.price - (Number(d.balance) || 0));
          X.dialog({ icon: "🪙", title: "Not enough City Coins", text: "You need " + X.fmt(need) + " more City Coins to unlock this post.", ok: "Top up" }, function (y) { if (y) X.openStars({ need: need }); });
          return;
        }
        toast(d.message || "Couldn't unlock. Please try again.", true);
      }).catch(function () { btn.disabled = false; toast("Couldn't connect. Your City Coins were not used.", true); });
    });
  }
  // v15.35: 18+ cover — blurred until 👁 is tapped (remembered for this session)
  function sensCover(box, p) {
    box.classList.add("psens");
    Array.prototype.forEach.call(box.querySelectorAll("video"), function (v) { v.controls = false; v.preload = "none"; });
    var cv = el("button", "psens-c"); cv.type = "button";
    cv.innerHTML = '<span class="psens-i">' + svg(IC.eye) + '</span><b>18+</b><span>Tap to view</span>';
    cv.onclick = function (e) {
      e.stopPropagation(); REVEAL[p.id] = 1; box.classList.remove("psens"); cv.remove();
      Array.prototype.forEach.call(box.querySelectorAll("video"), function (v) { v.controls = true; v.preload = "metadata"; });
    };
    box.appendChild(cv);
  }
  function reportPost(p) {
    var bg = el("div", "sheetbg"), sh = el("div", "sheet cmsheet");
    function close() { bg.remove(); }
    sh.appendChild(el("div", "pgtitle", "Report this post"));
    ["Nudity / 18+", "Violence", "Spam / scam", "Other"].forEach(function (w) {
      var b = el("button", "cmsi", w); b.type = "button";
      b.onclick = function () {
        close();
        api("/api/posts", { action: "report", id: p.id, why: w }).then(function (d) {
          if (err401(d)) return;
          if (!d.ok) { toast(d.message || "Couldn't report.", true); return; }
          if (d.sens && !p.sens) { p.sens = d.sens; refreshCard(p); }
          toast("Thanks. We'll check it.");
        }).catch(function () { toast("Couldn't connect.", true); });
      };
      sh.appendChild(b);
    });
    var c = el("button", "cmsi", "Cancel"); c.type = "button"; c.onclick = close; sh.appendChild(c);
    bg.appendChild(sh); document.body.appendChild(bg);
    bg.onclick = function (e) { if (e.target === bg) close(); };
  }
  function setSens(p, on) {
    api("/api/posts", { action: "sens", id: p.id, on: on }).then(function (d) {
      if (err401(d)) return;
      if (!d.ok) { toast(d.message || "Couldn't change.", true); return; }
      p.sens = d.sens; if (on) delete REVEAL[p.id];
      [S.list, MY.list].forEach(function (l) { l.forEach(function (q) { if (q.id === p.id) q.sens = d.sens; }); });
      refreshCard(p); saveFeed(); toast(on ? "Marked 18+" : "18+ removed");
    }).catch(function () { toast("Couldn't connect.", true); });
  }
  function viewBadge(p, cls) { var b = el("span", cls); b.setAttribute("data-v", p.id); b.innerHTML = svg(IC.eye); b.appendChild(el("span", null, X.fmt(p.views || 0))); return b; }
  var VQ = [], vTimer = 0, vObs = null, SEEN = null, vWait = {};
  function seenKey() { var c = X && X.getChat && X.getChat(), id = c && c.user && c.user.id; return id ? "gcseen1:" + id : ""; }
  function seen() {
    if (SEEN) return SEEN;
    SEEN = {}; try { (JSON.parse(localStorage.getItem(seenKey()) || "[]") || []).forEach(function (i) { SEEN[i] = 1; }); } catch (e) {}
    return SEEN;
  }
  function saveSeen() { var k = seenKey(); if (!k) return; try { localStorage.setItem(k, JSON.stringify(Object.keys(SEEN).slice(-600))); } catch (e) {} }
  function watchView(c, p) {
    if (!("IntersectionObserver" in window) || !X.chatReady() || seen()[p.id]) return;
    if (!vObs) vObs = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var id = Number(e.target.getAttribute("data-id"));
        if (e.isIntersecting) { if (!vWait[id]) vWait[id] = setTimeout(function () { delete vWait[id]; vObs.unobserve(e.target); queueView(id); }, 1000); }
        else if (vWait[id]) { clearTimeout(vWait[id]); delete vWait[id]; }
      });
    }, { threshold: 0.5 });
    vObs.observe(c);
  }
  function queueView(id) {
    if (seen()[id] || VQ.indexOf(id) >= 0) return;
    VQ.push(id);
    if (!vTimer) vTimer = setTimeout(flushViews, 1500);
  }
  function retryViews(ids) { setTimeout(function () { ids.forEach(function (i) { var c = cardOf(i); if (c && vObs) vObs.observe(c); }); }, 30000); }
  function flushViews() {
    vTimer = 0; if (!VQ.length) return;
    var ids = VQ.splice(0, 30);
    api("/api/posts", { action: "views", ids: ids }).then(function (d) {
      if (!d || !d.ok) { if (X.isAdmin() && !S.vErr) { S.vErr = 1; toast("Views: " + ((d && d.message) || "server error"), true); } retryViews(ids); return; }   // admin sees why (once)   // try again later (e.g. worker not updated yet)
      var v = d.views || {};
      ids.forEach(function (i) { if (v[String(i)] != null) SEEN[i] = 1; }); saveSeen();
      Object.keys(v).forEach(function (k) {
        var n = Number(v[k]) || 0;
        S.list.forEach(function (q) { if (String(q.id) === k) q.views = n; });
        Array.prototype.forEach.call(document.querySelectorAll('.pviews[data-v="' + k + '"] span'), function (s) { s.textContent = X.fmt(n); });
      });
      saveFeed();
    }).catch(function () { retryViews(ids); });
    if (VQ.length) vTimer = setTimeout(flushViews, 1500);
  }
  function actBtn(icon, n, label) {
    var b = el("button", "pact"); b.type = "button"; b.setAttribute("aria-label", label);
    b.innerHTML = svg(icon); var s = el("span", null, n ? X.fmt(n) : label); b.appendChild(s);
    return b;
  }
  function setAct(b, n, label) { b.querySelector("span").textContent = n ? X.fmt(n) : label; }
  function mediaBox(media, pid) {
    var v = media.filter(function (m) { return m.t === "video"; })[0];
    if (v) {
      var box = el("div", "pmedia pvid");
      if (!(v.w && v.h)) box.style.aspectRatio = "1.25";
      var vid = document.createElement("video");
      vid.src = v.url; vid.controls = true; vid.preload = "metadata"; vid.playsInline = true; vid.setAttribute("playsinline", ""); vid.setAttribute("webkit-playsinline", "");
      vid.setAttribute("controlsList", "nodownload"); if (v.poster) vid.poster = v.poster;
      if (v.w && v.h) box.style.aspectRatio = Math.max(1.25, Math.min(1.9, v.w / v.h)).toFixed(3);   // tall videos: short 5:4 frame, video fits inside (fullscreen shows it big)
      vid.addEventListener("play", function () { pauseAll(vid); });
      // remember where it was; after a network drop, reload and continue from there instead of 0:00
      var was = false, tries = 0;
      vid.addEventListener("timeupdate", function () { if (vid.currentTime > 0.5) vidPos[pid] = vid.currentTime; was = !vid.paused; });
      vid.addEventListener("loadedmetadata", function () { var t0 = vidPos[pid]; if (t0 && t0 < (vid.duration || 0) - 1 && vid.currentTime < 0.5) { try { vid.currentTime = t0; } catch (e) {} } });
      vid.addEventListener("ended", function () { delete vidPos[pid]; });
      vid.addEventListener("error", function () {
        if (tries++ >= 3 || !vidPos[pid]) return;
        var go = was;
        setTimeout(function () { try { vid.load(); if (go) vid.play().catch(function () {}); } catch (e) {} }, 1500 * tries);
      });
      box.appendChild(vid);
      if (v.d) box.appendChild(el("span", "pdur", dur(v.d)));
      // v15.7: centred on a full-width backdrop (blurred poster) so tall videos don't sit on the left
      var wrap = el("div", "pvbg");
      if (v.poster) { var bg = el("div", "pvbgi"); bg.style.backgroundImage = "url(\"" + String(v.poster).replace(/["\\]/g, "") + "\")"; wrap.appendChild(bg); }
      wrap.appendChild(box);
      return wrap;
    }
    var imgs = media.filter(function (m) { return m.t === "image"; }).slice(0, 4);
    var g = el("div", "pmedia pgrid n" + imgs.length);
    if (imgs.length === 1 && imgs[0].w && imgs[0].h) g.style.aspectRatio = Math.max(0.8, Math.min(1.9, imgs[0].w / imgs[0].h)).toFixed(3);
    if (imgs.length === 1) {
      var w1 = el("div", "pvbg"), b1 = el("div", "pvbgi"); b1.style.backgroundImage = "url(\"" + String(imgs[0].url).replace(/["\\]/g, "") + "\")"; w1.appendChild(b1);
      var i1 = document.createElement("img"); i1.alt = ""; i1.loading = "lazy"; i1.decoding = "async"; i1.src = imgs[0].url;
      i1.onclick = function () { $("pi-img").src = imgs[0].url; openS("v-pimg"); };
      g.textContent = ""; g.appendChild(i1); w1.appendChild(g); return w1;
    }
    imgs.forEach(function (m) {
      var i = document.createElement("img"); i.alt = ""; i.loading = "lazy"; i.decoding = "async"; i.src = m.url;
      i.onclick = function () { $("pi-img").src = m.url; openS("v-pimg"); };
      g.appendChild(i);
    });
    return g;
  }
  // v15.33: a screen opened from another screen (e.g. Comments from a profile) must sit on top of it
  function openS(id) { var e = $(id); if (e && e.parentNode === document.body && document.body.lastElementChild !== e) document.body.appendChild(e); X.openScreen(id); }
  function pauseAll(except) { Array.prototype.forEach.call(document.querySelectorAll(".pcard video"), function (v) { if (v !== except) { try { v.pause(); } catch (e) {} } }); }
  function findPost(id) { for (var i = 0; i < S.list.length; i++) if (S.list[i].id === id) return S.list[i]; return null; }
  function cardOf(id) { return document.querySelector('#feed .pcard[data-id="' + id + '"]'); }
  function refreshCard(p) {   // v15.33: every copy of the post (feed, a profile, My Posts)
    Array.prototype.forEach.call(document.querySelectorAll('.pcard[data-id="' + p.id + '"]'), function (o) {
      if (o.classList.contains("sk")) return;
      var m = o.querySelector(".pmwrap"); keepMedia = {}; if (m) keepMedia[String(p.id)] = m;
      o.parentNode.replaceChild(card(p), o); keepMedia = {};
    });
  }

  function like(p, b) {
    var on = !p.liked;
    p.liked = on; p.likes = Math.max(0, (p.likes || 0) + (on ? 1 : -1));
    b.classList.toggle("on", on); b.classList.add("pop"); setTimeout(function () { b.classList.remove("pop"); }, 300); setAct(b, p.likes, "Like");
    if (on) X.haptic();
    api("/api/posts", { action: "like", id: p.id, on: on }).then(function (d) {
      if (err401(d)) return;
      if (d.ok) { p.likes = d.likes; p.liked = d.liked; setAct(b, p.likes, "Like"); b.classList.toggle("on", p.liked); return; }
      p.liked = !on; p.likes = Math.max(0, p.likes + (on ? -1 : 1)); b.classList.toggle("on", p.liked); setAct(b, p.likes, "Like");
      toast(d.message || "Couldn't like this post.", true);
      if (d._status === 404) dropPost(p.id);
    }).catch(function () { p.liked = !on; p.likes = Math.max(0, p.likes + (on ? -1 : 1)); b.classList.toggle("on", p.liked); setAct(b, p.likes, "Like"); });
  }
  function dropPost(id) {
    S.list = S.list.filter(function (q) { return q.id !== id; }); MY.list = MY.list.filter(function (q) { return q.id !== id; });
    Array.prototype.forEach.call(document.querySelectorAll('.pcard[data-id="' + id + '"]'), function (o) { o.remove(); });
    if (MY.box && !MY.list.length && MY.at) renderMine();
  }
  // v15.25: Profile → My Gifts — every kept gift is its own tile (like Telegram). Tap a gift to see who sent it,
  // then keep it or convert it to City Coins. Converted gifts leave the collection.
  var MG = { box: null, count: 0, value: 0, list: [], more: false, busy: false, at: 0, err: "" };
  function loadGifts(fresh) {
    if (MG.busy || !X.chatReady()) return;
    MG.busy = true; MG.err = ""; renderGifts();
    var last = !fresh && MG.list.length ? MG.list[MG.list.length - 1].id : 0;
    api("/api/posts?view=mygifts" + (last ? "&before=" + last : "")).then(function (d) {
      MG.busy = false;
      if (err401(d)) return;
      if (!d.ok) { MG.err = d.message || "Couldn't load your gifts."; renderGifts(); return; }
      MG.count = Number(d.count) || 0; MG.value = Number(d.value) || 0; var g = d.gifts || [];
      MG.list = fresh ? g : MG.list.concat(g); MG.more = !!d.more; MG.at = Date.now(); renderGifts();
    }).catch(function () { MG.busy = false; MG.err = "Couldn't connect. Check your connection."; renderGifts(); });
  }
  function renderGifts() {
    var b = MG.box; if (!b) return;
    b.textContent = "";
    if (!MG.at) { if (MG.err) { var e0 = el("div", "empty", MG.err); b.appendChild(e0); } else b.appendChild(cmSkel(3)); return; }
    var head = el("div", "mgtot"); head.appendChild(el("b", null, X.fmt(MG.count) + (MG.count === 1 ? " gift" : " gifts")));
    if (MG.value > 0) head.appendChild(el("span", null, "Can convert: " + X.fmt(MG.value) + " 🪙"));
    b.appendChild(head);
    if (!MG.list.length) { var e = el("div", "empty"); e.appendChild(el("b", null, "No gifts yet")); e.appendChild(document.createTextNode("Gifts people send to your posts are kept here. Keep them, or convert them to City Coins.")); b.appendChild(e); return; }
    var grid = el("div", "mggrid");
    MG.list.forEach(function (g) {
      var c = el("button", "mgcell"); c.type = "button";
      c.appendChild(el("div", "mgemo", g.emoji)); c.appendChild(el("div", "mgnm", g.gift));
      c.appendChild(el("div", "mgn", g.conv === 0 ? X.fmt(g.value) + " 🪙" : "Kept"));
      if (window.GiftFX) GiftFX.tint(c, g.gid);
      c.onclick = function () { openMyGift(g); };
      grid.appendChild(c);
    });
    b.appendChild(grid);
    if (MG.busy) { var sp = el("div", "pmore"); sp.appendChild(el("span", "spin")); b.appendChild(sp); }
    else if (MG.more) { var mo = el("div", "pmore"), m = el("button", "pill", "Load more"); m.type = "button"; m.onclick = function () { loadGifts(false); }; mo.appendChild(m); b.appendChild(mo); }
  }
  function openMyGift(g) {   // v15.27: swipe through my gifts with effects (giftfx.js); falls back to a plain sheet
    var idx = MG.list.indexOf(g);
    if (window.GiftFX) { GiftFX.open(MG.list.slice(), idx < 0 ? 0 : idx, { render: myGiftInfo }); return; }
    var bg = el("div", "sheetbg pgsheet"), sh = el("div", "sheet mgsheet");
    function close() { bg.remove(); }
    sh.appendChild(el("div", "mgbig", g.emoji)); sh.appendChild(el("div", "pgtitle", g.gift));
    myGiftInfo(g, sh, close, function () { close(); });
    bg.appendChild(sh); document.body.appendChild(bg);
    bg.onclick = function (e) { if (e.target === bg) close(); };
  }
  function myGiftInfo(g, sh, close, refresh) {   // v15.28: "From <name> · <time>", then Keep / Convert stacked
    var from = el("div", "mgfrom");
    from.appendChild(X.uAvatar({ u: g.u, pv: g.pv, photo: g.photo, name: g.name }, "av mgav"));
    from.appendChild(el("span", null, "From ")); from.appendChild(el("b", null, g.name)); from.appendChild(el("span", null, " · " + X.listTime(g.at)));
    sh.appendChild(from);
    var btns = el("div", "mgbtns");
    if (g.conv === 0) {
      var keep = el("button", "mgkeep", "Keep"); keep.type = "button"; keep.onclick = close;
      var cv = el("button", "mgconv", "Convert to " + X.fmt(g.value) + " City Coins"); cv.type = "button";
      cv.onclick = function () {
        X.dialog({ icon: g.emoji, title: "Convert " + g.gift + "?", text: "You get " + X.fmt(g.value) + " City Coins and the gift leaves your collection. This can't be undone.", ok: "Convert" }, function (yes) { if (yes) convertGift(g, cv, function () { refresh(true); }); });
      };
      btns.appendChild(keep); btns.appendChild(cv);
    } else {
      sh.appendChild(el("div", "pghint", "Its City Coins were already added when it was sent."));
      var ok = el("button", "mgkeep", "Close"); ok.type = "button"; ok.onclick = close; btns.appendChild(ok);
    }
    sh.appendChild(btns);
  }
  function convertGift(g, btn, close) {
    btn.disabled = true;
    api("/api/posts", { action: "gconvert", gid: g.id }).then(function (d) {
      btn.disabled = false;
      if (err401(d)) return;
      if (!d.ok) { toast(d.message || "Couldn't convert. Please try again.", true); return; }
      if (d.balance != null) X.setBal(d.balance);
      MG.list = MG.list.filter(function (x) { return x.id !== g.id; });
      MG.count = Math.max(0, MG.count - 1); MG.value = Math.max(0, MG.value - (g.value || 0));
      close(); renderGifts(); X.haptic();
      toast(d.already ? "Already converted." : "+" + X.fmt(d.coins || g.value) + " City Coins added!");
    }).catch(function () { btn.disabled = false; toast("Couldn't connect.", true); });
  }
  // v15.22: Profile → My posts (only my own posts, newest first)
  // v15.30: another person's profile — photo, name, bio and their posts
  var UP = { u: "", list: [], more: false, busy: false, at: 0, err: "", who: null, bio: "", tab: "posts", x: null };
  // v15.32: profiles open instantly — data comes from the phone cache / the feed first, fresh data replaces it;
  // the requests start already when the finger touches the name (pointerdown), and grey shadows show until they land.
  var UPF = {}, UPF_KEEP = 12, UPF_TTL = 60 * 1000;
  function upfLoad(u) { try { return JSON.parse(localStorage.getItem("gcupf1:" + u) || "null"); } catch (e) { return null; } }
  function upfSave(u, o) {
    try {
      localStorage.setItem("gcupf1:" + u, JSON.stringify({ t: Date.now(), name: o.name || "", bio: o.bio, pl: !!o.pl, x: o.x || null, posts: (o.posts || []).slice(0, 5) }));
      var ks = Object.keys(localStorage).filter(function (k) { return k.indexOf("gcupf1:") === 0; });
      if (ks.length > UPF_KEEP) ks.map(function (k) { var t = 0; try { t = JSON.parse(localStorage.getItem(k)).t || 0; } catch (e) {} return { k: k, t: t }; })
        .sort(function (a, b) { return a.t - b.t; }).slice(0, ks.length - UPF_KEEP).forEach(function (x) { localStorage.removeItem(x.k); });
    } catch (e) {}
  }
  function prefetchUser(u) {   // starts profile + extras + posts once a minute per user; returns the cache entry
    if (!u) return null;
    var c = UPF[u];
    if (c && Date.now() - c.at < UPF_TTL) return c;
    c = UPF[u] = { at: Date.now() };
    c.prof = api("/api/profile?u=" + encodeURIComponent(u)).then(function (d) { return d && d.ok ? (d.profile || {}) : null; }).catch(function () { return null; });
    c.x = api("/api/posts?view=user&u=" + encodeURIComponent(u)).then(function (d) { return d && d.ok ? d : null; }).catch(function () { return null; });
    c.posts = api("/api/posts?u=" + encodeURIComponent(u)).catch(function () { return { ok: false, message: "Couldn't connect. Check your connection." }; });
    return c;
  }
  function openUser(p) {
    var u = p.u, old = upfLoad(u) || {};
    UP = { u: u, list: [], more: false, busy: true, at: 0, err: "", who: { u: u, pv: p.pv, photo: p.photo, name: p.name, mine: !!p.mine }, bio: old.bio || "", pl: !!old.pl, tab: "posts", x: old.x || null };
    // posts we already have: the phone cache, else this person's posts in the feed
    var seen = {};
    (old.posts || []).concat(S.list.filter(function (q) { return q.u === u; })).forEach(function (q) { if (q && !seen[q.id]) { seen[q.id] = 1; UP.list.push(q); } });
    UP.list.sort(function (a, b) { return b.id - a.id; });
    if (UP.list.length) UP.at = 1;
    $("upf-title").textContent = p.name || "Profile";
    pauseAll(); openS("v-upf"); $("upf-body").scrollTop = 0;
    renderUser();
    var c = prefetchUser(u);
    function save() { if (UP.u === u) upfSave(u, { name: UP.who.name, bio: UP.bio, pl: UP.pl, x: UP.x, posts: UP.list }); }
    c.prof.then(function (pr) {
      if (UP.u !== u || !pr) return;
      if (pr.name) { UP.who.name = pr.name; $("upf-title").textContent = pr.name; }
      if (pr.photo) UP.who.photo = pr.photo;
      UP.bio = pr.bio || ""; UP.pl = true; renderUser(); save();
    });
    c.x.then(function (d) { if (UP.u !== u || !d) return; UP.x = d; renderUser(); save(); });
    c.posts.then(function (d) {
      if (UP.u !== u) return;
      UP.busy = false;
      if (err401(d)) return;
      if (!d.ok) { UP.err = d.message || "Couldn't load posts."; renderUser(); return; }
      UP.list = Array.isArray(d.posts) ? d.posts : []; UP.more = !!d.more; UP.at = Date.now(); renderUser(); save();
    });
  }
  function loadUser(fresh) {
    if (UP.busy || !UP.u) return;
    var u = UP.u; UP.busy = true; UP.err = "";
    var last = !fresh && UP.list.length ? UP.list[UP.list.length - 1].id : 0;
    api("/api/posts?u=" + encodeURIComponent(u) + (last ? "&before=" + last : "")).then(function (d) {
      if (UP.u !== u) return;
      UP.busy = false;
      if (err401(d)) return;
      if (!d.ok) { UP.err = d.message || "Couldn't load posts."; renderUser(); return; }
      var ps = Array.isArray(d.posts) ? d.posts : [];
      UP.list = fresh ? ps : UP.list.concat(ps); UP.more = !!d.more; UP.at = Date.now(); renderUser();
    }).catch(function () { if (UP.u !== u) return; UP.busy = false; UP.err = "Couldn't connect. Check your connection."; renderUser(); });
  }
  function renderUser() {
    var b = $("upf-body"); if (!b || !UP.who) return;
    var keep = b.scrollTop;
    b.textContent = "";
    var top = el("div", "upftop");
    top.appendChild(X.uAvatar(UP.who, "av upfav"));
    top.appendChild(el("div", "upfnm", UP.who.name || "User"));
    b.appendChild(top);
    var x = UP.x || {};
    if (!UP.pl && !UP.x) {   // shadow of the Bio / Username card while it loads
      var sk = el("div", "upfinfo upfsk"); sk.innerHTML = '<div class="upfrow"><i class="sk-l w60"></i><i class="sk-l w20"></i></div>'; b.appendChild(sk);
    } else if (UP.bio || x.username) {   // like the own Profile: Bio / Username rows
      var inf = el("div", "upfinfo");
      if (UP.bio) { var r1 = el("div", "upfrow"); r1.appendChild(el("b", null, UP.bio)); r1.appendChild(el("span", null, "Bio")); inf.appendChild(r1); }
      if (x.username) {
        var r2 = el("button", "upfrow"); r2.type = "button"; r2.appendChild(el("b", null, "@" + x.username)); r2.appendChild(el("span", null, "Username"));
        r2.onclick = function () { X.open("https://t.me/" + x.username); }; inf.appendChild(r2);
      }
      b.appendChild(inf);
    }
    var tabs = el("div", "pftabs upftabs");
    [["groups", "Groups"], ["posts", "Posts"], ["gifts", "Gifts"]].forEach(function (t) {
      var bt = el("button", UP.tab === t[0] ? "on" : "", t[1]); bt.type = "button";
      bt.onclick = function () { UP.tab = t[0]; renderUser(); };
      tabs.appendChild(bt);
    });
    b.appendChild(tabs);
    if (UP.tab === "groups") userGroups(b, x);
    else if (UP.tab === "gifts") userGifts(b, x);
    else userPosts(b);
    b.scrollTop = keep;
  }
  function userPosts(b) {
    var l = el("div", "plist upflist");
    UP.list.forEach(function (p) { l.appendChild(card(p, true)); });
    b.appendChild(l);
    if (!UP.list.length) {
      if (!UP.at && !UP.err) b.appendChild(skel(2));
      else { var e = el("div", "empty"); e.appendChild(el("b", null, UP.err || "No posts yet")); b.appendChild(e); }
    } else if (UP.busy) { var sp = el("div", "pmore"); sp.appendChild(el("span", "spin")); b.appendChild(sp); }
    else if (UP.more) { var mo = el("div", "pmore"), m = el("button", "pill", "Load more"); m.type = "button"; m.onclick = function () { loadUser(false); }; mo.appendChild(m); b.appendChild(mo); }
  }
  function userGroups(b, x) {
    if (!UP.x) { b.appendChild(cmSkel(2)); return; }
    var gs = x.groups || [];
    if (!gs.length || !X.groupCard) { var e = el("div", "empty"); e.appendChild(el("b", null, "No promoted groups")); b.appendChild(e); return; }
    var box = el("div", "upfgroups");
    gs.forEach(function (g) { box.appendChild(X.groupCard(g)); });
    b.appendChild(box);
  }
  function userGifts(b, x) {
    if (!UP.x) { b.appendChild(cmSkel(2)); return; }
    var gs = x.gifts || [];
    var w = el("div", "upfgifts");
    var head = el("div", "mgtot"); head.appendChild(el("b", null, X.fmt(x.gcount || gs.length) + ((x.gcount || gs.length) === 1 ? " gift" : " gifts"))); w.appendChild(head);
    if (!gs.length) { var e = el("div", "empty"); e.appendChild(el("b", null, "No gifts yet")); w.appendChild(e); b.appendChild(w); return; }
    var grid = el("div", "mggrid");
    gs.forEach(function (g, i) {
      var c = el("button", "mgcell"); c.type = "button";
      c.appendChild(el("div", "mgemo", g.emoji)); c.appendChild(el("div", "mgnm", g.gift));
      if (window.GiftFX) GiftFX.tint(c, g.gid);
      c.onclick = function () {
        if (!window.GiftFX) return;
        GiftFX.open(gs.slice(), i, { render: function (gg, box, close) {   // view only: who sent it
          var from = el("div", "mgfrom");
          from.appendChild(X.uAvatar({ u: gg.u, pv: gg.pv, photo: gg.photo, name: gg.name }, "av mgav"));
          from.appendChild(el("span", null, "From ")); from.appendChild(el("b", null, gg.name)); from.appendChild(el("span", null, " · " + X.listTime(gg.at)));
          box.appendChild(from);
          var bt = el("div", "mgbtns"), ok = el("button", "mgkeep", "Close"); ok.type = "button"; ok.onclick = close; bt.appendChild(ok); box.appendChild(bt);
        } });
      };
      grid.appendChild(c);
    });
    w.appendChild(grid); b.appendChild(w);
  }

  var MY = { box: null, list: [], more: true, busy: false, at: 0, err: "" };
  function loadMine(fresh) {
    if (MY.busy || !X.chatReady()) return;
    if (!fresh && !MY.more) return;
    MY.busy = true; MY.err = ""; renderMine();
    var last = !fresh && MY.list.length ? MY.list[MY.list.length - 1].id : 0;
    api("/api/posts?mine=1" + (last ? "&before=" + last : "")).then(function (d) {
      MY.busy = false;
      if (err401(d)) return;
      if (!d.ok) { MY.err = d.message || "Couldn't load your posts."; renderMine(); return; }
      var ps = Array.isArray(d.posts) ? d.posts : [];
      if (fresh) MY.list = ps; else ps.forEach(function (p) { if (!MY.list.some(function (q) { return q.id === p.id; })) MY.list.push(p); });
      MY.more = !!d.more; MY.at = Date.now(); renderMine();
    }).catch(function () { MY.busy = false; MY.err = "Couldn't connect. Check your connection."; renderMine(); });
  }
  function renderMine() {
    var b = MY.box; if (!b) return;
    b.textContent = "";
    var l = el("div", "plist mylist");
    MY.list.forEach(function (p) { l.appendChild(card(p, true)); });
    b.appendChild(l);
    if (!MY.list.length) {
      if (MY.busy || !MY.at) b.appendChild(skel(2));
      else {
        var e = el("div", "empty");
        if (MY.err) { e.appendChild(el("b", null, "Couldn't load your posts")); e.appendChild(document.createTextNode(MY.err)); }
        else { e.appendChild(el("b", null, "No posts yet")); e.appendChild(document.createTextNode("Share your first photo or video!")); }
        var nb = el("button", "big", MY.err ? "Try again" : "＋ New post"); nb.type = "button"; nb.onclick = function () { if (MY.err) loadMine(true); else openNew(); };
        e.appendChild(nb); b.appendChild(e);
      }
      return;
    }
    if (MY.busy) { var sp = el("div", "pmore"); sp.appendChild(el("span", "spin")); b.appendChild(sp); }
    else if (MY.more) { var mo = el("div", "pmore"), m = el("button", "pill", "Load more"); m.type = "button"; m.onclick = function () { loadMine(false); }; mo.appendChild(m); b.appendChild(mo); }
  }
  function delPost(p) {
    X.dialog({ title: "Delete post?", text: p.mine ? "This post, its comments and likes will be deleted." : "Admin: delete this post by " + p.name + "?", ok: "Delete", danger: true }, function (yes) {
      if (!yes) return;
      api("/api/posts", { action: "delete", id: p.id }).then(function (d) {
        if (err401(d)) return;
        if (d.ok || d._status === 404) { dropPost(p.id); toast("Post deleted"); }
        else toast(d.message || "Couldn't delete.", true);
      }).catch(function () { toast("Couldn't connect.", true); });
    });
  }

  // ---------- new post ----------
  function npBusy() { return !!(np && np.busy); }
  function openNew(pick) {
    if (!X.chatReady()) return;
    np = { media: [], busy: false, sens: false, paid: false };
    $("np-price").value = ""; npOpts();
    if ($("np-hint")) $("np-hint").textContent = X.isAdmin() ? "Up to 4 photos or 1 video (admin: no time limit)" : "Up to 4 photos or 1 video (max 3 min — you can cut a longer one)";
    $("np-text").value = ""; $("np-msg").classList.add("hide"); $("np-prog").classList.add("hide");
    var w = $("np-who"); w.textContent = ""; w.appendChild(meAvatar("av pfav"));
    var m = X.getMyProf(), c = X.getChat(), u = (c && c.user) || {};
    w.appendChild(el("b", null, m && m.first_name ? (m.first_name + " " + (m.last_name || "")).trim() : ((u.first_name || "") + " " + (u.last_name || "")).trim() || "Me"));
    renderNpMedia(); openS("v-npost");
    if (pick === "photo") $("np-fphoto").click();
    else if (pick === "video") $("np-fvideo").click();
    else setTimeout(function () { try { $("np-text").focus(); } catch (e) {} }, 80);
  }
  function npOpts() {   // v15.35: 18+ cover / paid post switches
    if (!np) return;
    $("np-sens").classList.toggle("on", !!np.sens); $("np-paid").classList.toggle("on", !!np.paid);
    $("np-pricebox").classList.toggle("hide", !np.paid);
    var h = np.paid ? "Photos / video stay hidden until someone pays. You get the City Coins." : np.sens ? "Photos / video are blurred. People tap 👁 to see them." : "";
    $("np-ohint").textContent = h; $("np-ohint").classList.toggle("hide", !h);
    npCheck();
  }
  function npErr(m) { var b = $("np-msg"); b.textContent = m || ""; b.classList.toggle("hide", !m); }
  function npCheck() {
    if (!np) return;
    var ok = !np.busy && ($("np-text").value.trim() || np.media.length);
    $("np-go").disabled = !ok; $("np-go").classList.toggle("off", !ok);
    var hasV = np.media.some(function (m) { return m.t === "video"; });
    $("np-photo").disabled = np.busy || hasV || np.media.length >= 4;
    $("np-video").disabled = np.busy || np.media.length > 0;
  }
  function renderNpMedia() {
    var box = $("np-media"); box.textContent = "";
    (np ? np.media : []).forEach(function (m, i) {
      var it = el("div", "npit" + (m.t === "video" ? " vid" : ""));
      if (m.t === "video") {
        var v = document.createElement("video"); v.src = m.url; v.muted = true; v.playsInline = true; v.preload = "metadata"; v.controls = true; it.appendChild(v);
        var pd = el("span", "pdur", dur(m.e - m.s)); it.appendChild(pd);
        if (canShrink()) trimmer(m, v, pd);
      } else { var im = document.createElement("img"); im.src = m.url; im.alt = ""; it.appendChild(im); }
      var x = el("button", "npx"); x.type = "button"; x.setAttribute("aria-label", "Remove"); x.innerHTML = svg(IC.x);
      x.onclick = function () { if (np.busy) return; try { URL.revokeObjectURL(m.url); } catch (e) {} np.media.splice(i, 1); renderNpMedia(); };
      it.appendChild(x); box.appendChild(it);
      if (m.trimBox) { box.appendChild(m.trimBox); m.trimBox = null; }
    });
    npCheck();
  }
  // pick the part of the video to post: Start / End sliders (non-admins: at most 3:00)
  function trimmer(m, v, pd) {
    var lim = X.isAdmin() ? Infinity : VIDEO_SEC, D = Math.floor(m.d * 10) / 10;
    var box = el("div", "nptrim");
    var info = el("div", "nptr-i");
    function row(label) {
      var r = el("label", "nptr-r"), t = el("span", "nptr-l", label), i = document.createElement("input");
      i.type = "range"; i.min = "0"; i.max = String(D); i.step = "0.5"; r.appendChild(t); r.appendChild(i); box.appendChild(r); return i;
    }
    box.appendChild(el("div", "nptr-h", "✂️ Choose the part to post"));
    var a = row("Start"), b = row("End");
    box.appendChild(info);
    function show() {
      a.value = String(m.s); b.value = String(m.e);
      info.textContent = dur(m.s) + " → " + dur(m.e) + "  (" + dur(m.e - m.s) + (lim < Infinity ? " of max 3:00" : "") + ")";
      pd.textContent = dur(m.e - m.s);
    }
    a.oninput = function () {
      if (np && np.busy) return show();
      m.s = Math.min(Number(a.value), Math.max(0, D - 1));
      if (m.e <= m.s + 1) m.e = Math.min(D, m.s + 1);
      if (m.e - m.s > lim) m.e = m.s + lim;
      show(); try { v.currentTime = m.s; } catch (e) {}
    };
    b.oninput = function () {
      if (np && np.busy) return show();
      m.e = Math.max(Number(b.value), 1);
      if (m.s >= m.e - 1) m.s = Math.max(0, m.e - 1);
      if (m.e - m.s > lim) m.s = m.e - lim;
      show(); try { v.currentTime = Math.max(m.s, m.e - 2); } catch (e) {}
    };
    // preview plays only the chosen part
    v.addEventListener("play", function () { if (v.currentTime < m.s - 0.3 || v.currentTime >= m.e - 0.2) v.currentTime = m.s; });
    v.addEventListener("timeupdate", function () { if (v.currentTime >= m.e) { v.pause(); v.currentTime = m.s; } });
    v.addEventListener("loadedmetadata", function () { if (m.s > 0) try { v.currentTime = m.s; } catch (e) {} });
    show();
    m.trimBox = box;
  }
  function loadImage(file) {
    return new Promise(function (ok, no) {
      var u = URL.createObjectURL(file), i = new Image();
      i.onload = function () { ok({ img: i, url: u }); }; i.onerror = function () { URL.revokeObjectURL(u); no(new Error("img")); }; i.src = u;
    });
  }
  // photos are re-encoded on the device: JPEG, longest side ≤ 1600 px (smaller uploads, no EXIF / GPS data)
  function toJpeg(src, maxSide, q) {
    var w = src.naturalWidth || src.videoWidth, h = src.naturalHeight || src.videoHeight, k = Math.min(1, maxSide / Math.max(w, h));
    var c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    return new Promise(function (ok, no) { c.toBlob(function (b) { b ? ok({ blob: b, w: c.width, h: c.height }) : no(new Error("jpeg")); }, "image/jpeg", q || 0.85); });
  }
  function addPhotos(files) {
    if (!np || !files || !files.length) return;
    npErr("");
    var list = Array.prototype.slice.call(files).filter(function (f) { return /^image\//.test(f.type); });
    var room = 4 - np.media.length;
    if (list.length > room) npErr("You can add up to 4 photos.");
    list.slice(0, Math.max(0, room)).reduce(function (pr, f) {
      return pr.then(function () {
        return loadImage(f).then(function (r) {
          return toJpeg(r.img, IMG_SIDE, 0.85).then(function (j) {
            URL.revokeObjectURL(r.url);
            np.media.push({ t: "image", blob: j.blob, type: "image/jpeg", url: URL.createObjectURL(j.blob), w: j.w, h: j.h });
            renderNpMedia();
          });
        }).catch(function () { npErr("Couldn't open one of the photos."); });
      });
    }, Promise.resolve());
  }
  function addVideo(f) {
    if (!np || !f) return;
    npErr("");
    if (!/^video\//.test(f.type)) { npErr("Please choose a video file."); return; }
    var adm = X.isAdmin();
    if (f.size > (adm ? Math.max(VIDEO_PICK_MAX, ADMIN_VIDEO_MAX) : canShrink() ? VIDEO_PICK_MAX : VIDEO_MAX)) { npErr("Video is too big. Try a shorter or lower-quality video."); return; }
    var type = /mp4/.test(f.type) ? "video/mp4" : /webm/.test(f.type) ? "video/webm" : /quicktime|mov/.test(f.type) ? "video/quicktime" : "";
    if (!type) { npErr("Use an MP4, WebM or MOV video."); return; }
    var url = URL.createObjectURL(f), v = document.createElement("video");
    v.preload = "metadata"; v.muted = true; v.playsInline = true;
    var done = false;
    v.onloadedmetadata = function () {
      if (done) return; done = true;
      var d = v.duration;
      if (!isFinite(d) || d <= 0) { URL.revokeObjectURL(url); npErr("Couldn't read this video. Try another one."); return; }
      if (!adm && d > VIDEO_SEC + 0.5 && !canShrink()) { URL.revokeObjectURL(url); npErr("Video is " + dur(d) + " long. Videos can be up to 3:00, and this phone can't cut it. Trim it first."); return; }
      // s / e = the part to post (chosen with the trimmer). Non-admins: at most 3:00.
      var item = { t: "video", blob: f, type: type, url: url, d: d, s: 0, e: adm ? d : Math.min(d, VIDEO_SEC), w: v.videoWidth, h: v.videoHeight };
      if (!adm && d > VIDEO_SEC + 0.5) npErr("Video is " + dur(d) + " long. Choose the part to post (up to 3:00).");
      np.media = [item]; renderNpMedia();
      posterOf(v, d).then(function (p) { item.poster = p; }).catch(function () {});
    };
    v.onerror = function () { if (done) return; done = true; URL.revokeObjectURL(url); npErr("Couldn't read this video. Try another one."); };
    v.src = url;
  }
  // a JPEG still frame for the feed (some phones show a black box for preload="metadata")
  function posterOf(v, d) {
    return new Promise(function (ok, no) {
      var tm = setTimeout(function () { no(new Error("timeout")); }, 6000);
      v.onseeked = function () { clearTimeout(tm); toJpeg(v, 720, 0.75).then(function (j) { ok(j.blob); }, no); };
      try { v.currentTime = Math.min(1, d / 2); } catch (e) { clearTimeout(tm); no(e); }
    });
  }
  function prog(frac, label) {
    $("np-prog").classList.remove("hide");
    $("np-prog-i").style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + "%";
    $("np-prog-t").textContent = label;
  }
  // ---------- uploads (v15): photos → Cloudinary (Supabase if Cloudinary fails), videos → Backblaze B2 ----------
  function xhr(method, url, headers, body, onp) {
    return new Promise(function (ok, no) {
      var x = new XMLHttpRequest();
      x.open(method, url);
      Object.keys(headers || {}).forEach(function (k) { x.setRequestHeader(k, headers[k]); });
      x.upload.onprogress = function (e) { if (e.lengthComputable && onp) onp(e.loaded / e.total); };
      x.onload = function () { ok({ status: x.status, text: x.responseText }); };
      x.onerror = function () { no(new Error("Upload failed. Check your connection.")); };
      x.send(body);
    });
  }
  function asFile(blob, type) { return blob instanceof File ? blob : new Blob([blob], { type: type }); }
  function upload(blob, kind, type, extra, onp, nocld) {
    var body = { action: "upload", kind: kind, type: type, size: blob.size };
    if (extra) Object.keys(extra).forEach(function (k) { body[k] = extra[k]; });
    if (nocld) body.nocld = true;
    return api("/api/posts", body).then(function (d) {
      if (err401(d)) throw new Error("Please log in again.");
      if (!d.ok) throw new Error(d.message || "Upload failed.");
      if (d.via === "cld") {
        var fd = new FormData();
        Object.keys(d.fields).forEach(function (k) { fd.append(k, d.fields[k]); });
        fd.append("file", asFile(blob, type), "photo.jpg");
        return xhr("POST", d.url, null, fd, onp).then(function (r) {
          if (r.status >= 200 && r.status < 300) return "c:" + d.fields.public_id;
          throw new Error("cld " + r.status);
        }).catch(function () { return upload(blob, kind, type, extra, onp, true); });   // Cloudinary full / down → Supabase
      }
      if (d.via === "b2") {
        return xhr("POST", d.url, { Authorization: d.token, "X-Bz-File-Name": encodeURIComponent(d.name), "Content-Type": type, "X-Bz-Content-Sha1": "do_not_verify" }, asFile(blob, type), onp).then(function (r) {
          if (r.status >= 200 && r.status < 300) return "b:" + d.name;
          throw new Error("Video upload failed (" + r.status + "). Please try again.");
        });
      }
      var fd2 = new FormData();
      fd2.append("cacheControl", "31536000");
      fd2.append("", asFile(blob, type), "f");
      return xhr("PUT", d.url, { "x-upsert": "false" }, fd2, onp).then(function (r) {
        if (r.status >= 200 && r.status < 300) return d.path;
        throw new Error("Upload failed (" + r.status + "). Please try again.");
      });
    });
  }

  // ---------- video compression on the phone: ≤ 720p, ~1.5 Mbps (3 min ≈ 35 MB). Runs in real time while the video plays silently. ----------
  var SHRINK_SIDE = 720, SHRINK_VBPS = 1500000, SHRINK_ABPS = 96000;
  function recType() {
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return "";
    var c = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp8,opus", "video/webm"];
    for (var i = 0; i < c.length; i++) { try { if (MediaRecorder.isTypeSupported(c[i])) return c[i]; } catch (e) {} }
    return "";
  }
  function canShrink() { return !!recType(); }
  function needShrink(m) { return Math.min(m.w || 0, m.h || 0) > SHRINK_SIDE + 8 || m.blob.size > 20 * 1024 * 1024; }
  // must be started from the tap on "Post" (sound needs a user tap on phones)
  function shrinkVideo(m, onp) {
    var mime = recType();
    if (!mime) return Promise.reject(new Error("no recorder"));
    var v = document.createElement("video"), url = URL.createObjectURL(m.blob);
    v.playsInline = true; v.preload = "auto"; v.src = url;
    v.style.cssText = "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0";
    document.body.appendChild(v);
    var AC = window.AudioContext || window.webkitAudioContext, ac = null, dest = null;
    try { ac = new AC(); dest = ac.createMediaStreamDestination(); ac.createMediaElementSource(v).connect(dest); } catch (e) { ac = null; dest = null; v.muted = true; }
    var started = v.play();   // inside the tap
    return new Promise(function (ok, no) {
      var cleanup = function () { try { v.pause(); } catch (e) {} v.remove(); URL.revokeObjectURL(url); if (ac) try { ac.close(); } catch (e) {} };
      var go = function () {
        var w = v.videoWidth || m.w, h = v.videoHeight || m.h, k = Math.min(1, SHRINK_SIDE / Math.max(1, Math.min(w, h)));
        var cw = Math.max(2, Math.round(w * k / 2) * 2), ch = Math.max(2, Math.round(h * k / 2) * 2);
        var c = document.createElement("canvas"); c.width = cw; c.height = ch;
        var g = c.getContext("2d"), stream = c.captureStream(30);
        if (dest) dest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); });
        var rec, chunks = [];
        try { rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: SHRINK_VBPS, audioBitsPerSecond: SHRINK_ABPS }); }
        catch (e) { cleanup(); no(e); return; }
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = function () {
          cleanup();
          var type = /mp4/.test(mime) ? "video/mp4" : "video/webm";
          var out = new Blob(chunks, { type: type });
          if (out.size < 1000) no(new Error("empty")); else ok({ blob: out, type: type, w: cw, h: ch });
        };
        var draw = function () {
          if (v.ended || rec.state !== "recording") return;
          try { g.drawImage(v, 0, 0, cw, ch); } catch (e) {}
          var s0 = m.s || 0, e0 = m.e || m.d;
          if (v.currentTime >= e0) { rec.stop(); return; }
          if (onp && e0 > s0) onp(Math.max(0, Math.min(1, (v.currentTime - s0) / (e0 - s0))));
          (v.requestVideoFrameCallback ? v.requestVideoFrameCallback.bind(v) : requestAnimationFrame)(draw);
        };
        v.onended = function () { if (rec.state === "recording") rec.stop(); };
        v.onerror = function () { if (rec.state === "recording") rec.stop(); };
        var begin = function () {
          rec.start(1000);
          (v.paused ? v.play() : Promise.resolve()).then(draw, function (e) { try { rec.stop(); } catch (x) {} no(e); });
        };
        if (m.s > 0.2) { v.onseeked = function () { v.onseeked = null; begin(); }; v.currentTime = m.s; return; }
        v.currentTime = 0;
        rec.start(1000);
        (v.paused ? v.play() : Promise.resolve()).then(draw, function (e) { try { rec.stop(); } catch (x) {} no(e); });
      };
      Promise.resolve(started).then(function () { v.pause(); go(); }, function (e) { cleanup(); no(e); });
    });
  }

  function submitPost() {
    if (!np || np.busy) return;
    var text = $("np-text").value.trim();
    if (!text && !np.media.length) return;
    var price = np.paid ? Math.floor(Number($("np-price").value) || 0) : 0;
    if (np.paid && !np.media.length) { npErr("Add a photo or video to sell it."); return; }
    if (np.paid && !(price >= 1 && price <= 10000)) { npErr("Set a price from 1 to 10000 City Coins."); return; }
    var sens = !!np.sens;
    np.busy = true; npCheck(); npErr("");
    var media = np.media.slice(), out = [];
    var vid = media.filter(function (m) { return m.t === "video"; })[0];
    var chain = Promise.resolve();
    var adm = X.isAdmin(), vmax = adm ? ADMIN_VIDEO_MAX : VIDEO_MAX;
    var cut = vid && (vid.s > 0.3 || vid.e < vid.d - 0.3);
    if (vid && !adm && vid.e - vid.s > VIDEO_SEC + 0.5) { np.busy = false; npCheck(); npErr("Choose a part up to 3:00."); return; }
    if (cut) {
      prog(0, "Cutting video… 0%");
      chain = shrinkVideo(vid, function (f) { prog(f, "Cutting video… " + Math.round(f * 100) + "%"); }).then(function (r) {
        vid.blob = r.blob; vid.type = r.type; vid.w = r.w; vid.h = r.h; vid.d = vid.e - vid.s; vid.s = 0; vid.e = vid.d;
      }, function () { throw new Error("Couldn't cut this video. Trim it on your phone first."); });
    } else if (vid && needShrink(vid) && canShrink() && (!adm || vid.d <= ADMIN_SHRINK_SEC)) {
      prog(0, "Compressing video… 0%");
      chain = shrinkVideo(vid, function (f) { prog(f, "Compressing video… " + Math.round(f * 100) + "%"); }).then(function (r) {
        if (r.blob.size < vid.blob.size) { vid.blob = r.blob; vid.type = r.type; vid.w = r.w; vid.h = r.h; }
      }, function () { /* keep the original */ });
    }
    if (vid) chain = chain.then(function () {
      if (vid.blob.size > vmax) throw new Error("Video is too big (max " + (adm ? 500 : 50) + " MB) and couldn't be made smaller. Try a shorter video.");
    });
    chain = chain.then(function () {
      var total = media.reduce(function (a, m) { return a + m.blob.size; }, 0) || 1, sent = 0, c2 = Promise.resolve();
      media.forEach(function (m, i) {
        c2 = c2.then(function () {
          var label = m.t === "video" ? "Uploading video…" : "Uploading photo " + (i + 1) + " of " + media.length + "…";
          return upload(m.blob, m.t, m.type, m.t === "video" ? { duration: m.d } : null, function (f) { prog((sent + f * m.blob.size) / total, label); }).then(function (path) {
            sent += m.blob.size;
            var o = { t: m.t, p: path, w: m.w, h: m.h }; if (m.d) o.d = m.d;
            if (m.t === "video" && m.poster) return upload(m.poster, "poster", "image/jpeg").then(function (pp) { o.poster = pp; out.push(o); }, function () { out.push(o); });
            out.push(o);
          });
        });
      });
      return c2;
    });
    chain.then(function () {
      prog(1, "Posting…");
      return api("/api/posts", { action: "post", text: text, media: out, sens: sens, price: price });
    }).then(function (d) {
      if (err401(d)) throw new Error("Please log in again.");
      if (!d.ok) throw new Error(d.message || "Couldn't post.");
      S.list.unshift(d.post); if (MY.at) { MY.list.unshift(d.post); renderMine(); }
      if (np) { np.busy = false; if (X.top() === "v-npost") X.goBack(); }
      render(); window.scrollTo(0, 0); toast("Posted ✅");
    }).catch(function (e) {
      if (!np) return;
      np.busy = false; npCheck(); $("np-prog").classList.add("hide"); npErr(e && e.message ? e.message : "Couldn't post. Please try again.");
    });
  }

  // ---------- comments ----------
  function openComments(p) {
    cm = { post: p, list: [] };
    var rb = $("cm-reply"); if (rb) rb.classList.add("hide");
    $("cm-title").textContent = "Comments" + (p.comments ? " · " + p.comments : "");
    $("cm-text").value = ""; $("cm-text").style.height = "";
    var l = $("cm-list"); l.textContent = "";
    var had = CM_CACHE[p.id];
    if (had) { cm.list = had.slice(); renderComments(); }                       // shown at once, refreshed below
    else if (p.comments) l.appendChild(cmSkel(Math.min(4, p.comments)));
    else renderComments();
    openS("v-cmt");
    fetchComments(p.id).then(function (d) {
      if (!cm || cm.post !== p || err401(d)) return;
      if (!d.ok) { if (!had) { l.textContent = ""; l.appendChild(el("div", "cempty", d.message || "Couldn't load comments.")); } return; }
      cm.list = (d.comments || []).slice(); cm.keepScroll = !!had; renderComments();
    }).catch(function () { if (cm && cm.post === p && !had) { l.textContent = ""; l.appendChild(el("div", "cempty", "Couldn't connect.")); } });
  }
  // v15.12: comments with Like · Reply · ⋮ (Copy / Delete); replies sit under the comment they answer
  function rootOf(c, by) { var x = c, n = 0; while (x.r && by[x.r] && n++ < 50) x = by[x.r]; return x; }
  function renderComments() {
    var l = $("cm-list"); l.textContent = "";
    if (!cm.list.length) { l.appendChild(el("div", "cempty", "No comments yet. Say something nice!")); return; }
    var by = {}; cm.list.forEach(function (c) { by[c.id] = c; });
    var roots = [], kids = {};
    cm.list.forEach(function (c) { var r = rootOf(c, by); if (r === c) roots.push(c); else (kids[r.id] = kids[r.id] || []).push(c); });
    roots.forEach(function (c) {
      l.appendChild(cmRow(c, by, false));
      (kids[c.id] || []).forEach(function (k) { l.appendChild(cmRow(k, by, true)); });
    });
    if (!cm.keepScroll) l.scrollTop = l.scrollHeight;
    cm.keepScroll = false;
  }
  function cmRow(c, by, isRep) {
    var r = el("div", "cmrow" + (isRep ? " rep" : ""));
    r.appendChild(X.uAvatar({ u: c.u, pv: c.pv, photo: c.photo, name: c.name }, "av cmav"));
    var col = el("div", "cmcol");
    var b = el("div", "cmbub");
    b.appendChild(el("b", "cmname", c.name));
    var tx = el("div", "cmtx");
    var to = isRep && c.r && by[c.r] ? by[c.r] : null;
    if (to && to.u !== c.u) { tx.appendChild(el("span", "cmto", "@" + String(to.name || "").split(" ")[0] + " ")); }
    tx.appendChild(document.createTextNode(c.text));
    b.appendChild(tx);
    holdMenu(b, c);   // v15.17: press and hold the comment for Copy / Delete
    col.appendChild(b);
    // action line at the end of the comment: time · Like · Reply · ⋮
    var a = el("div", "cmacts");
    a.appendChild(el("span", "cmtime", X.listTime(c.at)));
    var lk = el("button", "cmact" + (c.liked ? " on" : ""), c.liked ? "Liked" : "Like"); lk.type = "button";
    lk.onclick = function () { likeComment(c); };
    a.appendChild(lk);
    var rp = el("button", "cmact", "Reply"); rp.type = "button"; rp.onclick = function () { setReply(c); };
    a.appendChild(rp);
    if (c.likes) { var lc = el("span", "cmlikes"); lc.innerHTML = svg(IC.heart); lc.appendChild(el("span", null, X.fmt(c.likes))); a.appendChild(lc); }
    col.appendChild(a);
    r.appendChild(col);
    return r;
  }
  function likeComment(c) {
    if (c.busy) return; c.busy = true;
    var on = !c.liked; c.liked = on; c.likes = Math.max(0, (c.likes || 0) + (on ? 1 : -1)); cm.keepScroll = true; renderComments();
    api("/api/posts", { action: "clike", id: c.id, on: on }).then(function (d) {
      c.busy = false;
      if (err401(d)) return;
      if (!d.ok) { c.liked = !on; c.likes = Math.max(0, c.likes + (on ? -1 : 1)); toast(d.message || "Couldn't like.", true); }
      else { c.liked = d.liked; c.likes = d.likes; }
      if (cm) { cm.keepScroll = true; renderComments(); }
    }).catch(function () { c.busy = false; c.liked = !on; c.likes = Math.max(0, c.likes + (on ? -1 : 1)); if (cm) { cm.keepScroll = true; renderComments(); } toast("Couldn't connect.", true); });
  }
  function setReply(c) {
    if (!cm) return;
    cm.reply = c || null;
    var bar = $("cm-reply");
    if (!bar) {
      bar = el("div", "cmreply hide"); bar.id = "cm-reply";
      var tl = el("span", "cmrl"); tl.id = "cm-reply-t"; bar.appendChild(tl);
      var x = el("button", "cmrx"); x.type = "button"; x.setAttribute("aria-label", "Cancel reply"); x.innerHTML = svg(IC.x); x.onclick = function () { setReply(null); };
      bar.appendChild(x);
      var cb = document.querySelector(".cmbar"); cb.parentNode.insertBefore(bar, cb);
    }
    bar.classList.toggle("hide", !c);
    if (c) { $("cm-reply-t").textContent = "Replying to " + c.name; $("cm-text").focus(); }
  }
  function holdMenu(node, c) {
    var tm = 0, sx = 0, sy = 0;
    function stop() { if (tm) { clearTimeout(tm); tm = 0; } node.classList.remove("hold"); }
    node.addEventListener("pointerdown", function (e) {
      sx = e.clientX; sy = e.clientY; stop(); node.classList.add("hold");
      tm = setTimeout(function () { tm = 0; node.classList.remove("hold"); try { if (navigator.vibrate) navigator.vibrate(15); } catch (x) {} commentMenu(c); }, 450);
    });
    node.addEventListener("pointermove", function (e) { if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) stop(); });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (ev) { node.addEventListener(ev, stop); });
    node.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  }
  function commentMenu(c) {
    var bg = el("div", "sheetbg"), sh = el("div", "sheet cmsheet");
    function close() { bg.remove(); }
    function item(label, fn, danger) { var b = el("button", "cmsi" + (danger ? " danger" : ""), label); b.type = "button"; b.onclick = function () { close(); fn(); }; sh.appendChild(b); }
    item("📋 Copy", function () {
      copyText(c.text, "Copied.");
    });
    if (c.can) item("🗑️ Delete", function () { delComment(c); }, true);
    item("Cancel", function () {});
    bg.appendChild(sh); document.body.appendChild(bg);
    bg.onclick = function (e) { if (e.target === bg) close(); };
  }
  function delComment(c) {
    X.dialog({ title: "Delete comment?", ok: "Delete", danger: true }, function (yes) {
      if (!yes) return;
      api("/api/posts", { action: "uncomment", id: c.id }).then(function (d) {
        if (!d.ok) { toast(d.message || "Couldn't delete.", true); return; }
        if (!cm) return;
        cm.list = cm.list.filter(function (q) { return q.id !== c.id; }); CM_CACHE[cm.post.id] = cm.list.slice();
        if (cm.reply && cm.reply.id === c.id) setReply(null);
        cm.keepScroll = true; renderComments();
        cm.post.comments = d.comments != null ? d.comments : Math.max(0, cm.post.comments - 1); refreshCard(cm.post);
        $("cm-title").textContent = "Comments" + (cm.post.comments ? " · " + cm.post.comments : "");
      });
    });
  }
  function sendComment() {
    if (!cm || cm.busy) return;
    var tx = $("cm-text").value.trim(); if (!tx) return;
    cm.busy = true; $("cm-send").disabled = true;
    var p = cm.post, body = { action: "comment", id: p.id, text: tx };
    if (cm.reply) body.reply = cm.reply.id;
    api("/api/posts", body).then(function (d) {
      if (cm) { cm.busy = false; } $("cm-send").disabled = false;
      if (err401(d)) return;
      if (!d.ok) { toast(d.message || "Couldn't send.", true); return; }
      $("cm-text").value = ""; $("cm-text").style.height = "";
      p.comments = d.comments || p.comments + 1; refreshCard(p);
      if (cm && cm.post === p) {
        var wasReply = !!cm.reply;
        cm.list.push(d.comment); setReply(null); CM_CACHE[cm.post.id] = cm.list.slice();
        cm.keepScroll = wasReply; renderComments();
        $("cm-title").textContent = "Comments · " + p.comments;
      }
    }).catch(function () { if (cm) cm.busy = false; $("cm-send").disabled = false; toast("Couldn't connect.", true); });
  }

  // ---------- gifts ----------
  function getGifts() {
    if (S.gifts) return Promise.resolve(S.gifts);
    return api("/api/posts?view=gifts").then(function (d) { if (d.ok) S.gifts = d.gifts; return S.gifts || []; });
  }
  function openGift(p) {
    if (p.mine) { showGiftList(p, null); return; }
    var bg = el("div", "sheetbg pgsheet"); bg.id = "pg-sheet";
    var sh = el("div", "sheet");
    sh.appendChild(el("div", "pgtitle", "Send a gift to " + p.name));
    var bal = el("div", "pgbal", "Balance: … 🪙"); sh.appendChild(bal);
    var grid = el("div", "pggrid"); grid.appendChild(el("div", "cempty", "Loading…")); sh.appendChild(grid);
    var info = el("div", "pghint", "Gifts are paid with City Coins. The post owner can keep the gift or convert it to City Coins. Sent gifts can't be refunded."); sh.appendChild(info);
    var who = el("button", "pglist", "🎁 See who sent gifts"); who.type = "button"; who.onclick = function () { close(); showGiftList(p); }; sh.appendChild(who);
    bg.appendChild(sh); document.body.appendChild(bg);
    function close() { bg.remove(); }
    bg.onclick = function (e) { if (e.target === bg) close(); };
    X.loadBalance().then(function (b) { bal.textContent = "Balance: " + X.fmt(b || 0) + " 🪙"; });
    getGifts().then(function (gs) {
      grid.textContent = "";
      gs.forEach(function (g) {
        var b = el("button", "pggift"); b.type = "button";
        b.appendChild(el("span", "pgemo", g.emoji)); b.appendChild(el("span", "pgname", g.name)); b.appendChild(el("span", "pgcoin", g.coins + " 🪙"));
        b.onclick = function () {
          X.dialog({ icon: g.emoji, title: "Send " + g.name + "?", text: g.coins + " City Coins will go to " + p.name + ".", ok: "Send " + g.emoji }, function (yes) { if (yes) sendGift(p, g, close); });
        };
        grid.appendChild(b);
      });
    }).catch(function () { grid.textContent = "Couldn't load gifts."; });
  }
  function sendGift(p, g, close) {
    var ref = rnd();
    api("/api/posts", { action: "gift", id: p.id, gift: g.id, ref: ref }).then(function (d) {
      if (err401(d)) return;
      if (d.ok) {
        if (d.balance != null) X.setBal(d.balance);
        p.gifts = d.gifts || p.gifts + 1; p.coins = d.coins || p.coins + g.coins; refreshCard(p);
        close(); X.haptic(); burst(g.emoji); toast(g.emoji + " " + g.name + " sent to " + p.name + "!");
        return;
      }
      if (d.error === "balance") {
        if (d.balance != null) X.setBal(d.balance);
        close();
        X.dialog({ icon: "🪙", title: "Not enough City Coins", text: "You need " + (d.need || g.coins) + " more City Coins to send " + g.name + ".", ok: "Top up" }, function (yes) { if (yes) X.openStars({ need: d.need || g.coins }); });
        return;
      }
      toast(d.message || "Gift failed. Please try again.", true);
    }).catch(function () { toast("Couldn't connect. Your City Coins were not used.", true); });
  }
  function burst(emo) {
    var b = el("div", "pgburst");
    for (var i = 0; i < 12; i++) { var s = el("span", null, emo); s.style.left = (10 + Math.random() * 80) + "%"; s.style.animationDelay = (Math.random() * 0.4) + "s"; b.appendChild(s); }
    document.body.appendChild(b); setTimeout(function () { b.remove(); }, 2200);
  }
  function showGiftList(p) {
    var bg = el("div", "sheetbg pgsheet");
    var sh = el("div", "sheet");
    sh.appendChild(el("div", "pgtitle", "🎁 Gifts · " + (p.gifts || 0) + (p.coins ? " · " + X.fmt(p.coins) + " 🪙" : "")));
    var l = el("div", "pgsent"); l.appendChild(el("div", "cempty", "Loading…")); sh.appendChild(l);
    bg.appendChild(sh); document.body.appendChild(bg);
    bg.onclick = function (e) { if (e.target === bg) bg.remove(); };
    api("/api/posts?view=gifts&id=" + p.id).then(function (d) {
      l.textContent = "";
      var s = (d && d.sent) || [];
      if (!s.length) { l.appendChild(el("div", "cempty", p.mine ? "No gifts yet." : "No gifts yet. Be the first!")); return; }
      s.forEach(function (g) {
        var r = el("div", "pgrow");
        r.appendChild(X.uAvatar({ u: g.u, pv: g.pv, photo: g.photo, name: g.name }, "av cmav"));
        var w = el("div", "pgw"); w.appendChild(el("b", null, g.name)); w.appendChild(el("span", null, X.listTime(g.at)));
        r.appendChild(w); r.appendChild(el("span", "pgr", g.emoji + " " + g.coins + " 🪙"));
        l.appendChild(r);
      });
    }).catch(function () { l.textContent = "Couldn't connect."; });
  }

  window.GCFeed = {
    init: function () { X = window.GCX; $ = X.$; el = X.el; if (!S.ready) { buildScreens(); S.ready = true; } },
    show: function (ok) { if (X) show(ok); },
    openPost: function (id) { id = Number(id) || 0; if (!id) return; S.pinId = id; tryPin(); },
    filter: function (q) { S.q = String(q || ""); if (X && X.current() === "msg") render(); },
    myGifts: function (box) { if (!X) return; MG.box = box; renderGifts(); if (!MG.at || Date.now() - MG.at > PAGE_TTL) loadGifts(true); },
    mine: function (box) { if (!X) return; MY.box = box; renderMine(); if (!MY.at || Date.now() - MY.at > PAGE_TTL) loadMine(true); },
    reset: function () { MG.count = 0; MG.value = 0; MG.list = []; MG.at = 0; if (MG.box) MG.box.textContent = ""; MY.list = []; MY.at = 0; MY.more = true; if (MY.box) MY.box.textContent = ""; SEEN = null; VQ = []; try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf("gcfeed1:") === 0) localStorage.removeItem(k); }); } catch (e) {} CM_CACHE = {}; S.cached = false; S.list = []; S.at = 0; S.more = true; S.err = ""; var f = X && $("feed"); if (f) f.textContent = ""; },
    onClose: function (id) {
      if (id === "v-npost" && np) { np.media.forEach(function (m) { try { URL.revokeObjectURL(m.url); } catch (e) {} }); np = null; }
      if (id === "v-cmt") cm = null;
      if (id === "v-upf") { UP.u = ""; Array.prototype.forEach.call(document.querySelectorAll("#upf-body video"), function (v) { try { v.pause(); } catch (e) {} }); }
      if (id === "v-pimg") { var i = document.getElementById("pi-img"); if (i) i.removeAttribute("src"); }
    }
  };
})();
