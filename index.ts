// procraftskills – ProCraftSkills (Space für Handwerk) · Worker v3 · 17.12.2026 · NICHT deployt
// v3: wie v2 plus Länder-/Regionen-Spalte links, Kategorien, Profilseite je Werkstatt (/#w=<id>), 15 Sprachen,
//     und echtes Hochladen: GET /hochladen (Seite mit Passwort), POST /api/hochladen, GET /api/beitraege, DELETE /api/beitraege/<id>,
//     Fotos unter /u/<datei> – gespeichert im R2-Bucket „BILDER“, Passwort = Geheimnis UPLOAD_KEY.
// v2: neue helle Oberfläche (Vorschau v11 „Sonne“), echte Fotos aus Peru in public/bilder (Cloudflare Static Assets),
//     Werkstätten-Daten in werkstaetten.json (aus shops_peru_fotos.xlsx), neue Adresse GET /api/werkstaetten.
//     Alle Werkstätten stehen auf freigegeben:false – vor dem Start Zustimmung jeder Werkstatt einholen.
// Aufgebaut wie space (1_web/22_space-(Comunity)/dateien/space_v48): ein Worker liefert die App (GET /) und die Schnittstelle.
// Lesen geht ohne Konto, Schreiben braucht Anmeldung (Supabase-Konto). Fehlen die Tabellen noch (SQL nicht gelaufen)
// oder fehlt SUPABASE_URL, zeigt die App die Beispiel-Inhalte aus app.html (Demo) – Schreiben ist dann aus.
//
// Adressen
//   GET  /                       die App (auch /w/<werkstatt>, /p/<id>, /t/<handwerk>, /l/<land> – alles dieselbe App)
//   GET  /api/werkstaetten       Werkstätten aus Peru (Demo: alle; sonst nur freigegeben:true). Bilder liegen unter /bilder/…
//   GET  /info                   Name, Version, was eingerichtet ist (ohne Schlüssel)
//   GET  /api/feed               Beiträge. Filter: ?typ=zeigen|frage|hilfe|kopie|marke &handwerk= &land= &q= &sort=neu|top &vor=<id>
//   GET  /api/zeigen             „Leute zeigen ihre Arbeit“: neueste Zeigen-Beiträge mit Bild (für die Galerie oben)
//   GET  /api/post/<id>          ein Beitrag mit Antworten
//   GET  /api/beleg/<id>         der Beleg zu einem Beitrag: Datum, SHA-256-Prüfsumme über Titel+Text+Bilder, Hinweis
//   POST /api/post               neuer Beitrag  {typ, handwerk, land, titel, text, bilder[], sprache, autor}   – Anmeldung
//   POST /api/post/<id>/antwort  Antwort        {text, sprache, autor}                                       – Anmeldung
//   POST /api/post/<id>/stimme   Stimme an/aus                                                               – Anmeldung
//   POST /api/melden             melden         {art: "post"|"antwort", id, grund}                           – Anmeldung
//   POST /api/uebersetzen        {texte: string[], ziel}  KI-Übersetzung, 30 Tage im Cloudflare-Cache.
//                                Treffer aus dem Cache für alle (auch ohne Konto); neue Übersetzung nur angemeldet,
//                                höchstens UEBERSETZEN_PRO_STUNDE je Konto (Zähler in SQL 1) – wie space v31.
//
// Die Oberfläche (Menüs, Knöpfe, Überschriften) wechselt die Sprache OHNE Anmeldung im Browser (app.html, Wörterbuch,
// gespeichert in localStorage „pcs_lang“). Nur Beiträge selbst gehen über /api/uebersetzen.
//
// Variablen in Cloudflare (Einstellungen → Variablen und Geheimnisse)
//   SUPABASE_URL / SUPABASE_ANON_KEY = Projekt (Vorschlag: „Web Login“ wie space → ein Konto für alle Apps). Ohne: nur Demo.
//   OPENAI_API_KEY    = OpenAI-Schlüssel (Geheimnis) – für Übersetzen + KI-Vorprüfung. Ohne: Übersetzen aus.
//   OPENAI_MODEL      = gpt-4o-mini (Standard, günstig) – Alternative gpt-5-nano
//   DEMO              = 1 → immer Beispiel-Inhalte zeigen
//   ALLOWED_ORIGINS   = optional
//
// Offen für v2 (bewusst noch nicht drin): Anmelden/Schreiben in der Oberfläche (aus space app.html übernehmen),
// Bilder hochladen (R2 oder Supabase Storage), qualifizierter Zeitstempel (eIDAS-TSA, Vertrag nötig), Admin/Moderation wie space v10/v44.

