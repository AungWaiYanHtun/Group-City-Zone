// GET /api/share?id=<post id>&a=<t.me app link>
// v15.14: link preview page for a shared post. Facebook / Messenger / Viber / Telegram read the og: tags
// (name, text, photo); a person who opens it is sent on to the post inside the Group City Mini App.
// Public on purpose: it shows only what the feed already shows (name, first 200 characters, first photo / video still).
const L = require("./_lib");
const P = require("./posts")._share;

function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function okApp(a) { return /^https:\/\/t\.me\/[A-Za-z0-9_]{3,64}(\/[A-Za-z0-9_]{1,64})?\?startapp=post_\d{1,18}$/.test(a) ? a : ""; }

module.exports = async (req, res) => {
  const q = L.query(req);
  const id = /^\d{1,18}$/.test(String(q.id || "")) ? String(q.id) : "";
  const bot = String((L.env("BOT_USERNAME") || "GroupCity_Bot")).replace(/^@/, "");
  const app = okApp(String(q.a || "")) || (id ? "https://t.me/" + bot + "?startapp=post_" + id : "https://t.me/" + bot);
  let title = "Group City", desc = "Open this post in Group City on Telegram.", img = "", video = "";
  if (id) {
    try {
      const d = await P.db("get", { id: id });
      if (d && d.row) {
        if (String(JSON.stringify(d.row.media || "")).indexOf("b:") >= 0) await P.b2Dl();
        const users = await L.usersById([String(d.row.user_id)]);
        const name = L.displayName(users[String(d.row.user_id)]) || "Group City";
        const media = P.shapeMedia(d.row.media);
        title = name + " on Group City";
        const t = String(d.row.text || "").replace(/\s+/g, " ").trim();
        desc = t ? (t.length > 200 ? t.slice(0, 200) + "…" : t) : (media.length ? (media[0].t === "video" ? "🎬 Video post" : "📸 Photo post") : desc);
        const m = Number(d.row.price) > 0 || Number(d.row.sens) > 0 ? null : media[0];   // v15.35: paid / 18+ posts show no picture in link previews
        if (!m && media.length && !t) desc = Number(d.row.price) > 0 ? "🔒 Paid post" : "🔞 18+ post";
        if (m) { img = m.t === "video" ? (m.poster || "") : m.url; if (m.t === "video") video = m.url; }
      } else desc = "This post was deleted.";
    } catch (e) { /* show the plain card */ }
  }
  const bot2 = /facebookexternalhit|facebot|telegrambot|twitterbot|whatsapp|viber|slackbot|linkedinbot|discordbot|skypeuripreview|embedly|vkshare|pinterest|googlebot|bingbot/i.test(String(req.headers["user-agent"] || ""));
  const site = "https://" + String(req.headers.host || "");
  const self = site + "/api/share?id=" + encodeURIComponent(id) + (q.a ? "&a=" + encodeURIComponent(app) : "");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="${video ? "video.other" : "article"}">
<meta property="og:site_name" content="Group City">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(self)}">
${img ? `<meta property="og:image" content="${esc(img)}"><meta name="twitter:image" content="${esc(img)}">` : ""}
<meta name="twitter:card" content="${img ? "summary_large_image" : "summary"}">
<meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}">
${bot2 ? "" : `<meta http-equiv="refresh" content="1;url=${esc(app)}">`}
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#120d24;color:#fff;font:16px system-ui,sans-serif;text-align:center}
.c{max-width:420px;padding:24px}img{max-width:100%;max-height:50vh;border-radius:14px;margin:12px 0}a{display:inline-block;margin-top:14px;background:#e5534b;color:#fff;padding:12px 22px;border-radius:24px;text-decoration:none;font-weight:700}</style>
</head><body><div class="c"><h2>${esc(title)}</h2>${img ? `<img src="${esc(img)}" alt="">` : ""}<p>${esc(desc)}</p>
<a href="${esc(app)}">Open in Telegram</a></div>
${bot2 ? "" : `<script>setTimeout(function(){location.replace(${JSON.stringify(app).replace(/</g, "\\u003c")});},600);</script>`}</body></html>`;
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.end(html);
};
