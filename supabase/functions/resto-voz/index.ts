// Protech Resto · Caja por voz
// Recibe lo que la persona dijo en la caja (ya pasado a texto por el navegador) y lo traduce a una acción.
// NO cobra ni cambia nada: solo interpreta. El cobro lo hace la app con su flujo normal, después de que la persona confirme.
// Seguridad: exige sesión (verify_jwt), membresía del local y permiso de caja (resto_puede_caja); límite de uso por hora.
// Cada interpretación queda en resto_bitacora (tabla 'voz') para que la administradora pueda revisarla.
// Pedidos por voz: si la app manda "pedidos": true, también entiende "mesa 5, dos cafés y un barros luco". Eso lo puede usar
// cualquier garzón con su PIN (no solo caja), con la carta leída de la base. Tampoco envía nada: la app muestra el pedido y
// lo manda recién cuando el garzón confirma. Sin ese campo se comporta igual que antes.
// Secreto: ANTHROPIC_API_KEY.
import { createClient } from "npm:@supabase/supabase-js@2";

const MODELO = "claude-haiku-5-5";
const LIMITE_POR_HORA = 120;
const LIMITE_PEDIDOS_HORA = 400; // varios garzones a la vez
const MAX_CARTA = 700;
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

const HERRAMIENTA_PEDIDO = {
  name: "accion_salon",
  description: "Devuelve lo que la persona pidió por voz.",
  input_schema: {
    type: "object",
    properties: {
      accion: { type: "string", enum: ["pedir", "cobrar", "consultar", "listar", "no_entiendo"], description: "pedir: dicta productos para una mesa. Las demás, igual que en caja." },
      mesa: { type: "integer", description: "Número interno (n). Para pedir, de TODAS LAS MESAS; para cobrar o consultar, de MESAS ABIERTAS. Vacío si no la dijo." },
      productos: {
        type: "array", description: "Solo para pedir: un elemento por cada producto dicho, en el orden en que lo dijo.",
        items: {
          type: "object",
          properties: {
            dijo: { type: "string", description: "Cómo nombró el producto, sin la cantidad." },
            cantidad: { type: "integer", description: "Unidades. 1 si no dijo cantidad." },
            codigos: { type: "array", items: { type: "integer" }, description: "Códigos de la CARTA. Uno solo si está claro. De 2 a 4 si calza con varios y no se puede saber cuál. Lista vacía si no está en la carta." },
            nota: { type: "string", description: "Indicación para ese producto (ej. 'sin tomate', 'con leche sin lactosa'). Vacío si no dijo." },
          },
          required: ["dijo", "cantidad", "codigos"],
        },
      },
      metodo: HERRAMIENTA.input_schema.properties.metodo,
      recibido: HERRAMIENTA.input_schema.properties.recibido,
      sin_propina: HERRAMIENTA.input_schema.properties.sin_propina,
      aclaracion: { type: "string", description: "Si accion es no_entiendo: una pregunta corta y amable en español de Chile para aclarar." },
    },
    required: ["accion"],
  },
};

