// Group City Posts (v14): photo / video (≤ 3 min) / text posts with Like, Comment and Gift (City Coins).
// Every call needs "Authorization: Bearer <token from /api/login>". Tables + bucket: supabase_update_v14.sql.
//
// GET  /api/posts[?before=<id>][&u=<user hash>]      feed, newest first (20 per page)
// GET  /api/posts?id=<id>                             one post
// GET  /api/posts?view=comments&id=<post id>          comments of a post (oldest first, last 200)
// GET  /api/posts?view=gifts                          the gift list (+ who sent gifts when &id=<post id>)
// POST /api/posts {action:"upload", kind:"image"|"video"|"poster", type, size}   → {path, url} signed upload (PUT the file to url)
// POST /api/posts {action:"post", text, media:[{t, p, poster?, w?, h?, d?}]}     up to 4 photos OR 1 video (≤ 180 s)
// POST /api/posts {action:"delete", id}                own post (admins: any)
// POST /api/posts {action:"like", id, on:true|false}
// POST /api/posts {action:"comment", id, text}
// POST /api/posts {action:"uncomment", id}            own comment, own post's comments, or admin
// POST /api/posts {action:"gift", id, gift, ref}       sender's City Coins → post owner (worker D1, GIFT_KEY)
//
// Env (Vercel): the usual chat ones + GIFT_KEY (same value as the Cloudflare worker's GIFT_KEY) and optionally
// WORKER_URL (default below). Non-admins never receive Telegram IDs (only the opaque `u`).
"use strict";
const crypto = require("node:crypto");
const L = require("./_lib");

const BUCKET = "gc-posts";
const TEXT_MAX = 2000, COMMENT_MAX = 500, PAGE = 20, COMMENTS_MAX = 200;
const IMG_MAX = 8 * 1024 * 1024, VIDEO_MAX = 50 * 1024 * 1024, POSTER_MAX = 600 * 1024, VIDEO_SEC = 180;
const POST_GAP_MS = 20 * 1000, POSTS_PER_DAY = 30, COMMENT_GAP_MS = 2500;
const IMG_TYPES = ["image/jpeg", "image/png", "image/webp"], VID_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
// Gifts: id → [emoji, name, City Coins]. Change freely (the app reads this list from ?view=gifts).
const GIFTS = [
  ["rose", "🌹", "Rose", 5], ["heart", "❤️", "Heart", 10], ["choco", "🍫", "Chocolate", 20],
  ["teddy", "🧸", "Teddy", 50], ["diamond", "💎", "Diamond", 100], ["crown", "👑", "Crown", 500]
].map((g) => ({ id: g[0], emoji: g[1], name: g[2], coins: g[3] }));
const NEED_V14 = "Run supabase_update_v14.sql first (Supabase → SQL Editor).";
const DEFAULT_WORKER = "https://fetishsocial-telegram-bot.aungwaiyanhtun786.workers.dev";
const last = { post: new Map(), comment: new Map() };

function missing(e) { return L.missingTable(e, "gc_post"); }
function sbUrl() { return L.env("SUPABASE_URL").replace(/\/+$/, ""); }
function publicUrl(p) { return sbUrl() + "/storage/v1/object/public/" + BUCKET + "/" + p.split("/").map(encodeURIComponent).join("/"); }
function storageHeaders() {
  const key = L.env("SUPABASE_SERVICE_KEY"), h = { apikey: key, "Content-Type": "application/json" };
  if (/^eyJ/.test(key)) h.Authorization = "Bearer " + key;
  return h;
}
function okPath(p, me) { return typeof p === "string" && new RegExp("^u" + me + "/[0-9a-z]{6,40}\\.(jpg|png|webp|mp4|webm|mov)$").test(p); }
function tooFast(map, uid, gap) {
  const t = map.get(uid) || 0, now = Date.now();
  if (now - t < gap) return true;
  if (map.size > 5000) map.clear();
  map.set(uid, now); return false;
}