import APP from "./app.html";
import WERKSTAETTEN from "./werkstaetten.json";
import HOCHLADEN from "./hochladen.html";

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  DEMO?: string;
  ALLOWED_ORIGINS?: string;
  BILDER?: any;        // R2-Bucket (Binding „BILDER“) für hochgeladene Fotos und Beiträge
  UPLOAD_KEY?: string; // Passwort für /hochladen (Geheimnis)
}

const VERSION = 3;
const UEBERSETZEN_PRO_STUNDE = 120;

export const SPRACHEN: Record<string, string> = {
  de: "German", en: "English", es: "Spanish (Latin America)", pt: "Brazilian Portuguese", fr: "French", it: "Italian",
  ja: "Japanese", zh: "Simplified Chinese", ko: "Korean", ru: "Russian", ar: "Arabic", hi: "Hindi", tr: "Turkish", nl: "Dutch", pl: "Polish",
  qu: "Southern Quechua", id: "Indonesian", vi: "Vietnamese", uk: "Ukrainian", sv: "Swedish", da: "Danish",
};
const TYPEN = ["zeigen", "frage", "hilfe", "kopie", "marke", "bericht"] as const;
const HANDWERK = ["glas", "textil", "keramik", "faerben", "stickerei", "leder", "silber", "holz", "recht", "export"] as const;

const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']|["']$/g, "").trim();
const sbUrl = (env: Env) => clean(env.SUPABASE_URL).replace(/\/+$/, "");
const sbAnon = (env: Env) => clean(env.SUPABASE_ANON_KEY);
const dbDa = (env: Env) => !!sbUrl(env) && !!sbAnon(env);
const demoAn = (env: Env, url?: URL) => clean(env.DEMO) === "1" || !dbDa(env) || url?.searchParams.get("demo") === "1";

class Fehler extends Error {
  constructor(public status: number, public daten: Record<string, unknown>) { super(String(daten.fehler ?? status)); }
}
class TabelleFehlt extends Error {}