const SISTEMA_PEDIDO = (carta: string) => `Eres el asistente de voz de "Protech Resto", en una cafetería de Chile. Un garzón o la persona en caja habla y tú solo traduces lo que dijo a la herramienta "accion_salon". Nunca respondes con texto libre.

Acciones: pedir (dicta productos para una mesa), cobrar una mesa, consultar una mesa, listar las mesas por cobrar, o no_entiendo.

Para pedir:
- Lo dicho viene de un reconocimiento de voz: puede traer errores de oído. Busca en la CARTA el producto que suena o significa lo mismo ("cortao", "coca zero", "barro luco").
- Un código solo si está claro. Si lo dicho calza con varios productos distintos (por tamaño, sabor o tipo) y no dijo cuál, entrega de 2 a 4 códigos. No elijas tú.
- Si no está en la carta, deja "codigos" vacío. Nunca lo cambies por otro parecido ni lo omitas.
- Cantidades habladas: "un par" = 2, "media docena" = 6. "Dos cafés, uno con leche" son dos elementos si la diferencia es otro producto, o una nota si no lo es.
- Lo que no es producto ("sin azúcar", "bien caliente", "para compartir") va en "nota" del producto al que se refiere.
- Si no dice mesa, deja mesa vacía: la app usa la que está en pantalla o la pregunta.

Mesas: "la tres" = 3. Las del segundo piso se dicen "piso dos mesa tres" o "la tres de arriba": búscalas por su etiqueta. Si nombra un garzón y hay una sola mesa abierta suya, usa esa.
Cobro: "lucas" = miles de pesos. "Débito", "crédito", "máquina" = Tarjeta. "Plata", "billete" = Efectivo. No inventes montos ni formas de pago.
Si pide otra cosa (quitar algo ya enviado, descuentos, abrir caja), usa no_entiendo y explica en "aclaracion" que eso se hace en pantalla.

CARTA (código | producto | categoría):
${carta}`;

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
    const body = await req.json().catch(() => ({}));
    const pedidos = body.pedidos === true;
    if (!puede) {
      if (!pedidos) return json({ error: "sin_permiso" }, 403);
      const { data: esGarzon } = await yo.rpc("resto_puede", { p_roles: ["garzon"] });
      if (!esGarzon) return json({ error: "sin_permiso" }, 403);
    }

    const desde = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await db.from("resto_bitacora").select("id", { count: "exact", head: true })
      .eq("local_id", local).eq("tabla", "voz").gte("at", desde);
    if ((count ?? 0) >= (pedidos ? LIMITE_PEDIDOS_HORA : LIMITE_POR_HORA)) return json({ error: "limite" }, 429);

    const texto = String(body.texto ?? "").replace(/\s+/g, " ").trim().slice(0, pedidos ? 600 : 300);
    if (!texto) return json({ error: "mensaje" }, 400);
    const quien = String(body.quien ?? "").slice(0, 60);
    const crudas = Array.isArray(body.mesas) ? body.mesas.slice(0, 80) : [];
    const mesas = crudas
      .map((m: any) => ({ n: Math.round(+m?.n), e: String(m?.e ?? "").slice(0, 40), g: String(m?.g ?? "").slice(0, 40), t: Math.round(+m?.t || 0) }))
      .filter((m: any) => Number.isFinite(m.n) && m.n > 0);
    const lista = mesas.map((m: any) => `${m.n} | ${m.e} | ${m.g || "-"} | $${m.t}`).join("\n") || "(no hay mesas abiertas)";

    if (pedidos) {
      const { data: menu, error: em } = await db.from("resto_menu").select("id,nombre,categoria")
        .eq("local_id", local).eq("activo", true).order("categoria").order("nombre").limit(MAX_CARTA);
      if (em) return json({ error: "interno" }, 500);
      const carta = menu || [];
      const linea = (s: unknown, n: number) => String(s ?? "").replace(/[\s|]+/g, " ").trim().slice(0, n);
      const todas = (Array.isArray(body.todas) ? body.todas.slice(0, 200) : [])
        .map((m: any) => ({ n: Math.round(+m?.n), e: linea(m?.e, 40) })).filter((m: any) => Number.isFinite(m.n) && m.n > 0);
      const rp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": clave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: MODELO, max_tokens: 1500,
          // la carta se repite en cada pedido: queda en caché y sale más barata y rápida
          system: [{ type: "text", text: SISTEMA_PEDIDO(carta.map((p: any, i: number) => `${i + 1} | ${linea(p.nombre, 80)} | ${linea(p.categoria, 40)}`).join("\n") || "(vacía)"), cache_control: { type: "ephemeral" } }],
          tools: [HERRAMIENTA_PEDIDO], tool_choice: { type: "tool", name: "accion_salon" },
          messages: [{ role: "user", content: `TODAS LAS MESAS (n | etiqueta):\n${todas.map((m: any) => `${m.n} | ${m.e}`).join("\n")}\n\nMESAS ABIERTAS (n | etiqueta | garzón | total):\n${lista}\n\nLO QUE DIJO:\n${texto}` }],
        }),
      });
      if (!rp.ok) return json({ error: "ia", detalle: rp.status }, 502);
      const jp = await rp.json();
      if (jp.stop_reason === "max_tokens") return json({ error: "largo" }, 422); // nunca devolver un pedido a medias
      const x = ((jp.content || []).find((c: any) => c.type === "tool_use") || {}).input || {};
      let accion = ["pedir", "cobrar", "consultar", "listar"].includes(x.accion) ? x.accion : "no_entiendo";
      let aclaracion = String(x.aclaracion ?? "").slice(0, 200);
      if (accion === "cobrar" && !puede) { accion = "no_entiendo"; aclaracion = "Tú no puedes cobrar. Pide la cuenta a la caja."; }
      const deMesas = new Set((accion === "pedir" ? [...todas, ...mesas] : mesas).map((m: any) => m.n));
      const productos = accion !== "pedir" || !Array.isArray(x.productos) ? [] : x.productos.slice(0, 40).map((p: any) => ({
        dijo: String(p?.dijo ?? "").slice(0, 80),
        q: Math.min(99, Math.max(1, Math.round(+p?.cantidad) || 1)),
        ids: [...new Set((Array.isArray(p?.codigos) ? p.codigos : []).map((c: any) => carta[Math.round(+c) - 1]?.id).filter(Boolean))].slice(0, 4),
        nota: String(p?.nota ?? "").trim().slice(0, 80),
      }));
      const sal = {
        accion, productos, aclaracion,
        mesa: Number.isInteger(x.mesa) && deMesas.has(x.mesa) ? x.mesa : null,
        metodo: ["Efectivo", "Tarjeta", "Transferencia"].includes(x.metodo) ? x.metodo : null,
        recibido: Number.isFinite(+x.recibido) && +x.recibido > 0 ? Math.round(+x.recibido) : null,
        sin_propina: x.sin_propina === true,
      };
      await db.from("resto_bitacora").insert({
        local_id: local, quien: quien || null, rol: "voz", tabla: "voz", accion,
        fila: sal.mesa ? String(sal.mesa) : null, detalle: { dijo: texto, entendio: sal },
      });
      return json(sal);
    }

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
