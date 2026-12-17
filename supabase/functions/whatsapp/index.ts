// =====================================================================
// LFL Hardcase · Función de servidor "whatsapp" (WhatsApp Cloud API de Meta)
//  - GET  : verificación del webhook (Meta llama una vez al configurarlo)
//  - POST de Meta : mensajes entrantes y estados de entrega (firma X-Hub-Signature-256)
//  - POST de la app : enviar texto, una imagen o un PDF a un cliente, o la plantilla de inicio (requiere sesión de LFL Gestión)
// Secretos (Supabase → Edge Functions → Secrets). NUNCA en la app ni en GitHub:
//   WA_TOKEN         token permanente del usuario del sistema de Meta
//   WA_PHONE_ID      Phone Number ID del número de LFL
//   WA_APP_SECRET    "Clave secreta de la app" (Configuración básica de la app de Meta)
//   WA_VERIFY_TOKEN  una palabra cualquiera que también se carga en el webhook de Meta
//   WA_GRAPH_VERSION opcional, por defecto v23.0
//   TG_TOKEN         opcional: token del bot de Telegram que avisa los mensajes entrantes
//   TG_CHAT_ID       opcional: chat de Telegram que recibe el aviso (varios separados por coma)
//   STT_KEY          opcional: clave de Groq (console.groq.com) para transcribir los audios a texto.
//                    Sin esta clave los audios se siguen viendo como "[Audio]".
//   STT_URL          opcional, por defecto Groq: https://api.groq.com/openai/v1/audio/transcriptions
//                    (cualquier servicio compatible con OpenAI, por ejemplo https://api.openai.com/v1/audio/transcriptions)
//   STT_MODEL        opcional, por defecto whisper-large-v3-turbo (en OpenAI: gpt-4o-mini-transcribe)
// Se despliega SIN verificación de JWT (Meta no manda sesión): la función valida
// la firma de Meta o la sesión del usuario según quién llama.
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Fallo extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const env = (k: string, d = "") => Deno.env.get(k) || d;
const GRAPH = () => `https://graph.facebook.com/${env("WA_GRAPH_VERSION", "v23.0")}`;
const VENTANA_MS = 24 * 3600 * 1000;

