// =====================================================================
// LFL Hardcase · Función de servidor "leer-factura"
// Lee una factura de compra o gasto (foto, PDF o XML de factura electrónica) guardada
// en Supabase Storage y devuelve sus datos ordenados para completar "Registrar compra".
// La lectura la hace la IA de Anthropic (Claude). La app SIEMPRE muestra lo leído para
// que el usuario lo revise antes de guardar: esta función no registra nada.
//
// Secretos (Supabase → Edge Functions → Secrets). NUNCA en la app ni en GitHub:
//   ANTHROPIC_API_KEY  clave de la API de Anthropic (console.anthropic.com)
//   LECTOR_MODEL       opcional, por defecto claude-sonnet-5-5
// Requiere sesión de LFL Gestión (se despliega con verificación de JWT).
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
class Fallo extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const BUCKETS = ["compras", "whatsapp"];
const IMG = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const ESQUEMA = {
  type: "object",
  properties: {
    es_factura: { type: "boolean", description: "true si el archivo es una factura, ticket o comprobante de compra legible" },
    motivo_no_factura: { type: "string", description: "si no es factura o no se lee, por qué" },
    ruc_emisor: { type: "string", description: "RUC del proveedor con dígito verificador, formato 80012345-6" },
    razon_social: { type: "string", description: "nombre o razón social del proveedor (emisor)" },
    receptor: { type: "string", description: "nombre o razón social a quien está emitida la factura, y su RUC si figura" },
    timbrado: { type: "string", description: "número de timbrado (8 dígitos)" },
    numero: { type: "string", description: "número de factura con formato 001-001-0000123" },
    fecha: { type: "string", description: "fecha de emisión YYYY-MM-DD" },
    condicion: { type: "string", enum: ["contado", "credito"] },
    moneda: { type: "string", enum: ["PYG", "USD"] },
    tipo_cambio: { type: "number", description: "solo si la factura es en USD y lo indica" },
    cdc: { type: "string", description: "CDC de 44 dígitos si es factura electrónica" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          descripcion: { type: "string" },
          cantidad: { type: "number" },
          importe: { type: "number", description: "importe TOTAL del renglón con IVA incluido, en la moneda de la factura" },
          tasa_iva: { type: "number", enum: [10, 5, 0] },
          tipo: { type: "string", enum: ["material", "gasto", "activo"], description: "material = insumo de producción que coincide con la lista de materiales; activo = bien de uso duradero (máquina, herramienta grande, mueble, equipo); gasto = todo lo demás" },
          material_id: { type: "string", description: "id de la lista de materiales si tipo=material y coincide claramente; si no, vacío" },
          cuenta: { type: "string", description: "código de la cuenta contable más adecuada de la lista dada (para gasto o activo)" },
        },
        required: ["descripcion", "cantidad", "importe", "tasa_iva", "tipo"],
      },
    },
    total_exenta: { type: "number" },
    total_gravada_5: { type: "number", description: "total gravado al 5% con IVA incluido" },
    total_gravada_10: { type: "number", description: "total gravado al 10% con IVA incluido" },
    iva_5: { type: "number" },
    iva_10: { type: "number" },
    total: { type: "number", description: "total a pagar de la factura" },
    observaciones: { type: "string", description: "dudas de lectura: datos borrosos, cortados o inconsistentes" },
  },
  required: ["es_factura", "items", "total"],
};

