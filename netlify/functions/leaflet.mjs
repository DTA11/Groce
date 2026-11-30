// Košarica leaflet helper.
//   GET /api/leaflet?list=tus   → current Tuš leaflet PDFs found on tus.si   [{url,title}]
//   GET /api/leaflet?url=<pdf>  → streams a leaflet PDF/image from an allowed store site (browsers can't fetch it directly: CORS)
// Only fetches public leaflet files from the stores below, for the user's own price comparison.
const ALLOWED = ["tus.si", "mercator.si", "spar.si", "hofer.si", "lidl.si", "eurospin.si", "jager.si"];
const LISTS = {
  tus: { page: "https://www.tus.si/aktualno/katalogi-in-revije/", rx: /https?:\/\/(?:www\.)?tus\.si\/app\/uploads\/catalogues\/[^"'\s<>]+?\.pdf|\/app\/uploads\/catalogues\/[^"'\s<>]+?\.pdf/gi, base: "https://www.tus.si" }
};
const UA = { "user-agent": "Mozilla/5.0 (Kosarica personal price tracker)" };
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
