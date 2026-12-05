// Košarica leaflet helper.
//   GET /api/leaflet?list=tus   → current Tuš leaflet PDFs found on tus.si   [{url,title}]
//   GET /api/leaflet?page=<web page> → reads an online leaflet page: {title, pdfs[], images[], offers[{name,price,reg}]} (PDF links, leaflet page images, product data embedded in the page)
//   GET /api/leaflet?url=<pdf>  → streams a leaflet PDF/image from an allowed store site (browsers can't fetch it directly: CORS)
// Only fetches public leaflet files from the stores below, for the user's own price comparison.
const ALLOWED = ["tus.si", "mercator.si", "spar.si", "hofer.si", "lidl.si", "eurospin.si", "jager.si", "publitas.com"];
const LISTS = {
  tus: { page: "https://www.tus.si/aktualno/katalogi-in-revije/", rx: /https?:\/\/(?:www\.)?tus\.si\/app\/uploads\/catalogues\/[^"'\s<>]+?\.pdf|\/app\/uploads\/catalogues\/[^"'\s<>]+?\.pdf/gi, base: "https://www.tus.si" }
};
const UA = { "user-agent": "Mozilla/5.0 (Kosarica personal price tracker)" };

const PRICE_KEYS = ["price", "currentPrice", "salesPrice", "salePrice", "specialPrice", "actionPrice", "discountedPrice", "priceValue", "lowPrice"];
const REG_KEYS = ["regularPrice", "oldPrice", "originalPrice", "listPrice", "strikePrice", "basePrice", "previousPrice", "priceBefore"];
const NAME_KEYS = ["name", "title", "productName", "fullTitle", "label"];
const allowed = u => { try { const h = new URL(u).hostname; return ALLOWED.some(d => h === d || h.endsWith("." + d)); } catch { return false; } };
const toNum = v => { if (typeof v === "number") return v; if (typeof v === "string" && /^\s*\d{1,4}([.,]\d{1,2})?\s*(€|EUR)?\s*$/i.test(v)) return parseFloat(v.replace(",", ".")); return NaN; };
/* walk any JSON and collect objects that look like an offer: a name plus a price */
function walkOffers(node, out, depth = 0) {
  if (!node || depth > 12) return;
  if (Array.isArray(node)) { node.forEach(n => walkOffers(n, out, depth + 1)); return; }
  if (typeof node !== "object") return;
  const nameKey = NAME_KEYS.find(k => typeof node[k] === "string" && node[k].trim().length >= 3 && node[k].length <= 140);
  let price = NaN, reg = null;
  const offers = node.offers ? (Array.isArray(node.offers) ? node.offers[0] : node.offers) : null;
  for (const src of [node, offers]) { if (!src || typeof src !== "object") continue;
    for (const k of PRICE_KEYS) { const n = toNum(src[k] && typeof src[k] === "object" ? src[k].value : src[k]); if (n > 0.05 && n < 500) { price = n; break; } }
    if (!isNaN(price)) { for (const k of REG_KEYS) { const n = toNum(src[k] && typeof src[k] === "object" ? src[k].value : src[k]); if (n > price) { reg = n; break; } } break; } }
  if (nameKey && !isNaN(price)) out.push({ name: node[nameKey].replace(/\s+/g, " ").trim(), price: +price.toFixed(2), reg: reg ? +reg.toFixed(2) : null });
  for (const k of Object.keys(node)) if (typeof node[k] === "object") walkOffers(node[k], out, depth + 1);
}
export function extractPage(html, baseUrl) {
  const abs = u => { try { return new URL(String(u).replace(/&amp;/g, "&").replace(/\\\//g, "/"), baseUrl).href; } catch { return null; } };
  const title = ((html.match(/<title[^>]*>([^<]*)/i) || [])[1] || "").replace(/\s+/g, " ").trim();
  const pdfs = [...new Set([...html.matchAll(/["'(=]\s*([^"'()\s<>]+?\.pdf(?:\?[^"'()\s<>]*)?)/gi)].map(m => abs(m[1])).filter(u => u && allowed(u)))];
  const imgAll = [...new Set([...html.matchAll(/(?:src|data-src|data-original|content|srcset|href)=["']([^"']+)["']/gi)]
    .flatMap(m => m[1].split(",").map(x => x.trim().split(/\s+/)[0])).map(abs)
    .filter(u => u && allowed(u) && /\.(jpe?g|png|webp)(\?|$)/i.test(u) && (/letak|leaflet|katalog|flyer|flipbook|stran|ponudb|page[-_]?\d/i.test(u) || /publitas\.com\/.+\/pages\//i.test(u))))];
  // Publitas serves every page in several sizes (…-at500.jpg, …-at1600.jpg): keep one file per page, the largest
  const best = new Map();
  for (const u of imgAll) { const k = u.replace(/-at\d+(?=\.)/, ""), w = +((u.match(/-at(\d+)\./) || [])[1] || 0), c = best.get(k); if (!c || w > c.w) best.set(k, { u, w }); }
  const images = [...best.values()].map(x => x.u).slice(0, 80);
  const blobs = [];
  for (const m of html.matchAll(/<script[^>]*(?:type=["']application\/(?:ld\+)?json["']|id=["']__NEXT_DATA__["'])[^>]*>([\s\S]*?)<\/script>/gi)) { try { blobs.push(JSON.parse(m[1])); } catch {} }
  const raw = []; blobs.forEach(b => walkOffers(b, raw));
  const seen = new Set(), offers = raw.filter(o => { const k = o.name.toLowerCase() + o.price; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 1500);
  return { title, pdfs, images, offers };
}
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "access-control-allow-origin": "*" } });

export default async (req) => {
  const q = new URL(req.url).searchParams;
  try {
    if (q.get("list")) {
      const L = LISTS[q.get("list")]; if (!L) return json({ error: "unknown store" }, 400);
      const html = await (await fetch(L.page, { headers: UA })).text();
      const urls = [...new Set((html.match(L.rx) || []).map(u => u.startsWith("http") ? u : L.base + u))];
      const out = urls.map(url => ({ url, title: decodeURIComponent(url.split("/").pop()).replace(/^\d+_/, "").replace(/_[A-Za-z0-9]{5,8}\.pdf$|\.pdf$/, "").replace(/_/g, " ") }));
      out.sort((a, b) => (/akcij/i.test(b.title) - /akcij/i.test(a.title)) || b.url.localeCompare(a.url));
      return json(out);
    }
    if (q.get("page")) {
      const pu = new URL(q.get("page"));
      if (pu.protocol !== "https:" || !allowed(pu.href)) return json({ error: "site not allowed" }, 403);
      const pr = await fetch(pu, { headers: { ...UA, accept: "text/html,application/json" } });
      if (!pr.ok) return json({ error: "store site answered " + pr.status }, 502);
      const ct = pr.headers.get("content-type") || "";
      if (/pdf|image/.test(ct)) return json({ title: "", pdfs: /pdf/.test(ct) ? [pu.href] : [], images: /image/.test(ct) ? [pu.href] : [], offers: [] });
      const html = (await pr.text()).slice(0, 3_000_000);
      return json(extractPage(html, pr.url || pu.href));
    }
    const target = q.get("url"); if (!target) return json({ error: "missing url" }, 400);
    const t = new URL(target);
    if (t.protocol !== "https:" || !ALLOWED.some(d => t.hostname === d || t.hostname.endsWith("." + d))) return json({ error: "site not allowed" }, 403);
    const r = await fetch(t, { headers: UA });
    if (!r.ok) return json({ error: "store site answered " + r.status }, 502);
    const type = r.headers.get("content-type") || "";
    if (!/pdf|image|octet-stream/.test(type)) return json({ error: "not a PDF or image" }, 415);
    return new Response(r.body, { headers: { "content-type": type, "cache-control": "public, max-age=3600" } });
  } catch (e) { return json({ error: String(e.message || e) }, 500); }
};
export const config = { path: "/api/leaflet" };
