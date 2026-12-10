// Protech Resto · Robi con IA (Claude)
// Responde dudas del sistema a todo el personal y, a la administración y la caja, revisa los cobros, gastos y la caja del turno
// con los datos reales del local. Puede PROPONER soluciones (anular un cobro repetido, corregir una forma de pago),
// pero nunca las aplica: quedan en resto_robi_acciones como 'pendiente' hasta que la administradora (PIN) o el ingeniero
// (clave) las autoricen con resto_robi_resolver.
// Requiere el secreto ANTHROPIC_API_KEY (el mismo de resto-ayuda). Publicar con verificación de JWT activada.
import { createClient } from "npm:@supabase/supabase-js@2";
import { GUIA } from "./guia.ts";

const MODELO_DATOS = "claude-sonnet-5-5";   // revisar plata necesita buen razonamiento
const MODELO_GUIA = "claude-haiku-5-5";     // dudas de uso: rápido y barato
const LIMITE_POR_HORA = 60;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-rol-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const pesos = (n: number) => "$" + Math.round(n || 0).toLocaleString("es-CL");
const hora = (s: string) => new Date(s).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", timeZone: "America/Santiago" });
const lugar = (m: number) => (m === 0 ? "Mostrador" : m > 1000 ? "Pedido " + m : "Mesa " + m);

const SISTEMA_BASE = `Eres Robi, el ayudante (un chef simpático con lentes) de "Protech Resto", sistema web de pedidos, comandas y caja creado por Protech (Chile) para restaurantes y cafeterías. Hablas con el personal del local. Responde SIEMPRE en español de Chile, cálido, claro y breve (máximo 8 líneas), sin markdown, sin asteriscos ni tablas. Usa los nombres reales de las pestañas: Mesas, Cocina, Cafetería, Reservas, Caja, Ventas, Ventas de tortas, Resumen, Inventario, Garzones, Comandas, Carta y mesas.
- No pidas ni repitas claves, PIN ni datos de tarjetas. No des consejos legales ni tributarios. Si preguntan algo ajeno al sistema, di que solo ayudas con Protech Resto.
- Si algo no lo puedes resolver tú ni con una propuesta, dilo y sugiere escribir a Protech por WhatsApp: +56 9 3947 3588.
- Cada local puede tener su propia configuración (por ejemplo, en algunos solo la caja cobra), así que si una regla de la guía no calza con los datos, cree en los datos.

GUÍA DEL SISTEMA:
${GUIA}`;

const SISTEMA_DATOS = `

TIENES ACCESO A LOS DATOS REALES DEL LOCAL (abajo, en DATOS): cobros y caja del turno, comandas abiertas, carta e inventario, insumos, tortas por entregar con saldo, reservas, anulaciones, avisos QR, personal y alertas; y si quien te habla es la administración, también ventas de 8 días, propinas por garzón, productos más vendidos, asistencia y registro de cambios. Responde cualquier consulta con esos datos y cifras exactas; no inventes cifras. Si un dato no está en DATOS, dilo y explica en qué pestaña verlo.
Cuando revises la caja, busca sobre todo:
- Cobros repetidos: mismo lugar (mesa o mostrador), mismo monto y mismos productos registrados dos veces con pocos minutos de diferencia. Dos cobros iguales con distinta forma de pago también pueden ser repetidos (se cobró en efectivo y luego otra vez con tarjeta). En una mesa, si lo cobrado supera lo pedido en sus comandas, es repetido.
- Formas de pago mal anotadas, gastos raros o muy altos, cajas abiertas por demasiadas horas, diferencias de cierre.
No acuses a nadie: habla de "posibles" errores y explica cómo confirmarlo (por ejemplo, mirar los vouchers de la máquina de tarjetas).

PUEDES PROPONER SOLUCIONES con la herramienta proponer_accion, pero NO las aplicas tú: la propuesta queda pendiente hasta que la administradora (con su PIN) o el ingeniero Carlos Oporto la autoricen desde tu globo. Propón solo cuando la evidencia sea clara o cuando la persona te lo pida después de confirmar. Nunca propongas dos veces lo mismo (mira PROPUESTAS PENDIENTES). Después de proponer, explica en una frase qué propusiste y que falta la autorización.
Solo existen estas soluciones: anular_cobro (quitar un cobro repetido del turno abierto) y corregir_metodo (cambiar la forma de pago de un cobro del turno abierto a Efectivo, Tarjeta o Transferencia). Para cualquier otra cosa (cerrar caja, cambiar precios, montos, cobros de turnos cerrados) explica cómo hacerlo en el sistema o que lo revise Protech.`;