// ---------- utilidades puras (testeables) ----------
export function normTel(t: string): string {
  let d = String(t || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "595" + d.slice(1);
  if (/^9\d{8}$/.test(d)) d = "595" + d;
  return d;
}
export function textoDeMensaje(m: any): string {
  switch (m?.type) {
    case "text": return m.text?.body || "";
    case "image": return "[Imagen] " + (m.image?.caption || "");
    case "document": return "[Documento] " + (m.document?.filename || "") + (m.document?.caption ? " · " + m.document.caption : "");
    case "audio": return "[Audio]";
    case "video": return "[Video] " + (m.video?.caption || "");
    case "location": return `[Ubicación] ${m.location?.latitude},${m.location?.longitude}`;
    case "button": return m.button?.text || "[Botón]";
    case "interactive": return m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "[Respuesta]";
    default: return `[${m?.type || "mensaje"}]`;
  }
}
export async function firmaValida(cuerpo: string, firma: string | null, secreto: string): Promise<boolean> {
  if (!firma || !secreto || !firma.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(cuerpo)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const dada = firma.slice(7);
  if (hex.length !== dada.length) return false;
  let r = 0; for (let i = 0; i < hex.length; i++) r |= hex.charCodeAt(i) ^ dada.charCodeAt(i);
  return r === 0;
}

// ---------- llamadas a Meta ----------
async function meta(path: string, init: RequestInit) {
  const r = await fetch(`${GRAPH()}/${path}`, { ...init, headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Fallo("WhatsApp respondió: " + (j?.error?.error_user_msg || j?.error?.message || r.status), 502);
  return j;
}
// ---------- audios: descargar de Meta y transcribir (nada se guarda: solo el texto) ----------
export function textoAudio(transcripcion: string | null, error = ""): string {
  if (transcripcion !== null) return "🎤 " + (String(transcripcion).trim() || "(audio sin palabras)");
  return "[Audio]" + (error ? " · no se pudo transcribir" : "");
}
async function transcribirAudio(mediaId: string, mime: string): Promise<string> {
  const audio = await bajarDeMeta(mediaId);
  if (audio.size > 24 * 1024 * 1024) throw new Error("audio demasiado largo");
  const tipo = String(mime || "audio/ogg").split(";")[0].trim();
  const ext = tipo.includes("mpeg") ? "mp3" : tipo.includes("mp4") || tipo.includes("m4a") || tipo.includes("aac") ? "m4a" : tipo.includes("amr") ? "amr" : "ogg";
  const fd = new FormData();
  fd.append("file", new Blob([audio], { type: tipo }), "audio." + ext);
  fd.append("model", env("STT_MODEL", "whisper-large-v3-turbo"));
  fd.append("language", "es");
  const t = await fetch(env("STT_URL", "https://api.groq.com/openai/v1/audio/transcriptions"), { method: "POST", headers: { Authorization: `Bearer ${env("STT_KEY")}` }, body: fd });
  const j = await t.json().catch(() => ({}));
  if (!t.ok) throw new Error("transcripción " + t.status + " " + (j?.error?.message || ""));
  return String(j.text || "");
}
// ---------- fotos y PDF: se guardan en Storage (espacio privado "whatsapp") ----------
const TIPOS_ARCHIVO: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
export function archivoDeMensaje(m: any): { id: string; mime: string; nombre: string } | null {
  const a = m?.type === "image" ? m.image : m?.type === "document" ? m.document : null;
  if (!a?.id) return null;
  const mime = String(a.mime_type || "").split(";")[0].trim().toLowerCase();
  if (!TIPOS_ARCHIVO[mime]) return null;
  return { id: String(a.id), mime, nombre: String(a.filename || "") };
}
async function bajarDeMeta(mediaId: string): Promise<Blob> {
  const info = await meta(encodeURIComponent(mediaId), { method: "GET" });
  const r = await fetch(info.url, { headers: { Authorization: `Bearer ${env("WA_TOKEN")}` } });
  if (!r.ok) throw new Error("descarga " + r.status);
  return await r.blob();
}
async function guardarArchivo(db: any, tel: string, waId: string, a: { id: string; mime: string; nombre: string }) {
  const datos = await bajarDeMeta(a.id);
  if (datos.size > 25 * 1024 * 1024) throw new Error("archivo demasiado grande");
  const path = `in/${tel}/${waId.replace(/[^\w.\-=]/g, "_").slice(-120)}.${TIPOS_ARCHIVO[a.mime]}`;
  const { error } = await db.storage.from("whatsapp").upload(path, datos, { contentType: a.mime, upsert: true });
  if (error) throw new Error("storage " + error.message);
  return { path, mime: a.mime, nombre: a.nombre, bytes: datos.size };
}

// Corre después de responder a Meta (si se puede), para no demorar el webhook.
function enSegundoPlano(p: Promise<unknown>) {
  const er = (globalThis as any).EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(p); else return p;
}

const deBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
async function subirMedia(bytes: Uint8Array, mime: string, nombre: string): Promise<string> {
  const fd = new FormData();
  fd.append("messaging_product", "whatsapp");
  fd.append("type", mime);
  fd.append("file", new Blob([bytes], { type: mime }), nombre);
  const j = await meta(`${env("WA_PHONE_ID")}/media`, { method: "POST", body: fd });
  return j.id;
}
async function subirPDF(base64: string, nombre: string): Promise<string> {
  const bytes = deBase64(base64);
  if (bytes.length > 15 * 1024 * 1024) throw new Fallo("El PDF supera el tamaño permitido.");
  return subirMedia(bytes, "application/pdf", nombre);
}
// Copia de lo que se envía, para verlo en el chat (nunca frena el envío)
async function copiaEnviada(db: any, tel: string, bytes: Uint8Array, mime: string, nombre: string) {
  try {
    const path = `out/${tel}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${TIPOS_ARCHIVO[mime]}`;
    const { error } = await db.storage.from("whatsapp").upload(path, new Blob([bytes], { type: mime }), { contentType: mime });
    return error ? null : { path, mime, nombre, bytes: bytes.length };
  } catch (_) { return null; }
}
const enviar = (payload: unknown) => meta(`${env("WA_PHONE_ID")}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", ...payload as object }) });

// ---------- base de datos ----------
const ahora = () => new Date().toISOString();
async function leer(db: any, col: string, id: string) { const { data } = await db.from("docs").select("data").eq("col", col).eq("id", id).maybeSingle(); return data?.data || null; }
async function guardar(db: any, col: string, id: string, data: unknown) { const { error } = await db.from("docs").upsert({ col, id, data }, { onConflict: "col,id" }); if (error) throw new Fallo("Base de datos: " + error.message, 500); }
async function params(db: any) { return (await leer(db, "config", "params")) || {}; }

// Aviso por Telegram de cada mensaje entrante (opcional). Nunca frena la recepción.
export function textoAviso(nombre: string, tel: string, texto: string): string {
  const quien = nombre ? `${nombre} (+${tel})` : `+${tel}`;
  return `💬 WhatsApp LFL · ${quien}\n${String(texto || "").slice(0, 300)}\n\nResponder: https://gestion.lflhardcase.com.py/#whatsapp`;
}
async function avisarTelegram(nombre: string, tel: string, texto: string) {
  const token = env("TG_TOKEN"), chats = env("TG_CHAT_ID").split(",").map((x) => x.trim()).filter(Boolean);
  if (!token || !chats.length) return;
  for (const chat_id of chats) {
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id, text: textoAviso(nombre, tel, texto), disable_web_page_preview: true }) });
    } catch (_) { /* el aviso nunca frena la recepción */ }
  }
}