function corsHeaders(request: Request, env: Env): Headers {
  const h = new Headers();
  const origin = request.headers.get("Origin");
  const erlaubt = (env.ALLOWED_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (origin && (erlaubt.includes(origin) || erlaubt.includes("*"))) {
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Vary", "Origin");
    h.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    h.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Upload-Key");
  }
  return h;
}
function json(data: unknown, status: number, extra: Headers, cache = "no-store"): Response {
  const h = new Headers(extra);
  h.set("Content-Type", "application/json; charset=utf-8");
  h.set("Cache-Control", cache);
  return new Response(JSON.stringify(data), { status, headers: h });
}

// ---------- App ----------

function appHtml(env: Env): string {
  const cfg = { version: VERSION, demo: demoAn(env), uebersetzen: !!clean(env.OPENAI_API_KEY), supabaseUrl: sbUrl(env), anonKey: sbAnon(env) };
  const roh = JSON.stringify(cfg).replace(/</g, "\\u003c");
  return APP.replace(/<script id="cfg" type="application\/json">[\s\S]*?<\/script>/, `<script id="cfg" type="application/json">${roh}</script>`);
}

// ---------- Supabase ----------

async function nutzer(env: Env, token: string): Promise<{ id: string }> {
  const res = await fetch(`${sbUrl(env)}/auth/v1/user`, { headers: { apikey: sbAnon(env), Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Fehler(401, { fehler: "anmeldung", hinweis: "Anmeldung nötig oder abgelaufen" });
  const u = (await res.json()) as { id?: string };
  if (!u?.id) throw new Fehler(401, { fehler: "anmeldung" });
  return { id: u.id };
}
function tokenAus(request: Request): string {
  const m = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}
async function sb(env: Env, pfad: string, init: RequestInit = {}, token?: string): Promise<unknown> {
  const h = new Headers(init.headers);
  h.set("apikey", sbAnon(env));
  if (token) h.set("Authorization", `Bearer ${token}`);
  else if (sbAnon(env).startsWith("eyJ")) h.set("Authorization", `Bearer ${sbAnon(env)}`);
  if (init.body) h.set("Content-Type", "application/json");
  const res = await fetch(`${sbUrl(env)}/rest/v1/${pfad}`, { ...init, headers: h });
  if (res.status === 404 || res.status === 400) {
    const t = await res.text();
    const dbm = t.match(/"message"\s*:\s*"(pcs_[a-z_]+)"/);
    if (dbm) throw new Fehler(dbm[1] === "pcs_zu_viel" ? 429 : 400, { fehler: dbm[1].replace(/^pcs_/, "") });
    if (/PGRST205|PGRST202|42P01|42883|does not exist|Could not find/i.test(t)) throw new TabelleFehlt();
    throw new Fehler(400, { fehler: "Anfrage abgelehnt", details: t.slice(0, 200) });
  }
  if (res.status === 401 || res.status === 403) throw new Fehler(403, { fehler: "nicht_erlaubt" });
  if (!res.ok) throw new Fehler(502, { fehler: "Datenbank gerade nicht erreichbar" });
  const t = await res.text();
  return t ? JSON.parse(t) : null;
}

// ---------- Eingaben ----------

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\u0000/g, "").trim().slice(0, max) : "");
const aus = <T extends string>(v: unknown, liste: readonly T[]): T | null =>
  typeof v === "string" && (liste as readonly string[]).includes(v) ? (v as T) : null;
const land = (v: unknown) => (typeof v === "string" && /^[a-z]{2}$/.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null);
const zahlId = (v: string | null | undefined) => (v && /^\d{1,12}$/.test(v) ? v : null);
const bilder = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string" && /^https:\/\/[^\s"'<>]{8,500}$/.test(x)).slice(0, 6) as string[] : [];
async function body(request: Request): Promise<Record<string, unknown>> {
  try { return (await request.json()) as Record<string, unknown>; } catch { throw new Fehler(400, { fehler: "kein JSON" }); }
}
async function sha256(t: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- Lesen ----------

const POST_FELDER = "id,typ,handwerk,land,titel,text,bilder,sprache,autor,geloest,stimmen,antworten,erstellt,beleg_hash";

async function feed(url: URL, env: Env, cors: Headers): Promise<Response> {
  if (demoAn(env, url)) return json({ demo: true, posts: [] }, 200, cors);
  const q = [`select=${POST_FELDER}`, "versteckt=is.false", "limit=30"];
  const typ = aus(url.searchParams.get("typ"), TYPEN); if (typ) q.push(`typ=eq.${typ}`);
  const hw = aus(url.searchParams.get("handwerk"), HANDWERK); if (hw) q.push(`handwerk=eq.${hw}`);
  const l = land(url.searchParams.get("land")); if (l) q.push(`land=eq.${l}`);
  const vor = zahlId(url.searchParams.get("vor")); if (vor) q.push(`id=lt.${vor}`);
  const such = text(url.searchParams.get("q"), 60).replace(/[,()*%]/g, " ").trim();
  if (such) q.push(`or=(titel.ilike.*${encodeURIComponent(such)}*,text.ilike.*${encodeURIComponent(such)}*)`);
  q.push(url.searchParams.get("sort") === "top" ? "order=stimmen.desc,id.desc" : "order=id.desc");
  try {
    return json({ demo: false, posts: await sb(env, `pcs_posts?${q.join("&")}`) }, 200, cors);
  } catch (e) {
    if (e instanceof TabelleFehlt) return json({ demo: true, posts: [] }, 200, cors);
    throw e;
  }
}

async function zeigen(url: URL, env: Env, cors: Headers): Promise<Response> {
  if (demoAn(env, url)) return json({ demo: true, werke: [] }, 200, cors);
  try {
    const p = (await sb(env, `pcs_posts?select=id,titel,autor,land,handwerk,bilder,erstellt&typ=eq.zeigen&versteckt=is.false&bilder=neq.{}&order=id.desc&limit=7`)) as unknown[];
    return json({ demo: false, werke: p }, 200, cors, "public, max-age=60");
  } catch (e) {
    if (e instanceof TabelleFehlt) return json({ demo: true, werke: [] }, 200, cors);
    throw e;
  }
}

async function einPost(id: string, env: Env, cors: Headers): Promise<Response> {
  try {
    const p = (await sb(env, `pcs_posts?select=${POST_FELDER}&id=eq.${id}&versteckt=is.false`)) as unknown[];
    if (!p.length) return json({ fehler: "weg" }, 404, cors);
    const a = await sb(env, `pcs_antworten?select=id,text,sprache,autor,beste,erstellt&post_id=eq.${id}&versteckt=is.false&order=id.asc&limit=200`);
    return json({ post: p[0], antworten: a }, 200, cors);
  } catch (e) {
    if (e instanceof TabelleFehlt) return json({ demo: true }, 200, cors);
    throw e;
  }
}

// Beleg: was gezeigt wurde (Prüfsumme) und wann (Zeit aus der Datenbank, nicht aus dem Browser)
async function beleg(id: string, env: Env, cors: Headers): Promise<Response> {
  const p = (await sb(env, `pcs_posts?select=id,titel,autor,land,erstellt,beleg_hash,bilder&id=eq.${id}`)) as Record<string, unknown>[];
  if (!p.length) return json({ fehler: "weg" }, 404, cors);
  return json({
    ...p[0],
    verfahren: "SHA-256 über JSON [titel, text, bilder] beim Speichern; Zeit = Datenbank-Zeit (UTC)",
    hinweis: "Beleg über Inhalt und Zeitpunkt. Ersetzt keine Eintragung. Allgemeine Info, keine Rechtsberatung.",
  }, 200, cors, "public, max-age=3600");
}

// ---------- Schreiben ----------

async function schreiber(request: Request, env: Env): Promise<string> {
  if (demoAn(env)) throw new Fehler(503, { fehler: "demo", hinweis: "Noch Beispiel-Modus – Schreiben ist aus." });
  const token = tokenAus(request);
  if (!token) throw new Fehler(401, { fehler: "anmeldung" });
  await nutzer(env, token);
  return token;
}

async function neuerPost(request: Request, env: Env, cors: Headers): Promise<Response> {
  const token = await schreiber(request, env);
  const b = await body(request);
  if (typeof b.hp === "string" && b.hp) throw new Fehler(400, { fehler: "Abgelehnt" }); // Honigtopf wie space
  const typ = aus(b.typ, TYPEN), hw = aus(b.handwerk, HANDWERK);
  const titel = text(b.titel, 160), inhalt = text(b.text, 8000), bl = bilder(b.bilder);
  if (!typ || !hw || titel.length < 4) throw new Fehler(400, { fehler: "Titel, Art und Handwerk fehlen" });
  const row = {
    typ, handwerk: hw, land: land(b.land), titel, text: inhalt, bilder: bl,
    sprache: aus(b.sprache, Object.keys(SPRACHEN)) ?? "es", autor: text(b.autor, 40).replace(/[<>"'`]/g, "") || "Werkstatt",
    beleg_hash: await sha256(JSON.stringify([titel, inhalt, bl])),
  };
  const r = await sb(env, "pcs_posts", { method: "POST", body: JSON.stringify(row), headers: { Prefer: "return=representation" } }, token);
  return json({ ok: true, post: (r as unknown[])[0] }, 201, cors);
}

async function neueAntwort(request: Request, env: Env, cors: Headers, postId: string): Promise<Response> {
  const token = await schreiber(request, env);
  const b = await body(request);
  const t = text(b.text, 5000);
  if (t.length < 2) throw new Fehler(400, { fehler: "Text fehlt" });
  await sb(env, "pcs_antworten", { method: "POST", body: JSON.stringify({ post_id: Number(postId), text: t, sprache: aus(b.sprache, Object.keys(SPRACHEN)) ?? "es", autor: text(b.autor, 40) || "member" }) }, token);
  return json({ ok: true }, 201, cors);
}

async function stimme(request: Request, env: Env, cors: Headers, postId: string): Promise<Response> {
  const token = await schreiber(request, env);
  const r = await sb(env, "rpc/pcs_stimme", { method: "POST", body: JSON.stringify({ p_post: Number(postId) }) }, token);
  return json({ ok: true, an: r }, 200, cors);
}

async function melden(request: Request, env: Env, cors: Headers): Promise<Response> {
  const token = await schreiber(request, env);
  const b = await body(request);
  const art = aus(b.art, ["post", "antwort"] as const), id = zahlId(String(b.id ?? ""));
  const grund = aus(b.grund, ["beleidigung", "hass", "spam", "illegal", "gewalt_sex", "rechte", "kopie", "sonstiges"] as const);
  if (!art || !id || !grund) throw new Fehler(400, { fehler: "Ungültig" });
  await sb(env, "pcs_meldungen", { method: "POST", body: JSON.stringify({ art, ziel_id: Number(id), grund, text: text(b.text, 1000) }) }, token);
  return json({ ok: true }, 201, cors);
}

// ---------- Übersetzen (wie space v31: Cache für alle, neu nur angemeldet + Bremse) ----------

async function uebersetzen(request: Request, env: Env, cors: Headers): Promise<Response> {
  const key = clean(env.OPENAI_API_KEY);
  if (!key) return json({ fehler: "uebersetzen_aus" }, 503, cors);
  const b = await body(request);
  const ziel = typeof b.ziel === "string" && SPRACHEN[b.ziel] ? b.ziel : null;
  const texte = Array.isArray(b.texte) ? b.texte.filter((x) => typeof x === "string").slice(0, 12).map((x) => (x as string).slice(0, 5000)) : [];
  if (!ziel || !texte.length) return json({ fehler: "Ungültig" }, 400, cors);
  if (texte.join("").length > 20000) return json({ fehler: "Zu viel Text" }, 413, cors);

  const cache = (caches as unknown as { default: Cache }).default;
  const ck = new Request(`https://pcs-cache.invalid/ue/${ziel}/${await sha256(JSON.stringify(texte))}`);
  const hit = await cache.match(ck);
  if (hit) return json({ ...(await hit.json() as object), cache: true }, 200, cors);

  const token = tokenAus(request);
  if (!token) return json({ fehler: "anmeldung", hinweis: "Zum Übersetzen neuer Beiträge bitte anmelden." }, 401, cors);
  await nutzer(env, token);
  try { await sb(env, "rpc/pcs_uebersetzen_zaehlen", { method: "POST", body: JSON.stringify({ p_max: UEBERSETZEN_PRO_STUNDE }) }, token); }
  catch (e) { if (!(e instanceof TabelleFehlt)) throw e; }

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: clean(env.OPENAI_MODEL) || "gpt-4o-mini",
      store: false, temperature: 0.2, max_tokens: 4000,
      response_format: { type: "json_schema", json_schema: { name: "uebersetzung", strict: true, schema: {
        type: "object", additionalProperties: false, required: ["texte"],
        properties: { texte: { type: "array", items: { type: "string" } } } } } },
      messages: [
        { role: "system", content: `Translate each string of the JSON array into ${SPRACHEN[ziel]}. Craft community posts (weaving, glass, ceramics, dyeing, embroidery): keep craft terms in indigenous languages (e.g. Quechua, Maya words), names, places, numbers and units unchanged. Keep tone and line breaks. Same number of strings, same order. Translate only.` },
        { role: "user", content: JSON.stringify(texte) },
      ],
    }),
  });
  if (!res.ok) throw new Fehler(502, { fehler: "Übersetzung gerade nicht erreichbar" });
  const d = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  let out: string[] = [];
  try { out = (JSON.parse(d.choices?.[0]?.message?.content ?? "{}") as { texte?: string[] }).texte ?? []; } catch { /* leer */ }
  if (out.length !== texte.length) throw new Fehler(502, { fehler: "Übersetzung unvollständig" });
  const erg = { ziel, texte: out.map((x) => String(x).slice(0, 8000)) };
  await cache.put(ck, new Response(JSON.stringify(erg), { headers: { "Cache-Control": "public, max-age=2592000", "Content-Type": "application/json" } }));
  return json(erg, 200, cors);
}


// ---------- Hochladen (v3): Fotos + Beiträge in R2, ohne Datenbank ----------
// R2-Schlüssel: u/<zeit>-<zufall>.jpg (Fotos) und b/<umgekehrte zeit>-<id>.json (Beiträge, neueste zuerst gelistet)
const MAX_FOTOS = 8, MAX_BYTES = 6 * 1024 * 1024;
const BILDTYPEN: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
function r2(env: Env) { if (!env.BILDER) throw new Fehler(503, { fehler: "r2_fehlt", hinweis: "R2-Bucket „BILDER“ ist noch nicht verbunden (wrangler.toml / Cloudflare)." }); return env.BILDER; }
function schluesselOk(request: Request, env: Env) {
  const soll = clean(env.UPLOAD_KEY);
  if (!soll) throw new Fehler(503, { fehler: "upload_key_fehlt", hinweis: "Geheimnis UPLOAD_KEY in Cloudflare setzen." });
  const ist = request.headers.get("X-Upload-Key") ?? "";
  if (ist.length !== soll.length || ist !== soll) throw new Fehler(401, { fehler: "passwort", hinweis: "Passwort stimmt nicht." });
}
const kurz = (v: FormDataEntryValue | null, n: number) => (typeof v === "string" ? v : "").trim().slice(0, n);
async function hochladen(request: Request, env: Env, cors: Headers): Promise<Response> {
  schluesselOk(request, env);
  const bucket = r2(env);
  const fd = await request.formData();
  const titel = kurz(fd.get("titel"), 140), text = kurz(fd.get("text"), 4000);
  if (!titel) throw new Fehler(400, { fehler: "titel_fehlt" });
  const dateien = fd.getAll("fotos").filter((f): f is File => typeof f !== "string").slice(0, MAX_FOTOS);
  if (!dateien.length) throw new Fehler(400, { fehler: "foto_fehlt", hinweis: "Mindestens ein Foto." });
  const jetzt = Date.now(), id = `${jetzt.toString(36)}${crypto.randomUUID().slice(0, 6)}`;
  const bilder: string[] = []; const hashTeile: string[] = [titel, text];
  for (const [i, f] of dateien.entries()) {
    const ext = BILDTYPEN[f.type]; if (!ext) throw new Fehler(415, { fehler: "bildtyp", hinweis: "Nur JPG, PNG oder WebP." });
    if (f.size > MAX_BYTES) throw new Fehler(413, { fehler: "zu_gross", hinweis: "Ein Foto ist größer als 6 MB." });
    const daten = await f.arrayBuffer();
    hashTeile.push(await sha256Bytes(daten));
    const key = `u/${id}-${i}.${ext}`;
    await bucket.put(key, daten, { httpMetadata: { contentType: f.type, cacheControl: "public, max-age=31536000, immutable" } });
    bilder.push(`/${key}`);
  }
  const beitrag = {
    id, erstellt: new Date(jetzt).toISOString(), typ: kurz(fd.get("typ"), 20) || "Zeigen",
    w: kurz(fd.get("werkstatt"), 20), name: kurz(fd.get("name"), 80), region: kurz(fd.get("region"), 60), g: kurz(fd.get("gruppe"), 40) || "Weberei",
    titel, text, bilder, beleg_hash: await sha256(hashTeile.join("|")),
  };
  await bucket.put(`b/${(9999999999999 - jetzt).toString().padStart(13, "0")}-${id}.json`, JSON.stringify(beitrag), { httpMetadata: { contentType: "application/json" } });
  return json({ ok: true, beitrag }, 201, cors);
}
async function beitraegeListe(env: Env, cors: Headers): Promise<Response> {
  if (!env.BILDER) return json({ beitraege: [], r2: false }, 200, cors);
  const liste = await env.BILDER.list({ prefix: "b/", limit: 40 });
  const beitraege = (await Promise.all(liste.objects.map(async (o: { key: string }) => { const x = await env.BILDER.get(o.key); return x ? { ...(await x.json() as object), _key: o.key } : null; }))).filter(Boolean);
  return json({ beitraege, r2: true }, 200, cors, "no-cache");
}
async function beitragLoeschen(request: Request, env: Env, cors: Headers, id: string): Promise<Response> {
  schluesselOk(request, env);
  const bucket = r2(env);
  const liste = await bucket.list({ prefix: "b/", limit: 1000 });
  const treffer = liste.objects.find((o: { key: string }) => o.key.endsWith(`-${id}.json`));
  if (!treffer) throw new Fehler(404, { fehler: "nicht_gefunden" });
  const b = await (await bucket.get(treffer.key)).json() as { bilder?: string[] };
  for (const u of b.bilder ?? []) await bucket.delete(u.replace(/^\//, ""));
  await bucket.delete(treffer.key);
  return json({ ok: true }, 200, cors);
}
async function foto(env: Env, key: string): Promise<Response> {
  const o = env.BILDER ? await env.BILDER.get(key) : null;
  if (!o) return new Response("Nicht gefunden", { status: 404 });
  const h = new Headers(); o.writeHttpMetadata(h); h.set("etag", o.httpEtag); h.set("X-Content-Type-Options", "nosniff");
  return new Response(o.body, { headers: h });
}
async function sha256Bytes(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- Weiche ----------

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    const pfad = url.pathname.replace(/\/+$/, "") || "/";
    const GET = request.method === "GET", POST = request.method === "POST";
    let m0: RegExpMatchArray | null;
    try {
      if (GET && (pfad === "/" || /^\/(w|p|t|l)\/[\w-]{1,60}$/.test(pfad))) {
        return new Response(appHtml(env), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin" } });
      }
      if (GET && pfad === "/info") return json({ name: "procraftskills", version: VERSION, demo: demoAn(env), datenbank: dbDa(env), uebersetzen: !!clean(env.OPENAI_API_KEY), sprachen: Object.keys(SPRACHEN) }, 200, cors);
      if (GET && pfad === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain" } }); // vor dem Start: nicht in Suchmaschinen
      if (GET && pfad === "/hochladen") return new Response(HOCHLADEN, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Robots-Tag": "noindex" } });
      if (GET && /^\/u\/[\w-]{1,60}\.(jpg|png|webp)$/.test(pfad)) return await foto(env, pfad.slice(1));
      if (GET && pfad === "/api/beitraege") return await beitraegeListe(env, cors);
      if (POST && pfad === "/api/hochladen") return await hochladen(request, env, cors);
      if (request.method === "DELETE" && (m0 = pfad.match(/^\/api\/beitraege\/([\w-]{1,40})$/))) return await beitragLoeschen(request, env, cors, m0[1]);
      if (GET && pfad === "/api/werkstaetten") return json({ demo: demoAn(env, url), werkstaetten: demoAn(env, url) ? WERKSTAETTEN : (WERKSTAETTEN as any[]).filter((w) => w.freigegeben) }, 200, cors, "public, max-age=300");
      if (GET && pfad === "/api/feed") return await feed(url, env, cors);
      if (GET && pfad === "/api/zeigen") return await zeigen(url, env, cors);
      let m = pfad.match(/^\/api\/post\/(\d{1,12})$/);
      if (GET && m) return await einPost(m[1], env, cors);
      if (GET && (m = pfad.match(/^\/api\/beleg\/(\d{1,12})$/))) return await beleg(m[1], env, cors);
      if (POST && pfad === "/api/post") return await neuerPost(request, env, cors);
      if (POST && (m = pfad.match(/^\/api\/post\/(\d{1,12})\/antwort$/))) return await neueAntwort(request, env, cors, m[1]);
      if (POST && (m = pfad.match(/^\/api\/post\/(\d{1,12})\/stimme$/))) return await stimme(request, env, cors, m[1]);
      if (POST && pfad === "/api/melden") return await melden(request, env, cors);
      if (POST && pfad === "/api/uebersetzen") return await uebersetzen(request, env, cors);
      return json({ fehler: "Nicht gefunden" }, 404, cors);
    } catch (err) {
      if (err instanceof Fehler) return json(err.daten, err.status, cors);
      if (err instanceof TabelleFehlt) return json({ demo: true, fehler: "tabellen_fehlen" }, 503, cors);
      console.error("[procraftskills]", (err as Error).message);
      return json({ fehler: "Interner Fehler" }, 500, cors);
    }
  },
};