const HERRAMIENTAS = [{
  name: "proponer_accion",
  description: "Deja una solución pendiente de autorización de la administradora o del ingeniero. No cambia nada hasta que la autoricen.",
  input_schema: {
    type: "object",
    properties: {
      tipo: { type: "string", enum: ["anular_cobro", "corregir_metodo"] },
      cobro: { type: "string", description: "Código del cobro tal como aparece en DATOS (las 8 letras después de #)" },
      metodo: { type: "string", enum: ["Efectivo", "Tarjeta", "Transferencia"], description: "Solo para corregir_metodo: la forma de pago correcta" },
      titulo: { type: "string", description: "Resumen corto para la administradora, ej.: 'Anular cobro repetido: Mostrador, tarjeta $4.500 (4:20 p. m.)'" },
      motivo: { type: "string", description: "Por qué: la evidencia en una o dos frases" },
    },
    required: ["tipo", "cobro", "titulo", "motivo"],
  },
}];

type Msg = { role: "user" | "assistant"; content: unknown };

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

    // Rol real de quien pregunta (según su PIN), con las mismas reglas de la base de datos
    const yo = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authH, "x-rol-token": req.headers.get("x-rol-token") || "" } },
    });
    const [{ data: ses }, { data: esAdm }, { data: puedeCaja }] = await Promise.all([
      yo.rpc("resto_sesion_estado"), yo.rpc("resto_puede", { p_roles: ["admin"] }), yo.rpc("resto_puede_caja"),
    ]);
    const quien = (ses as any)?.quien || (esAdm ? "Administradora" : "personal");
    const rol = (ses as any)?.rol || (esAdm ? "admin" : "");
    const conDatos = !!esAdm || !!puedeCaja;
    const todo = !!esAdm;   // ventas de la semana, propinas, asistencia y registro de cambios: solo administración

    const desde = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await db.from("resto_robi_log").select("id", { count: "exact", head: true }).eq("local_id", local).gte("created_at", desde);
    if ((count ?? 0) >= LIMITE_POR_HORA) return json({ error: "limite" }, 429);

    const body = await req.json().catch(() => ({}));
    const crudos = Array.isArray(body.messages) ? body.messages.slice(-8) : [];
    const msgs: Msg[] = [];
    for (const m of crudos) {
      const role = m?.role === "assistant" ? "assistant" : "user";
      const content = String(m?.content ?? "").slice(0, 800).trim();
      if (!content) continue;
      const last = msgs[msgs.length - 1];
      if (last && last.role === role) last.content = String(last.content) + "\n" + content;
      else msgs.push({ role, content });
    }
    while (msgs.length && msgs[0].role !== "user") msgs.shift();
    if (!msgs.length || msgs[msgs.length - 1].role !== "user") return json({ error: "mensaje" }, 400);
    const pregunta = String(msgs[msgs.length - 1].content);

    // ---- Datos del turno (solo administración y caja) ----
    const ids = new Map<string, any>();
    let datos = "";
    if (conDatos) {
      const { data: tur } = await db.from("resto_turnos").select("*").eq("local_id", local).is("cerrado_at", null).order("abierto_at", { ascending: false }).limit(1);
      const t = tur?.[0];
      const ini = t ? t.abierto_at : new Date(Date.now() - 14 * 3600_000).toISOString();
      const [{ data: cue }, { data: gas }, { data: com }, { data: pend }, { data: ult }, { data: loc }] = await Promise.all([
        db.from("resto_cuentas").select("*").eq("local_id", local).gte("created_at", ini).order("created_at").limit(400),
        db.from("resto_gastos").select("*").eq("local_id", local).gte("created_at", ini).limit(100),
        db.from("resto_comandas").select("mesa,items,garzon,created_at,cerrada,estado").eq("local_id", local).gte("created_at", new Date(Date.now() - 14 * 3600_000).toISOString()).gt("mesa", 0).limit(600),
        db.from("resto_robi_acciones").select("tipo,params,titulo,estado,created_at").eq("local_id", local).gte("created_at", ini).limit(50),
        db.from("resto_turnos").select("abierto_at,cerrado_at,cerrado_por,diferencia,esperado_efectivo,contado_efectivo,nota").eq("local_id", local).not("cerrado_at", "is", null).order("cerrado_at", { ascending: false }).limit(1),
        db.from("resto_locales").select("nombre,garzon_cobra").eq("id", local).maybeSingle(),
      ]);
      const L: string[] = [];
      L.push("Local: " + (loc?.nombre || "") + (loc && loc.garzon_cobra === false ? " (solo la caja cobra)" : ""));
      L.push("Ahora: " + new Date().toLocaleString("es-CL", { timeZone: "America/Santiago" }));
      if (t) L.push(`Turno abierto desde ${hora(t.abierto_at)} por ${t.abierto_por || "?"} · sencillo inicial ${pesos(t.monto_inicial)}`);
      else L.push("No hay caja abierta (se muestran las últimas 14 horas).");
      if (ult?.[0]) { const x = ult[0]; L.push(`Último cierre: ${new Date(x.cerrado_at).toLocaleString("es-CL", { timeZone: "America/Santiago" })} por ${x.cerrado_por || "?"} · esperado ${pesos(x.esperado_efectivo)} · contado ${pesos(x.contado_efectivo)} · diferencia ${pesos(x.diferencia)}${x.nota ? " · nota: " + String(x.nota).slice(0, 120) : ""}`); }
      const tot: Record<string, number> = {};
      L.push("\nCOBROS (#código · hora · lugar · forma de pago · total cobrado [venta + propina 10% + propina extra tarjeta] · garzón · cobró · productos):");
      for (const c of cue || []) {
        const cod = String(c.id).slice(0, 8); ids.set(cod, c);
        const cobrado = (+c.total || 0) + (+c.propina || 0) + (+c.propina_tarj || 0);
        tot[c.metodo] = (tot[c.metodo] || 0) + cobrado;
        const its = (c.items || []).map((i: any) => `${i.q}× ${i.n}`).join(", ");
        L.push(`#${cod} · ${hora(c.created_at)} · ${lugar(c.mesa)} · ${c.metodo}${c.metodo === "Mixto" ? " (" + pesos(c.pago_efec) + " efectivo)" : ""} · ${pesos(cobrado)} [${pesos(c.total)} + ${pesos(c.propina)} + ${pesos(c.propina_tarj)}] · ${c.garzon || "-"} · ${c.cobrado_por || "-"} · ${its}${c.metodo_original ? " · (corregido, era " + c.metodo_original + ")" : ""}${c.descuento ? " · descuento " + pesos(c.descuento) : ""}`);
      }
      if (!(cue || []).length) L.push("(sin cobros)");
      L.push("Totales cobrados por forma de pago: " + (Object.entries(tot).map(([k, v]) => k + " " + pesos(v)).join(" · ") || "-"));
      L.push("\nGASTOS Y RETIROS DE CAJA:");
      for (const g of gas || []) L.push(`${hora(g.created_at)} · ${g.tipo || ""} ${g.numero || ""} · ${g.detalle || g.proveedor || ""} · ${pesos(g.monto)} · ${g.registrado_por || ""}${g.anulado ? " · ANULADO" : ""}`);
      if (!(gas || []).length) L.push("(ninguno)");
      // Lo pedido por mesa (para saber si un cobro supera lo pedido)
      const ped: Record<string, Record<string, number>> = {};
      for (const k of com || []) for (const i of k.items || []) { const m = String(k.mesa); ped[m] = ped[m] || {}; ped[m][i.n] = (ped[m][i.n] || 0) + (+i.q || 0); }
      L.push("\nPEDIDO EN COMANDAS POR MESA (últimas 14 h):");
      for (const [m, its] of Object.entries(ped)) L.push(lugar(+m) + ": " + Object.entries(its).map(([n, q]) => q + "× " + n).join(", "));
      L.push("\nPROPUESTAS DE ESTE TURNO:");
      for (const p of pend || []) L.push(`${p.estado} · ${p.titulo}`);
      if (!(pend || []).length) L.push("(ninguna)");
      // ---- Operación del local (administración y caja) ----
      const hace = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
      const hoySt = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
      const diaDe = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
      const [{ data: menu }, { data: ins }, { data: tor }, { data: abo }, { data: resv }, { data: anu }, { data: qra }, { data: qrp }, { data: pedA }, { data: ses }, { data: gzs }, { data: alr }] = await Promise.all([
        db.from("resto_menu").select("nombre,categoria,precio,activo,stock,stock_min,agotado,estacion").eq("local_id", local).limit(600),
        db.from("resto_insumos").select("nombre,unidad,stock,stock_min,vence,activo").eq("local_id", local).limit(400),
        db.from("resto_tortas").select("id,cliente,telefono,descripcion,precio,entrega_at,estado,nota").eq("local_id", local).gte("entrega_at", hace(48)).lte("entrega_at", new Date(Date.now() + 14 * 86400_000).toISOString()).order("entrega_at").limit(80),
        db.from("resto_tortas_abonos").select("torta_id,monto,metodo,anulado").eq("local_id", local).gte("created_at", hace(24 * 60)).limit(800),
        db.from("resto_reservas").select("fecha,hora,personas,nombre,mesa,nota,estado").eq("local_id", local).gte("fecha", hoySt).order("fecha").limit(60),
        db.from("resto_anulaciones").select("item_n,cantidad,precio,mesa,garzon,motivo,estado,pedida_por,resuelta_por,created_at").eq("local_id", local).gte("created_at", hace(16)).limit(100),
        db.from("resto_qr_avisos").select("mesa,tipo,atendido,garzon,created_at").eq("local_id", local).gte("created_at", hace(4)).limit(100),
        db.from("resto_qr_pedidos").select("mesa,estado,garzon,created_at").eq("local_id", local).gte("created_at", hace(4)).limit(100),
        db.from("resto_pedidos").select("num,tipo,cliente,cerrado,created_at").eq("local_id", local).gte("created_at", hace(16)).limit(60),
        t ? db.from("resto_sesiones").select("usuario,rol,entrada,salida").eq("turno_id", t.id).limit(100) : Promise.resolve({ data: [] }),
        db.from("resto_garzones").select("nombre,activo,caja,pin").eq("local_id", local).limit(60),
        db.from("resto_control_alertas").select("gravedad,titulo,detalle,visto_por,created_at").eq("local_id", local).gte("created_at", hace(36)).order("created_at", { ascending: false }).limit(20),
      ]);
      const abT: Record<string, number> = {};
      for (const a of abo || []) if (!a.anulado) abT[a.torta_id] = (abT[a.torta_id] || 0) + (+a.monto || 0);
      L.push("\nCOMANDAS DE MESAS AÚN NO COBRADAS (hora · lugar · garzón · estado · productos):");
      const abiertas = (com || []).filter((k: any) => !k.cerrada);
      for (const k of abiertas.slice(-40)) L.push(`${hora(k.created_at)} · ${lugar(k.mesa)} · ${k.garzon || "-"} · ${k.estado || ""} · ${(k.items || []).map((i: any) => i.q + "× " + i.n).join(", ")}`);
      if (!abiertas.length) L.push("(ninguna)");
      L.push("\nPEDIDOS PARA LLEVAR / DELIVERY (16 h): " + ((pedA || []).map((p: any) => `#${p.num} ${p.tipo} ${p.cliente || ""}${p.cerrado ? " (cerrado)" : " (abierto)"}`).join(" · ") || "(ninguno)"));
      L.push("\nCARTA E INVENTARIO (producto · precio · stock/mínimo):");
      const bajos = (menu || []).filter((m: any) => m.activo !== false && m.stock != null && +m.stock <= +(m.stock_min || 0));
      L.push("Bajo el mínimo o agotados: " + (bajos.map((m: any) => `${m.nombre} (${m.stock}/${m.stock_min || 0})`).join(", ") || "ninguno"));
      L.push("Marcados agotados: " + ((menu || []).filter((m: any) => m.agotado).map((m: any) => m.nombre).join(", ") || "ninguno"));
      L.push("Carta: " + (menu || []).filter((m: any) => m.activo !== false).map((m: any) => `${m.nombre} ${pesos(m.precio)}${m.stock != null ? " [" + m.stock + "]" : ""}`).join(" · ").slice(0, 9000));
      const insB = (ins || []).filter((i: any) => i.activo !== false && (+i.stock <= +(i.stock_min || 0) || (i.vence && i.vence <= new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10))));
      L.push("Insumos de producción bajos o por vencer: " + (insB.map((i: any) => `${i.nombre} ${i.stock} ${i.unidad || ""} (mín ${i.stock_min || 0}${i.vence ? ", vence " + i.vence : ""})`).join(", ") || "ninguno"));
      L.push("\nENCARGOS DE TORTAS (de ayer a 14 días):");
      for (const x of tor || []) L.push(`${new Date(x.entrega_at).toLocaleString("es-CL", { timeZone: "America/Santiago", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · ${x.cliente || ""} ${x.telefono || ""} · ${x.descripcion || ""} · precio ${pesos(x.precio)} · abonado ${pesos(abT[x.id] || 0)} · saldo ${pesos((+x.precio || 0) - (abT[x.id] || 0))} · ${x.estado || ""}${x.nota ? " · " + x.nota : ""}`);
      if (!(tor || []).length) L.push("(ninguno)");
      L.push("\nRESERVAS DESDE HOY:");
      for (const x of resv || []) L.push(`${x.fecha} ${x.hora || ""} · ${x.nombre || ""} · ${x.personas || "?"} personas · mesa ${x.mesa || "-"} · ${x.estado || ""}${x.nota ? " · " + x.nota : ""}`);
      if (!(resv || []).length) L.push("(ninguna)");
      L.push("\nANULACIONES DE PRODUCTOS (16 h):");
      for (const x of anu || []) L.push(`${hora(x.created_at)} · ${lugar(x.mesa)} · ${x.cantidad}× ${x.item_n} ${pesos(x.precio)} · ${x.garzon || x.pedida_por || ""} · ${x.estado}${x.resuelta_por ? " por " + x.resuelta_por : ""} · ${x.motivo || ""}`);
      if (!(anu || []).length) L.push("(ninguna)");
      L.push("\nAVISOS QR (4 h): " + ((qra || []).map((a: any) => `${hora(a.created_at)} ${lugar(a.mesa)} ${a.tipo}${a.atendido ? " atendido" : " SIN ATENDER"}${a.garzon ? " (" + a.garzon + ")" : ""}`).join(" · ") || "(ninguno)"));
      L.push("PEDIDOS QR (4 h): " + ((qrp || []).map((a: any) => `${hora(a.created_at)} ${lugar(a.mesa)} ${a.estado}`).join(" · ") || "(ninguno)"));
      L.push("\nPERSONAL: garzones activos: " + ((gzs || []).filter((g: any) => g.activo !== false).map((g: any) => g.nombre + (g.caja && g.pin ? " (caja)" : "")).join(", ") || "-"));
      L.push("Quién entró a la caja este turno: " + ((ses || []).map((x: any) => `${x.usuario} ${hora(x.entrada)}${x.salida ? "–" + hora(x.salida) : " (sigue)"}`).join(" · ") || "-"));
      L.push("\nALERTAS DEL CONTROL DE CAJA (36 h): " + ((alr || []).map((a: any) => `${hora(a.created_at)} [${a.gravedad}] ${a.titulo}${a.visto_por ? " (vista por " + a.visto_por + ")" : " (sin ver)"}`).join(" · ") || "(ninguna)"));

      if (todo) {
        // ---- Solo administración: ventas de 7 días, propinas por garzón, asistencia y registro de cambios ----
        const [{ data: c7 }, { data: bit }, { data: rr }, { data: mar }] = await Promise.all([
          db.from("resto_cuentas").select("mesa,total,propina,propina_efec,propina_tarj,metodo,garzon,items,descuento,created_at").eq("local_id", local).gte("created_at", hace(24 * 8)).limit(5000),
          db.from("resto_bitacora").select("at,quien,tabla,accion,fila,detalle").eq("local_id", local).gte("at", hace(24)).order("at", { ascending: false }).limit(40),
          db.from("rrhh_estado").select("data").eq("local_id", local).maybeSingle(),
          db.from("rrhh_marcaciones").select("emp_id,tipo,ts,distancia_m").eq("local_id", local).gte("ts", hace(24)).order("ts").limit(300),
        ]);
        const porDia: Record<string, { v: number; n: number; p: number }> = {};
        const prop: Record<string, { p10: number; pe: number; pt: number; n: number; v: number }> = {};
        const prod: Record<string, { q: number; m: number }> = {};
        const metHoy: Record<string, number> = {};
        let descHoy = 0;
        for (const c of c7 || []) {
          const d = diaDe(c.created_at); porDia[d] = porDia[d] || { v: 0, n: 0, p: 0 };
          porDia[d].v += +c.total || 0; porDia[d].n++; porDia[d].p += (+c.propina || 0) + (+c.propina_tarj || 0);
          if (d !== hoySt) continue;
          metHoy[c.metodo] = (metHoy[c.metodo] || 0) + (+c.total || 0) + (+c.propina || 0) + (+c.propina_tarj || 0);
          descHoy += +c.descuento || 0;
          const g = c.garzon || "(sin garzón)"; prop[g] = prop[g] || { p10: 0, pe: 0, pt: 0, n: 0, v: 0 };
          prop[g].p10 += +c.propina || 0; prop[g].pe += +c.propina_efec || 0; prop[g].pt += +c.propina_tarj || 0; prop[g].n++; prop[g].v += +c.total || 0;
          for (const i of c.items || []) { prod[i.n] = prod[i.n] || { q: 0, m: 0 }; prod[i.n].q += +i.q || 0; prod[i.n].m += (+i.q || 0) * (+i.p || 0); }
        }
        L.push("\nVENTAS POR DÍA, ÚLTIMOS 8 DÍAS (venta sin propina · cuentas · propinas 10%+tarjeta):");
        for (const [d, x] of Object.entries(porDia).sort()) L.push(`${d}${d === hoySt ? " (HOY)" : ""} · ${pesos(x.v)} · ${x.n} cuentas · propinas ${pesos(x.p)} · ticket promedio ${pesos(x.n ? x.v / x.n : 0)}`);
        L.push("HOY cobrado por forma de pago (incluye propinas): " + (Object.entries(metHoy).map(([k, v]) => k + " " + pesos(v)).join(" · ") || "-") + (descHoy ? " · descuentos " + pesos(descHoy) : ""));
        L.push("\nPROPINAS Y VENTAS DE HOY POR GARZÓN (propina 10% · propina en efectivo directa · propina extra tarjeta · cuentas · venta):");
        for (const [g, x] of Object.entries(prop)) L.push(`${g} · ${pesos(x.p10)} · ${pesos(x.pe)} · ${pesos(x.pt)} · ${x.n} · ${pesos(x.v)}`);
        L.push("\nPRODUCTOS MÁS VENDIDOS HOY: " + Object.entries(prod).sort((a, b) => b[1].q - a[1].q).slice(0, 25).map(([n, x]) => `${n} ${x.q} (${pesos(x.m)})`).join(" · "));
        const emps: Record<string, string> = {};
        for (const e of ((rr?.data as any)?.empleados || [])) if (e && e.id) emps[e.id] = e.nombre || e.id;
        L.push("\nASISTENCIA RRHH (marcaciones 24 h): " + ((mar || []).map((m: any) => `${emps[m.emp_id] || "?"} ${m.tipo} ${hora(m.ts)}${m.distancia_m != null ? " a " + Math.round(m.distancia_m) + " m" : ""}`).join(" · ") || "(ninguna)"));
        L.push("\nREGISTRO DE CAMBIOS (24 h):");
        for (const b of bit || []) L.push(`${hora(b.at)} · ${b.quien || "?"} · ${b.accion} ${b.tabla.replace("resto_", "")} · ${b.fila || ""} · ${JSON.stringify(b.detalle || {}).slice(0, 160)}`);
      }
      datos = L.join("\n").slice(0, 90000);
    }

    const system = conDatos ? SISTEMA_BASE + SISTEMA_DATOS + `\n\nQuien te habla: ${quien} (${rol || "sin PIN"}).\n\nDATOS:\n` + datos
      : SISTEMA_BASE + `\n\nQuien te habla: ${quien}. No tienes acceso a las ventas para esta persona: si pregunta por plata, caja o cobros, dile que eso lo revisa la administradora o la caja.`;

    const acciones: { id: string; titulo: string }[] = [];
    let texto = "";
    for (let vuelta = 0; vuelta < 4; vuelta++) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": clave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: conDatos ? MODELO_DATOS : MODELO_GUIA, max_tokens: 900, system, messages: msgs, ...(conDatos ? { tools: HERRAMIENTAS } : {}) }),
      });
      if (!r.ok) return json({ error: "ia", detalle: r.status }, 502);
      const j = await r.json();
      const partes = j.content || [];
      texto = partes.filter((p: any) => p.type === "text").map((p: any) => p.text).join("").trim() || texto;
      const usos = partes.filter((p: any) => p.type === "tool_use");
      if (j.stop_reason !== "tool_use" || !usos.length) break;
      msgs.push({ role: "assistant", content: partes });
      const resultados = [];
      for (const t of usos) {
        let res = "";
        const x = t.input || {};
        const c = ids.get(String(x.cobro || "").replace(/^#/, "").slice(0, 8));
        if (!c) res = "Error: ese código de cobro no está en DATOS.";
        else if (x.tipo === "corregir_metodo" && (!["Efectivo", "Tarjeta", "Transferencia"].includes(x.metodo) || x.metodo === c.metodo || c.metodo === "Mixto")) res = "Error: forma de pago no válida o igual a la actual (los pagos mixtos se corrigen a mano).";
        else {
          const { data: ya } = await db.from("resto_robi_acciones").select("id").eq("local_id", local).eq("estado", "pendiente").eq("tipo", x.tipo).eq("params->>cuenta_id", c.id).limit(1);
          if (ya?.length) res = "Ya existe una propuesta pendiente igual; no se creó otra.";
          else {
            const { data: ins, error } = await db.from("resto_robi_acciones").insert({
              local_id: local, tipo: x.tipo, params: { cuenta_id: c.id, ...(x.metodo ? { metodo: x.metodo } : {}) },
              titulo: String(x.titulo || "").slice(0, 160) || (x.tipo === "anular_cobro" ? "Anular cobro" : "Corregir forma de pago"),
              motivo: String(x.motivo || "").slice(0, 400) || "Propuesto por Robi", pedido_por: quien,
            }).select("id,titulo").single();
            if (error) res = "Error al guardar la propuesta: " + error.message;
            else { acciones.push(ins); res = "Propuesta guardada. Queda pendiente de la autorización de la administradora o del ingeniero."; }
          }
        }
        resultados.push({ type: "tool_result", tool_use_id: t.id, content: res });
      }
      msgs.push({ role: "user", content: resultados });
    }
    if (!texto) return json({ error: "vacio" }, 502);
    await db.from("resto_robi_log").insert({ local_id: local, quien, rol, pregunta: pregunta.slice(0, 800), respuesta: texto.slice(0, 2000) });
    return json({ texto, acciones, datos: conDatos });
  } catch (e) {
    return json({ error: "interno", detalle: String(e).slice(0, 160) }, 500);
  }
});
