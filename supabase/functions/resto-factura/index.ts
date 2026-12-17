// Protech Resto · Escanear factura de compra (Inventario de producción)
// Recibe la foto o el PDF de una factura/boleta de compra, la lee con IA (Claude) y devuelve el proveedor, el documento
// y cada línea con su cantidad y total, con una sugerencia del insumo del local que le corresponde.
// NO guarda nada: la administradora revisa todo en pantalla y recién ahí la app registra las compras.
// Requiere el secreto ANTHROPIC_API_KEY (el mismo de resto-robi). Publicar con verificación de JWT activada.
import { createClient } from "npm:@supabase/supabase-js@2";

const MODELO = "claude-sonnet-5-5";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-rol-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const UNIDADES = ["un", "kg", "g", "lt", "ml", "tarro", "caja", "bolsa", "paquete"];

const HERRAMIENTA = {
  name: "factura",
  description: "Entrega los datos leídos de la factura o boleta de compra.",
  input_schema: {
    type: "object",
    properties: {
      legible: { type: "boolean", description: "false si la imagen no es una factura/boleta o no se puede leer" },
      proveedor: { type: "string", description: "Razón social o nombre de fantasía del emisor (quien vende)" },
      rut: { type: "string", description: "RUT del emisor, si aparece" },
      tipo: { type: "string", enum: ["Factura", "Boleta", "Sin documento"], description: "Guía de despacho o nota de venta = Sin documento" },
      numero: { type: "string", description: "Folio / número del documento" },
      fecha: { type: "string", description: "Fecha de emisión AAAA-MM-DD" },
      total: { type: "number", description: "Total a pagar del documento (con IVA), en pesos" },
      lineas: {
        type: "array",
        items: {
          type: "object",
          properties: {
            descripcion: { type: "string", description: "Descripción del producto tal como aparece" },
            cantidad: { type: "number", description: "Cantidad comprada en la unidad indicada" },
            unidad: { type: "string", enum: UNIDADES },
            total: { type: "number", description: "Total de la línea en pesos CON IVA (si la factura muestra netos, súmale 19% de IVA; reparte descuentos)" },
            insumo_id: { type: "string", description: "id del insumo del local que corresponde a este producto, o vacío si ninguno calza" },
            nombre_sugerido: { type: "string", description: "Nombre corto y claro para crear el insumo si no existe (ej. 'Mermelada de frambuesa')" },
          },
          required: ["descripcion", "cantidad", "unidad", "total"],
        },
      },
    },
    required: ["legible", "lineas"],
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "metodo" }, 405);
  try {
    const clave = Deno.env.get("ANTHROPIC_API_KEY");
    if (!clave) return json({ error: "sin_clave" }, 503);
    const URL_ = Deno.env.get("SUPABASE_URL")!;
    const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const authH = req.headers.get("Authorization") || "";
    const { data: u, error: eu } = await db.auth.getUser(authH.replace(/^Bearer\s+/i, ""));
    if (eu || !u?.user) return json({ error: "sin_sesion" }, 401);
    const { data: mi } = await db.from("resto_miembros").select("local_id").eq("user_id", u.user.id).maybeSingle();
    if (!mi) return json({ error: "sin_local" }, 403);
    const local = mi.local_id as string;

    // Solo la administración (o el ingeniero) maneja el inventario de producción
    const yo = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authH, "x-rol-token": req.headers.get("x-rol-token") || "" } },
    });
    const { data: esAdm } = await yo.rpc("resto_puede", { p_roles: ["admin"] });
    if (!esAdm) return json({ error: "solo_admin" }, 403);

    const body = await req.json().catch(() => ({}));
    const datos = String(body.datos || "");
    const tipo = String(body.tipo || "");
    if (!datos || datos.length > 7_000_000) return json({ error: "archivo" }, 400);
    const esPdf = tipo === "application/pdf";
    if (!esPdf && !/^image\/(jpeg|png|webp|gif)$/.test(tipo)) return json({ error: "formato" }, 400);

    const [{ data: ins }, { data: prv }] = await Promise.all([
      db.from("resto_insumos").select("id,nombre,unidad").eq("local_id", local).neq("activo", false).limit(500),
      db.from("resto_proveedores").select("nombre").eq("local_id", local).neq("activo", false).limit(200),
    ]);
    const lista = (ins || []).map((i: any) => `${i.id} | ${i.nombre} | ${i.unidad || "un"}`).join("\n") || "(el local aún no tiene insumos)";
    const provs = (prv || []).map((p: any) => p.nombre).join(" · ") || "(ninguno)";

    const system = `Lees facturas, boletas y guías de compra chilenas para el inventario de producción de un local de comida (pastelería/cafetería). Extrae los datos con la herramienta "factura". Reglas:
- El proveedor es quien EMITE el documento (arriba, con su RUT), no el cliente.
- Una línea por producto. Ignora líneas de flete, subtotales, IVA o descuentos generales (reparte un descuento general proporcionalmente entre las líneas).
- "total" de cada línea va CON IVA, en pesos enteros, y la suma de las líneas debe acercarse al total del documento.
- Cantidad y unidad: si el insumo del local se mide en una unidad distinta, convierte cuando sea claro (ej. 2 cajas de 12 tarros -> 24 tarro si el insumo se mide en tarros; 5 bolsas de 1 kg -> 5 kg si se mide en kg). Si no es claro, deja la unidad del documento.
- insumo_id: elige SOLO un id de la lista de INSUMOS cuando sea claramente el mismo producto (aunque esté abreviado). Si no hay uno claro, déjalo vacío y propone nombre_sugerido.
- Si el nombre del proveedor se parece a uno de PROVEEDORES CONOCIDOS, usa exactamente ese nombre.
- No inventes: si algo no se lee, déjalo vacío.

INSUMOS DEL LOCAL (id | nombre | unidad):
${lista}

PROVEEDORES CONOCIDOS: ${provs}`;

    const doc = esPdf
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: datos } }
      : { type: "image", source: { type: "base64", media_type: tipo, data: datos } };

    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": clave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODELO, max_tokens: 4000, system, tools: [HERRAMIENTA], tool_choice: { type: "tool", name: "factura" },
        messages: [{ role: "user", content: [doc, { type: "text", text: "Lee este documento de compra." }] }],
      }),
    });
    if (!r.ok) return json({ error: "ia", detalle: r.status }, 502);
    const j = await r.json();
    const uso = (j.content || []).find((p: any) => p.type === "tool_use");
    const x = uso?.input || {};
    if (!x.legible || !Array.isArray(x.lineas) || !x.lineas.length) return json({ error: "ilegible" }, 422);

    const ids = new Set((ins || []).map((i: any) => i.id));
    const lineas = x.lineas.slice(0, 80).map((l: any) => ({
      descripcion: String(l.descripcion || "").slice(0, 160),
      cantidad: Math.max(0, +l.cantidad || 0),
      unidad: UNIDADES.includes(l.unidad) ? l.unidad : "un",
      total: Math.max(0, Math.round(+l.total || 0)),
      insumo_id: ids.has(l.insumo_id) ? l.insumo_id : "",
      nombre_sugerido: String(l.nombre_sugerido || l.descripcion || "").slice(0, 80),
    }));
    return json({
      proveedor: String(x.proveedor || "").slice(0, 120), rut: String(x.rut || "").slice(0, 20),
      tipo: ["Factura", "Boleta", "Sin documento"].includes(x.tipo) ? x.tipo : "Factura",
      numero: String(x.numero || "").replace(/[^\dA-Za-z-]/g, "").slice(0, 30), fecha: String(x.fecha || "").slice(0, 10),
      total: Math.round(+x.total || 0), lineas,
    });
  } catch (e) {
    return json({ error: "interno", detalle: String((e as Error)?.message || e).slice(0, 200) }, 500);
  }
});
