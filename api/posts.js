// Group City Posts (v15): photo / video (≤ 3 min) / text posts with Like, Comment and Gift (City Coins).
// Where things are kept:
//   • post text, likes, comments, gifts → Cloudflare D1 (the bot worker, POST /posts/db, secured by GIFT_KEY)
//   • photos  → Cloudinary first; Supabase Storage (bucket gc-posts) when Cloudinary is not set up or is full
//   • videos  → Backblaze B2 (public bucket); Supabase Storage when B2 is not set up
// Every call needs "Authorization: Bearer <token from /api/login>".
//
// GET  /api/posts[?before=<id>][&u=<user hash>]      feed, newest first (20 per page)
// GET  /api/posts?id=<id>                             one post
// GET  /api/posts?view=comments&id=<post id>          comments of a post (oldest first, last 200)
// GET  /api/posts?view=gifts[&id=<post id>]           the gift list (+ who sent gifts)
// POST /api/posts {action:"upload", kind:"image"|"video"|"poster", type, size[, duration][, nocld]}
//        → {via:"cld", url, fields} | {via:"b2", url, token, name} | {via:"sb", url, path}
// POST /api/posts {action:"post", text, media:[{t, p, poster?, w?, h?, d?}]}     up to 4 photos OR 1 video (≤ 180 s; admins: no limit, ≤ 500 MB)
// POST /api/posts {action:"delete"|"like"|"comment"(reply?)|"uncomment"|"clike"|"gift"|"gconvert"|"unlock"|"report"|"sens", ...}
// v15.35: post {sens:true} = 18+ cover (blurred, tap 👁 to see). {price:N} = paid post: photos / video stay hidden
//   (their links are not sent to the phone) until the viewer pays N City Coins (action "unlock"). 3 reports → 18+ cover.
// To add more gifts later: add a line to GIFTS below ([id, emoji, name, price in City Coins]). Nothing else to change.
//
// Env (Vercel): the usual chat ones + GIFT_KEY (same as the worker) [+ WORKER_URL]
//   Cloudinary: CLD_CLOUD, CLD_KEY, CLD_SECRET          Backblaze B2: B2_KEY_ID, B2_APP_KEY, B2_BUCKET
"use strict";
const crypto = require("node:crypto");
const L = require("./_lib");

const BUCKET = "gc-posts";
const TEXT_MAX = 2000, COMMENT_MAX = 500, PAGE = 20;
const IMG_MAX = 8 * 1024 * 1024, VIDEO_MAX = 50 * 1024 * 1024, ADMIN_VIDEO_MAX = 500 * 1024 * 1024, POSTER_MAX = 600 * 1024, VIDEO_SEC = 180;
const POST_GAP_MS = 20 * 1000, POSTS_PER_DAY = 30, COMMENT_GAP_MS = 2500;
const IMG_TYPES = ["image/jpeg", "image/png", "image/webp"], VID_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const GIFTS = [
  ["rose", "🌹", "Rose", 5], ["heart", "❤️", "Heart", 10], ["choco", "🍫", "Chocolate", 20],
  ["teddy", "🧸", "Teddy", 50], ["diamond", "💎", "Diamond", 100], ["crown", "👑", "Crown", 500]
].map((g) => ({ id: g[0], emoji: g[1], name: g[2], coins: g[3] }));
const PRICE_MAX = 10000, REPORTS_HIDE = 3;
const DEFAULT_WORKER = "https://fetishsocial-telegram-bot.aungwaiyanhtun786.workers.dev";
const last = { post: new Map(), comment: new Map() };

function tooFast(map, uid, gap) {
  const t = map.get(uid) || 0, now = Date.now();
  if (now - t < gap) return true;
  if (map.size > 5000) map.clear();
  map.set(uid, now); return false;
}
function rid() { return Date.now().toString(36) + crypto.randomBytes(5).toString("hex"); }

// ---------- D1 through the worker ----------
async function db(op, data) {
  const key = L.env("GIFT_KEY");
  if (key.length < 16) { const e = new Error("Posts are not set up yet (GIFT_KEY)."); e.status = 503; throw e; }
  const base = (L.env("WORKER_URL") || DEFAULT_WORKER).replace(/\/+$/, "");
  let r, d;
  try {
    r = await fetch(base + "/posts/db", { method: "POST", headers: { "Content-Type": "application/json", "X-Gift-Key": key }, body: JSON.stringify(Object.assign({ op: op }, data || {})) });
    d = await r.json().catch(() => ({}));
  } catch (e) { const x = new Error("Couldn't reach the posts database. Please try again."); x.status = 502; throw x; }
  if (r.status === 401) { const e = new Error("Posts are not set up yet: GIFT_KEY on Vercel and Cloudflare must be the same."); e.status = 503; throw e; }
  if (!r.ok && !d.error) { const e = new Error(d.message || "Server error. Please try again."); e.status = r.status || 502; throw e; }
  d._status = r.status;
  return d;
}