async function registrarEntrante(db: any, value: any) {
  const P = await params(db);
  const nombres: Record<string, string> = {};
  (value.contacts || []).forEach((c: any) => nombres[c.wa_id] = c.profile?.name || "");
  for (const m of value.messages || []) {
    const tel = normTel(m.from); const chatId = "wa-" + tel; const at = new Date(Number(m.timestamp) * 1000 || Date.now()).toISOString();
    const ctx = m.context?.id || null; // el cliente respondió citando un mensaje
    const esAudio = m.type === "audio" && m.audio?.id && env("STT_KEY");
    const msg: any = { tel, dir: "in", tipo: m.type, texto: esAudio ? "[Audio] · transcribiendo…" : textoDeMensaje(m), waId: m.id, at, ctx };
    await guardar(db, "wamsgs", "wm-" + m.id, msg);
    const chat = (await leer(db, "wachats", chatId)) || { tel, creado: at, noLeidos: 0 };
    const nuevaVentana = !chat.ultimoEntrante || (Date.parse(at) - Date.parse(chat.ultimoEntrante)) > 12 * 3600 * 1000;
    Object.assign(chat, { nombre: chat.nombre || nombres[m.from] || "", ultimo: at, ultimoEntrante: at, ultimoTexto: textoDeMensaje(m).slice(0, 140), noLeidos: (chat.noLeidos || 0) + 1 });
    await guardar(db, "wachats", chatId, chat);
    if (esAudio) {
      const nombre = chat.nombre || "";
      await enSegundoPlano((async () => {
        let texto: string;
        try { texto = textoAudio(await transcribirAudio(m.audio.id, m.audio.mime_type)); }
        catch (e) { console.error("audio", e); texto = textoAudio(null, String(e)); }
        await guardar(db, "wamsgs", "wm-" + m.id, { ...msg, texto });
        const c2 = await leer(db, "wachats", chatId);
        if (c2 && c2.ultimo === at) { c2.ultimoTexto = texto.slice(0, 140); await guardar(db, "wachats", chatId, c2); }
        await avisarTelegram(nombre, tel, texto);
      })());
    } else await avisarTelegram(chat.nombre || "", tel, textoDeMensaje(m));
    const arch = archivoDeMensaje(m);
    if (arch) await enSegundoPlano((async () => {
      try { await guardar(db, "wamsgs", "wm-" + m.id, { ...msg, archivo: await guardarArchivo(db, tel, m.id, arch) }); }
      catch (e) { console.error("archivo", e); await guardar(db, "wamsgs", "wm-" + m.id, { ...msg, archivoError: "no se pudo guardar" }); }
    })());
    const auto = String(P.waAutoRespuesta || "").trim();
    if (auto && P.waActivo && nuevaVentana) {
      try { const r = await enviar({ to: tel, type: "text", text: { body: auto } });
        await guardar(db, "wamsgs", "wm-" + r.messages?.[0]?.id, { tel, dir: "out", tipo: "text", texto: auto, waId: r.messages?.[0]?.id, estado: "sent", at: ahora(), auto: true }); } catch (_) { /* la respuesta automática nunca frena la recepción */ }
    }
  }
  for (const s of value.statuses || []) {
    const id = "wm-" + s.id; const d = await leer(db, "wamsgs", id); if (!d) continue;
    const orden = ["sent", "delivered", "read"]; if (s.status === "failed" || orden.indexOf(s.status) > orden.indexOf(d.estado || "")) {
      d.estado = s.status; if (s.status === "failed") d.error = s.errors?.[0]?.title || s.errors?.[0]?.message || "falló";
      await guardar(db, "wamsgs", id, d);
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

  // 1) verificación del webhook
  if (req.method === "GET") {
    if (url.searchParams.get("hub.mode") === "subscribe" && env("WA_VERIFY_TOKEN") && url.searchParams.get("hub.verify_token") === env("WA_VERIFY_TOKEN"))
      return new Response(url.searchParams.get("hub.challenge") || "", { status: 200 });
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return json({ ok: false, error: "Método no permitido" }, 405);

  const cuerpo = await req.text();
  // 2) eventos de Meta
  const firma = req.headers.get("x-hub-signature-256");
  if (firma) {
    if (!(await firmaValida(cuerpo, firma, env("WA_APP_SECRET")))) return new Response("firma inválida", { status: 401 });
    try { const b = JSON.parse(cuerpo); for (const e of b.entry || []) for (const c of e.changes || []) if (c.field === "messages") await registrarEntrante(db, c.value || {}); }
    catch (e) { console.error("webhook", e); }
    return new Response("ok", { status: 200 }); // siempre 200 para que Meta no reintente en bucle
  }

  // 3) pedidos de la app (sesión de LFL Gestión)
  try {
    const asUser = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) throw new Fallo("Sesión inválida. Volvé a ingresar.", 401);
    if (!env("WA_TOKEN") || !env("WA_PHONE_ID")) throw new Fallo("WhatsApp todavía no está configurado en el servidor (faltan WA_TOKEN / WA_PHONE_ID).", 503);
    const b = JSON.parse(cuerpo || "{}");
    const tel = normTel(b.tel);
    if (!/^\d{10,15}$/.test(tel)) throw new Fallo("Número de WhatsApp inválido. Usá el formato 595981…");
    const chatId = "wa-" + tel;
    const chat = (await leer(db, "wachats", chatId)) || { tel, nombre: b.nombre || "", creado: ahora(), noLeidos: 0 };
    const abierta = chat.ultimoEntrante && (Date.now() - Date.parse(chat.ultimoEntrante)) < VENTANA_MS;
    const P = await params(db);
    let r: any, registro: any;
    const ctx = /^wamid\.[\w=+/\-]{10,300}$/.test(String(b.responderA || "")) ? String(b.responderA) : null;

    if (b.accion === "texto") {
      const texto = String(b.texto || "").trim(); if (!texto) throw new Fallo("Mensaje vacío.");
      if (!abierta) throw new Fallo("Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp solo permite enviar una plantilla aprobada (por ejemplo, un documento).");
      r = await enviar({ to: tel, type: "text", text: { body: texto.slice(0, 4000) }, ...(ctx ? { context: { message_id: ctx } } : {}) });
      registro = { tipo: "text", texto, ctx };
    } else if (b.accion === "imagen") {
      const mime = String(b.mime || "");
      if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new Fallo("Formato de imagen no permitido (JPG, PNG o WEBP).");
      if (!abierta) throw new Fallo("Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp no permite mandar imágenes sueltas hasta que el cliente vuelva a escribir.");
      const bytes = deBase64(String(b.imagen || ""));
      if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Fallo("La imagen supera los 5 MB que permite WhatsApp.");
      const leyenda = String(b.leyenda || "").slice(0, 1000);
      const mediaId = await subirMedia(bytes, mime, "imagen." + TIPOS_ARCHIVO[mime]);
      r = await enviar({ to: tel, type: "image", image: { id: mediaId, ...(leyenda ? { caption: leyenda } : {}) }, ...(ctx ? { context: { message_id: ctx } } : {}) });
      registro = { tipo: "image", texto: "[Imagen] " + leyenda, ctx, archivo: await copiaEnviada(db, tel, bytes, mime, "") };
    } else if (b.accion === "documento") {
      const nombre = String(b.nombreArchivo || "documento.pdf").replace(/[^\w.\-]/g, "_");
      const mediaId = await subirPDF(String(b.pdf || ""), nombre);
      const leyenda = String(b.leyenda || "").slice(0, 900);
      if (abierta) r = await enviar({ to: tel, type: "document", document: { id: mediaId, filename: nombre, caption: leyenda }, ...(ctx ? { context: { message_id: ctx } } : {}) });
      else {
        const plantilla = String(P.waPlantillaDoc || "documento_lfl");
        r = await enviar({ to: tel, type: "template", template: { name: plantilla, language: { code: P.waPlantillaIdioma || "es" }, components: [
          { type: "header", parameters: [{ type: "document", document: { id: mediaId, filename: nombre } }] },
          { type: "body", parameters: [{ type: "text", text: String(b.nombre || chat.nombre || "cliente").slice(0, 60) }, { type: "text", text: String(b.descripcion || nombre).slice(0, 120) }] }] } });
      }
      registro = { tipo: "document", texto: `[Documento] ${nombre}${leyenda ? " · " + leyenda : ""}`, plantilla: !abierta, archivo: await copiaEnviada(db, tel, deBase64(String(b.pdf || "")), "application/pdf", nombre) };
    } else if (b.accion === "plantilla") {
      // Plantilla aprobada para INICIAR una conversación (sirve aunque el cliente nunca haya escrito o pasaron más de 24 h)
      const plantilla = String(P.waPlantillaInicio || "").trim();
      if (!plantilla) throw new Fallo("Falta cargar el nombre de la plantilla de inicio en Configuración → Parámetros → WhatsApp.");
      const vars = (Array.isArray(b.params) ? b.params : []).slice(0, 10).map((v: unknown) => String(v ?? "").replace(/[\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim().slice(0, 900));
      if (vars.some((v: string) => !v)) throw new Fallo("Completá todos los datos de la plantilla.");
      r = await enviar({ to: tel, type: "template", template: { name: plantilla, language: { code: P.waPlantillaInicioIdioma || P.waPlantillaIdioma || "es" },
        ...(vars.length ? { components: [{ type: "body", parameters: vars.map((t: string) => ({ type: "text", text: t })) }] } : {}) } });
      const vista = String(b.vista || "").slice(0, 2000) || `[Plantilla ${plantilla}]`;
      registro = { tipo: "text", texto: vista, plantilla: true };
    } else throw new Fallo("Acción desconocida.");

    const waId = r?.messages?.[0]?.id || crypto.randomUUID();
    await guardar(db, "wamsgs", "wm-" + waId, { tel, dir: "out", ...registro, waId, estado: "sent", at: ahora(), por: user.id, ref: b.ref || null });
    Object.assign(chat, { nombre: chat.nombre || b.nombre || "", ultimo: ahora(), ultimoTexto: registro.texto.slice(0, 140), clienteId: chat.clienteId || b.clienteId || null });
    await guardar(db, "wachats", chatId, chat);
    return json({ ok: true, id: waId, plantilla: !!registro.plantilla });
  } catch (e) {
    const f = e instanceof Fallo ? e : new Fallo(String((e as Error)?.message || e), 500);
    return json({ ok: false, error: f.message }, f.status);
  }
});