function prompt(plan: any[], materiales: any[]) {
  return `Sos un asistente contable de una pequeña fábrica de estuches (hard cases) en Paraguay.
Leé la factura adjunta y devolvé sus datos con la herramienta "factura". Reglas:
- No inventes datos: si algo no se lee o no figura, dejalo vacío y explicalo en "observaciones".
- Montos en números sin separadores de miles (Guaraníes no tienen decimales).
- En Paraguay el IVA va incluido en el precio: "importe" de cada renglón es el total del renglón con IVA.
- Columnas típicas: Exentas / 5% / 10%. La tasa de cada renglón sale de la columna donde está su importe.
- Si hay descuentos, restalos del renglón correspondiente para que la suma de renglones dé el total.
- El emisor (proveedor) es quien vende; el receptor es quien compra. No los confundas.
- Para "cuenta" elegí SOLO códigos de esta lista (gastos y activos):
${plan.map((c) => `${c.codigo} ${c.nombre}`).join("\n")}
- Materiales de producción que maneja la fábrica (para tipo "material" y "material_id"):
${materiales.length ? materiales.map((m) => `${m.id}: ${m.nombre} (${m.unidad})`).join("\n") : "(ninguno)"}
Solo marcá tipo "material" si el renglón es claramente uno de esos materiales.`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Método no permitido" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) throw new Fallo("Sesión inválida. Volvé a ingresar.", 401);
    const key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) throw new Fallo("Falta configurar la clave ANTHROPIC_API_KEY en Supabase → Edge Functions → Secrets.", 500);

    const body = await req.json().catch(() => ({}));
    const bucket = String(body.bucket || ""), path = String(body.path || "");
    if (!BUCKETS.includes(bucket) || !path || path.includes("..")) throw new Fallo("Archivo inválido");
    const plan = (Array.isArray(body.plan) ? body.plan : []).slice(0, 200);
    const materiales = (Array.isArray(body.materiales) ? body.materiales : []).slice(0, 300);

    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { data: blob, error } = await db.storage.from(bucket).download(path);
    if (error || !blob) throw new Fallo("No se encontró el archivo en Storage", 404);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length > 20 * 1024 * 1024) throw new Fallo("El archivo es demasiado grande (máx. 20 MB)");
    let mime = (blob.type || "").split(";")[0];
    const ext = path.split(".").pop()!.toLowerCase();
    if (!mime || mime === "application/octet-stream") mime = ({ pdf: "application/pdf", xml: "text/xml", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as any)[ext] || "";

    let adjunto: any;
    if (mime === "application/pdf") adjunto = { type: "document", source: { type: "base64", media_type: "application/pdf", data: encodeBase64(bytes) } };
    else if (IMG.includes(mime)) adjunto = { type: "image", source: { type: "base64", media_type: mime, data: encodeBase64(bytes) } };
    else if (mime.includes("xml") || ext === "xml") adjunto = { type: "text", text: "XML de la factura electrónica (SIFEN):\n" + new TextDecoder().decode(bytes).slice(0, 150000) };
    else throw new Fallo("Formato no soportado. Usá foto (JPG/PNG), PDF o XML.");

    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: Deno.env.get("LECTOR_MODEL") || "claude-sonnet-5-5",
        max_tokens: 8000,
        system: prompt(plan, materiales),
        tools: [{ name: "factura", description: "Datos de la factura leída", input_schema: ESQUEMA }],
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: [adjunto, { type: "text", text: "Leé esta factura y respondé SOLO llamando a la herramienta \"factura\"." }] }],
      }),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Fallo("error de la IA: " + (out?.error?.message || r.status), 502);
    const uso = (out.content || []).find((c: any) => c.type === "tool_use" && c.name === "factura");
    let factura = uso?.input;
    if (!factura) { // si respondió en texto, se intenta tomar el JSON del texto
      const txt = (out.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
      const m = txt.match(/\{[\s\S]*\}/);
      try { factura = m ? JSON.parse(m[0]) : null; } catch { factura = null; }
    }
    if (!factura || typeof factura !== "object") throw new Fallo("la IA no devolvió los datos de la factura", 502);
    if (!Array.isArray(factura.items)) factura.items = [];
    return json({ ok: true, factura, modelo: out.model, tokens: out.usage });
  } catch (e) {
    const st = e instanceof Fallo ? e.status : 500;
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, st);
  }
});