// ---------- media references ----------
//  "u<uid>/<id>.<ext>"         Supabase Storage (bucket gc-posts)
//  "c:gcposts/u<uid>/<id>"     Cloudinary image (always JPEG)
//  "b:u<uid>/<id>.<ext>"       Backblaze B2 file
function sbUrl() { return L.env("SUPABASE_URL").replace(/\/+$/, ""); }
function sbPublic(p) { return sbUrl() + "/storage/v1/object/public/" + BUCKET + "/" + p.split("/").map(encodeURIComponent).join("/"); }
function cldOn() { return !!(L.env("CLD_CLOUD") && L.env("CLD_KEY") && L.env("CLD_SECRET")); }
function cldPublic(pid, raw) { return "https://res.cloudinary.com/" + encodeURIComponent(L.env("CLD_CLOUD")) + "/image/upload/" + (raw ? "" : "q_auto/") + pid + ".jpg"; }
function b2On() { return !!(L.env("B2_KEY_ID") && L.env("B2_APP_KEY") && L.env("B2_BUCKET")); }
// the bucket can be Private (Public needs a card at Backblaze): links carry a download token valid 7 days, renewed daily
function b2Public(name) { return (b2.dl || "https://f000.backblazeb2.com").replace(/\/+$/, "") + "/file/" + encodeURIComponent(L.env("B2_BUCKET")) + "/" + name.split("/").map(encodeURIComponent).join("/") + (b2.dtok ? "?Authorization=" + encodeURIComponent(b2.dtok) : ""); }
function refUrl(p, raw) {
  p = String(p || "");
  if (p.indexOf("c:") === 0) return cldPublic(p.slice(2), raw);
  if (p.indexOf("b:") === 0) return b2Public(p.slice(2));
  return sbPublic(p);
}
function okRef(p, me) {
  if (typeof p !== "string") return false;
  if (p.indexOf("c:") === 0) return new RegExp("^c:gcposts/u" + me + "/[0-9a-z]{6,40}$").test(p);
  if (p.indexOf("b:") === 0) return new RegExp("^b:u" + me + "/[0-9a-z]{6,40}\\.(mp4|webm|mov)$").test(p);
  return new RegExp("^u" + me + "/[0-9a-z]{6,40}\\.(jpg|png|webp|mp4|webm|mov)$").test(p);
}

// ---------- Supabase Storage ----------
function storageHeaders() {
  const key = L.env("SUPABASE_SERVICE_KEY"), h = { apikey: key, "Content-Type": "application/json" };
  if (/^eyJ/.test(key)) h.Authorization = "Bearer " + key;
  return h;
}
async function sbSign(path) {
  const r = await fetch(sbUrl() + "/storage/v1/object/upload/sign/" + BUCKET + "/" + path, { method: "POST", headers: storageHeaders(), body: "{}" });
  const t = await r.text();
  if (!r.ok) throw new Error("storage " + r.status + ": " + t.slice(0, 200));
  const d = JSON.parse(t || "{}");
  if (!d.url) throw new Error("storage: no url");
  return sbUrl() + "/storage/v1" + d.url;
}
async function sbRemove(paths) {
  if (!paths.length) return;
  try { await fetch(sbUrl() + "/storage/v1/object/" + BUCKET, { method: "DELETE", headers: storageHeaders(), body: JSON.stringify({ prefixes: paths }) }); }
  catch (e) { console.error("sb delete", e && e.message); }
}

// ---------- Cloudinary (signed upload straight from the phone) ----------
function cldSign(params) {
  const s = Object.keys(params).sort().map((k) => k + "=" + params[k]).join("&");
  return crypto.createHash("sha1").update(s + L.env("CLD_SECRET")).digest("hex");
}
function cldUpload(me) {
  const params = { public_id: "gcposts/u" + me + "/" + rid(), timestamp: Math.floor(Date.now() / 1000) };
  const fields = Object.assign({}, params, { api_key: L.env("CLD_KEY"), signature: cldSign(params) });
  return { via: "cld", url: "https://api.cloudinary.com/v1_1/" + encodeURIComponent(L.env("CLD_CLOUD")) + "/image/upload", fields: fields };
}
async function cldRemove(pid) {
  const params = { public_id: pid, timestamp: Math.floor(Date.now() / 1000) };
  const fd = new URLSearchParams(Object.assign({}, params, { api_key: L.env("CLD_KEY"), signature: cldSign(params) }));
  try { await fetch("https://api.cloudinary.com/v1_1/" + encodeURIComponent(L.env("CLD_CLOUD")) + "/image/destroy", { method: "POST", body: fd }); }
  catch (e) { console.error("cld delete", e && e.message); }
}

