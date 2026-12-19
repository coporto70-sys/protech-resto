// Protech Resto · Caja por voz
// Recibe lo que la persona dijo en la caja (ya pasado a texto por el navegador) y lo traduce a una acción.
// NO cobra ni cambia nada: solo interpreta. El cobro lo hace la app con su flujo normal, después de que la persona confirme.
// Seguridad: exige sesión (verify_jwt), membresía del local y permiso de caja (resto_puede_caja); límite de uso por hora.
// Cada interpretación queda en resto_bitacora (tabla 'voz') para que la administradora pueda revisarla.
// Secreto: ANTHROPIC_API_KEY.
import { createClient } from "npm:@supabase/supabase-js@2";

const MODELO = "claude-haiku-5-5";
const LIMITE_POR_HORA = 120;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-rol-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const HERRAMIENTA = {
  name: "accion_caja",
  description: "Devuelve la acción de caja que la persona pidió por voz.",
  input_schema: {
    type: "object",
    properties: {
      accion: {
        type: "string",
        enum: ["cobrar", "consultar", "listar", "no_entiendo"],
        description: "cobrar: quiere cobrar una mesa. consultar: quiere saber cuánto debe o qué consumió una mesa. listar: quiere saber qué mesas faltan por cobrar. no_entiendo: no está claro o pide algo que no es cobrar/consultar mesas.",
      },
      mesa: { type: "integer", description: "Número interno de la mesa, tomado SOLO de la lista MESAS ABIERTAS (columna n). Vacío si no se dijo o no existe." },
      metodo: { type: "string", enum: ["Efectivo", "Tarjeta", "Transferencia"], description: "Forma de pago si la dijo. Vacío si no la dijo." },
      recibido: { type: "integer", description: "Solo efectivo: con cuánto paga el cliente, en pesos, si lo dijo (ej. 'paga con veinte lucas' = 20000)." },
      sin_propina: { type: "boolean", description: "true solo si dijo explícitamente que es sin propina." },
      aclaracion: { type: "string", description: "Si accion es no_entiendo, o falta la mesa: una pregunta corta y amable en español de Chile para aclarar." },
    },
    required: ["accion"],
  },
};

const SISTEMA = (mesas: string) => `Eres el asistente de voz de la caja de "Protech Resto", en una cafetería de Chile. La persona en la caja habla y tú solo traduces lo que pidió a la herramienta "accion_caja". Nunca respondes con texto libre.

Reglas:
- Solo existen 4 acciones: cobrar una mesa, consultar una mesa, listar las mesas por cobrar, o no_entiendo.
- La mesa debe salir de la lista MESAS ABIERTAS. Las del segundo piso se dicen "piso dos mesa tres" o "la tres de arriba": búscalas por su etiqueta. Si nombra un garzón ("la de la Fran") y hay una sola mesa abierta de ese garzón, usa esa. Si hay varias posibles o ninguna, deja mesa vacía y pregunta en "aclaracion".
- Números hablados: "la treinta" = 30, "lucas" = miles de pesos ("veinte lucas" = 20000), "una gamba" = 100, "quina" = 500.
- "Débito", "crédito", "con la máquina", "con tarjeta", "Redcompra" = Tarjeta. "Plata", "efectivo", "billete" = Efectivo. "Transferencia", "le transfirió" = Transferencia.
- No inventes montos ni formas de pago que no dijo. Lo que no dijo, déjalo vacío.
- Si pide otra cosa (abrir o cerrar la caja, gastos, descuentos, anular, etc.), usa no_entiendo y en "aclaracion" explica que por ahora por voz solo se cobran y consultan mesas.

MESAS ABIERTAS (n | etiqueta | garzón | total):
${mesas}`;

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

    // Solo quien puede cobrar en caja usa la voz
    const yo = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authH, "x-rol-token": req.headers.get("x-rol-token") || "" } },
    });
    const { data: puede } = await yo.rpc("resto_puede_caja");
    if (!puede) return json({ error: "sin_permiso" }, 403);

    const desde = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await db.from("resto_bitacora").select("id", { count: "exact", head: true })
      .eq("local_id", local).eq("tabla", "voz").gte("at", desde);
    if ((count ?? 0) >= LIMITE_POR_HORA) return json({ error: "limite" }, 429);

    const body = await req.json().catch(() => ({}));
    const texto = String(body.texto ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!texto) return json({ error: "mensaje" }, 400);
    const quien = String(body.quien ?? "").slice(0, 60);
    const crudas = Array.isArray(body.mesas) ? body.mesas.slice(0, 80) : [];
    const mesas = crudas
      .map((m: any) => ({ n: Math.round(+m?.n), e: String(m?.e ?? "").slice(0, 40), g: String(m?.g ?? "").slice(0, 40), t: Math.round(+m?.t || 0) }))
      .filter((m: any) => Number.isFinite(m.n) && m.n > 0);
    const lista = mesas.map((m: any) => `${m.n} | ${m.e} | ${m.g || "-"} | $${m.t}`).join("\n") || "(no hay mesas abiertas)";

    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": clave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODELO, max_tokens: 300, system: SISTEMA(lista),
        tools: [HERRAMIENTA], tool_choice: { type: "tool", name: "accion_caja" },
        messages: [{ role: "user", content: texto }],
      }),
    });
    if (!r.ok) return json({ error: "ia", detalle: r.status }, 502);
    const j = await r.json();
    const uso = (j.content || []).find((c: any) => c.type === "tool_use");
    const x = (uso && uso.input) || {};
    const validas = new Set(mesas.map((m: any) => m.n));
    const out = {
      accion: ["cobrar", "consultar", "listar", "no_entiendo"].includes(x.accion) ? x.accion : "no_entiendo",
      mesa: Number.isInteger(x.mesa) && validas.has(x.mesa) ? x.mesa : null,
      metodo: ["Efectivo", "Tarjeta", "Transferencia"].includes(x.metodo) ? x.metodo : null,
      recibido: Number.isFinite(+x.recibido) && +x.recibido > 0 ? Math.round(+x.recibido) : null,
      sin_propina: x.sin_propina === true,
      aclaracion: String(x.aclaracion ?? "").slice(0, 200),
    };

    await db.from("resto_bitacora").insert({
      local_id: local, quien: quien || null, rol: "voz", tabla: "voz", accion: out.accion,
      fila: out.mesa ? String(out.mesa) : null, detalle: { dijo: texto, entendio: out },
    });
    return json(out);
  } catch (e) {
    return json({ error: "interno", detalle: String(e).slice(0, 120) }, 500);
  }
});
