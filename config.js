// Group City website settings. Change these only if you move the bot to another worker or rename the bot.
// Chat/support settings (Supabase keys, bot token) live ONLY in Vercel Environment Variables — never here.
window.GC_CONFIG = {
  API_URL: "https://fetishsocial-telegram-bot.aungwaiyanhtun786.workers.dev", // Cloudflare worker (no / at the end)
  BOT: "GroupCity_Bot",                                                     // bot username, without @
  // Group categories (chips on the Groups page + the picker in Promote). To add one, add it here AND to the
  // worker (CATEGORIES in server.ts, or the Cloudflare variable CATEGORIES = comma list). Names must match exactly.
  CATEGORIES: ["Chatting Group", "Dating Group", "Videos Group"],
  // Reward ads (CleanAds, cleanads.ai). Paste the Rewarded placement id ("pl_...") from your CleanAds app page.
  // Empty = the Reward screen shows "coming soon".
  CLEANADS_PLACEMENT_ID: "" /* off (was pl_Q1kvznHjPi47) */,
  // true = CleanAds free sample ads (for testing, never paid). Set to false after CleanAds approves the app.
  CLEANADS_TEST: false,
  // AdsGram (partner.adsgram.ai → your platform → Reward block). Paste the Reward blockId (numbers only).
  // When this is set, ONLY AdsGram ads are used (Adexium, TADS, CleanAds, Monetag are skipped). Empty = AdsGram off.
  ADSGRAM_BLOCK_ID: "64948", // AdsGram Reward block (2026-12-11). When set, ONLY AdsGram is used (Adexium is skipped).
  // Adexium (adexium.io) = the ONLY ad network now (CleanAds and TADS are off). Coin only after the ad plays to the end.
  // Paste the Placement ID (WID) from your Adexium Telegram Mini App placement. Empty = Adexium off.
  ADEXIUM_WID: "b43030a2-8e0a-4053-9c91-6afe03520db7",
  // true = Adexium test ads on every request (never paid). Keep false for real ads.
  ADEXIUM_DEBUG: false,
  // Monetag (monetag.com → Telegram Mini App → Rewarded Interstitial). Paste the MAIN zone id (numbers only).
  // When this is set, ONLY Monetag ads are used (CleanAds and Adexium are skipped). Empty = Monetag off.
  MONETAG_ZONE: "",
  // TADS (tads.me → Publisher → Widgets, FULLSCREEN). Widget ID (numbers only).
  // When this is set, ONLY TADS ads are used (CleanAds, Adexium, Monetag are skipped). Empty = TADS off.
  TADS_WIDGET_ID: "" /* off (was 13588) */,
  // true = TADS test mode (no real ads, never paid). Keep false for real ads.
  TADS_DEBUG: false,
  // Telegram Mini Apps Analytics (required for Telegram Apps Center). Get both from builders.ton.org → Analytics
  // (or @DataChief_bot). TG_ANALYTICS_APP = your analytics identifier, exact same spelling (case-sensitive).
  // Empty = analytics off.
  TG_ANALYTICS_TOKEN: "",
  TG_ANALYTICS_APP: ""
};