// ---------- Backblaze B2 (native API, upload straight from the phone) ----------
const b2 = { at: 0, api: "", dl: "", tok: "", acct: "", bucket: "", cors: false, dtok: "", dat: 0 };
async function b2Call(name, body) {
  const r = await fetch(b2.api + "/b2api/v2/" + name, { method: "POST", headers: { Authorization: b2.tok, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error("b2 " + name + " " + r.status + " " + (d.code || "") + " " + (d.message || "")); e.code = d.code; e.status = r.status; throw e; }
  return d;
}
// login only (gives the download address); b2Auth also finds the bucket and adds the CORS rule
async function b2Login(force) {
  if (!force && b2.tok && Date.now() - b2.at < 20 * 3600 * 1000) return null;
  const basic = Buffer.from(L.env("B2_KEY_ID") + ":" + L.env("B2_APP_KEY")).toString("base64");
  const r = await fetch("https://api.backblazeb2.com/b2api/v2/b2_authorize_account", { headers: { Authorization: "Basic " + basic } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("B2 login failed (" + r.status + "): check B2_KEY_ID / B2_APP_KEY.");
  Object.assign(b2, { at: Date.now(), api: d.apiUrl, dl: d.downloadUrl, tok: d.authorizationToken, acct: d.accountId });
  return d;
}
async function b2Dl() {
  if (!b2On() || (b2.dl && b2.dtok && Date.now() - b2.dat < 24 * 3600 * 1000)) return;
  try {
    await b2Auth(false);
    const d = await b2Call("b2_get_download_authorization", { bucketId: b2.bucket, fileNamePrefix: "", validDurationInSeconds: 7 * 86400 });
    b2.dtok = d.authorizationToken; b2.dat = Date.now();
  } catch (e) { console.error("b2 download token", e && e.message); }
}
async function b2Auth(force) {
  const d = await b2Login(force);
  const want = L.env("B2_BUCKET");
  if (d && d.allowed && d.allowed.bucketId && d.allowed.bucketName === want) b2.bucket = d.allowed.bucketId;
  if (!b2.bucket || !b2.cors) {
    const lb = await b2Call("b2_list_buckets", { accountId: b2.acct, bucketName: want });
    const bk = (lb.buckets || [])[0];
    if (!bk) throw new Error("B2 bucket \"" + want + "\" was not found.");
    b2.bucket = bk.bucketId;
    // the phone uploads straight to B2, so the bucket needs a CORS rule for b2_upload_file (added once, automatically)
    const rules = (bk.corsRules || []).filter((x) => x.corsRuleName !== "groupcity");
    const has = (bk.corsRules || []).some((x) => x.corsRuleName === "groupcity");
    if (!has) {
      rules.push({ corsRuleName: "groupcity", allowedOrigins: ["*"], allowedOperations: ["b2_upload_file", "b2_download_file_by_name"], allowedHeaders: ["authorization", "content-type", "x-bz-file-name", "x-bz-content-sha1", "range"], exposeHeaders: ["x-bz-file-id", "x-bz-file-name"], maxAgeSeconds: 3600 });
      try { await b2Call("b2_update_bucket", { accountId: b2.acct, bucketId: b2.bucket, corsRules: rules }); }
      catch (e) { throw new Error("B2: couldn't add the upload (CORS) rule. Use an Application Key with writeBuckets, or the Master key."); }
    }
    b2.cors = true;
  }
}
async function b2Upload(me, type) {
  await b2Auth(false);
  let u;
  try { u = await b2Call("b2_get_upload_url", { bucketId: b2.bucket }); }
  catch (e) { if (e.status === 401) { await b2Auth(true); u = await b2Call("b2_get_upload_url", { bucketId: b2.bucket }); } else throw e; }
  return { via: "b2", url: u.uploadUrl, token: u.authorizationToken, name: "u" + me + "/" + rid() + "." + EXT[type] };
}
async function b2Remove(name) {
  try {
    await b2Auth(false);
    const l = await b2Call("b2_list_file_versions", { bucketId: b2.bucket, startFileName: name, maxFileCount: 5 });
    for (const f of (l.files || [])) if (f.fileName === name) await b2Call("b2_delete_file_version", { fileName: name, fileId: f.fileId });
  } catch (e) { console.error("b2 delete", e && e.message); }
}

async function removeMedia(media) {
  const sb = [];
  for (const m of (Array.isArray(media) ? media : [])) {
    for (const p of [m && m.p, m && m.poster]) {
      if (!p) continue;
      const s = String(p);
      if (s.indexOf("c:") === 0) { if (cldOn()) await cldRemove(s.slice(2)); }
      else if (s.indexOf("b:") === 0) { if (b2On()) await b2Remove(s.slice(2)); }
      else sb.push(s);
    }
  }
  await sbRemove(sb);
}
async function remoteSize(url) {
  try {
    const r = await fetch(url, { method: "HEAD" });
    if (!r.ok) return -1;
    return Number(r.headers.get("content-length")) || 1;
  } catch (e) { return -1; }
}

// ---------- shaping ----------
function shapeMedia(m) {
  return (Array.isArray(m) ? m : []).slice(0, 4).map((x) => {
    const o = { t: x.t === "video" ? "video" : "image", url: refUrl(x.p) };
    if (x.poster) o.poster = refUrl(x.poster);
    if (x.w) o.w = Number(x.w) || 0; if (x.h) o.h = Number(x.h) || 0; if (x.d) o.d = Number(x.d) || 0;
    return o;
  });
}
// v15.35: a paid post the viewer hasn't unlocked: only what kind of media it has, never the links
function lockedMedia(m) {
  return (Array.isArray(m) ? m : []).slice(0, 4).map((x) => { const o = { t: x.t === "video" ? "video" : "image", lock: 1 }; if (x.w) o.w = Number(x.w) || 0; if (x.h) o.h = Number(x.h) || 0; if (x.d) o.d = Number(x.d) || 0; return o; });
}
function shapePost(r, users, me, admin, liked, unlocked) {
  const uid = String(r.user_id), u = users[uid];
  const price = Number(r.price) || 0, mine = uid === String(me), open = !price || mine || admin || !!unlocked;
  const p = {
    id: Number(r.id), u: L.userHash(uid), name: L.displayName(u), photo: (u && u.photo_url) || "",
    text: String(r.text || ""), media: open ? shapeMedia(r.media) : lockedMedia(r.media), at: r.created_at,
    sens: Number(r.sens) || 0, price: price, locked: !open, paid: !!unlocked,
    views: Number(r.view_count) || 0, likes: Number(r.like_count) || 0, comments: Number(r.comment_count) || 0, gifts: Number(r.gift_count) || 0, coins: Number(r.gift_coins) || 0,
    liked: !!liked, mine: uid === String(me)
  };
  if (u && u.pv) p.pv = u.pv;
  if (admin) { p.uid = uid; p.reports = Number(r.report_count) || 0; }
  return p;
}
async function withAuthors(rows, likedIds, me, admin, unlockedIds) {
  rows = (rows || []).filter(Boolean);
  if (!rows.length) return [];
  if (rows.some((r) => JSON.stringify(r.media || []).indexOf('"b:') >= 0)) await b2Dl();
  const users = await L.usersById(rows.map((r) => r.user_id));
  const liked = new Set((likedIds || []).map(Number)), un = new Set((unlockedIds || []).map(Number));
  return rows.map((r) => shapePost(r, users, me, admin, liked.has(Number(r.id)), un.has(Number(r.id))));
}
async function uidFromHash(h) {
  if (!/^[0-9a-f]{12}$/.test(h)) return null;
  const d = await db("authors");
  for (const id of (d.ids || [])) if (L.userHash(id) === h) return id;
  return null;
}
async function notify(chatId, text) {
  const t = L.env("BOT_TOKEN"); if (!t) return;
  try { await fetch("https://api.telegram.org/bot" + t + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: Number(chatId), text: text, disable_web_page_preview: true }) }); } catch (e) {}
}

module.exports = async (req, res) => {
  try {
    if (!L.guard(req, res, ["GET", "POST"])) return;
    if (!L.configured()) return L.fail(res, 500, "Posts are not set up yet. Missing in Vercel: " + L.missingEnv().join(", "));
    const me = L.authUid(req);
    if (!me) return L.fail(res, 401, "Please log in with Telegram.");
    const admin = L.isAdmin(me);

    if (req.method === "GET") {
      const q = L.query(req);
      const view = String(q.view || "");
      if (view === "mygifts") {   // v15.25: Profile → My Gifts — every kept gift is its own tile; the sender shows when it is opened
        const bf = /^\d{1,18}$/.test(String(q.before || "")) ? q.before : undefined;
        const d = await db("mygifts", { me: me, before: bf });
        const rows = d.rows || [];
        const users = await L.usersById(rows.map((r) => r.from_id));
        const gi = (id) => GIFTS.find((x) => x.id === id) || { emoji: "🎁", name: "Gift" };
        return L.json(res, 200, { ok: true, count: Number(d.count) || 0, value: Number(d.value) || 0, more: rows.length >= 50, gifts: rows.map((r) => { const u = users[String(r.from_id)], g = gi(r.gift); return { id: Number(r.id), post: Number(r.post_id), u: L.userHash(String(r.from_id)), name: L.displayName(u), photo: (u && u.photo_url) || "", pv: u && u.pv, gid: r.gift, emoji: g.emoji, gift: g.name, coins: Number(r.coins) || 0, value: Number(r.value) || 0, conv: Number(r.conv) || 0, at: r.created_at }; }) });
      }
      if (view === "user") {   // v15.31: someone's profile extras — @username, active promoted groups, kept gifts
        const uid = await uidFromHash(String(q.u || ""));
        if (!uid) return L.json(res, 200, { ok: true, username: "", groups: [], gifts: [], gcount: 0 });
        const [gd, md, ur] = await Promise.all([db("ugroups", { uid: uid }).catch(() => ({})), db("mygifts", { me: uid }).catch(() => ({})), L.sb("gc_users?select=username&id=eq." + uid + "&limit=1").catch(() => [])]);
        const rows = md.rows || [];
        const users = await L.usersById(rows.map((r) => r.from_id));
        const gi = (id) => GIFTS.find((x) => x.id === id) || { emoji: "🎁", name: "Gift" };
        return L.json(res, 200, { ok: true, username: (ur && ur[0] && ur[0].username) || "", groups: gd.groups || [], gcount: Number(md.count) || 0,
          gifts: rows.map((r) => { const u = users[String(r.from_id)], g = gi(r.gift); return { id: Number(r.id), u: L.userHash(String(r.from_id)), name: L.displayName(u), photo: (u && u.photo_url) || "", pv: u && u.pv, gid: r.gift, emoji: g.emoji, gift: g.name, at: r.created_at }; }) });
      }
      if (view === "gifts") {
        const out = { ok: true, gifts: GIFTS };
        if (/^\d{1,18}$/.test(String(q.id || ""))) {
          const rows = (await db("gifts", { id: q.id })).rows || [];
          const users = await L.usersById(rows.map((r) => r.from_id));
          out.sent = rows.map((r) => { const u = users[String(r.from_id)]; const g = GIFTS.find((x) => x.id === r.gift); return { u: L.userHash(String(r.from_id)), name: L.displayName(u), photo: (u && u.photo_url) || "", pv: u && u.pv, emoji: g ? g.emoji : "🎁", gift: g ? g.name : r.gift, coins: r.coins, at: r.created_at }; });
        }
        return L.json(res, 200, out);
      }
      if (view === "comments") {
        const id = String(q.id || "");
        if (!/^\d{1,18}$/.test(id)) return L.fail(res, 400, "Bad post.");
        const [cd, pd] = await Promise.all([db("comments", { id: id, me: me }), db("get", { id: id })]);
        const post = pd.row;
        if (!post) return L.fail(res, 404, "This post was deleted.");
        const rows = cd.rows || [];
        const users = await L.usersById(rows.map((r) => r.user_id));
        const ownPost = String(post.user_id) === String(me), cl = new Set((cd.liked || []).map(Number));
        return L.json(res, 200, { ok: true, comments: rows.map((r) => {
          const uid = String(r.user_id), u = users[uid];
          const c = { id: Number(r.id), u: L.userHash(uid), name: L.displayName(u), photo: (u && u.photo_url) || "", text: String(r.text || ""), at: r.created_at, mine: uid === String(me), can: uid === String(me) || admin,
            r: r.reply_to ? Number(r.reply_to) : 0, likes: Number(r.like_count) || 0, liked: cl.has(Number(r.id)) };
          if (u && u.pv) c.pv = u.pv;
          return c;
        }) });
      }
      if (q.id !== undefined) {
        const id = String(q.id || "");
        if (!/^\d{1,18}$/.test(id)) return L.fail(res, 400, "Bad post.");
        const d = await db("get", { id: id, me: me });
        if (!d.row) return L.fail(res, 404, "This post was deleted.");
        return L.json(res, 200, { ok: true, post: (await withAuthors([d.row], d.liked ? [d.row.id] : [], me, admin, d.unlocked ? [d.row.id] : []))[0] });
      }
      const f = { me: me, limit: PAGE };
      if (/^\d{1,18}$/.test(String(q.before || ""))) f.before = q.before;
      if (q.mine) f.uid = me;   // v15.22: Profile → My posts
      else if (q.u) { const uid = await uidFromHash(String(q.u)); if (!uid) return L.json(res, 200, { ok: true, posts: [], more: false, me: L.userHash(me) }); f.uid = uid; }
      const d = await db("feed", f);
      const rows = d.rows || [];
      return L.json(res, 200, { ok: true, me: L.userHash(me), more: rows.length === PAGE, posts: await withAuthors(rows, d.liked, me, admin, d.unlocked) });
    }

    // ---------- POST ----------
    let b;
    try { b = await L.body(req, 60000); } catch (e) { return L.fail(res, 413, "Too big."); }
    const action = String(b.action || "");

    if (action === "upload") {
      const kind = String(b.kind || ""), type = String(b.type || "").toLowerCase(), size = Number(b.size) || 0;
      const types = kind === "video" ? VID_TYPES : IMG_TYPES;
      if (["image", "video", "poster"].indexOf(kind) < 0 || types.indexOf(type) < 0) return L.fail(res, 400, kind === "video" ? "Use an MP4 / WebM / MOV video." : "Use a JPG / PNG / WebP photo.");
      const max = kind === "video" ? (admin ? ADMIN_VIDEO_MAX : VIDEO_MAX) : kind === "poster" ? POSTER_MAX : IMG_MAX;
      if (!(size > 0) || size > max) return L.fail(res, 400, kind === "video" ? "Video is too big (max " + (admin ? 500 : 50) + " MB). Try a shorter or lower-quality video." : "Photo is too big.");
      if (kind === "video" && !(Number(b.duration) > 0 && (admin || Number(b.duration) <= VIDEO_SEC + 1))) return L.fail(res, 400, "Videos can be up to 3 minutes.");
      try {
        if (kind !== "video" && cldOn() && !b.nocld) return L.json(res, 200, Object.assign({ ok: true }, cldUpload(me)));
        if (kind === "video" && b2On() && !b.nob2) return L.json(res, 200, Object.assign({ ok: true }, await b2Upload(me, type)));
      } catch (e) { console.error("upload sign", e && e.message); if (kind === "video") return L.fail(res, 503, String(e && e.message || "Video upload is not available right now.")); }
      const path = "u" + me + "/" + rid() + "." + EXT[type];
      try { return L.json(res, 200, { ok: true, via: "sb", path: path, url: await sbSign(path) }); }
      catch (e) { console.error("sb sign", e && e.message); return L.fail(res, 503, "Upload is not available right now."); }
    }

    if (action === "post") {
      const text = L.cleanText(b.text).replace(/\n{4,}/g, "\n\n\n");
      if (text.length > TEXT_MAX) return L.fail(res, 400, "Post is too long (max " + TEXT_MAX + " characters).");
      if (!admin && text && L.hasBanned(text)) return L.fail(res, 400, "This post has words that are not allowed here.");
      const raw = Array.isArray(b.media) ? b.media : [];
      const vids = raw.filter((m) => m && m.t === "video"), imgs = raw.filter((m) => m && m.t === "image");
      if (raw.length !== vids.length + imgs.length || vids.length > 1 || imgs.length > 4 || (vids.length && imgs.length)) return L.fail(res, 400, "A post can have up to 4 photos or 1 video.");
      if (!text && !raw.length) return L.fail(res, 400, "Write something or add a photo / video.");
      const media = [];
      for (const m of raw) {
        if (!okRef(m.p, me) || (m.poster && !okRef(m.poster, me))) return L.fail(res, 400, "Upload failed. Please try again.");
        if (m.t === "image" && String(m.p).indexOf("b:") === 0) return L.fail(res, 400, "Upload failed. Please try again.");
        if (String(m.p).indexOf("b:") === 0) await b2Dl();
        const size = await remoteSize(refUrl(m.p, true));
        if (size <= 0) return L.fail(res, 400, "Upload didn't finish. Please try again.");
        if (size > (m.t === "video" ? (admin ? ADMIN_VIDEO_MAX : VIDEO_MAX) : IMG_MAX)) { await removeMedia([m]); return L.fail(res, 400, "File is too big."); }
        const d = Number(m.d) || 0;
        if (m.t === "video" && !admin && d > VIDEO_SEC + 1) { await removeMedia([m]); return L.fail(res, 400, "Videos can be up to 3 minutes."); }
        const o = { t: m.t, p: m.p };
        if (m.poster) o.poster = m.poster;
        if (Number(m.w) > 0) o.w = Math.round(Number(m.w)); if (Number(m.h) > 0) o.h = Math.round(Number(m.h)); if (d > 0) o.d = Math.round(d);
        media.push(o);
      }
      if (!admin) {
        if (tooFast(last.post, me, POST_GAP_MS)) return L.fail(res, 429, "Slow down a little — wait a few seconds before posting again.");
        const c = await db("count24", { uid: me });
        if (c.count >= POSTS_PER_DAY) return L.fail(res, 429, "You can post up to " + POSTS_PER_DAY + " times a day.");
      }
      const sens = !!b.sens, price = Math.floor(Number(b.price) || 0);
      if (price < 0 || price > PRICE_MAX) return L.fail(res, 400, "Price can be 1 to " + PRICE_MAX + " City Coins.");
      if (price && !media.length) return L.fail(res, 400, "Add a photo or video to sell it.");
      const ins = await db("create", { uid: me, text: text, media: media, sens: sens, price: price });
      if (!ins.row) return L.fail(res, 500, "Post was not saved. Please try again.");
      return L.json(res, 200, { ok: true, post: (await withAuthors([ins.row], [], me, admin))[0] });
    }

    if (action === "views") {   // v15.18: posts this person saw in the feed (counted once per person)
      const ids = (Array.isArray(b.ids) ? b.ids : []).map((x) => String(x)).filter((x) => /^\d{1,18}$/.test(x)).slice(0, 30);
      if (!ids.length) return L.json(res, 200, { ok: true, views: {} });
      const d = await db("views", { ids: ids, me: me });
      return L.json(res, 200, { ok: true, views: d.views || {} });
    }

    if (action === "gconvert") {   // v15.25: convert one kept gift to City Coins
      const gid = String(b.gid || "");
      if (!/^\d{1,18}$/.test(gid)) return L.fail(res, 400, "Bad gift.");
      const r = await db("gconvert", { me: me, gid: gid });
      if (!r.ok) return L.fail(res, r._status || 500, r.message || "Couldn't convert. Please try again.");
      return L.json(res, 200, { ok: true, coins: Number(r.coins) || 0, already: !!r.already, balance: r.balance });
    }

    const id = String(b.id || "");
    if (!/^\d{1,18}$/.test(id)) return L.fail(res, 400, "Bad post.");

    if (action === "unlock") {   // v15.35: pay to see a paid post
      const r = await db("unlock", { id: id, me: me });
      if (!r.ok) return L.json(res, r._status || 502, { ok: false, message: r.message || "Couldn't unlock. Please try again.", error: r.error, balance: r.balance });
      if (r.paid > 0 && r.owner) {
        const users = await L.usersById([me]);
        await notify(r.owner, "🔓 " + L.displayName(users[String(me)]) + " paid " + r.paid + " City Coins to see your Group City post. You got " + (r.received != null ? r.received : r.paid) + " City Coins.");
      }
      const post = (await withAuthors([r.row], [], me, admin, [r.row.id]))[0];
      return L.json(res, 200, { ok: true, post: post, balance: r.balance });
    }

    if (action === "report") {   // v15.35: anyone but the poster; 3 reports put the 18+ cover on
      const p = (await db("get", { id: id })).row;
      if (!p) return L.fail(res, 404, "This post was deleted.");
      if (String(p.user_id) === String(me)) return L.fail(res, 400, "You can't report your own post.");
      const r = await db("report", { id: id, me: me });
      const n = Number(r.row && r.row.report_count) || 0;
      if (r.fresh && n === REPORTS_HIDE) {
        const why = String(b.why || "").slice(0, 40);
        for (const a of L.adminIds()) await notify(a, "🚩 A Group City post got " + n + " reports" + (why ? " (" + why + ")" : "") + " and is now behind the 18+ cover. Open it: https://t.me/" + String(L.env("BOT_USERNAME") || "GroupCity_Bot").replace(/^@/, "") + "?startapp=post_" + id);
      }
      return L.json(res, 200, { ok: true, id: Number(id), sens: Number(r.row && r.row.sens) || 0 });
    }

    if (action === "sens") {   // v15.35: 18+ cover on / off — the poster (own mark) or an admin
      const p = (await db("get", { id: id })).row;
      if (!p) return L.fail(res, 404, "This post was deleted.");
      const own = String(p.user_id) === String(me), on = b.on !== false;
      if (!own && !admin) return L.fail(res, 403, "Only the poster or an admin can change this.");
      if (!admin && !on && Number(p.sens) === 2) return L.fail(res, 403, "An admin marked this post 18+.");
      const r = await db("sens", { id: id, sens: on ? (admin && !own ? 2 : 1) : 0 });
      return L.json(res, 200, { ok: true, id: Number(id), sens: Number(r.row && r.row.sens) || 0 });
    }

    if (action === "uncomment") {
      const c = (await db("getcomment", { id: id })).row;
      if (!c) return L.json(res, 200, { ok: true, id: Number(id) });
      if (c.user_id !== String(me) && !admin) return L.fail(res, 403, "You can't delete this comment.");
      const d = await db("uncomment", { id: id });
      return L.json(res, 200, { ok: true, id: Number(id), comments: Number(d.comments) || 0 });
    }

    if (action === "delete") {
      const p = (await db("get", { id: id })).row;
      if (!p) return L.json(res, 200, { ok: true, id: Number(id) });
      if (String(p.user_id) !== String(me) && !admin) return L.fail(res, 403, "You can only delete your own posts.");
      await db("delete", { id: id });
      await removeMedia(p.media);
      return L.json(res, 200, { ok: true, id: Number(id) });
    }

    if (action === "clike") {   // like / unlike a comment (id = comment id)
      const d = await db("clike", { id: id, me: me, on: b.on !== false });
      if (!d.ok) return L.fail(res, d._status || 404, d.message || "This comment was deleted.");
      return L.json(res, 200, { ok: true, id: Number(id), liked: b.on !== false, likes: Number(d.likes) || 0 });
    }

    if (action === "like") {
      const d = await db("like", { id: id, me: me, on: b.on !== false });
      if (!d.ok) return L.fail(res, d._status || 404, d.message || "This post was deleted.");
      return L.json(res, 200, { ok: true, id: Number(id), liked: b.on !== false, likes: Number(d.likes) || 0 });
    }

    if (action === "comment") {
      const text = L.cleanText(b.text).replace(/\n{3,}/g, "\n\n");
      if (!text) return L.fail(res, 400, "Write a comment.");
      if (text.length > COMMENT_MAX) return L.fail(res, 400, "Comment is too long (max " + COMMENT_MAX + " characters).");
      if (!admin && L.hasBanned(text)) return L.fail(res, 400, "This comment has words that are not allowed here.");
      if (!admin && tooFast(last.comment, me, COMMENT_GAP_MS)) return L.fail(res, 429, "Slow down a little.");
      const reply = /^\d{1,18}$/.test(String(b.reply || "")) ? String(b.reply) : "";
      const d = await db("comment", { id: id, me: me, text: text, reply: reply });
      if (!d.ok || !d.row) return L.fail(res, d._status || 500, d.message || "Comment was not saved.");
      const users = await L.usersById([me]), u = users[String(me)];
      const c = { id: Number(d.row.id), u: L.userHash(me), name: L.displayName(u), photo: (u && u.photo_url) || "", text: text, at: d.row.created_at, mine: true, can: true, r: d.row.reply_to ? Number(d.row.reply_to) : 0, likes: 0, liked: false };
      if (u && u.pv) c.pv = u.pv;
      return L.json(res, 200, { ok: true, comment: c, comments: Number(d.comments) || 0 });
    }

    if (action === "gift") {
      const g = GIFTS.find((x) => x.id === String(b.gift || ""));
      if (!g) return L.fail(res, 400, "Choose a gift.");
      const p = (await db("get", { id: id })).row;
      if (!p) return L.fail(res, 404, "This post was deleted.");
      if (String(p.user_id) === String(me)) return L.fail(res, 400, "You can't send a gift to your own post.");
      const ref = /^[A-Za-z0-9_-]{8,40}$/.test(String(b.ref || "")) ? "pg:" + me + ":" + b.ref : "pg:" + me + ":" + crypto.randomBytes(8).toString("hex");
      const r = await db("gift", { id: id, from: me, coins: g.coins, gift: g.id, ref: ref });
      if (!r.ok) return L.json(res, r._status || 502, { ok: false, message: r.message || "Gift failed. Please try again.", error: r.error, balance: r.balance, need: r.error === "balance" ? Math.max(1, g.coins - (Number(r.balance) || 0)) : undefined });
      if (r.added !== false) {
        const users = await L.usersById([me]);
        await notify(p.user_id, g.emoji + " " + L.displayName(users[String(me)]) + " sent you a " + g.name + " on your Group City post! Keep it in Profile → My Gifts, or convert it to " + (r.received != null ? r.received : g.coins) + " City Coins.");
      }
      return L.json(res, 200, { ok: true, id: Number(id), gift: g, balance: r.balance, gifts: Number(r.gifts) || 0, coins: Number(r.coins) || 0 });
    }

    return L.fail(res, 400, "Unknown action.");
  } catch (e) {
    console.error("posts", e && e.message);
    L.fail(res, e && e.status >= 400 && e.status < 600 ? e.status : 500, e && e.status ? String(e.message) : "Server error. Please try again.");
  }
};

module.exports._test = { GIFTS, shapeMedia, okRef, refUrl, cldSign };
module.exports._share = { db, b2Dl, shapeMedia };   // used by api/share.js (link preview page)