// ---------- shaping ----------
function shapeMedia(m) {
  return (Array.isArray(m) ? m : []).slice(0, 4).map((x) => {
    const o = { t: x.t === "video" ? "video" : "image", url: publicUrl(String(x.p || "")) };
    if (x.poster) o.poster = publicUrl(String(x.poster));
    if (x.w) o.w = Number(x.w) || 0; if (x.h) o.h = Number(x.h) || 0; if (x.d) o.d = Number(x.d) || 0;
    return o;
  }).filter((x) => /\/public\/gc-posts\/u\d+\//.test(x.url));
}
function shapePost(r, users, me, admin, liked) {
  const uid = String(r.user_id), u = users[uid];
  const p = {
    id: Number(r.id), u: L.userHash(uid), name: L.displayName(u), photo: (u && u.photo_url) || "",
    text: String(r.text || ""), media: shapeMedia(r.media), at: r.created_at,
    likes: Number(r.like_count) || 0, comments: Number(r.comment_count) || 0, gifts: Number(r.gift_count) || 0, coins: Number(r.gift_coins) || 0,
    liked: !!liked, mine: uid === String(me)
  };
  if (u && u.pv) p.pv = u.pv;
  if (admin) p.uid = uid;
  return p;
}
const COLS = "id,user_id,text,media,like_count,comment_count,gift_count,gift_coins,created_at";
async function withAuthors(rows, me, admin) {
  rows = rows || [];
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [users, likes] = await Promise.all([
    L.usersById(rows.map((r) => r.user_id)),
    L.sb("gc_post_likes?select=post_id&user_id=eq." + me + "&post_id=in.(" + ids.join(",") + ")")
  ]);
  const liked = new Set((likes || []).map((x) => Number(x.post_id)));
  return rows.map((r) => shapePost(r, users, me, admin, liked.has(Number(r.id))));
}
async function getPost(id) {
  const rows = await L.sb("gc_posts?select=" + COLS + "&id=eq." + id + "&limit=1");
  return rows && rows[0];
}
// user hash → Telegram id (only among the users who posted recently; used for "this user's posts")
async function uidFromHash(h) {
  if (!/^[0-9a-f]{12}$/.test(h)) return null;
  const rows = (await L.sb("gc_posts?select=user_id&order=id.desc&limit=1000")) || [];
  const seen = new Set();
  for (const r of rows) { const id = String(r.user_id); if (seen.has(id)) continue; seen.add(id); if (L.userHash(id) === h) return id; }
  return null;
}

// ---------- storage ----------
async function signUpload(path) {
  const r = await fetch(sbUrl() + "/storage/v1/object/upload/sign/" + BUCKET + "/" + path, { method: "POST", headers: storageHeaders(), body: "{}" });
  const t = await r.text();
  if (!r.ok) { const e = new Error("storage " + r.status + ": " + t.slice(0, 200)); e.status = r.status; throw e; }
  const d = JSON.parse(t || "{}");
  if (!d.url) throw new Error("storage: no url");
  return sbUrl() + "/storage/v1" + d.url;
}
async function objectSize(path) {
  try {
    const r = await fetch(publicUrl(path), { method: "HEAD" });
    if (!r.ok) return -1;
    return Number(r.headers.get("content-length")) || 0;
  } catch (e) { return -1; }
}
async function removeObjects(paths) {
  paths = paths.filter(Boolean);
  if (!paths.length) return;
  try { await fetch(sbUrl() + "/storage/v1/object/" + BUCKET, { method: "DELETE", headers: storageHeaders(), body: JSON.stringify({ prefixes: paths }) }); }
  catch (e) { console.error("posts storage delete", e && e.message); }
}
function mediaPaths(m) { const out = []; (Array.isArray(m) ? m : []).forEach((x) => { if (x && x.p) out.push(String(x.p)); if (x && x.poster) out.push(String(x.poster)); }); return out; }

// ---------- gifts: coins move in the worker's D1 ----------
async function workerGift(from, to, coins, ref, note) {
  const key = L.env("GIFT_KEY");
  if (key.length < 16) return { ok: false, status: 503, message: "Gifts are not set up yet (GIFT_KEY)." };
  const base = (L.env("WORKER_URL") || DEFAULT_WORKER).replace(/\/+$/, "");
  let r, d;
  try {
    r = await fetch(base + "/gift/transfer", { method: "POST", headers: { "Content-Type": "application/json", "X-Gift-Key": key }, body: JSON.stringify({ from: Number(from), to: Number(to), coins: coins, ref: ref, note: note }) });
    d = await r.json().catch(() => ({}));
  } catch (e) { return { ok: false, status: 502, message: "Couldn't reach City Coins. Please try again." }; }
  if (!r.ok || !d.ok) return { ok: false, status: r.status === 402 ? 402 : (r.status || 502), message: d.message || "Gift failed. Please try again.", balance: d.balance, error: d.error };
  return d;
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
      if (view === "gifts") {
        const out = { ok: true, gifts: GIFTS };
        if (/^\d{1,18}$/.test(String(q.id || ""))) {
          try {
            const rows = (await L.sb("gc_post_gifts?select=from_id,gift,coins,created_at&post_id=eq." + q.id + "&order=id.desc&limit=50")) || [];
            const users = await L.usersById(rows.map((r) => r.from_id));
            out.sent = rows.map((r) => { const u = users[String(r.from_id)]; const g = GIFTS.find((x) => x.id === r.gift); return { u: L.userHash(String(r.from_id)), name: L.displayName(u), photo: (u && u.photo_url) || "", pv: u && u.pv, emoji: g ? g.emoji : "🎁", gift: g ? g.name : r.gift, coins: r.coins, at: r.created_at }; });
          } catch (e) { if (!missing(e)) throw e; out.sent = []; }
        }
        return L.json(res, 200, out);
      }
      if (view === "comments") {
        const id = String(q.id || "");
        if (!/^\d{1,18}$/.test(id)) return L.fail(res, 400, "Bad post.");
        let rows;
        try { rows = (await L.sb("gc_post_comments?select=id,user_id,text,created_at&post_id=eq." + id + "&order=id.desc&limit=" + COMMENTS_MAX)) || []; }
        catch (e) { if (missing(e)) return L.json(res, 200, { ok: true, comments: [] }); throw e; }
        rows.reverse();
        const post = await getPost(id);
        if (!post) return L.fail(res, 404, "This post was deleted.");
        const users = await L.usersById(rows.map((r) => r.user_id));
        const ownPost = String(post.user_id) === String(me);
        return L.json(res, 200, { ok: true, comments: rows.map((r) => {
          const uid = String(r.user_id), u = users[uid];
          const c = { id: Number(r.id), u: L.userHash(uid), name: L.displayName(u), photo: (u && u.photo_url) || "", text: String(r.text || ""), at: r.created_at, mine: uid === String(me), can: uid === String(me) || ownPost || admin };
          if (u && u.pv) c.pv = u.pv;
          return c;
        }) });
      }
      if (q.id !== undefined) {
        const id = String(q.id || "");
        if (!/^\d{1,18}$/.test(id)) return L.fail(res, 400, "Bad post.");
        let r;
        try { r = await getPost(id); } catch (e) { if (missing(e)) return L.fail(res, 404, "Post not found."); throw e; }
        if (!r) return L.fail(res, 404, "This post was deleted.");
        return L.json(res, 200, { ok: true, post: (await withAuthors([r], me, admin))[0] });
      }
      let path = "gc_posts?select=" + COLS + "&order=id.desc&limit=" + PAGE;
      if (/^\d{1,18}$/.test(String(q.before || ""))) path += "&id=lt." + q.before;
      try {
        if (q.u) { const uid = await uidFromHash(String(q.u)); if (!uid) return L.json(res, 200, { ok: true, posts: [], more: false, me: L.userHash(me) }); path += "&user_id=eq." + uid; }
        const rows = (await L.sb(path)) || [];
        return L.json(res, 200, { ok: true, me: L.userHash(me), more: rows.length === PAGE, posts: await withAuthors(rows, me, admin) });
      } catch (e) {
        if (!missing(e)) throw e;
        const o = { ok: true, posts: [], more: false, me: L.userHash(me) };
        if (admin) o.needSql = NEED_V14;
        return L.json(res, 200, o);
      }
    }

    // ---------- POST ----------
    let b;
    try { b = await L.body(req, 60000); } catch (e) { return L.fail(res, 413, "Too big."); }
    const action = String(b.action || "");

    if (action === "upload") {
      const kind = String(b.kind || ""), type = String(b.type || "").toLowerCase(), size = Number(b.size) || 0;
      const types = kind === "video" ? VID_TYPES : IMG_TYPES;
      if (["image", "video", "poster"].indexOf(kind) < 0 || types.indexOf(type) < 0) return L.fail(res, 400, kind === "video" ? "Use an MP4 / WebM / MOV video." : "Use a JPG / PNG / WebP photo.");
      const max = kind === "video" ? VIDEO_MAX : kind === "poster" ? POSTER_MAX : IMG_MAX;
      if (!(size > 0) || size > max) return L.fail(res, 400, kind === "video" ? "Video is too big (max 50 MB). Try a shorter or lower-quality video." : "Photo is too big.");
      if (kind === "video" && !(Number(b.duration) > 0 && Number(b.duration) <= VIDEO_SEC + 1)) return L.fail(res, 400, "Videos can be up to 3 minutes.");
      const path = "u" + me + "/" + Date.now().toString(36) + crypto.randomBytes(5).toString("hex") + "." + EXT[type];
      let url;
      try { url = await signUpload(path); }
      catch (e) { console.error("posts sign", e && e.message); return L.fail(res, 503, /not.?found|bucket/i.test(String(e && e.message)) ? NEED_V14 : "Upload is not available right now."); }
      return L.json(res, 200, { ok: true, path: path, url: url });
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
        if (!okPath(m.p, me) || (m.poster && !okPath(m.poster, me))) return L.fail(res, 400, "Upload failed. Please try again.");
        const size = await objectSize(m.p);
        if (size <= 0) return L.fail(res, 400, "Upload didn't finish. Please try again.");
        if (size > (m.t === "video" ? VIDEO_MAX : IMG_MAX)) { await removeObjects([m.p]); return L.fail(res, 400, "File is too big."); }
        const d = Number(m.d) || 0;
        if (m.t === "video" && d > VIDEO_SEC + 1) { await removeObjects([m.p, m.poster]); return L.fail(res, 400, "Videos can be up to 3 minutes."); }
        const o = { t: m.t, p: m.p };
        if (m.poster) o.poster = m.poster;
        if (Number(m.w) > 0) o.w = Math.round(Number(m.w)); if (Number(m.h) > 0) o.h = Math.round(Number(m.h)); if (d > 0) o.d = Math.round(d);
        media.push(o);
      }
      if (!admin) {
        if (tooFast(last.post, me, POST_GAP_MS)) return L.fail(res, 429, "Slow down a little — wait a few seconds before posting again.");
        try {
          const since = new Date(Date.now() - 864e5).toISOString();
          const c = await L.sb("gc_posts?select=id&user_id=eq." + me + "&created_at=gt." + L.enc(since) + "&limit=1", { count: true });
          if (c.total >= POSTS_PER_DAY) return L.fail(res, 429, "You can post up to " + POSTS_PER_DAY + " times a day.");
        } catch (e) { if (missing(e)) return L.fail(res, 503, NEED_V14); throw e; }
      }
      let ins;
      try { ins = await L.sb("gc_posts", { method: "POST", prefer: "return=representation", body: [{ user_id: Number(me), text: text, media: media }] }); }
      catch (e) { if (missing(e)) return L.fail(res, 503, NEED_V14); throw e; }
      if (!ins || !ins[0]) return L.fail(res, 500, "Post was not saved. Please try again.");
      return L.json(res, 200, { ok: true, post: (await withAuthors(ins, me, admin))[0] });
    }

    const id = String(b.id || "");
    if (!/^\d{1,18}$/.test(id)) return L.fail(res, 400, "Bad post.");

    if (action === "uncomment") {
      let rows;
      try { rows = await L.sb("gc_post_comments?select=id,user_id,post_id&id=eq." + id + "&limit=1"); } catch (e) { if (missing(e)) return L.fail(res, 503, NEED_V14); throw e; }
      const c = rows && rows[0];
      if (!c) return L.json(res, 200, { ok: true, id: Number(id) });
      if (String(c.user_id) !== String(me) && !admin) {
        const p = await getPost(c.post_id);
        if (!p || String(p.user_id) !== String(me)) return L.fail(res, 403, "You can't delete this comment.");
      }
      await L.sb("gc_post_comments?id=eq." + id, { method: "DELETE", prefer: "return=minimal" });
      const p = await getPost(c.post_id);
      return L.json(res, 200, { ok: true, id: Number(id), comments: p ? Number(p.comment_count) || 0 : 0 });
    }

    let post;
    try { post = await getPost(id); } catch (e) { if (missing(e)) return L.fail(res, 503, NEED_V14); throw e; }
    if (!post) return L.fail(res, 404, "This post was deleted.");

    if (action === "delete") {
      if (String(post.user_id) !== String(me) && !admin) return L.fail(res, 403, "You can only delete your own posts.");
      await L.sb("gc_posts?id=eq." + id, { method: "DELETE", prefer: "return=minimal" });
      await removeObjects(mediaPaths(post.media));
      return L.json(res, 200, { ok: true, id: Number(id) });
    }

    if (action === "like") {
      if (b.on === false) await L.sb("gc_post_likes?post_id=eq." + id + "&user_id=eq." + me, { method: "DELETE", prefer: "return=minimal" });
      else await L.sb("gc_post_likes?on_conflict=post_id,user_id", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: [{ post_id: Number(id), user_id: Number(me) }] });
      const p = await getPost(id);
      return L.json(res, 200, { ok: true, id: Number(id), liked: b.on !== false, likes: p ? Number(p.like_count) || 0 : 0 });
    }

    if (action === "comment") {
      const text = L.cleanText(b.text).replace(/\n{3,}/g, "\n\n");
      if (!text) return L.fail(res, 400, "Write a comment.");
      if (text.length > COMMENT_MAX) return L.fail(res, 400, "Comment is too long (max " + COMMENT_MAX + " characters).");
      if (!admin && L.hasBanned(text)) return L.fail(res, 400, "This comment has words that are not allowed here.");
      if (!admin && tooFast(last.comment, me, COMMENT_GAP_MS)) return L.fail(res, 429, "Slow down a little.");
      const ins = await L.sb("gc_post_comments", { method: "POST", prefer: "return=representation", body: [{ post_id: Number(id), user_id: Number(me), text: text }] });
      const r = ins && ins[0];
      if (!r) return L.fail(res, 500, "Comment was not saved.");
      const users = await L.usersById([me]), u = users[String(me)];
      const p = await getPost(id);
      const c = { id: Number(r.id), u: L.userHash(me), name: L.displayName(u), photo: (u && u.photo_url) || "", text: text, at: r.created_at, mine: true, can: true };
      if (u && u.pv) c.pv = u.pv;
      return L.json(res, 200, { ok: true, comment: c, comments: p ? Number(p.comment_count) || 0 : 0 });
    }

    if (action === "gift") {
      const g = GIFTS.find((x) => x.id === String(b.gift || ""));
      if (!g) return L.fail(res, 400, "Choose a gift.");
      if (String(post.user_id) === String(me)) return L.fail(res, 400, "You can't send a gift to your own post.");
      const ref = /^[A-Za-z0-9_-]{8,40}$/.test(String(b.ref || "")) ? "pg:" + me + ":" + b.ref : "pg:" + me + ":" + crypto.randomBytes(8).toString("hex");
      const users = await L.usersById([me]);
      const fromName = L.displayName(users[String(me)]);
      const r = await workerGift(me, post.user_id, g.coins, ref, g.emoji + " " + g.name + " on a post");
      if (!r.ok) return L.json(res, r.status || 502, { ok: false, message: r.message, error: r.error, balance: r.balance, need: r.error === "balance" ? Math.max(1, g.coins - (Number(r.balance) || 0)) : undefined });
      try { await L.sb("gc_post_gifts?on_conflict=ref", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: [{ ref: ref, post_id: Number(id), from_id: Number(me), to_id: Number(post.user_id), gift: g.id, coins: g.coins }] }); }
      catch (e) { console.error("gift row", e && e.message); }
      if (r.added !== false) await notify(post.user_id, g.emoji + " " + fromName + " sent you a " + g.name + " (+" + g.coins + " City Coins) on your Group City post!");
      const p = await getPost(id);
      return L.json(res, 200, { ok: true, id: Number(id), gift: g, balance: r.balance, gifts: p ? Number(p.gift_count) || 0 : 0, coins: p ? Number(p.gift_coins) || 0 : 0 });
    }

    return L.fail(res, 400, "Unknown action.");
  } catch (e) {
    console.error("posts", e && e.message);
    L.fail(res, 500, "Server error. Please try again.");
  }
};

module.exports._test = { GIFTS, shapeMedia, okPath };
