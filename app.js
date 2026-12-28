/* =====================================================
   PROTECH RESTO — conectado a Supabase
   Cada local entra con su correo y clave (cuentas creadas por Protech)
   y solo ve sus propios datos (seguridad RLS en la base).
   ===================================================== */
const SB_URL = 'https://fchqqtdapyrgpkyxiful.supabase.co';
const SB_KEY = 'sb_publishable_7jjHrGLPJ51aP0BKwcIizg_bakLNqiY';
/* Pase de sesión del rol (lo entrega el servidor al verificar el PIN). Viaja en cada consulta a la base para que ella misma aplique los permisos. */
let RTOK = '';
const sb = supabase.createClient(SB_URL, SB_KEY, { global: { fetch: (u, o = {}) => { if (!RTOK || !String(u).includes('/rest/v1/')) return fetch(u, o); const h = new Headers(o.headers || {}); h.set('x-rol-token', RTOK); return fetch(u, { ...o, headers: h }); } } });
const $ = s => document.querySelector(s);
const money = n => '$' + Math.round(n).toLocaleString('es-CL');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mins = t => Math.max(0, Math.round((Date.now() - t) / 60000));

let D = null; // datos del local: {id,name,mesas,menu,comandas,cuentas}
let S = { garzon: '', rp: null, rpd: null, rph: null, user: null, loading: true, view: 'mesas', mesa: null, cart: {}, note: '', cerrando: false, parcial: false, sel: {}, propina: true, metodo: 'Efectivo', err: '', ok: '', busy: false, setpass: false, olvide: false, admin: false, rol: null, quien: '', f: {}, np: null, th: null, mos: false, ses: null, back: null, qk: null, rc: '', pinErr: '', av: { locales: [], cargado: false, msg: '', err: '' }, af: { nombre: '', mesas: '6', email: '' } };
const L = () => D;
/* Si la base todavía no tiene la columna propina_efec_caja (falta la migración 023), el cobro se guarda igual sin ella */
const sinColPq = c => { const { propina_efec_caja, ...resto } = c; return resto; };
const errPq = r => r && r.error && /propina_efec_caja/i.test(r.error.message || '');
const insertarCuenta = async c => { let r = await sb.from('resto_cuentas').insert(c); if (errPq(r)) r = await sb.from('resto_cuentas').insert(sinColPq(c));
  /* El pago mixto necesita la migración 029: sin ella no se guarda (no se puede perder cuánto fue en efectivo) */
  if (r && r.error && /pago_efec/i.test(r.error.message || '')) r = { ...r, error: { ...r.error, message: 'Falta activar el pago mixto en la base de datos (migración 029). Avisa a Protech; mientras tanto cobra en efectivo o tarjeta.' } };
  return r; };
const extraCuenta = () => ({ ...(D.turno ? { turno_id: D.turno.id } : {}), ...(S.quien ? { cobrado_por: S.quien } : {}) });
/* ---------- Roles y PIN ----------
   Si el local tiene PIN de administradora, cada persona elige quién es y entra con su PIN.
   Administradora: todo. Garzón: solo Mesas (tomar pedidos y cobrar). Cocina: Cocina y Cafetería.
   Si el local aún no configuró PIN, funciona como siempre (todo visible). */
const rolesOn = () => !!(D && D.adminPin);
const esIng = () => S.rol === 'ingeniero';
const esAdm = () => !rolesOn() || S.rol === 'admin' || esIng();
const TABS = { admin: ['mesas', 'cocina', 'cafe', 'resv', 'turno', 'caja', 'tortas', 'resumen', 'inv', 'prod', 'abast', 'garz', 'coms', 'carta', 'bit', 'soporte'], garzon: ['mesas'], cocina: ['cocina'] };
TABS.ingeniero = TABS.admin; /* Carlos Oporto (Ingeniero de Software): ve todos los paneles */
/* Tramos: Resto se activa por etapas. La administradora ve solo las pestañas de su tramo y de los anteriores; las demás quedan con candado.
   Solo Protech (el ingeniero) cambia el tramo del local. Sin tramo definido (migración 027) todo queda abierto. */
const TAB_NOM = { mesas: 'Mesas', cocina: 'Cocina', cafe: 'Cafetería', carta: 'Carta y mesas', garz: 'Garzones', asis: 'Mi asistencia', turno: 'Caja', caja: 'Ventas', tortas: 'Ventas de tortas', resumen: 'Resumen', coms: 'Comandas', inv: 'Inventario', resv: 'Reservas', bit: 'Registro de cambios', prod: 'Inventario de producción', abast: 'Compras y recetas', soporte: 'Soporte' };
const TRAMOS = [
  { n: 1, nombre: 'Salir a vender', tabs: ['mesas', 'cocina', 'cafe', 'carta', 'garz'] },
  { n: 2, nombre: 'Cuadrar el día', tabs: ['turno', 'caja', 'tortas', 'resumen', 'coms', 'inv'] },
  { n: 3, nombre: 'Control del local', tabs: ['resv', 'bit'] },
  { n: 4, nombre: 'Producción y costos', tabs: ['prod', 'abast'] }
];
const TAB_TRAMO = {}; TRAMOS.forEach(t => t.tabs.forEach(k => { TAB_TRAMO[k] = t.n; }));
const tabBloqueada = k => !!D && (TAB_TRAMO[k] || 1) > (D.tramo || 4);
const veTodo = () => esIng() || !!S.admin; /* Protech ve todo, aunque el tramo del local esté bloqueado */
/* Cobrar en caja: la administradora autoriza a cada garzón (necesita PIN). Los demás toman pedidos pero no cobran. */
const cajaGarzon = () => { const g = D && D.garzones.find(x => x.n === S.quien && x.on); return !!(g && g.pin && g.cj); };
const puedeCobrar = () => !rolesOn() || S.rol === 'admin' || esIng() || (S.rol === 'garzon' && cajaGarzon());
/* Todos los garzones cobran sus mesas; la venta por mostrador y la pestaña Caja son solo para la administradora y los garzones autorizados con PIN */
const puedeCobrarMesa = () => !rolesOn() || S.rol === 'admin' || esIng() || (S.rol === 'garzon' && cajaGarzon());
/* Si el local dejó "garzón puede cobrar" en NO, el garzón sin PIN de caja solo pide la cuenta y la caja la cobra */
const soloPideCuenta = () => esGarzonRol() && !puedeCobrarMesa();
const cuentaPedida = n => { const a = abiertas(n); return a.length > 0 && a.every(c => c.cp); };
/* Propina que el garzón indicó al pedir la cuenta ({inc, pct, tj, efe, donde}): la caja la ve y la usa al cobrar. El garzón no registra el pago. */
const ppDe = n => { const c = abiertas(n).find(x => x.pp); return c ? c.pp : null; };
const gpBase = n => { const p = ppDe(n); return { n, inc: p ? p.inc !== false : true, pct: p && p.pct != null ? +p.pct : pctProp(), tj: p ? +p.tj || 0 : 0, efe: p ? +p.efe || 0 : 0, donde: p && p.donde === 'mano' ? 'mano' : 'caja' }; };
const gpEst = n => { if (!S.gp || S.gp.n !== n) S.gp = gpBase(n); return S.gp; };
const gpPaquete = n => { const g = gpEst(n); return { inc: g.inc, pct: g.pct, tj: Math.max(0, Math.round(+g.tj || 0)), efe: Math.max(0, Math.round(+g.efe || 0)), donde: g.donde, por: S.quien || '' }; };
const ppTexto = p => !p ? 'Sin propina indicada' : (p.inc === false ? 'Sin propina sugerida' : 'Propina ' + p.pct + '%') + (p.tj ? ' + ' + money(p.tj) + ' extra con tarjeta' : '') + (p.efe ? ' + ' + money(p.efe) + ' en efectivo (' + (p.donde === 'mano' ? 'directo al garzón' : 'quedó en la caja') + ')' : '');
/* Al abrir el cobro en la caja se precarga lo que indicó el garzón; la caja puede cambiarlo */
const aplicarPP = n => { const p = ppDe(n); if (!p) return; S.propina = p.inc !== false; S.propPct = p.pct != null && +p.pct !== pctProp() ? +p.pct : null; if (p.tj) S.pt = String(p.tj); if (p.efe) { S.pe = String(p.efe); S.peDonde = p.donde === 'mano' ? 'mano' : null; } };
/* Mesas propias: cada mesa es de quien la tomó. Un garzón no entra a la mesa de otro; solo quien tiene caja (PIN autorizado) puede abrirla para cobrarla. */
const duenoMesa = n => ((abiertas(n).find(c => c.garzon) || {}).garzon) || '';
const esGarzonRol = () => rolesOn() && S.rol === 'garzon';
const mesaPropia = n => { const d = duenoMesa(n); return !esGarzonRol() || !d || d === S.quien; };
/* Pedidos por voz, en prueba: siempre para el ingeniero; en otros equipos, solo donde él lo active (queda guardado en ese equipo). */
const vozPedEq = () => { try { return localStorage.getItem('pr-voz-ped') === '1'; } catch (e) { return false; } };
const vozPedOn = () => esIng() || vozPedEq();
const vozPedCard = () => !esIng() ? '' : `<div class="card" style="margin-bottom:12px"><b>🎤 Pedidos por voz (en prueba)</b><p class="mut" style="margin:4px 0 8px">${vozPedEq() ? 'Activado en este equipo: cualquier garzón que entre aquí ve el micrófono.' : 'Por ahora solo lo ves tú. Actívalo en este equipo para que lo pruebe un garzón.'} Ejemplo: "mesa 5, dos cafés y un jugo sin azúcar".</p><button class="${vozPedEq() ? 'btn-bad' : 'btn'}" data-act="vozped">${vozPedEq() ? 'Desactivar en este equipo' : 'Activar en este equipo'}</button></div>`;
const puedeVerMesa = n => mesaPropia(n) || cajaGarzon();
const puedeCobrarEsta = n => puedeCobrarMesa() && puedeVerMesa(n);
const misTabs00 = () => !rolesOn() ? TABS.admin : S.rol === 'garzon' && cajaGarzon() ? ['mesas', 'turno', 'tortas'] : (TABS[S.rol] || []);
/* Los garzones de locales con RRHH tienen además "Mi asistencia" (marcar entrada y salida con GPS, ver sus turnos) */
const misTabs0 = () => { const t = misTabs00(); return S.rol === 'garzon' && D && RRHH_LOCALES.includes(D.id) ? t.concat(['asis']) : t; };
/* La administradora (y el ingeniero) ven las pestañas bloqueadas con candado; garzones y cocina simplemente no las ven */
const misTabs = () => esAdm() ? misTabs0() : misTabs0().filter(k => !tabBloqueada(k));
async function hpin(scope, pin) {
  const b = new TextEncoder().encode(D.id + ':' + scope + ':' + pin);
  const h = await crypto.subtle.digest('SHA-256', b);
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const sinFuncion = e => !!(e && /does not exist|could not find the function|PGRST202|schema cache/i.test(e.message || ''));
/* Verifica el PIN en el servidor. Devuelve {ok, token, quien, caja} | {ok:false, error} | {legacy:true} si la base aún no tiene la migración 015 */
async function loginRol(rol, ref, pin, temp) {
  const r = await sb.rpc('resto_login', { p_rol: rol, p_ref: ref, p_pin: pin || '', p_temp: !!temp });
  if (r.error && sinFuncion(r.error)) { SIN_PASES = true; try { localStorage.setItem('pr-sp', '1'); } catch (e) {} return { legacy: true }; }
  if (r.error) return { ok: false, error: 'red' };
  SIN_PASES = false; try { localStorage.removeItem('pr-sp'); } catch (e) {}
  return r.data || { ok: false, error: 'pin' };
}
const msgLogin = r => r.error === 'bloqueado' ? 'Demasiados intentos fallidos. Espera 10 minutos o pide ayuda a la administradora.' : r.error === 'red' ? 'No se pudo verificar el PIN. Revisa tu conexión e inténtalo de nuevo.' : r.error === 'sin_pin' ? 'Esa persona aún no tiene PIN. Pide a la administradora que cree uno.' : 'PIN incorrecto';
async function pinSet(rol, ref, pin) {
  const r = await sb.rpc('resto_pin_set', { p_rol: rol, p_ref: ref, p_pin: pin || '' });
  return r;
}
function entrar(rol, quien, tok) {
  RTOK = tok || ''; S.rol = rol; S.quien = quien; S.qk = null; S.pinErr = ''; S.mesa = null;
  S.garzon = rol === 'garzon' ? quien : '';
  S.view = misTabs()[0];
  if (rol !== 'ingeniero') guardarRol(D.id, rol, quien, tok); /* el ingeniero pide su clave cada vez */
  /* el dispositivo de la cocina queda abierto: si se recarga, vuelve solo a Cocina con la misma cocinera */
  try { if (rol === 'cocina') localStorage.setItem('pr-cocina', JSON.stringify({ lid: D.id, quien })); else localStorage.removeItem('pr-cocina'); } catch (e) {}
  S.ses = null; S.mos = false; ensureSes().then(render); pantalla();
}
/* Quién está usando este dispositivo se guarda en el propio equipo (no se pierde al recargar, cambiar de pestaña ni cuando el celular cierra la app).
   Se mantiene 16 h desde la última vez que se usó; "Cambiar" o "Salir" lo borran. */
const ROL_MS = 16 * 3600 * 1000;
function guardarRol(lid, rol, quien, tok) { try { localStorage.setItem('pr-rol', JSON.stringify({ lid, rol, quien, tok: tok === undefined ? RTOK : tok, t: Date.now() })); } catch (e) {} }
const olvidarRol = () => { RTOK = ''; try { sessionStorage.removeItem('pr-rol'); localStorage.removeItem('pr-rol'); localStorage.removeItem('pr-cocina'); } catch (e) {} };
const cocineraValida = q => D.cocineras.length ? D.cocineras.some(c => c.n === q && c.on) : q === 'Cocina';
let SIN_PASES = (() => { try { return localStorage.getItem('pr-sp') === '1'; } catch (e) { return false; } })(); /* verdadero si la base de datos aún no tiene la migración de pases */
function restaurarRol() {
  if (!rolesOn() || S.rol) return;
  try {
    let r = JSON.parse(localStorage.getItem('pr-rol') || 'null');
    if (r && r.rol !== 'cocina' && Date.now() - (r.t || 0) > ROL_MS) { localStorage.removeItem('pr-rol'); r = null; }
    if (!r) { const k = JSON.parse(localStorage.getItem('pr-cocina') || 'null'); if (k) r = { lid: k.lid, rol: 'cocina', quien: k.quien }; }
    if (r && r.lid === D.id && (r.rol === 'admin' || (r.rol === 'cocina' && cocineraValida(r.quien)) || (r.rol === 'garzon' && D.garzones.some(g => g.n === r.quien && g.on)))) {
      if ((r.rol === 'admin' || r.rol === 'garzon') && !r.tok) { /* pase ausente: hay que volver a entrar con PIN (si la base aún no usa pases, ver más abajo) */ if (!SIN_PASES) { localStorage.removeItem('pr-rol'); return; } }
      RTOK = r.tok || ''; S.rol = r.rol; S.quien = r.quien; S.garzon = r.rol === 'garzon' ? r.quien : ''; S.view = misTabs()[0]; guardarRol(r.lid, r.rol, r.quien, r.tok); ensureSes().then(() => {}); pantalla();
      if (r.tok) sb.rpc('resto_sesion_estado').then(x => { if (!x.error && !x.data && rolesOn() && S.rol && S.rol !== 'cocina') { S.rol = null; S.quien = ''; olvidarRol(); render(); } });
    }
  } catch (e) {}
}
function quienHTML() {
  const g = D.garzones.filter(x => x.on), coc = D.cocineras.filter(x => x.on);
  const ini = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  const tipo = k => k === 'tv' ? ['tv', '📺'] : k === 'admin' ? ['adm', '🔑'] : k === 'ing' ? ['ing', '⚙️'] : k === 'cocina' || k.startsWith('c:') ? ['coc', '👩‍🍳'] : ['', '☕'];
  const opt = (k, n, sub) => { const [c, e] = tipo(k); return `<button class="mesa" style="width:100%" data-act="qsel" data-k="${esc(k)}"><span class="quien-av ${c}">${esc(ini(n))}<i>${e}</i></span><b style="font-size:1.1rem">${esc(n)}</b><span>${sub}</span></button>`; };
  const h = new Date().getHours(), saludo = h < 12 ? 'Buenos días' : h < 20 ? 'Buenas tardes' : 'Buenas noches';
  let sel = '';
  if (S.qk) {
    const ing = S.qk === 'ing', nombre = ing ? 'Carlos Oporto' : S.qk === 'admin' ? 'Administradora' : S.qk.slice(2);
    sel = `<div class="card" style="margin-top:12px;display:grid;gap:10px"><b>${esc(nombre)}</b>
      <label class="mut">${ing ? 'Tu clave' : 'Tu PIN'}<input id="qpin" type="password" ${ing ? 'autocomplete="off" placeholder="Clave"' : 'inputmode="numeric" autocomplete="off" placeholder="••••"'} autofocus></label>
      ${S.pinErr ? `<div style="color:var(--bad);font-size:.9rem">${esc(S.pinErr)}</div>` : ''}
      <div style="display:flex;gap:8px"><button class="btn" style="flex:1" data-act="qok">Entrar</button><button class="btn-line" data-act="qback">Volver</button></div></div>`;
  }
  return `<header><div>${LOGO_TAZA}<div><b>${esc(D.name)}</b><small>Protech Resto</small></div></div><nav></nav><button class="btn-line" style="padding:6px 12px" data-act="logout">Salir</button></header>
  <main><div class="quien-top"><div class="saludo">${saludo} ☕</div><h2>¿Quién eres?</h2><div class="mut">Elige tu nombre para empezar el turno</div></div><div class="grid quien-grid">${opt('admin', 'Administradora', 'Todo el local')}${g.map(x => opt('g:' + x.n, x.n, 'Mesas y cobros')).join('')}${coc.length ? coc.map(x => opt('c:' + x.n, x.n, 'Cocina · comandas')).join('') : opt('cocina', 'Cocina', 'Comandas')}${opt('ing', 'Carlos Oporto', 'Ingeniero de Software')}${opt('tv', 'Pantalla del local', 'Pedidos listos en la tele')}</div>${sel}</main>`;
}

const chipsOpc = sel => { const o = [...new Set(sel.flatMap(i => (i.o || '').split(',').map(x => x.trim()).filter(Boolean)))]; return o.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">${o.map(x => `<button class="btn-line" style="padding:4px 10px" data-act="opc" data-o="${esc(x)}">+ ${esc(x)}</button>`).join('')}</div>` : ''; };
const pideOk = t => confirm(t);
const mesasLista = () => { const l = L(), r = []; for (let n = 1; n <= l.mesas; n++) r.push(n); for (let k = 1; k <= l.mesas2; k++) r.push(100 + k); return r; };
const abiertas = m => L().comandas.filter(c => !c.cerrada && c.mesa === m);
/* i.pg = unidades de ese producto que un cliente ya pagó por separado (cobro parcial) */
const totalMesa = m => abiertas(m).reduce((a, c) => a + c.items.reduce((s, i) => s + (i.q - (i.pg || 0)) * i.p, 0), 0);
const pagada = c => c.items.every(i => (i.pg || 0) >= i.q);
/* las mesas del piso 2 se guardan como 101, 102… (así no chocan con las del piso 1) */
const nm = m => {
  if (m === 0) return 'Venta mostrador';
  if (m >= 1000) { const p = (D && D.pedidos || []).find(x => x.num === m); return p ? (p.tipo === 'delivery' ? 'Delivery' : 'Para llevar') + ' #' + (m - 1000) + (p.cliente ? ' · ' + esc(p.cliente) : '') : 'Pedido #' + (m - 1000); }
  return m > 100 ? 'Piso 2 · Mesa ' + (m - 100) : 'Mesa ' + m;
};
const fv = k => esc(S.f[k] ?? '');
const pedDe = n => ((D && D.pedidos) || []).find(p => p.num === n);
const cajaAbierta = () => !rolesOn() || !!D.turno;
const consumirRecetas = pares => { (pares || []).filter(([m]) => D.recetas.some(r => r.m === m)).forEach(([m, q]) => { Promise.resolve(sb.rpc('resto_receta_consumir', { p_menu: m, p_cant: q, p_por: S.quien || '' })).catch(() => {}); }); };
const hoyIso = () => fechaIso(new Date());
const resDe = n => ((D && D.reservas) || []).filter(r => r.mesa === n && r.estado === 'pendiente' && r.fecha === hoyIso()).sort((a, b) => a.hora.localeCompare(b.hora))[0];
/* Orden alfabético (A–Z) sin distinguir mayúsculas ni tildes, y los números en orden natural. Se usa en todos los inventarios. */
const porNombre = (a, b) => String(a.n || '').localeCompare(String(b.n || ''), 'es', { sensitivity: 'base', numeric: true });
/* Productos con el mismo nombre (sin mayúsculas, tildes ni espacios extra) en el mismo local */
const repetidos = () => { const g = {}; L().menu.forEach(i => { const k = norm(i.n).replace(/\s+/g, ' '); (g[k] = g[k] || []).push(i); }); return Object.values(g).filter(x => x.length > 1).sort((a, b) => porNombre(a[0], b[0])); };
const bajoStock = () => L().menu.filter(i => i.s != null && i.s <= i.sm).sort(porNombre);
const hoy = t => new Date(t).toDateString() === new Date().toDateString();

/* ---------- Sonidos y avisos ---------- */
const SNDL = { ambos: 'todo', cocina: 'solo cocina', salon: 'solo salón', off: 'apagado' };
const esCafe = c => c.est === 'cafeteria';
let SND = 'ambos'; try { SND = localStorage.getItem('pr-snd') || 'ambos'; } catch (e) {}
if (!SNDL[SND]) SND = 'ambos';
let AC = null;
function ctx() { try { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume(); return AC; } catch (e) { return null; } }
function tono(f, t0, dur, tipo, vol) {
  const c = ctx(); if (!c) return;
  const o = c.createOscillator(), g = c.createGain(); o.type = tipo; o.frequency.value = f; o.connect(g); g.connect(c.destination);
  const t = c.currentTime + t0; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.start(t); o.stop(t + dur + 0.05);
}
function vibra(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
function sonarCocina() { for (let i = 0; i < 3; i++) { tono(988, i * 0.75, 0.32, 'square', 0.9); tono(1319, i * 0.75 + 0.36, 0.32, 'square', 0.9); } vibra([300, 150, 300, 150, 300]); }
function sonarListo() { tono(784, 0, 0.35, 'sine', 0.8); tono(1047, 0.3, 0.35, 'sine', 0.8); tono(1319, 0.6, 0.7, 'sine', 0.8); vibra([200, 100, 200]); }
function toast(txt, cls) {
  const el = $('#toast'); if (!el) return;
  const d = document.createElement('div'); d.className = cls; d.innerHTML = esc(txt); el.appendChild(d);
  while (el.children.length > 4) el.removeChild(el.firstChild);
  setTimeout(() => { if (d.parentNode) d.remove(); }, 12000);
}
document.addEventListener('pointerdown', () => ctx());
document.addEventListener('click', e => { if (e.target.closest('#toast')) $('#toast').innerHTML = ''; });
/* Avisos: la administradora recibe TODO (comandas, listos, cafetería, pedidos, stock, reservas).
   Garzón: solo sus pedidos listos. Cocina: solo comandas nuevas. */
let EX = null; const ATR = new Set();
function avisar(prev) {
  const rol = rolesOn() ? S.rol : 'admin', adm = rol === 'admin' || rol === 'ingeniero';
  const modo = adm ? (SND === 'off' ? 'off' : 'ambos') : SND;
  const por = c => nm(c.mesa) + (c.garzon ? ' (' + c.garzon + ')' : '');
  const nuevos = D.comandas.filter(c => !prev.has(c.id) && c.estado === 'pendiente' && !esCafe(c));
  const cafes = D.comandas.filter(c => !prev.has(c.id) && esCafe(c));
  const listos = D.comandas.filter(c => c.estado === 'listo' && prev.get(c.id) !== 'listo' && !esCafe(c) && (rol !== 'garzon' || c.garzon === S.quien));
  if (nuevos.length && (adm || rol === 'cocina') && (modo === 'cocina' || modo === 'ambos')) { sonarCocina(); toast('NUEVA COMANDA · ' + nuevos.map(por).join(', '), 'tk-c'); }
  if (listos.length && (adm || rol === 'garzon') && (modo === 'salon' || modo === 'ambos')) { sonarListo(); toast('PEDIDO LISTO · ' + listos.map(por).join(', '), 'tk-l'); }
  const esQR = c => (c.note || '').startsWith('📱');
  const qrs = D.comandas.filter(c => !prev.has(c.id) && esQR(c) && !c.garzon);
  if (qrs.length && rol === 'garzon' && modo !== 'off') { sonarListo(); toast('PEDIDO QR · ' + [...new Set(qrs.map(c => nm(c.mesa)))].join(', '), 'tk-l'); }
  const tarde = D.comandas.filter(c => !c.cerrada && c.estado !== 'entregado' && c.estado !== 'listo' && !esCafe(c) && mins(c.t) >= 20 && !ATR.has(c.id));
  tarde.forEach(c => ATR.add(c.id));
  if (tarde.length && (adm || rol === 'cocina') && modo !== 'off' && modo !== 'salon') { sonarCocina(); toast('ATRASADA · ' + tarde.map(por).join(', '), 'tk-c'); }
  if (adm && modo !== 'off' && cafes.length) toast('CAFETERÍA · ' + cafes.map(por).join(', '), 'tk-l');
}
function avisarExtra() {
  const adm = esAdm(), ids = new Set((D.pedidos || []).map(p => p.id)), bajos = new Set(bajoStock().map(i => i.id));
  if (EX && EX.lid === D.id && adm && SND !== 'off') {
    const np = D.pedidos.filter(p => !EX.ped.has(p.id));
    if (np.length) { sonarListo(); toast('NUEVO ' + np.map(p => (p.tipo === 'delivery' ? 'DELIVERY' : 'PARA LLEVAR') + ' #' + (p.num - 1000) + ' · ' + p.cliente).join(', '), 'tk-c'); }
    const nb = bajoStock().filter(i => !EX.low.has(i.id));
    if (nb.length) toast('STOCK BAJO · ' + nb.map(i => i.n + ' (' + i.s + ')').join(', '), 'tk-c');
  }
  EX = { lid: D.id, ped: ids, low: bajos };
}
/* Anulaciones: la administradora recibe las solicitudes; el garzón, la respuesta; la cocina, el aviso de lo que ya no debe preparar */
let EXA = null;
function avisarAnu() {
  const an = D.anulaciones || [], rol = rolesOn() ? S.rol : 'admin', adm = rol === 'admin' || rol === 'ingeniero';
  if (EXA && EXA.lid === D.id) {
    const modo = adm ? (SND === 'off' ? 'off' : 'ambos') : SND;
    const cambio = an.filter(a => EXA.m.get(a.id) !== a.estado);
    const txt = a => nm(a.mesa) + ' · ' + a.cantidad + '× ' + a.item_n;
    const pend = cambio.filter(a => a.estado === 'pendiente'), apro = cambio.filter(a => a.estado === 'aprobada'), rech = cambio.filter(a => a.estado === 'rechazada');
    if (adm && modo !== 'off') {
      if (pend.length) { sonarListo(); toast('SOLICITUD DE ANULACIÓN · ' + pend.map(a => txt(a) + (a.garzon ? ' (' + a.garzon + ')' : '')).join(', '), 'tk-c'); }
      const o = apro.filter(a => a.resuelta_por !== (S.quien || 'Administradora'));
      if (o.length) toast('ANULACIÓN AUTORIZADA · ' + o.map(a => txt(a) + (a.resuelta_por ? ' (' + a.resuelta_por + ')' : '')).join(', '), 'tk-l');
    }
    if (rol === 'garzon' && modo !== 'off') {
      const ap = apro.filter(a => a.garzon === S.quien), rc = rech.filter(a => a.garzon === S.quien);
      if (ap.length) { sonarListo(); toast('ANULACIÓN APROBADA · ' + ap.map(txt).join(', '), 'tk-l'); }
      if (rc.length) { sonarListo(); toast('ANULACIÓN RECHAZADA · ' + rc.map(txt).join(', '), 'tk-c'); }
    }
    const coc = apro.filter(a => a.estacion === 'cocina');
    if (coc.length && rol === 'cocina' && (modo === 'cocina' || modo === 'ambos')) { sonarCocina(); toast('ANULADO · NO PREPARAR · ' + coc.map(a => txt(a) + (a.perdida ? ' (ya estaba en preparación)' : '')).join(', '), 'tk-c'); }
  }
  EXA = { lid: D.id, m: new Map(an.map(a => [a.id, a.estado])) };
}
/* Pedidos QR por confirmar y avisos de mesa (llamar al garzón / pedir la cuenta): suena y avisa a la administradora y a los garzones */
let QRNO = false, EXQ = null, rt2 = null, EXC = null;
/* Cuentas pedidas por los garzones: suena y avisa en la caja con la mesa y el garzón a cargo */
function avisarCuentas() {
  const ve = !rolesOn() || S.rol === 'admin' || esIng() || (S.rol === 'garzon' && cajaGarzon());
  const mesas = [...new Set(L().comandas.filter(c => !c.cerrada && c.mesa > 0 && c.mesa < 1000).map(c => c.mesa))].filter(cuentaPedida);
  if (EXC && EXC.lid === D.id && ve && SND !== 'off') {
    const nu = mesas.filter(n => !EXC.s.has(n) && (ppDe(n) || !(D.qrAv || []).some(a => a.mesa === n && a.tipo === 'cuenta')));
    if (nu.length) { sonarListo(); toast('CUENTA PEDIDA · ' + nu.map(n => nm(n) + ' (' + (duenoMesa(n) || 'sin garzón') + ')').join(', '), 'tk-c'); }
  }
  EXC = { lid: D.id, s: new Set(mesas) };
}
function avisarQR() {
  const rol = rolesOn() ? S.rol : 'admin', ve = rol === 'admin' || rol === 'ingeniero' || rol === 'garzon';
  const pend = D.qrPend || [], avs = D.qrAv || [];
  if (EXQ && EXQ.lid === D.id && ve && SND !== 'off') {
    const np = pend.filter(x => !EXQ.p.has(x.id));
    if (np.length) { sonarListo(); toast('PEDIDO QR POR CONFIRMAR · ' + [...new Set(np.map(x => nm(x.mesa)))].join(', '), 'tk-c'); }
    const na = avs.filter(x => !EXQ.a.has(x.id) && (rol !== 'garzon' || mesaPropia(x.mesa)));
    if (na.length) { sonarListo(); toast(na.map(x => nm(x.mesa) + (x.tipo === 'cuenta' ? ' PIDE LA CUENTA' : ' LLAMA AL GARZÓN')).join(' · '), 'tk-l'); }
  }
  EXQ = { lid: D.id, p: new Set(pend.map(x => x.id)), a: new Set(avs.map(x => x.id)) };
}
const qaIc = n => { const a = (D.qrAv || []).filter(x => x.mesa === n); return a.length ? (a.some(x => x.tipo === 'cuenta') ? '🧾 ' : '🔔 ') : ''; };
function qrPanelHTML() {
  const l = L();
  if (!l.qrOk || (rolesOn() && !esAdm() && !esGarzonRol())) return '';
  const avs = (l.qrAv || []).filter(a => !esGarzonRol() || (mesaPropia(a.mesa) && (!a.gz || duenoMesa(a.mesa) || a.gz === S.quien))), pd = l.qrPend || [];
  if (!pd.length && !avs.length) return '';
  const tot = p => p.items.reduce((a, i) => a + (+i.q || 0) * (+i.p || 0), 0);
  const ped = pd.map(p => `<div class="row" style="align-items:flex-start;flex-wrap:wrap"><div style="flex:1;min-width:200px"><b>${nm(p.mesa)}</b>${p.gz ? ' · para ' + esc(p.gz) : ''} · hace ${mins(p.t)} min · ${money(tot(p))}
      <div>${p.items.map(i => i.q + '× ' + esc(i.n)).join(', ')}</div>${esc(p.nota.replace(/^📱 Pedido QR( · )?/, '')) ? `<div class="mut">${esc(p.nota.replace(/^📱 Pedido QR( · )?/, ''))}</div>` : ''}</div>
      ${S.qrr === p.id ? `<div style="display:grid;gap:6px;min-width:220px"><input id="qrr-m" data-keep placeholder="Motivo (opcional, lo ve el cliente)" maxlength="120" value="${fv('qrr-m')}"><div style="display:flex;gap:6px"><button class="btn-bad" data-act="qrnook" data-id="${p.id}">Rechazar pedido</button><button class="btn-line" data-act="qrnocancel">Volver</button></div></div>`
      : `<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn-ok" data-act="qrok" data-id="${p.id}">✅ Confirmar y mandar a cocina</button><button class="btn-line" data-act="qrno" data-id="${p.id}">Rechazar</button></div>`}</div>`).join('');
  const av = avs.map(a => `<div class="row"><div>${a.tipo === 'cuenta' ? '🧾' : '🔔'} <b>${nm(a.mesa)}</b> ${a.tipo === 'cuenta' ? 'pidió la cuenta' : 'llama al garzón'}${a.gz ? ' <span class="mut">· para ' + esc(a.gz) + '</span>' : ''} <span class="mut">· hace ${mins(a.t)} min</span></div>
      <div style="display:flex;gap:6px">${a.tipo === 'cuenta' ? `<button class="btn-line" data-act="mesa" data-n="${a.mesa}">Ver mesa</button>` : ''}<button class="btn-ok" data-act="qratender" data-id="${a.id}">Atendido</button></div></div>`).join('');
  return `<div class="card" style="margin-bottom:12px;border:2px solid var(--brand)">${pd.length ? `<b>📱 Pedidos QR por confirmar (${pd.length})</b>${ped}` : ''}${avs.length ? `<div style="${pd.length ? 'margin-top:10px;' : ''}"><b>Avisos de las mesas</b></div>${av}` : ''}</div>`;
}
const RESAL = new Set();
setInterval(() => {
  if (!S.user || !D || !esAdm() || SND === 'off') return;
  const now = new Date(), m0 = now.getHours() * 60 + now.getMinutes();
  (D.reservas || []).filter(r => r.estado === 'pendiente' && r.fecha === hoyIso()).forEach(r => {
    const m = +r.hora.slice(0, 2) * 60 + +r.hora.slice(3, 5);
    if (m - m0 <= 15 && m - m0 >= -5 && !RESAL.has(r.id)) { RESAL.add(r.id); sonarListo(); toast('RESERVA ' + r.hora + ' · ' + r.nombre + ' · ' + r.personas + ' pers.' + (r.mesa ? ' · ' + nm(r.mesa) : ''), 'tk-l'); }
  });
}, 30000);
let WL = null;
async function pantalla() { try { if (SND !== 'off' && 'wakeLock' in navigator && !WL && !document.hidden) { WL = await navigator.wakeLock.request('screen'); WL.addEventListener('release', () => { WL = null; }); } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden) pantalla(); });

/* ---------- Pantalla del local (tele de la cafetería: Android TV, Smart TV o un PC con monitor) ----------
   Muestra en grande los pedidos que cocina marcó listos, con sonido:
   · "Retira tu pedido": venta mostrador y para llevar/delivery (lo que el cliente espera en el mesón), con "Preparando" y "¡Listo!".
   · "Para servir": mesas con un plato listo y el garzón que debe llevarlo.
   Sin pedidos listos, pasa las fotos de la carta. Solo mira: no cambia nada en la base.
   Se entra desde "¿Quién eres?" → Pantalla del local, o abriendo resto.protechdigital.cl/?pantalla (queda fija aunque la tele se apague). */
const TV_URL = /[?&#]pantalla\b/i.test(location.search + location.hash);
const TV_CAFE_MIN = 5;           /* un pedido de cafetería (mesa o para llevar) figura "se está preparando" 5 min: no tiene paso de "listo" porque los garzones lo preparan y entregan */
const TVC = new Map();           /* id de comanda de cafetería → momento en que esta pantalla la vio */
const TV_MIN = 15;                 /* un pedido listo se deja de mostrar a los 15 min aunque nadie marque "Entregado" */
const TVV = new Map();             /* id de comanda → momento en que esta pantalla la vio lista */
let TVPP = null; const TVPV = new Set();
let TVPREV = null, TVSL = 0, TVT = null, TVPOLL = 0;
const tvGuardado = () => { try { const r = JSON.parse(localStorage.getItem('pr-tv') || 'null'); return !!(r && D && r.lid === D.id); } catch (e) { return false; } };
function entrarTV() {
  RTOK = ''; S.rol = 'pantalla'; S.quien = 'Pantalla'; S.qk = null; S.pinErr = ''; S.mesa = null; S.garzon = '';
  try { localStorage.setItem('pr-tv', JSON.stringify({ lid: D.id })); localStorage.removeItem('pr-rol'); localStorage.removeItem('pr-cocina'); } catch (e) {}
  TVPREV = null; TVPP = null; pantalla(); tvTicker();
}
function salirTV() { tvMusicaOff(); try { localStorage.removeItem('pr-tv'); } catch (e) {} clearInterval(TVT); TVT = null; TVQ.length = 0; TVCUR = null; S.tvOn = false; S.rol = null; S.quien = ''; try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {} }
const esTV = () => S.rol === 'pantalla';
function tvSonar() { for (let k = 0; k < 2; k++) { const b = k * 1.6; tono(1047, b, 0.5, 'sine', 0.9); tono(784, b + 0.45, 0.5, 'sine', 0.9); tono(1319, b + 0.9, 0.7, 'sine', 0.9); } }
/* Qué se muestra: comandas de cocina (la cafetería sale directo de la mesa y no pasa por aquí) */
function tvDatos() {
  const now = Date.now(), cm = D.comandas.filter(c => !c.cerrada && !esCafe(c));
  cm.forEach(c => { if (c.estado === 'listo' && !TVV.has(c.id)) TVV.set(c.id, now); });
  [...TVV.keys()].forEach(id => { const c = cm.find(x => x.id === id); if (!c || c.estado !== 'listo') TVV.delete(id); });
  const vivo = c => c.estado === 'listo' && now - (TVV.get(c.id) || now) < TV_MIN * 60000;
  const mesonDe = c => c.mesa === 0 || c.mesa >= 1000;
  /* Cafetería: se anuncian las de mesas y de para llevar/delivery; las del mostrador no */
  const cafeAll = D.comandas.filter(c => !c.cerrada && esCafe(c) && c.mesa !== 0);
  [...TVC.keys()].forEach(id => { if (!cafeAll.some(c => c.id === id)) TVC.delete(id); });
  cafeAll.forEach(c => { if (!TVC.has(c.id)) TVC.set(c.id, TVPP === null ? c.t : now); });
  const cafeRec = cafeAll.filter(c => now - TVC.get(c.id) < TV_CAFE_MIN * 60000);
  const listos = cm.filter(vivo), prepAll = cm.filter(c => c.estado === 'pendiente' || c.estado === 'preparando').concat(cafeRec), prep = prepAll.filter(mesonDe);
  const porMesa = arr => { const g = new Map(); arr.forEach(c => { const k = c.mesa === 0 ? 'm:' + c.id : 'n:' + c.mesa; if (!g.has(k)) g.set(k, []); g.get(k).push(c); }); return [...g.values()].map(cs => ({ cs, mesa: cs[0].mesa, t: Math.max(...cs.map(c => TVV.get(c.id) || c.t)) })).sort((a, b) => b.t - a.t); };
  return { meson: porMesa(listos.filter(mesonDe)), sala: porMesa(listos.filter(c => !mesonDe(c))), prep: porMesa(prep).reverse(), prepSala: porMesa(prepAll.filter(c => !mesonDe(c))).reverse(), pids: new Set(prepAll.map(c => c.id)), ids: new Set(listos.map(c => c.id)) };
}
/* Nombre que ve el cliente: para llevar "#12 · Juan"; mostrador, la nota que dejó la caja (p. ej. su nombre) o lo que pidió */
function tvMeson(g) {
  if (g.mesa >= 1000) { const p = pedDe(g.mesa); return { big: '#' + (g.mesa - 1000), sub: p && p.cliente ? p.cliente : (p && p.tipo === 'delivery' ? 'Delivery' : 'Para llevar') }; }
  const c = g.cs[0], nota = (c.note || '').trim();
  const its = c.items.map(i => (i.q > 1 ? i.q + '× ' : '') + i.n).join(', ');
  return nota && nota.length <= 24 ? { big: nota, sub: its } : { big: its.length > 34 ? its.slice(0, 32) + '…' : its, sub: nota || 'Mostrador' };
}
/* Link de YouTube del local → id de video y/o de lista (acepta watch?v=, youtu.be/, /live/, /shorts/, /embed/ y ?list=) */
function ytParse(u) {
  u = String(u || '').trim(); if (!u) return null;
  let v = '', l = '';
  try { const x = new URL(/^https?:/i.test(u) ? u : 'https://' + u); if (!/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(x.hostname)) return null;
    l = x.searchParams.get('list') || ''; v = x.searchParams.get('v') || '';
    if (!v && /youtu\.be$/i.test(x.hostname)) v = x.pathname.slice(1).split('/')[0];
    if (!v) { const m = x.pathname.match(/\/(?:live|shorts|embed)\/([\w-]{6,})/); if (m) v = m[1]; }
  } catch (e) { return null; }
  v = /^[\w-]{6,20}$/.test(v) ? v : ''; l = /^[\w-]{10,64}$/.test(l) ? l : '';
  if (/^RD/.test(l)) l = ''; /* "Mix"/radio automático de YouTube: trae canciones de sellos que bloquean la reproducción fuera de YouTube; se usa solo el video */
  return v || l ? { v, l } : null;
}
/* Reproductor de YouTube (API oficial). Queda chico en una esquina: YouTube no permite reproducir escondido.
   Se crea UNA vez y, cuando cambian la música, se le cambia el video (loadVideoById / loadPlaylist) en vez de destruirlo:
   el navegador de la TV box solo deja sonar un reproductor nuevo si alguien apretó un botón, así que uno recreado quedaba bloqueado.
   Si igual queda sin sonar, aparece "Presiona OK para la música" (recrearlo dentro del OK sí está permitido).
   Si el video no se deja poner fuera de YouTube, se salta (en listas) o vuelve el piano con un aviso. */
const TVY = { p: null, key: '', listo: false, yt: null, t: null, malo: '', pide: false, errs: 0 };
/* el navegador de la TV box arranca YouTube en silencio ("Activar sonido"): se le quita el silencio cada vez que se le da play */
function tvYTSuena(p) { try { p.unMute(); p.setVolume(60); } catch (e) {} }
function tvYTVigila() {
  clearTimeout(TVY.t);
  TVY.t = setTimeout(() => { if (!TVY.p || !TVY.listo) return; let st = -1; try { st = TVY.p.getPlayerState(); } catch (e) {}
    if (st !== 1 && st !== 3 && !TVY.pide) { TVY.pide = true; render(); } }, 9000);
}
function tvYTCargar() {
  const p = TVY.p, yt = TVY.yt; if (!p || !TVY.listo || !yt) return;
  try { if (yt.l) { p.loadPlaylist({ list: yt.l, listType: 'playlist', index: 0 }); setTimeout(() => { try { p.setLoop(true); p.setShuffle(true); } catch (e) {} }, 1500); }
    else p.loadVideoById(yt.v);
    tvYTSuena(p); p.playVideo(); } catch (e) {}
  tvYTVigila();
}
function tvYTError(e) {
  const c = e && e.data; if (![2, 5, 100, 101, 150].includes(c)) return;
  /* en una lista se salta ese video; si fallan 3 seguidos, la lista no sirve y vuelve el piano */
  if (TVY.yt && TVY.yt.l && ++TVY.errs < 3) { try { TVY.p.nextVideo(); } catch (x) {} return; }
  TVY.errs = 0;
  TVY.malo = TVY.key; tvYTOff(); TVY.pide = false;
  toast(c === 101 || c === 150 ? 'Ese video de YouTube no deja reproducirse fuera de YouTube. Elijan otro link; mientras, suena el piano.' : 'Ese video de YouTube no está disponible. Elijan otro link; mientras, suena el piano.', 'tk-c');
  tvMusica(); render();
}
function tvYT(forzar) {
  const yt = ytParse(D && D.tvMusica); const key = yt ? yt.v + '|' + yt.l : '';
  if (!yt || !TVM.on || !S.tvOn || !esTV() || (key === TVY.malo && !forzar)) { tvYTOff(); return false; }
  if (TVY.malo && key !== TVY.malo) TVY.malo = '';
  clearInterval(TVM.t); TVM.t = null; /* si sonaba el piano, se apaga */
  if (forzar && TVY.p) { try { TVY.p.destroy(); } catch (e) {} TVY.p = null; TVY.listo = false; }
  let cont = document.getElementById('tv-yt');
  if (!cont) { cont = document.createElement('div'); cont.id = 'tv-yt'; cont.innerHTML = '<div id="tv-yt-p"></div>'; document.body.appendChild(cont); }
  if (TVY.p && TVY.key === key) return true;
  TVY.key = key; TVY.yt = yt;
  if (TVY.p) { if (TVY.listo) tvYTCargar(); return true; } /* mismo reproductor, otra música */
  const crear = () => {
    if (TVY.p) return;
    if (!document.getElementById('tv-yt-p')) cont.innerHTML = '<div id="tv-yt-p"></div>';
    const y = TVY.yt; if (!y) return;
    const pv = { autoplay: 1, controls: 0, loop: 1, playsinline: 1, rel: 0, modestbranding: 1 };
    if (y.l) { pv.listType = 'playlist'; pv.list = y.l; } else pv.playlist = y.v;
    TVY.listo = false;
    TVY.p = new YT.Player('tv-yt-p', { width: 240, height: 135, videoId: y.v || undefined, playerVars: pv,
      events: {
        onReady: e => { TVY.listo = true; try { tvYTSuena(e.target); if (y.l) { e.target.setLoop(true); e.target.setShuffle(true); } e.target.playVideo(); } catch (x) {}
          if (TVY.yt !== y) tvYTCargar(); else tvYTVigila(); },
        onStateChange: e => {
          if (e.data === 1) { TVY.errs = 0; try { if (e.target.isMuted()) tvYTSuena(e.target); } catch (x) {} }
          if (e.data === 1 && TVY.pide) { TVY.pide = false; render(); }
          if (e.data === 0 && TVY.yt && !TVY.yt.l) { try { e.target.seekTo(0); e.target.playVideo(); } catch (x) {} } /* un solo video: vuelve a empezar */
        },
        onError: tvYTError } });
  };
  if (window.YT && YT.Player) crear();
  else { window.onYouTubeIframeAPIReady = crear; if (!document.getElementById('yt-api')) { const sc = document.createElement('script'); sc.id = 'yt-api'; sc.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(sc); } }
  return true;
}
function tvYTOff() { clearTimeout(TVY.t); if (TVY.p) { try { TVY.p.destroy(); } catch (e) {} TVY.p = null; } TVY.listo = false; TVY.key = ''; TVY.yt = null; if (TVY.pide) { TVY.pide = false; } const c = document.getElementById('tv-yt'); if (c) c.remove(); }
/* Guardar la música de la tele: administradora, ingeniero y garzones (migración 049). Sin la 049, solo la administradora (update directo). */
async function tvMusGuardar(u) {
  u = (u || '').trim();
  if (u && !ytParse(u)) { toast('Ese link no es de YouTube. Copia el link del video o de la lista desde YouTube.', 'tk-c'); return false; }
  let r = await sb.rpc('resto_tv_musica_set', { p_url: u });
  if (r.error && sinFuncion(r.error)) {
    if (!esAdm()) { toast('Falta activar que los garzones cambien la música (migración 049). Avisa a Protech.', 'tk-c'); return false; }
    r = await sb.from('resto_locales').update({ tv_musica: u || null }).eq('id', D.id);
  }
  const m = (r.error && r.error.message) || '';
  if (r.error) { toast(/sin_permiso/.test(m) ? 'No tienes permiso para cambiar la música de la tele.' : /no_youtube/.test(m) ? 'Ese link no es de YouTube.' : /tv_musica/.test(m) ? 'Falta activar la música de YouTube en la base de datos. Avisa a Protech.' : 'No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.', 'tk-c'); return false; }
  delete S.f['tvmus-url']; delete S.f['tvmus-g']; await cargar();
  toast(u ? 'Música guardada: la tele la toma sola' : 'La tele vuelve al piano suave', 'tk-l'); return true;
}
const puedeMusica = () => esAdm() || esGarzonRol();
/* Garzones: botón "🎵 Música de la tele" en Mesas */
function tvMusGarzonHTML() {
  if (!esGarzonRol() || !L().tvMusOk) return '';
  const l = L();
  if (!S.tvMusAbrir) return `<div style="margin-bottom:10px"><button class="btn-line" data-act="tvmusabrir">🎵 Música de la tele${l.tvMusica ? ' · YouTube' : ''}</button></div>`;
  return `<div class="card" style="margin-bottom:12px;display:grid;gap:8px"><b>🎵 Música de la tele</b>
    <p class="mut" style="margin:0">${l.tvMusica ? 'Ahora suena un link de YouTube' + (l.tvMusicaPor ? ' que puso ' + esc(l.tvMusicaPor) : '') + '.' : 'Ahora suena el piano suave de la pantalla.'} Pega un link de YouTube (video, lista o transmisión) y la tele lo pone sola.</p>
    <input id="tvmus-g" data-keep inputmode="url" placeholder="https://www.youtube.com/watch?v=…" value="${S.f['tvmus-g'] !== undefined ? fv('tvmus-g') : esc(l.tvMusica || '')}">
    <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn-ok" data-act="tvmusgg">Guardar música</button>${l.tvMusica ? '<button class="btn-line" data-act="tvmusgq">Volver al piano</button>' : ''}<button class="btn-line" data-act="tvmuscerrar">Cerrar</button></div></div>`;
}
/* Logo del local en la pantalla de espera (en vez de las fotos de la carta) */
const TV_LOGO = { 'acc13591-e235-400d-8f1b-3b5f4eea9944': 'logos/superpastel.png' };
/* Música de fondo: piano suave de cafetería generado en el propio navegador (sin canciones con derechos de autor).
   Suena despacio, baja cuando aparece un pedido listo y se apaga o prende con el botón ♪. */
const TVM = { on: (() => { try { return localStorage.getItem('pr-tv-mus') !== 'no'; } catch (e) { return true; } })(), g: null, t: null, paso: 0 };
function tvMusica() {
  if (tvYT()) return; /* el local eligió su música de YouTube */
  const c = ctx(); if (!c || TVM.t) return;
  const g = c.createGain(); g.gain.value = 0.0001;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
  const dl = c.createDelay(); dl.delayTime.value = 0.33; const fb = c.createGain(); fb.gain.value = 0.28;
  lp.connect(g); lp.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(g); g.connect(c.destination);
  TVM.g = g; TVM.in = lp; g.gain.exponentialRampToValueAtTime(0.16, c.currentTime + 3);
  /* acordes de jazz suave (Maj7, m7, 9) a 72 pulsos por minuto */
  const H = n => 440 * Math.pow(2, (n - 69) / 12);
  const ACO = [[50, 62, 65, 69, 72], [55, 59, 62, 65, 69], [48, 60, 64, 67, 71], [57, 60, 64, 67, 72], [53, 60, 64, 69, 72], [52, 59, 62, 67, 71], [50, 60, 65, 69, 72], [55, 59, 65, 69, 74]];
  const ESC = [72, 74, 76, 79, 81, 84, 86];
  const nota = (f, t0, dur, vol) => { const o = c.createOscillator(), o2 = c.createOscillator(), e = c.createGain(); o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = f; o2.frequency.value = f * 2.001;
    const e2 = c.createGain(); e2.gain.value = 0.18; o2.connect(e2); e2.connect(e); o.connect(e); e.connect(TVM.in);
    e.gain.setValueAtTime(0.0001, t0); e.gain.exponentialRampToValueAtTime(vol, t0 + 0.03); e.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.start(t0); o2.start(t0); o.stop(t0 + dur + 0.1); o2.stop(t0 + dur + 0.1); };
  const compas = 60 / 72 * 4;
  const toca = () => {
    if (!TVM.on || !esTV()) return;
    const t0 = c.currentTime + 0.1, a = ACO[TVM.paso % ACO.length]; TVM.paso++;
    nota(H(a[0] - 12), t0, compas * 0.95, 0.22);
    a.slice(1).forEach((n, i) => nota(H(n), t0 + i * 0.045, compas * 0.9, 0.07));
    for (let k = 0; k < 4; k++) if (Math.random() < 0.55) nota(H(ESC[Math.floor(Math.random() * ESC.length)]), t0 + compas * (0.25 + k * 0.19 + Math.random() * 0.05), 1.1, 0.05);
  };
  toca(); TVM.t = setInterval(toca, compas * 1000);
}
function tvMusicaOff() { tvYTOff(); clearInterval(TVM.t); TVM.t = null; if (TVM.g && AC) { try { TVM.g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + 1); } catch (e) {} } TVM.g = null; }
/* mientras suena la campana de pedido listo, la música baja y luego vuelve */
function tvMusicaBaja() { if (TVY.p && TVY.p.setVolume) { try { TVY.p.setVolume(12); setTimeout(() => { if (TVY.p) tvYTSuena(TVY.p); }, 7500); } catch (e) {} } if (!TVM.g || !AC) return; const t = AC.currentTime; try { TVM.g.gain.cancelScheduledValues(t); TVM.g.gain.setValueAtTime(TVM.g.gain.value || 0.16, t); TVM.g.gain.exponentialRampToValueAtTime(0.02, t + 0.3); TVM.g.gain.setValueAtTime(0.02, t + 6); TVM.g.gain.exponentialRampToValueAtTime(0.16, t + 9); } catch (e) {} }
const tvMesaNom = m => m > 100 ? 'Piso 2 · Mesa ' + (m - 100) : 'Mesa ' + m;
/* Anuncios: cada pedido que entra a cocina y cada pedido listo se anuncia uno por uno (en fila, ninguno se salta),
   con sonido y voz en español ("Mesa 7, su pedido está listo"). Listo = aviso a pantalla completa; preparando = cinta abajo. */
const TVQ = []; let TVCUR = null;
const TVVOZ = { on: (() => { try { return localStorage.getItem('pr-tv-voz') !== 'no'; } catch (e) { return true; } })() };
function tvHablar(txt) {
  if (!TVVOZ.on || !S.tvOn || !('speechSynthesis' in window)) return;
  try { const u = new SpeechSynthesisUtterance(txt); const vs = speechSynthesis.getVoices(); const v = vs.find(x => /^es[-_]CL/i.test(x.lang)) || vs.find(x => /^es[-_](419|US|MX|AR)/i.test(x.lang)) || vs.find(x => /^es/i.test(x.lang));
    if (v) u.voice = v; u.lang = v ? v.lang : 'es-CL'; u.rate = 0.95; u.volume = 1; speechSynthesis.speak(u); } catch (e) {}
}
function tvSiguiente() {
  if (TVCUR && Date.now() < TVCUR.hasta) return false;
  TVCUR = TVQ.shift() || null; if (!TVCUR) return true;
  TVCUR.hasta = Date.now() + (TVCUR.tipo === 'listo' ? 7000 : 4500);
  if (S.tvOn) {
    tvMusicaBaja();
    if (TVCUR.tipo === 'listo') tvSonar(); else { tono(880, 0, 0.5, 'sine', 0.35); tono(1175, 0.25, 0.7, 'sine', 0.3); }
    const dicho = TVCUR.voz; setTimeout(() => tvHablar(dicho), TVCUR.tipo === 'listo' ? 1700 : 900);
  }
  return true;
}
function tvCheck(dat) {
  const nomGrupo = g => g.mesa === 0 || g.mesa >= 1000 ? tvMeson(g).big : tvMesaNom(g.mesa);
  const vozNom = g => g.mesa >= 1000 ? 'Pedido número ' + (g.mesa - 1000) + (pedDe(g.mesa) && pedDe(g.mesa).cliente ? ', ' + pedDe(g.mesa).cliente : '') : g.mesa === 0 ? ((g.cs[0].note || '').trim() && (g.cs[0].note || '').trim().length <= 24 ? g.cs[0].note.trim() : 'Pedido de mostrador') : (g.mesa > 100 ? 'Segundo piso, mesa ' + (g.mesa - 100) : 'Mesa ' + g.mesa);
  /* entra a cocina: "se está preparando" (una vez por comanda) */
  const np = [...dat.pids].filter(id => TVPP && !TVPP.has(id) && !TVPV.has(id));
  if (TVPP === null) dat.pids.forEach(id => TVPV.add(id));
  TVPP = dat.pids; np.forEach(id => TVPV.add(id));
  [...dat.prep, ...dat.prepSala].filter(x => x.cs.some(c => np.includes(c.id))).forEach(g => {
    TVQ.push({ tipo: 'prep', txt: nomGrupo(g), voz: vozNom(g) + ', su pedido se está preparando.' }); });
  /* listo: aviso grande por cada mesa o pedido */
  const nuevos = [...dat.ids].filter(id => TVPREV && !TVPREV.has(id));
  TVPREV = dat.ids;
  [...dat.meson, ...dat.sala].filter(x => x.cs.some(c => nuevos.includes(c.id))).reverse().forEach(g => {
    const m = g.mesa === 0 || g.mesa >= 1000, t = m ? tvMeson(g) : null, gz = (g.cs.find(c => c.garzon) || {}).garzon || '';
    TVQ.push({ tipo: 'listo', tit: m ? '¡Tu pedido está listo!' : 'Listo para servir', big: m ? t.big : tvMesaNom(g.mesa),
      sub: m ? 'Retíralo en el mesón' + (t.sub && g.mesa >= 1000 ? ' · ' + t.sub : '') : gz ? 'Garzón: ' + gz : 'Garzón disponible, por favor',
      voz: vozNom(g) + (m ? ', su pedido está listo. Retírelo en el mesón.' : ', su pedido está listo.' + (gz ? ' ' + gz + ', por favor.' : '')) });
  });
  tvSiguiente();
}
function tvHTML() {
  const dat = tvDatos(); tvCheck(dat);
  const h = new Date(), reloj = h.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  const salir = `<button class="tv-salir" data-act="tvsalir" aria-label="Salir de la pantalla">Salir</button>`;
  const salirB = salir + (S.tvOn ? `<div class="tv-bts"><button class="tv-mus" data-act="tvvoz" aria-label="Anuncios con voz">🗣️ Voz: ${TVVOZ.on ? 'sí' : 'no'}</button><button class="tv-mus" data-act="tvmus" aria-label="Música de fondo">♪ Música: ${TVM.on ? 'sí' : 'no'}</button></div>` : '') + (S.tvOn && TVY.pide ? `<button class="tv-on" data-act="tvytok" autofocus>🎵 Presiona OK para que suene la música</button>` : '') + (S.tvOn ? '' : `<button class="tv-on" data-act="tvon" autofocus>🔊 Presiona OK para activar el sonido</button>`);
  const top = `<div class="tv-top"><div class="tv-marca">${LOGO_TAZA}<b>${esc(D.name)}</b></div><div class="tv-reloj" id="tv-reloj">${reloj}</div></div>`;
  const F = TVCUR && TVCUR.tipo === 'listo' ? TVCUR : null;
  if (F) return `<div class="tv tv-flash"><div class="tv-flash-c"><div class="tv-flash-t">🔔 ${esc(F.tit)}</div><div class="tv-flash-n">${esc(F.big)}</div><div class="tv-flash-s">${esc(F.sub)}</div></div>${salir}${TVQ.length ? `<div class="tv-cola">+${TVQ.length} más</div>` : ''}</div>`;
  const nada = !dat.meson.length && !dat.sala.length && !dat.prep.length && !dat.prepSala.length;
  if (nada) {
    const logo = TV_LOGO[D.id];
    if (logo) return `<div class="tv tv-logo">${top}<div class="tv-idle"><img class="tv-marca-img" src="${logo}" alt="${esc(D.name)}"></div><div class="tv-pie">Cuando tu pedido esté listo, aparecerá aquí ✨</div>${salirB}</div>`;
    const fotos = D.menu.filter(i => i.on && i.f);
    const it = fotos.length ? fotos[TVSL % fotos.length] : null;
    return `<div class="tv">${top}<div class="tv-idle">${it ? `<img class="tv-foto" src="${esc(it.f)}" alt=""><div class="tv-foto-t"><b>${esc(it.n)}</b><span>${money(it.p)}</span></div>`
      : `<div class="tv-idle-c">${LOGO_TAZA}<h1>${esc(D.name)}</h1></div>`}</div><div class="tv-pie">Cuando tu pedido esté listo, aparecerá aquí ✨</div>${salirB}</div>`;
  }
  const tarjM = g => { const t = tvMeson(g); return `<div class="tv-card ok"><div class="tv-n">${esc(t.big)}</div><div class="tv-s">${esc(t.sub)}</div></div>`; };
  const tarjS = g => { const gz = (g.cs.find(c => c.garzon) || {}).garzon || ''; return `<div class="tv-card sala"><div class="tv-n">${esc(tvMesaNom(g.mesa))}</div><div class="tv-s">${gz ? '🙋 ' + esc(gz) : 'Garzón disponible'}</div><div class="tv-it">${esc(g.cs.flatMap(c => c.items).map(i => i.q + '× ' + i.n).join(', '))}</div></div>`; };
  const prep = g => { const t = tvMeson(g); return `<div class="tv-chip">🍳 ${esc(t.big)}${g.mesa >= 1000 && t.sub ? ' · ' + esc(t.sub) : ''}</div>`; };
  const prepS = g => `<div class="tv-chip">🍳 ${esc(tvMesaNom(g.mesa))}</div>`;
  const banner = TVCUR && TVCUR.tipo === 'prep' ? `<div class="tv-banner">🍳 ${esc(TVCUR.txt)} · tu pedido se está preparando</div>` : '';
  return `<div class="tv">${top}${banner}<div class="tv-cols">
    <section class="tv-col"><h2>🛍️ Mostrador</h2>${dat.meson.length ? `<h3 class="ok">✅ Listo, retíralo</h3><div class="tv-lista">${dat.meson.map(tarjM).join('')}</div>` : ''}
      ${dat.prep.length ? `<h3>🍳 Se está preparando</h3><div class="tv-chips">${dat.prep.slice(0, 10).map(prep).join('')}</div>` : ''}${!dat.meson.length && !dat.prep.length ? '<p class="tv-vacio">Sin pedidos por ahora</p>' : ''}</section>
    <section class="tv-col"><h2>🍽️ Mesas</h2>${dat.sala.length ? `<h3 class="ok">✅ Listo para servir</h3><div class="tv-lista">${dat.sala.map(tarjS).join('')}</div>` : ''}
      ${dat.prepSala.length ? `<h3>🍳 Se está preparando</h3><div class="tv-chips">${dat.prepSala.slice(0, 14).map(prepS).join('')}</div>` : ''}${!dat.sala.length && !dat.prepSala.length ? '<p class="tv-vacio">Sin pedidos por ahora</p>' : ''}</section>
  </div>${salirB}</div>`;
}
/* Reloj, fotos y respaldo: cada 8 s cambia la foto, cada 30 s recarga los pedidos por si se cortó la conexión en vivo */
function tvTicker() {
  clearInterval(TVT);
  TVT = setInterval(async () => {
    if (!esTV() || !D) { clearInterval(TVT); TVT = null; return; }
    const r = document.getElementById('tv-reloj'); if (r) r.textContent = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const s = Math.floor(Date.now() / 1000);
    if (s % 30 === 0 && S.user && !document.hidden && s !== TVPOLL) { TVPOLL = s; try { await cargar(new Set(['com', 'ped', 'menu'])); } catch (e) {} render(); return; }
    if (TVCUR && Date.now() >= TVCUR.hasta) { TVCUR = null; tvSiguiente(); render(); return; }
    if (s % 8 === 0) { if (s % 8 === 0) TVSL++; render(); }
  }, 1000);
}

async function llamarAdmin(body) {
  const { data } = await sb.auth.getSession();
  const r = await fetch(SB_URL + '/functions/v1/admin-resto', { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: 'Bearer ' + (data.session ? data.session.access_token : '') },
    body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || j.message || ('Error ' + r.status));
  return j;
}
async function adminCargar() {
  try { const j = await llamarAdmin({ action: 'list' }); S.av.locales = j.locales; S.av.err = ''; S.av.cargado = true; }
  catch (e) { S.av.err = e.message; S.av.cargado = true; }
  render();
}
const RAW = {};
/* cargar(parcial): si se indica un conjunto de tablas, solo esas se piden de nuevo a la base; el resto se toma de la última carga */
async function cargar(parcial) {
  if (parcial && !(D && RAW.mi)) parcial = null;
  const get = async (k, f) => { if (parcial && !parcial.has(k) && RAW[k]) return RAW[k]; const r = await f(); if (!r || !r.error) RAW[k] = r; return r; };
  S.admin = !!(S.user && S.user.app_metadata && S.user.app_metadata.role === 'protech_admin');
  if (S.admin && !S.av.cargado) adminCargar();
  const { data: mi, error: eMi } = parcial ? RAW.mi : await sb.from('resto_miembros').select('local_id').maybeSingle();
  if (!parcial && !eMi) RAW.mi = { data: mi, error: null };
  /* si la consulta falló (internet, token en renovación) NO se cierra la sesión: se conserva lo que ya está en pantalla y se reintenta */
  if (eMi) { if (!D) S.err = 'Sin conexión con el servidor. Reintentando…'; reintentarCarga(); return; }
  if (!mi && S.admin) { D = null; S.view = 'admin'; return; }
  if (!mi) { S.err = 'Tu cuenta aún no tiene un local asignado. Avisa a Protech.'; await sb.auth.signOut(); S.user = null; D = null; return; }
  const id = mi.local_id, desde = new Date(); desde.setHours(0, 0, 0, 0); desde.setDate(desde.getDate() - 1);
  const [loc, menu, com, cue, gar, tur, ped, res, coc, anu, gas, ins, imv, rec, prv, oco, tor, tab, ult, qrp, qra] = await Promise.all([
    get('loc', () => sb.from('resto_locales').select('*').eq('id', id).single()),
    get('menu', () => sb.from('resto_menu').select('*').eq('local_id', id).order('categoria').order('nombre')),
    get('com', () => sb.from('resto_comandas').select('*').eq('local_id', id).eq('cerrada', false)),
    get('cue', () => sb.from('resto_cuentas').select('*').eq('local_id', id).gte('created_at', desde.toISOString())),
    get('gar', () => sb.from('resto_garzones').select('*').eq('local_id', id).order('nombre')),
    get('tur', () => sb.from('resto_turnos').select('*').eq('local_id', id).is('cerrado_at', null).order('abierto_at', { ascending: false }).limit(1)),
    get('ped', () => sb.from('resto_pedidos').select('*').eq('local_id', id).eq('cerrado', false).order('num')),
    get('res', () => sb.from('resto_reservas').select('*').eq('local_id', id).gte('fecha', fechaIso(new Date())).order('fecha').order('hora')),
    get('coc', () => sb.from('resto_cocineras').select('*').eq('local_id', id).order('nombre')),
    get('anu', () => sb.from('resto_anulaciones').select('*').eq('local_id', id).gte('created_at', desde.toISOString()).order('created_at')),
    get('gas', () => sb.from('resto_gastos').select('*').eq('local_id', id).order('created_at', { ascending: false }).limit(300)),
    get('ins', () => sb.from('resto_insumos').select('*').eq('local_id', id).order('nombre')),
    get('imv', () => sb.from('resto_insumo_mov').select('*').eq('local_id', id).order('created_at', { ascending: false }).limit(150)),
    get('rec', () => sb.from('resto_recetas').select('*').eq('local_id', id)),
    get('prv', () => sb.from('resto_proveedores').select('*').eq('local_id', id).order('nombre')),
    get('oco', () => sb.from('resto_ordenes_compra').select('*').eq('local_id', id).order('created_at', { ascending: false }).limit(40)),
    get('tor', () => sb.from('resto_tortas').select('*').eq('local_id', id).gte('entrega_at', new Date(Date.now() - 30 * 864e5).toISOString()).order('entrega_at')),
    get('tab', () => sb.from('resto_tortas_abonos').select('*').eq('local_id', id).gte('created_at', new Date(Date.now() - 120 * 864e5).toISOString()).order('created_at')),
    get('ult', () => sb.from('resto_turnos').select('id,cerrado_at,cerrado_por,desglose_deja').eq('local_id', id).not('cerrado_at', 'is', null).order('cerrado_at', { ascending: false }).limit(1)),
    get('qrp', () => QRNO ? Promise.resolve({ data: [], error: { message: 'migración 032 pendiente' } }) : sb.from('resto_qr_pedidos').select('*').eq('local_id', id).eq('estado', 'por_confirmar').order('created_at')),
    get('qra', () => QRNO ? Promise.resolve({ data: [], error: { message: 'migración 032 pendiente' } }) : sb.from('resto_qr_avisos').select('*').eq('local_id', id).eq('atendido', false).gte('created_at', new Date(Date.now() - 2 * 3600e3).toISOString()).order('created_at'))
  ]);
  if (loc.error) { if (!D) S.err = 'No se pudo cargar el local.'; reintentarCarga(); return; }
  const prev = D && D.id === id ? new Map(D.comandas.map(c => [c.id, c.estado])) : null;
  D = { id, insumos: ((ins && ins.data) || []).map(r => ({ id: r.id, n: r.nombre, u: r.unidad || 'un', s: +r.stock || 0, sm: +r.stock_min || 0, cu: r.costo_unit == null ? null : +r.costo_unit, on: r.activo !== false, v: r.vence || '' })), recetas: ((rec && rec.data) || []).map(r => ({ id: r.id, m: r.menu_id, i: r.insumo_id, q: +r.cantidad })), provs: ((prv && prv.data) || []).filter(r => r.activo !== false).map(r => ({ id: r.id, n: r.nombre, tel: r.telefono || '', mail: r.correo || '' })), ocs: ((oco && oco.data) || []).map(r => ({ id: r.id, pv: r.proveedor, est: r.estado, items: r.items || [], nota: r.nota || '', t: +new Date(r.created_at) })), insErr: !!(ins && ins.error), insmov: ((imv && imv.data) || []).map(r => ({ id: r.id, iid: r.insumo_id, d: +r.delta, mo: r.motivo, sd: r.stock_despues == null ? null : +r.stock_despues, ct: r.costo_total, td: r.tipo_doc || '', nd: r.numero_doc || '', pv: r.proveedor || '', nota: r.nota || '', caja: !!r.pagado_caja, por: r.registrado_por || '', t: +new Date(r.created_at) })), fondo: Math.max(0, +loc.data.fondo_caja || 0), fondoDesde: loc.data.fondo_desde ? +new Date(loc.data.fondo_desde) : 0, ult: (ult && ult.data && ult.data[0]) || null, gastos: ((gas && gas.data) || []).map(r => ({ id: r.id, turno_id: r.turno_id || null, tipo: r.tipo || 'Boleta', num: r.numero || '', prov: r.proveedor || '', det: r.detalle || '', m: +r.monto || 0, por: r.registrado_por || '', anul: !!r.anulado, anPor: r.anulado_por || '', anMot: r.anulado_motivo || '', pedPor: r.anul_pedida_por || '', pedMot: r.anul_pedida_motivo || '', mOrig: r.monto_original == null ? null : +r.monto_original, edPor: r.editado_por || '', edMot: r.editado_motivo || '', t: +new Date(r.created_at) })), turno: (tur.data && tur.data[0]) || null, pedidos: ped.data || [], reservas: res.data || [], name: loc.data.nombre, tramo: Math.min(4, Math.max(1, Math.round(+loc.data.tramo) || 4)), adminPin: loc.data.admin_pin || '', qr: !!loc.data.qr_activo, garzonCobra: loc.data.garzon_cobra !== false, propinaPct: loc.data.propina_pct === undefined || loc.data.propina_pct === null ? 10 : +loc.data.propina_pct, mesas: loc.data.mesas, mesas2: loc.data.mesas2 || 0,
    garzones: (gar.data || []).map(r => ({ id: r.id, n: r.nombre, on: r.activo, pin: r.pin || '', cj: r.caja === undefined ? true : !!r.caja })),
    cocineras: ((coc && coc.data) || []).map(r => ({ id: r.id, n: r.nombre, on: r.activo, pin: r.pin || '' })),
    menu: (menu.data || []).map(r => ({ id: r.id, n: r.nombre, c: r.categoria, p: r.precio, on: r.activo, e: r.estacion === 'cafeteria' ? 'cafeteria' : 'cocina', s: r.stock == null ? null : r.stock, sm: r.stock_min || 0, cb: r.codigo || '', o: r.opciones || '', f: r.foto || '' })).sort((x, y) => String(x.c || '').localeCompare(String(y.c || ''), 'es', { sensitivity: 'base' }) || String(x.n || '').localeCompare(String(y.n || ''), 'es', { sensitivity: 'base', numeric: true })),
    comandas: (com.data || []).map(r => ({ id: r.id, mesa: r.mesa, items: r.items, est: (r.items && r.items[0] && r.items[0].e === 'cafeteria') ? 'cafeteria' : 'cocina', note: r.nota || '', estado: r.estado, garzon: r.garzon || '', t: +new Date(r.created_at), cerrada: r.cerrada, cp: r.cuenta_pedida_at ? +new Date(r.cuenta_pedida_at) : 0, pp: r.propina_pedida || null })),
    cuentas: (cue.data || []).map(r => ({ id: r.id, mesa: r.mesa, total: r.total, propina: r.propina, pe: r.propina_efec || 0, pq: !!r.propina_efec_caja, pt: r.propina_tarj || 0, pef: r.pago_efec || 0, metodo: r.metodo, garzon: r.garzon || '', items: r.items, turno_id: r.turno_id || null, cobrado_por: r.cobrado_por || '', desc: +r.descuento || 0, descM: r.desc_motivo || '', descA: r.desc_aut || '', mOrig: r.metodo_original || '', mPor: r.metodo_editado_por || '', mMot: r.metodo_editado_motivo || '', t: +new Date(r.created_at) })) };
  /* Ventas de tortas: encargos con abonos (migración 030) */
  D.tortaOk = !!(tor && !tor.error && tab && !tab.error);
  D.abonosT = D.tortaOk ? (tab.data || []).map(a => ({ id: a.id, tid: a.torta_id, m: +a.monto, met: a.metodo, pef: a.pago_efec || 0, turno: a.turno_id || null, por: a.recibido_por || '', anul: !!a.anulado, t: +new Date(a.created_at) })) : [];
  D.tortas = D.tortaOk ? (tor.data || []).map(r => ({ id: r.id, cli: r.cliente, tel: r.telefono || '', desc: r.descripcion, precio: +r.precio, ent: r.entrega_at, nota: r.nota || '', est: r.estado || 'pendiente', por: r.creado_por || '', ret: r.retirado_at, abonos: D.abonosT.filter(a => a.tid === r.id) })) : [];
  /* Pedido por QR con confirmación y avisos de mesa (migración 032). Si aún no se ejecuta, queda apagado sin molestar. */
  if (qrp && qrp.error && /does not exist|schema cache|relation|pendiente/i.test(qrp.error.message || '')) QRNO = true;
  D.qrOk = !!(qrp && !qrp.error && qra && !qra.error);
  D.qrc = D.qrOk && !!loc.data.qr_confirmar;
  D.qrsa = !!loc.data.qr_solo_avisos;
  D.tvMusOk = 'tv_musica' in loc.data; D.tvMusica = loc.data.tv_musica || ''; D.tvMusicaPor = loc.data.tv_musica_por || '';
  if (esTV() && S.tvOn && TVM.on && (TVY.key || TVY.malo || ytParse(D.tvMusica))) setTimeout(tvMusica, 0);
  D.qrPend = D.qrOk ? (qrp.data || []).map(r => ({ id: r.id, mesa: r.mesa, gz: r.garzon || '', items: r.items || [], nota: r.nota || '', t: +new Date(r.created_at) })) : [];
  D.qrAv = D.qrOk ? (qra.data || []).map(r => ({ id: r.id, mesa: r.mesa, tipo: r.tipo, gz: r.garzon || '', t: +new Date(r.created_at) })) : [];
  D.insumos.sort(porNombre); D.provs.sort(porNombre); /* inventario de producción y proveedores siempre de la A a la Z */
  outLoad(); outAplicar();
  D.anuOk =!!(anu && !anu.error); /* falso hasta que se ejecute la migración de anulaciones */
  D.anulaciones = D.anuOk ? (anu.data || []) : [];
  D.sesiones = [];
  if (D.turno) { const ss = await sb.from('resto_sesiones').select('*').eq('turno_id', D.turno.id).order('entrada'); D.sesiones = ss.data || []; await ensureSes(); }
  if (esTV()) return; /* la tele de pedidos tiene su propio aviso grande, sin los avisos del personal */
  if (prev) avisar(prev);
  avisarExtra();
  avisarAnu();
  avisarQR();
  avisarCuentas();
}
/* ---------- Registro de quién está en caja ---------- */
async function ensureSes() {
  if (!rolesOn() || !D.turno || !S.rol || S.rol === 'cocina' || S.rol === 'pantalla') return;
  if (S.ses && S.ses.turno === D.turno.id) return;
  const ya = D.sesiones.find(x => x.usuario === S.quien && !x.salida);
  if (ya) { S.ses = { id: ya.id, turno: D.turno.id }; return; }
  const r = await sb.from('resto_sesiones').insert({ local_id: D.id, turno_id: D.turno.id, usuario: S.quien, rol: S.rol }).select().single();
  if (r.data) { S.ses = { id: r.data.id, turno: D.turno.id }; D.sesiones.push(r.data); }
}
async function endSes() {
  const x = S.ses; S.ses = null;
  if (x) { try { await sb.from('resto_sesiones').update({ salida: new Date().toISOString() }).eq('id', x.id); } catch (e) {} }
}
let rt = null, tmr = null, tReint = null;
const PEND = new Set();
function reintentarCarga() {
  clearTimeout(tReint);
  tReint = setTimeout(async () => { if (!S.user) return; try { await cargar(); } catch (e) {} render(); }, 5000);
}
/* Al volver a la app (celular que la había dormido, PC que estuvo suspendido o internet que volvió) se renueva la sesión y los datos sin pedir ingreso */
async function reconectar() {
  if (S.setpass) return;
  try {
    const { data } = await sb.auth.getSession();
    if (!data.session) { const r = await sb.auth.refreshSession(); if (r.data && r.data.session) data.session = r.data.session; }
    if (!data.session) return;
    S.user = data.session.user;
    await cargar();
    if (rt) { sb.removeChannel(rt); rt = null; } if (rt2) { sb.removeChannel(rt2); rt2 = null; }
    suscribir(); render();
  } catch (e) { reintentarCarga(); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.user) reconectar(); });
window.addEventListener('online', () => { if (S.user) reconectar(); });
setInterval(() => { if (S.user && !document.hidden) sb.auth.getSession(); }, 10 * 60 * 1000);
function suscribir() {
  if (rt || !D) return;
  const TK = { resto_comandas: 'com', resto_menu: 'menu', resto_locales: 'loc', resto_cuentas: 'cue', resto_turnos: 'tur', resto_pedidos: 'ped', resto_reservas: 'res', resto_anulaciones: 'anu', resto_sesiones: 'ses', resto_gastos: 'gas', resto_insumos: 'ins', resto_insumo_mov: 'imv', resto_recetas: 'rec', resto_proveedores: 'prv', resto_ordenes_compra: 'oco', resto_tortas: 'tor', resto_tortas_abonos: 'tab', resto_qr_pedidos: 'qrp', resto_qr_avisos: 'qra' };
  const refresca = t => { if (t && TK[t]) PEND.add(TK[t]); if (t === 'resto_turnos') PEND.add('ult'); else if (!TK[t]) PEND.add('*'); clearTimeout(tmr); tmr = setTimeout(async () => { if (!S.user) return; const p = PEND.has('*') ? null : new Set(PEND); PEND.clear(); await cargar(p); render(); }, 300); };
  rt = sb.channel('resto-' + D.id);
  ['resto_comandas', 'resto_menu', 'resto_locales', 'resto_cuentas', 'resto_turnos', 'resto_pedidos', 'resto_reservas', 'resto_sesiones', 'resto_anulaciones', 'resto_gastos', 'resto_insumos', 'resto_insumo_mov', 'resto_recetas', 'resto_proveedores', 'resto_ordenes_compra', 'resto_tortas', 'resto_tortas_abonos'].forEach(t => rt.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => refresca(t)));
  rt.subscribe();
  if (!QRNO) { rt2 = sb.channel('resto-qr-' + D.id); ['resto_qr_pedidos', 'resto_qr_avisos'].forEach(t => rt2.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => refresca(t))); rt2.subscribe(); }
}
const _h = location.hash || '';
if (/type=(invite|recovery)/.test(_h)) S.setpass = true;
sb.auth.onAuthStateChange(ev => {
  if (ev === 'PASSWORD_RECOVERY') { S.setpass = true; render(); }
  /* si Supabase pierde la sesión sin que nadie pulse "Salir", se intenta recuperar antes de mostrar el ingreso */
  if (ev === 'SIGNED_OUT' && S.user && !S.saliendo) setTimeout(() => { if (!S.saliendo) reconectar(); }, 1500);
});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
async function inicio() {
  const { data } = await sb.auth.getSession();
  S.user = data.session ? data.session.user : null;
  if (S.user && !S.setpass) { await cargar(); suscribir(); }
  S.loading = false; render(); pantalla();
}

/* ---------- Vistas ---------- */
/* Fachada estilo cafetería: toldo, letrero, vitrina con taza humeante y la carta para entrar */
/* Íconos de pestañas: trazo fino dorado, mismo grosor en todos (sin imágenes, funcionan sin internet) */
const TAB_ICO = (() => {
  const d = {
    soporte: '<path d="M4 7h16v3.2a1.9 1.9 0 0 0 0 3.6V17H4v-3.2a1.9 1.9 0 0 0 0-3.6z"/><path d="M14 7v2M14 11v2M14 15v2"/>',
    mesas: '<path d="M3 8.5h18"/><path d="M6 8.5V19M18 8.5V19M6 13.5h12"/><path d="M9 5h6"/>',
    cocina: '<path d="M7 17V13a3.6 3.6 0 0 1-.6-7 3.6 3.6 0 0 1 5.6-2 3.6 3.6 0 0 1 5.6 2 3.6 3.6 0 0 1-.6 7v4z"/><path d="M7 20.5h10M10 13v4M14 13v4"/>',
    cafe: '<path d="M4 10h13v3.5a6.5 6.5 0 0 1-13 0z"/><path d="M17 11.5h1.2a2.6 2.6 0 0 1 0 5.2H16"/><path d="M8 3.5q-1.2 1.6 0 3.2M11.5 3.5q-1.2 1.6 0 3.2"/><path d="M3 21h15"/>',
    resv: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="M9 14.5l2 2 4-4"/>',
    turno: '<rect x="3" y="11.5" width="18" height="9" rx="1.6"/><path d="M6 11.5V5.5h8v6M14 8h3.5l1.5 3.5"/><path d="M7 15h1.5M11.2 15h1.5M15.5 15H17M7 17.8h10"/>',
    caja: '<path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/>',
    tortas: '<path d="M3.5 20.5h17M5 20.5V13h14v7.5"/><path d="M5 16.2c2.3 1.5 4.6 1.5 7 0s4.7-1.5 7 0"/><path d="M12 13V9.5"/><path d="M12 4.8c.9 1 .9 2.1 0 2.8-.9-.7-.9-1.8 0-2.8z"/>',
    resumen: '<path d="M4 20.5h16"/><path d="M6.5 20.5v-6M11 20.5V9M15.5 20.5v-4M20 20.5V5.5" stroke-width="2.6"/>',
    inv: '<path d="M12 3l8 4v10l-8 4-8-4V7z"/><path d="M4 7l8 4 8-4M12 11v10"/><path d="M8 5l8 4"/>',
    prod: '<path d="M3 11.5h18a9 6.5 0 0 1-18 0z"/><path d="M13.5 11.5L19 3.5"/><path d="M16.2 4.5c1.6-.4 3 .6 2.8 2.2"/><path d="M8 21h8"/>',
    abast: '<path d="M2.5 4h2.6l2.2 11h11l2-8H6"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
    garz: '<circle cx="9" cy="6" r="2.6"/><path d="M4 21v-4.5a5 5 0 0 1 10 0V21"/><path d="M13.5 11.2H21"/><path d="M15 11.2a2.3 2.3 0 0 1 4.5 0"/><path d="M9 13.5v3"/>',
    coms: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 2.8h6v2.6H9z"/><path d="M8.5 10h1M11.5 10h4M8.5 13.5h1M11.5 13.5h4M8.5 17h1M11.5 17h4"/>',
    carta: '<path d="M12 6.5C10 5 7 4.5 3.5 5v14c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z"/><path d="M12 6.5v14"/><path d="M6 9h3.5M6 12h3.5M14.5 9H18M14.5 12H18"/>',
    asis: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.2 2"/>',
    bit: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 3.5V8h4.5"/><path d="M12 7.5V12l3 2"/>',
    admin: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z"/><path d="M8.8 12l2.2 2.2 4.3-4.4"/>'
  };
  const o = {}; Object.keys(d).forEach(k => { o[k] = `<span class="tab-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d[k]}</svg></span>`; });
  return o;
})();
/* Mostrador con vitrina para la pantalla de inicio: pasteles, café y masas sobre madera */
const MOSTRADOR_SVG = `<svg viewBox="0 0 960 120" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs><linearGradient id="mv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffaf0" stop-opacity=".0"/><stop offset="1" stop-color="#f4e6cc" stop-opacity=".9"/></linearGradient></defs><rect x="0" y="0" width="960" height="104" fill="url(#mv)"/><g stroke="#5a3516" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
<g transform="translate(40 40)"><path d="M0 64V30h90v34z" fill="#f4e1bb"/><path d="M0 30h90v12H0z" fill="#fffaf0"/><path d="M0 50h90" stroke="#a0632f"/><path d="M8 30c4-10 14-10 18 0M34 30c4-10 14-10 18 0M60 30c4-10 14-10 18 0" fill="#fffaf0"/><circle cx="45" cy="16" r="6" fill="#b3261e"/></g>
<g transform="translate(170 64)"><path d="M0 40L60 40 60 14 0 0z" fill="#f4e1bb"/><path d="M0 0L60 14" /><path d="M0 0v40" /><path d="M0 22l60 8" stroke="#a0632f"/></g>
<g transform="translate(262 58)"><path d="M6 46h44l4-22H2z" fill="#a0632f"/><path d="M4 24c0-16 48-16 48 0z" fill="#fffaf0"/><circle cx="28" cy="6" r="5" fill="#b3261e"/></g>
<g transform="translate(350 70)"><path d="M0 34c10-34 70-34 80 0z" fill="#d79a45"/><path d="M20 30c4-12 14-16 20-16s16 4 20 16" fill="none" stroke="#a0632f"/><path d="M0 34h80"/></g>
<g transform="translate(470 22)"><path d="M10 82h80" /><path d="M14 82V30h72v52z" fill="#3a2415"/><path d="M14 30h72v10H14z" fill="#fffaf0"/><path d="M14 56h72" stroke="#c9a24a"/><path d="M22 30c3-8 10-8 13 0M44 30c3-8 10-8 13 0M66 30c3-8 10-8 13 0" fill="#fffaf0"/><path d="M50 4v12M44 10h12" stroke="#c9a24a"/></g>
<g transform="translate(600 64)"><ellipse cx="34" cy="24" rx="34" ry="16" fill="#d79a45"/><ellipse cx="34" cy="22" rx="12" ry="5" fill="#fffaf0"/><path d="M8 18c8-6 44-6 52 0" fill="none" stroke="#f4e1bb" stroke-width="5"/></g>
<g transform="translate(710 40)"><path d="M6 20h50v18a25 25 0 0 1-50 0z" fill="#fffaf0"/><path d="M56 26c14 0 14 20-2 20" fill="none"/><ellipse cx="31" cy="20" rx="25" ry="5" fill="#6b3f1d"/><path d="M20 0q-6 7 0 14M34 0q-6 7 0 14" fill="none" stroke="#a0632f" stroke-opacity=".7"/></g>
<g transform="translate(820 60)"><path d="M0 44h90L78 6H12z" fill="#f4e1bb"/><circle cx="26" cy="12" r="7" fill="#b3261e"/><circle cx="45" cy="9" r="7" fill="#7a3fa0"/><circle cx="64" cy="12" r="7" fill="#b3261e"/><path d="M12 24h66" stroke="#a0632f"/></g>
</g><path d="M0 104h960" stroke="#c9a24a" stroke-width="4"/></svg>`;
const TAZA_SVG = `<svg viewBox="0 0 240 220" aria-hidden="true"><g class="taza-vapor" fill="none" stroke="#a0632f" stroke-width="5" stroke-linecap="round" stroke-opacity=".55"><path d="M92 62q-12-14 0-28t0-28"/><path d="M120 66q-12-14 0-28t0-28"/><path d="M148 62q-12-14 0-28t0-28"/></g><ellipse cx="120" cy="196" rx="98" ry="16" fill="#e8d6b5"/><ellipse cx="120" cy="192" rx="84" ry="12" fill="#fffaf0" stroke="#d8c29a" stroke-width="2"/><path d="M52 90h136v18c0 44-30 78-68 78s-68-34-68-78z" fill="#fffaf0" stroke="#5a3516" stroke-width="4"/><path d="M188 104c26 0 30 34 4 40" fill="none" stroke="#5a3516" stroke-width="8" stroke-linecap="round"/><ellipse cx="120" cy="90" rx="68" ry="13" fill="#6b3f1d" stroke="#5a3516" stroke-width="4"/><ellipse cx="120" cy="90" rx="56" ry="8" fill="#a0632f"/><path d="M106 89q14-9 28 0q-14 7-28 0z" fill="#f4e1bb"/><path d="M60 128q60 14 120 0" fill="none" stroke="#c9a24a" stroke-width="5"/></svg>`;
const LOGO_TAZA = `<span class="logo-taza" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 9h13v3a6.5 6.5 0 0 1-13 0z" fill="#2b1b10"/><path d="M17 10.5c2.6 0 2.6 4-.3 4" fill="none" stroke="#2b1b10" stroke-width="1.8"/><path d="M8 3.5q-1.2 1.5 0 3M11.5 3.5q-1.2 1.5 0 3" fill="none" stroke="#2b1b10" stroke-width="1.5" stroke-linecap="round"/><rect x="3" y="19" width="15" height="1.8" rx=".9" fill="#2b1b10"/></svg></span>`;
function fachadaHTML(titulo, sub, cuerpo) {
  return `<div class="fachada"><div class="toldo"></div>
    <div class="letrero"><div class="marca">PROTECH <span>Resto</span></div><div class="lema">Café · Pastelería · Cocina</div></div>
    <div class="vitrina"><div class="vitrina-arte">${TAZA_SVG}<p>Pedidos, comandas y caja de tu cafetería, recién hechos.</p></div>
    <div class="login"><div class="card"><div><div class="carta-t">${titulo}</div>${sub ? `<div class="carta-s">${sub}</div>` : ''}</div>${cuerpo}</div></div></div>
    <div class="mostrador">${MOSTRADOR_SVG}</div>
    <div class="fachada-pie">Protech · Carlos Oporto, Ingeniero de Software · Melipilla</div></div>`;
}
function loginHTML() {
  if (S.loading) return fachadaHTML('Abriendo el local…', 'Preparando la vitrina', '<div class="carta-sep">☕</div>');
  if (S.setpass) return fachadaHTML('Bienvenida', 'Crea tu clave para entrar', `
    <label class="mut">Clave nueva (mínimo 8 caracteres)<input id="np1" type="password" autocomplete="new-password"></label>
    <label class="mut">Repite la clave<input id="np2" type="password" autocomplete="new-password"></label>
    ${S.err ? `<div style="color:var(--bad);font-size:.9rem">${esc(S.err)}</div>` : ''}
    <button class="btn" data-act="guardarclave" ${S.busy ? 'disabled' : ''}>Guardar clave y entrar</button>`);
  if (S.olvide) return fachadaHTML('Recuperar clave', 'Crear o recuperar mi clave', `
    <label class="mut">Correo del local<input id="rmail" type="email" autocomplete="username" placeholder="local@correo.cl"></label>
    ${S.err ? `<div style="color:var(--bad);font-size:.9rem">${esc(S.err)}</div>` : ''}
    ${S.ok ? `<div style="color:var(--ok);font-size:.9rem">${esc(S.ok)}</div>` : ''}
    <button class="btn" data-act="enviarlink" ${S.busy ? 'disabled' : ''}>Enviarme un enlace al correo</button>
    <button class="btn-line" data-act="volverlogin">Volver</button>`);
  return fachadaHTML('Abrir el local', 'Pedidos y comandas para restaurantes y cafeterías', `
    <div class="carta-sep">✦</div>
    <label class="mut">Correo del local<input id="lmail" type="email" autocomplete="username" placeholder="local@correo.cl"></label>
    <label class="mut">Clave<input id="lpass" type="password" autocomplete="current-password" placeholder="••••••••"></label>
    ${S.err ? `<div style="color:var(--bad);font-size:.9rem">${esc(S.err)}</div>` : ''}
    <button class="btn" data-act="login" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Entrando…' : 'Entrar'}</button>
    <button class="btn-line" data-act="olvide">Primera vez o olvidé mi clave</button>
    <div class="hint">¿No tienes cuenta? Pídela a Protech: <a href="https://wa.me/56939473588" target="_blank" rel="noopener">WhatsApp +56 9 3947 3588</a>. Cada local ve solo sus propios datos.</div>`);
}
function shell(inner) {
  const todas = [['mesas', 'Mesas'], ['cocina', 'Cocina'], ['cafe', 'Cafetería'], ['resv', 'Reservas'], ['turno', 'Caja'], ['caja', 'Ventas'], ['tortas', 'Ventas de tortas'], ['resumen', 'Resumen'], ['asis', 'Mi asistencia'], ['inv', 'Inventario' + (bajoStock().length ? ' ⚠' + bajoStock().length : '')], ['prod', 'Inventario de producción' + (bajoIns().length ? ' ⚠' + bajoIns().length : '')], ['abast', 'Compras y recetas' + (vencen().length ? ' ⚠' : '')], ['garz', 'Garzones'], ['coms', 'Comandas'], ['carta', 'Carta y mesas'], ['bit', 'Registro de cambios'], ['soporte', 'Soporte']];
  const tabs = todas.filter(t => misTabs().includes(t[0])).map(([k, n]) => tabBloqueada(k) ? [k, '🔒 ' + n] : [k, n]);
  if (S.admin) tabs.push(['admin', 'Admin Protech']);
  return `<header><div>${LOGO_TAZA}<div><b>${esc(L().name)}</b><small>Protech Resto</small></div></div>
    <nav>${tabs.map(([k, n]) => `<button class="${S.view === k ? 'on' : ''}" data-act="tab" data-v="${k}">${TAB_ICO[k] || ''}${n}</button>`).join('')}</nav>
    <div class="hbtns"><button class="btn-line hbtn${SND !== 'off' && !(AC && AC.state === 'running') ? ' hbtn-av' : ''}" data-act="sonido" aria-label="Sonido: ${SNDL[SND]}" title="Sonido: ${SNDL[SND]}"><i class="hi">${SND === 'off' ? '🔕' : '🔔'}</i><span class="hl">Sonido: ${SNDL[SND]}${SND !== 'off' && !(AC && AC.state === 'running') ? ' (toca para activar)' : ''}</span></button>
    ${rolesOn() ? `<button class="btn-line hbtn" data-act="cambiar" aria-label="Cambiar usuario" title="Cambiar usuario"><i class="hi">👤</i><span class="hl">${esc(quienCorto())} · cambiar</span></button>` : ''}
    <button class="btn-line hbtn" data-act="logout" aria-label="Salir" title="Salir"><i class="hi">⏻</i><span class="hl">Salir</span></button></div></header><main>${vigHTML()}${S.rol === 'cocina' && SND !== 'off' && !(AC && AC.state === 'running') ? '<button class="btn" style="width:100%;margin-bottom:12px;padding:14px;font-size:1.1rem" data-act="activarsonido">🔔 Toca aquí para activar el sonido de las comandas</button>' : ''}${inner}</main>${bnavHTML(tabs)}`;
}
const quienCorto = () => S.rol === 'ingeniero' ? 'Carlos Oporto · Ingeniero' : S.rol === 'admin' ? 'Administradora' : S.rol === 'cocina' ? (S.quien && S.quien !== 'Cocina' ? 'Cocina · ' + S.quien : 'Cocina') : (S.quien || '');
/* ---------- Navegación en celular: barra inferior con las pestañas principales + "Más" ----------
   En pantallas chicas la barra de arriba se oculta y las pestañas quedan abajo, al alcance del pulgar.
   Si hay más de 5 pestañas, se muestran 4 (Mesas, Cocina, Caja, Inventario…) y el resto va en "Más". */
const TAB_CORTO = { cafe: 'Cafetería', resv: 'Reservas', turno: 'Caja', caja: 'Ventas', tortas: 'Tortas', inv: 'Inventario', prod: 'Producción', abast: 'Compras', garz: 'Garzones', asis: 'Asistencia', coms: 'Comandas', carta: 'Carta', bit: 'Registro', admin: 'Protech' };
function bnavHTML(tabs) {
  if (tabs.length < 2) return '';
  const ks = tabs.map(t => t[0]), info = {};
  tabs.forEach(([k, n]) => { info[k] = { n: n.replace(/^🔒 /, '').replace(/ ⚠\d*$/, ''), lock: n.startsWith('🔒'), av: / ⚠\d*$/.test(n) }; });
  const pref = ['mesas', 'cocina', 'turno', 'inv', 'cafe', 'caja'];
  let prim = ks;
  if (ks.length > 5) {
    prim = [...pref.filter(k => ks.includes(k) && !info[k].lock), ...ks.filter(k => !pref.includes(k) && !info[k].lock), ...ks.filter(k => info[k].lock)].slice(0, 4);
    if (ks.includes(S.view) && !prim.includes(S.view)) prim[3] = S.view;
    prim = ks.filter(k => prim.includes(k));
  }
  const resto = ks.filter(k => !prim.includes(k));
  const btn = k => `<button class="bnav-b${S.view === k ? ' on' : ''}" data-act="btab" data-v="${k}" aria-label="${esc(info[k].n)}">${TAB_ICO[k] || ''}<span>${esc(TAB_CORTO[k] || info[k].n)}</span>${info[k].av ? '<i class="bnav-dot"></i>' : ''}${info[k].lock ? '<i class="bnav-lk">🔒</i>' : ''}</button>`;
  const mas = resto.length ? `<button class="bnav-b${S.navMas ? ' on' : ''}" data-act="navmas" aria-label="Más pestañas" aria-expanded="${S.navMas ? 'true' : 'false'}"><span class="tab-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg></span><span>Más</span>${resto.some(k => info[k].av) ? '<i class="bnav-dot"></i>' : ''}</button>` : '';
  const hoja = S.navMas && resto.length ? `<div class="bsheet"><div class="bsheet-bg" data-act="navmas"></div><div class="bsheet-in" role="dialog" aria-label="Todas las pestañas"><div class="bsheet-h"><b>Todas las pestañas</b><button class="btn-line" data-act="navmas">Cerrar ✕</button></div>
    <div class="bsheet-g">${ks.map(k => `<button class="bsheet-b${S.view === k ? ' on' : ''}" data-act="btab" data-v="${k}">${TAB_ICO[k] || ''}<span>${esc(info[k].n)}</span>${info[k].av ? '<i class="bnav-dot"></i>' : ''}${info[k].lock ? '<i class="bnav-lk">🔒</i>' : ''}</button>`).join('')}</div></div></div>` : '';
  return `${hoja}<div class="bnav" style="--n:${prim.length + (resto.length ? 1 : 0)}">${prim.map(btn).join('')}${mas}</div>`;
}
function mesasHTML() {
  if (S.mesa !== null && !puedeVerMesa(S.mesa)) S.mesa = null;
  if (S.mesa !== null) return mesaDetalle();
  const l = L(); let g = '', g2 = '';
  const listos = l.comandas.filter(c => !c.cerrada && c.estado === 'listo');
  const avisoListos = listos.length ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--ok)"><b>Listos para llevar a la mesa</b>${listos.map(c => `<div class="row"><div><b>${nm(c.mesa)}</b> · ${c.items.map(i => i.q + '× ' + esc(i.n)).join(', ')}</div><button class="btn-ok" data-act="avanzar" data-id="${c.id}" data-to="entregado">Entregado en mesa</button></div>`).join('')}</div>` : '';
  const tarjeta = n => {
    const a = abiertas(n), lis = a.some(c => c.estado === 'listo');
    const rv = !a.length && resDe(n);
    return `<button class="mesa ${lis ? 'lis' : a.length ? 'ocu' : ''}" ${rv ? 'style="border-color:var(--brand);background:var(--soft)"' : ''} data-act="mesa" data-n="${n}"><b>${n > 100 ? n - 100 : n}</b>
      <span>${qaIc(n)}${lis ? 'Pedido listo' : a.length ? (cuentaPedida(n) ? '🧾 Cuenta pedida · ' : 'Ocupada · ') + money(totalMesa(n)) + (a.find(c => c.garzon) ? '<br><b>' + esc(a.find(c => c.garzon).garzon) + '</b>' : '') : rv ? 'Reservada ' + esc(rv.hora) + ' · ' + esc(rv.nombre) : 'Libre'}</span></button>`;
  };
  const est = n => { const a = abiertas(n); return a.some(c => c.estado === 'listo') ? 'listas' : a.length ? 'ocupadas' : 'libres'; };
  const FM = [['', 'Todas'], ['ocupadas', 'Ocupadas'], ['listas', 'Listas'], ['libres', 'Libres']], qm = norm(S.f['q-mesa']);
  const cumple = (n, f) => !f || est(n) === f || (f === 'ocupadas' && est(n) === 'listas');
  const vis = n => cumple(n, S.mf) && (!qm || (/^\d+$/.test(qm) ? String(n > 100 ? n - 100 : n).startsWith(qm) : norm(duenoMesa(n)).includes(qm)));
  for (let n = 1; n <= l.mesas; n++) if (vis(n)) g += tarjeta(n);
  for (let k = 1; k <= l.mesas2; k++) if (vis(100 + k)) g2 += tarjeta(100 + k);
  const barra = `<div class="fijo mbar">${buscaHTML('q-mesa', 'Buscar mesa por número o garzón…')}<div class="chips" role="group" aria-label="Filtrar mesas">${FM.map(([k, n]) => `<button class="chip${(S.mf || '') === k ? ' on' : ''}" data-act="mfil" data-v="${k}" aria-pressed="${(S.mf || '') === k}">${n} <i>${mesasLista().filter(x => cumple(x, k)).length}</i></button>`).join('')}</div></div>`;
  const nada = '<p class="mut">Ninguna mesa coincide.</p>';
  if (S.mos) return mostradorHTML();
  const fnp = S.np ? `<div style="display:grid;gap:8px;margin-top:10px"><b>${S.np.tipo === 'delivery' ? 'Nuevo delivery' : 'Nuevo pedido para llevar'}</b>
    <input id="np-c" data-keep placeholder="Nombre del cliente" value="${fv('np-c')}">
    <input id="np-t" data-keep type="tel" inputmode="tel" placeholder="Teléfono" value="${fv('np-t')}">
    ${S.np.tipo === 'delivery' ? `<input id="np-d" data-keep placeholder="Dirección de entrega" value="${fv('np-d')}">` : ''}
    <div style="display:flex;gap:8px"><button class="btn" data-act="crearped">Crear y tomar pedido</button><button class="btn-line" data-act="cancelnp">Cancelar</button></div></div>` : '';
  const cartaPed = `<div class="card" style="margin-bottom:12px"><div class="venta-r"><b>Mostrador, para llevar y delivery</b>${puedeCobrar() ? '<button class="btn-ok" data-act="mostrador">+ Venta mostrador</button>' : '<span class="mut">Mostrador: solo con autorización</span>'}<button class="btn" data-act="nuevoped" data-t="llevar">+ Para llevar</button><button class="btn" data-act="nuevoped" data-t="delivery">+ Delivery</button></div>${fnp}
    ${(l.pedidos || []).map(p => { const a = abiertas(p.num), lis = a.some(c => c.estado === 'listo'); return `<div class="row"><div>${p.tipo === 'delivery' ? '🛵' : '🥡'} <b>#${p.num - 1000}</b> ${esc(p.cliente || '')}<div class="mut">${a.length ? (lis ? 'Listo · ' : 'En preparación · ') + money(totalMesa(p.num)) : 'Sin pedido enviado'}${p.direccion ? ' · ' + esc(p.direccion) : ''}</div></div><button class="${lis ? 'btn-ok' : 'btn-line'}" data-act="mesa" data-n="${p.num}">Abrir</button></div>`; }).join('')}</div>`;
  const ocup = []; for (let n = 1; n <= l.mesas; n++) ocup.push(n); for (let k = 1; k <= l.mesas2; k++) ocup.push(100 + k);
  const oc = ocup.filter(n => abiertas(n).length), enMesas = oc.reduce((a, n) => a + totalMesa(n), 0);
  const resumen = `<p class="mut" style="margin-bottom:10px"><b>${oc.length}</b> de ${ocup.length} mesas ocupadas · por cobrar en mesas <b>${money(enMesas)}</b></p>`;
  const pedidas = ocup.filter(n => abiertas(n).length && cuentaPedida(n));
  const avisoCuentas = puedeCobrarMesa() && pedidas.length ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--brand)"><b>🧾 Cuentas por cobrar en caja</b>${pedidas.map(n => `<div class="row"><div><b>${nm(n)}</b> · ${esc(duenoMesa(n) || 'sin garzón')} · ${money(totalMesa(n))}<div class="mut">${esc(ppTexto(ppDe(n)))}</div></div><button class="btn-ok" data-act="cobrarmesa" data-n="${n}" ${cajaAbierta() ? '' : 'disabled'}>Cobrar</button></div>`).join('')}${cajaAbierta() ? '' : '<p class="mut" style="margin-top:6px">Abre la caja para poder cobrar.</p>'}</div>` : '';
  return `<h2>Mesas</h2>${tvMusGarzonHTML()}${resumen}${avisoCuentas}${pushCardHTML()}${anuPendientesHTML()}${qrPanelHTML()}${avisoListos}${cartaPed}${barra}${!g && !g2 ? nada : ''}${l.mesas2 && g ? '<div class="piso">Piso 1</div>' : ''}<div class="grid gmesas">${g}</div>${g2 ? `<div class="piso">Piso 2</div><div class="grid gmesas">${g2}</div>` : ''}<p class="mut" style="margin-top:14px">Toca una mesa para tomar un pedido. Verde = pedido listo para llevar.</p>`;
}
const mesasAbiertas = () => [...new Set(L().comandas.filter(c => !c.cerrada && c.mesa > 0).map(c => c.mesa))].sort((a, b) => a - b);
function porCobrarHTML() {
  const ms = mesasAbiertas().sort((a, b) => (cuentaPedida(b) ? 1 : 0) - (cuentaPedida(a) ? 1 : 0));
  return `<div class="card" style="margin-bottom:12px"><b>Mesas por cobrar</b><p class="mut" style="margin:4px 0">Cuando un cliente termina y viene a pagar a la caja, cóbralo aquí.</p>${ms.map(n => { const a = abiertas(n), g = (a.find(c => c.garzon) || {}).garzon; return `<div class="row"><div><b>${nm(n)}</b>${g ? ' <small class="mut">' + esc(g) + '</small>' : ''}${cuentaPedida(n) ? ' <small style="color:var(--brand);font-weight:700">🧾 pidió la cuenta</small>' : ''}<div class="mut">${a.map(c => c.items.map(i => (i.q - (i.pg || 0)) + '× ' + esc(i.n)).join(', ')).join(' · ')}</div></div><div style="display:flex;gap:8px;align-items:center"><b>${money(totalMesa(n))}</b>${puedeCobrarEsta(n) ? `<button class="btn-ok" data-act="cobrarmesa" data-n="${n}">Cobrar</button>` : '<span class="mut">' + (puedeCobrarMesa() ? 'Mesa de ' + esc(duenoMesa(n)) : 'Cobra en caja') + '</span>'}</div></div>`; }).join('') || '<p class="mut" style="margin-top:8px">No hay mesas con consumo pendiente.</p>'}</div>`;
}
const norm = t => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
/* Lupita de búsqueda rápida para las listas de inventario y carta: filtra mientras se escribe, sin tildes ni mayúsculas. */
const buscaHTML = (id, ph) => `<input id="${id}" data-keep type="search" autocomplete="off" placeholder="🔍 ${ph}" style="width:100%;margin:0 0 8px" value="${fv(id)}">`;
const filtra = (arr, id) => { const q = norm(S.f[id]); if (!q) return arr; const ws = q.split(/\s+/); return arr.filter(i => { const t = norm(i.n + ' ' + (i.c || '')); return ws.every(w => t.includes(w)); }); };
const BUSQ = ['q-inv', 'q-carta', 'q-prod', 'q-mesa'];
/* Botones de categoría para llegar rápido a un producto; se deslizan hacia el lado. S.cat = '' muestra todas. */
const catsDe = menu => [...new Set(menu.map(i => i.c))];
const enCat = menu => { const c = catsDe(menu).includes(S.cat) ? S.cat : ''; return i => !c || i.c === c; };
const catBar = menu => { const cs = catsDe(menu); if (cs.length < 2) return ''; const act = cs.includes(S.cat) ? S.cat : ''; return `<div class="chips" role="group" aria-label="Categorías">${['', ...cs].map(c => `<button class="chip${act === c ? ' on' : ''}" data-act="catsel" data-v="${esc(c)}" aria-pressed="${act === c}">${c ? esc(c) : 'Todo'}</button>`).join('')}</div>`; };
const irPedido = (sel, sub) => sel.length ? `<button class="irped" data-act="irped">Ver pedido · ${sel.reduce((a, i) => a + S.cart[i.id], 0)} producto${sel.reduce((a, i) => a + S.cart[i.id], 0) === 1 ? '' : 's'} · ${money(sub)}</button>` : '';
function busMos() {
  const q = norm(S.f['bus-mos']); if (!q) return [];
  const ws = q.split(/\s+/);
  const ok = i => { const t = norm(i.n + ' ' + i.c), pl = t.split(/\s+/); return ws.every(w => pl.some(p => p.startsWith(w)) || (w.length >= 3 && t.includes(w))); };
  return L().menu.filter(i => i.on && ok(i)).sort((a, b) => a.n.localeCompare(b.n, 'es', { sensitivity: 'base', numeric: true })).slice(0, 15);
}
function addMos(id) {
  const it = L().menu.find(x => x.id === id); if (!it) return;
  let q = Math.round(+S.f['bq-' + id]); if (!(q >= 1)) q = 1;
  if (it.s != null) { const libre = it.s - (S.cart[id] || 0); if (libre <= 0) { toast('Sin stock suficiente de ' + it.n, 'tk-c'); return; } if (q > libre) { q = libre; toast('Solo quedan ' + it.s + ' de ' + it.n, 'tk-c'); } }
  S.cart[id] = (S.cart[id] || 0) + q;
  delete S.f['bq-' + id]; delete S.f['bus-mos'];
}
function buscadorHTML() {
  return `<input id="bus-mos" data-keep autocomplete="off" placeholder="🔍 Buscar producto (ej. tor, ca…)" title="Escribe el inicio y Enter agrega el primero" style="width:100%;margin:0 0 8px" value="${fv('bus-mos')}">
    ${S.f['bus-mos'] ? `<div style="border:2px solid var(--warn);border-radius:10px;padding:4px 10px;margin-bottom:10px">${busMos().map(i => `<div class="row"><div>${esc(i.n)}<div class="mut">${esc(i.c)} · ${money(i.p)}${i.s != null ? (i.s <= 0 ? ' · <b style="color:var(--bad)">Sin stock</b>' : ' · quedan ' + i.s) : ''}</div></div><div style="display:flex;gap:6px;align-items:center"><input id="bq-${i.id}" data-keep type="number" inputmode="numeric" min="1" title="Cantidad" aria-label="Cantidad" style="width:64px;text-align:center" value="${S.f['bq-' + i.id] === undefined ? 1 : fv('bq-' + i.id)}"><button class="btn-ok" data-act="mosadd" data-id="${i.id}" ${i.s != null && (S.cart[i.id] || 0) >= i.s ? 'disabled style="opacity:.4"' : ''}>+ Agregar</button></div></div>`).join('') || '<p class="mut" style="margin:8px 0">Sin resultados.</p>'}</div>` : ''}`;
}
function mostradorHTML() {
  const l = L(), disp = l.menu.filter(i => i.on), cats = catsDe(disp.filter(enCat(disp)));
  const carta = cats.map(c => `<div class="cat">${esc(c)}</div>` + l.menu.filter(i => i.on && i.c === c).map(i => `
    <div class="row"><div>${esc(i.n)}<div class="mut">${money(i.p)}${i.s != null ? (i.s <= 0 ? ' · <b style="color:var(--bad)">Sin stock</b>' : ' · quedan ' + i.s) : ''}</div></div>
    <div class="q"><button data-act="dec" data-id="${i.id}">−</button><span>${S.cart[i.id] || 0}</span><button data-act="inc" data-id="${i.id}" ${i.s != null && (S.cart[i.id] || 0) >= i.s ? 'disabled style="opacity:.4"' : ''}>+</button></div></div>`).join('')).join('');
  const sel = l.menu.filter(i => S.cart[i.id]), sub = sel.reduce((a, i) => a + i.p * S.cart[i.id], 0);
  return `<div style="display:flex;gap:10px;align-items:center;margin-bottom:12px"><button class="btn-line" data-act="mosvolver">← Mesas</button><h2 style="margin:0">Venta mostrador</h2></div>${porCobrarHTML()}
  <div class="cols"><div class="card"><b>Productos</b>
    <input id="scan-mos" data-keep autocomplete="off" placeholder="Escanear código de barras…" style="width:100%;margin:8px 0" value="${fv('scan-mos')}">
    <div class="fijo">${buscadorHTML()}${catBar(disp)}</div>
    ${carta || '<p class="mut">La carta está vacía.</p>'}${irPedido(sel, sub)}</div>
  <div><div class="card" id="ped-nuevo"><b>Venta</b>${sel.map(i => `<div class="row"><span>${S.cart[i.id]}× ${esc(i.n)}</span><b>${money(i.p * S.cart[i.id])}</b></div>`).join('') || '<p class="mut" style="margin:8px 0">Agrega productos.</p>'}
    ${sub > 0 ? `<input id="nota" placeholder="Observación para cocina (sin mayonesa, sin cebolla, etc.)" value="${esc(S.note)}" style="margin-top:8px">${chipsOpc(sel)}` : ''}
    ${sub > 0 ? camposPago(sub) : ''}
    ${!cajaAbierta() ? '<p class="mut" style="margin-top:8px;color:var(--bad)">La caja está cerrada. La administradora debe abrirla para cobrar.</p>' : ''}
    <button class="btn-ok" style="width:100%;margin-top:10px" data-act="mospagar" ${sub > 0 && cajaAbierta() ? '' : 'disabled'}>Cobrar ${sub > 0 ? money(sub) : ''}</button></div></div></div>`;
}
/* ---------- Propina y descuentos ----------
   La propina sugerida es un porcentaje configurable por el local. Los garzones pueden quitarla o cambiarla libremente;
   los descuentos y cortesías los da la administradora o, en el equipo de un garzón, con el PIN de la administradora (la base de datos lo exige). */
const pctProp = () => { const p = D && D.propinaPct; return p === undefined || p === null || isNaN(+p) ? 10 : +p; };
const pctEfect = () => S.propPct != null ? S.propPct : pctProp();
const descMonto = base => { const d = S.desc; if (!d) return 0; const v = d.t === 'cortesia' ? base : d.t === 'pct' ? Math.round(base * Math.min(100, Math.max(0, d.v)) / 100) : Math.round(d.v); return Math.max(0, Math.min(base, v)); };
/* Propina en efectivo: por defecto queda en la caja (el cliente deja el vuelto) y se le paga al garzón al cerrar. Si se la dieron directo en la mano, se marca aparte. */
const peEnCaja = () => S.peDonde !== 'mano';
/* Pago mixto: una parte en efectivo y el resto con tarjeta. Se guarda metodo 'Mixto' y pago_efec (migración 029); lo demás sale de la resta. */
const conTarjeta = () => S.metodo === 'Tarjeta' || S.metodo === 'Mixto';
const mixCampos = cp => S.metodo === 'Mixto' ? { pago_efec: cp.mxe } : {};
const mixtoMal = base => { if (S.metodo !== 'Mixto') return false; const cp = calcPago(base); return !(cp.mxe > 0 && cp.mxe < cp.neto + cp.prop); };
/* Cuánto entra a cada forma de pago en una cuenta (para cuadrar la caja y las propinas) */
const partesPago = c => { const cobro = c.total + c.propina; if (c.metodo === 'Mixto') { const e = Math.min(cobro, c.pef || 0); return { ef: e, tj: cobro - e + c.pt, tr: 0 }; } if (c.metodo === 'Efectivo') return { ef: cobro, tj: 0, tr: 0 }; if (c.metodo === 'Tarjeta') return { ef: 0, tj: cobro + c.pt, tr: 0 }; return { ef: 0, tj: 0, tr: cobro }; };
const peMonto = () => Math.max(0, Math.round(+S.pe || 0));
const peCampos = pe => pe ? { propina_efec: pe, ...(peEnCaja() ? { propina_efec_caja: true } : {}) } : {};
const calcPago = base => { const desc = descMonto(base), neto = base - desc, prop = S.propina ? Math.round(neto * pctEfect() / 100) : 0, ptj = conTarjeta() ? Math.max(0, Math.round(+S.pt || 0)) : 0; const pcj = S.metodo === 'Efectivo' && peEnCaja() ? peMonto() : 0, mxe = S.metodo === 'Mixto' ? Math.max(0, Math.round(+S.mxe || 0)) : 0; return { desc, neto, prop, ptj, pcj, mxe, mxt: S.metodo === 'Mixto' ? neto + prop + ptj - mxe : 0, total: neto + prop + ptj + pcj }; };
const descCampos = base => { const x = descMonto(base); return x > 0 ? { descuento: x, desc_motivo: S.desc.motivo || '', desc_aut: S.desc.aut || '' } : {}; };
const resetCobro = () => { S.pe = ''; S.peDonde = null; S.pt = ''; S.mxe = ''; S.rc = ''; S.desc = null; S.aut = null; S.propPct = null; S.autForm = null; S.autPend = null; S.autErr = ''; delete S.f['aut-pin']; delete S.f['d-val']; delete S.f['d-mot']; };
const conAut = async f => { const keep = RTOK; if (S.aut && S.aut.tok) RTOK = S.aut.tok; try { return await f(); } finally { RTOK = keep; } };
const DESC_MOTIVOS = ['Cortesía de la casa', 'Cliente frecuente', 'Error o demora en el servicio', 'Reclamo del cliente', 'Cumpleaños', 'Otro'];
function autFormHTML() {
  const f = S.autForm; if (!f) return '';
  const pin = !esAdm() ? `<label class="mut">PIN de la administradora<input id="aut-pin" data-keep type="password" inputmode="numeric" autocomplete="off" placeholder="••••" value="${fv('aut-pin')}"></label>` : '';
  const cuerpo = f === 'desc' ? `<label class="mut">Tipo<select id="d-tipo" data-keep><option value="pct" ${S.f['d-tipo'] !== 'monto' && S.f['d-tipo'] !== 'cortesia' ? 'selected' : ''}>Porcentaje (%)</option><option value="monto" ${S.f['d-tipo'] === 'monto' ? 'selected' : ''}>Monto ($)</option><option value="cortesia" ${S.f['d-tipo'] === 'cortesia' ? 'selected' : ''}>Cortesía (se invita todo)</option></select></label>
      ${S.f['d-tipo'] === 'cortesia' ? '' : `<label class="mut">Valor<input id="d-val" data-keep type="number" inputmode="numeric" min="1" placeholder="${S.f['d-tipo'] === 'monto' ? '$' : '%'}" value="${fv('d-val')}"></label>`}
      <label class="mut">Motivo<select id="d-mot" data-keep>${DESC_MOTIVOS.map(m => `<option ${S.f['d-mot'] === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>`
    : `<p class="mut" style="margin:0">Quitar o cambiar la propina necesita autorización de la administradora.</p>`;
  return `<div class="card" style="margin-top:10px;background:#fbf4e4;display:grid;gap:8px"><b>${f === 'desc' ? 'Descuento o cortesía' : 'Cambiar la propina'}</b>${cuerpo}${pin}
    ${S.autErr ? `<div style="color:var(--bad);font-size:.9rem">${esc(S.autErr)}</div>` : ''}
    <div style="display:flex;gap:8px"><button class="btn" style="flex:1" data-act="autok">Autorizar</button><button class="btn-line" data-act="autno">Cancelar</button></div></div>`;
}
function camposPago(base) {
  const cp = calcPago(base), pct = pctEfect();
  const dl = S.desc ? `<div class="row"><span>Descuento ${S.desc.t === 'cortesia' ? '(cortesía)' : S.desc.t === 'pct' ? S.desc.v + '%' : ''}<div class="mut">${esc(S.desc.motivo)} · autorizó ${esc(S.desc.aut)}</div></span><span style="display:flex;gap:8px;align-items:center"><b style="color:var(--bad)">−${money(cp.desc)}</b><button class="btn-line" style="padding:4px 10px" data-act="descquitar">Quitar</button></span></div>`
    : `<div class="row"><span class="mut">¿Descuento o cortesía?</span><button class="btn-line" style="padding:6px 12px" data-act="descabrir">Aplicar descuento</button></div>`;
  const ppN = !S.mos && S.mesa != null && ppDe(S.mesa) ? `<p class="mut" style="margin:0 0 6px">💬 ${esc(duenoMesa(S.mesa) || 'El garzón')} indicó: ${esc(ppTexto(ppDe(S.mesa)))}.</p>` : '';
  return `${dl}${autFormHTML()}${ppN}
    <label class="row" style="cursor:pointer"><span>Propina sugerida ${pct}%</span><input type="checkbox" style="width:auto" data-act="propina" ${S.propina ? 'checked' : ''}></label>
    ${S.propina ? `<label class="mut" style="display:block;margin-top:4px">Porcentaje de propina<select id="proppct">${[0, 5, 10, 15, 20, 25].concat([pctProp()]).filter((v, i, a) => a.indexOf(v) === i).sort((x, y) => x - y).map(v => `<option value="${v}" ${v === pct ? 'selected' : ''}>${v}%${v === pctProp() ? ' (sugerida)' : ''}</option>`).join('')}</select></label>` : ''}
    <label class="mut" style="display:block;margin-top:8px">Forma de pago<select id="metodo"><option ${S.metodo === 'Efectivo' ? 'selected' : ''}>Efectivo</option><option ${S.metodo === 'Tarjeta' ? 'selected' : ''}>Tarjeta</option><option ${S.metodo === 'Transferencia' ? 'selected' : ''}>Transferencia</option><option value="Mixto" ${S.metodo === 'Mixto' ? 'selected' : ''}>Mixto (efectivo + tarjeta)</option></select></label>
    ${conTarjeta() ? `<label class="mut" style="display:block;margin-top:8px">Propina o recargo adicional en la tarjeta (se suma al total)<input id="ptarj" type="number" inputmode="numeric" min="0" placeholder="0" value="${esc(S.pt)}"></label>` : ''}
    <label class="mut" style="display:block;margin-top:8px">Propina en efectivo (no se suma a la cuenta)<input id="pefec" type="number" inputmode="numeric" min="0" placeholder="0" value="${esc(S.pe)}"></label>
    <label class="mut" style="display:block;margin-top:8px">¿Dónde quedó la propina en efectivo?<select id="pedonde"><option value="caja" ${peEnCaja() ? 'selected' : ''}>Quedó en la caja (del vuelto): se le paga al cerrar</option><option value="mano" ${peEnCaja() ? '' : 'selected'}>Se la dieron directo al garzón</option></select></label>
    <div class="total"><span>Total a pagar</span><span id="totpagar" data-base="${base}">${money(cp.total)}</span></div>
    ${pagoDetalleHTML(cp.total, base)}`;
}
/* Detalle del pago según la forma elegida: efectivo (con cuánto paga y vuelto), tarjeta o transferencia */
function pagoDetalleHTML(total, base) {
  if (S.metodo === 'Mixto') {
    const cp = calcPago(base), e = cp.mxe, valido = e > 0 && e < cp.neto + cp.prop, tj = cp.mxt;
    return `<div class="card" style="margin-top:10px;background:#fefce8;display:grid;gap:8px"><b>Pago mixto · efectivo + tarjeta</b>
      <label class="mut">¿Cuánto paga en efectivo?<input id="mxe" type="number" inputmode="numeric" min="1" placeholder="Parte en efectivo" value="${esc(S.mxe)}"></label>
      <div class="total" style="margin:0"><span>El resto va con tarjeta</span><span id="mxtj" style="${valido ? '' : 'color:var(--bad)'}">${valido ? money(tj) : '—'}</span></div>
      <div class="mut" id="mxmsg">${valido ? 'Cobra ' + money(tj) + ' en el terminal de tarjeta y recibe ' + money(e) + ' en efectivo.' : 'Escribe cuánto paga en efectivo: debe ser menor al total (el resto se cobra con tarjeta).'}</div>
      <label class="mut">Efectivo recibido del cliente<input id="recib" type="number" inputmode="numeric" min="0" placeholder="¿Con cuánto paga en efectivo?" value="${esc(S.rc)}"></label>
      <div class="total" style="margin:0"><span>Vuelto a entregar</span><span id="vuelto" data-total="${e}">—</span></div></div>`;
  }
  if (S.metodo === 'Efectivo') {
    const billetes = [2000, 5000, 10000, 20000].filter(b => b >= total || b === 20000);
    return `<div class="card" style="margin-top:10px;background:#f0fdf4;display:grid;gap:8px"><b>Pago en efectivo</b>
      <label class="mut">Efectivo recibido del cliente<input id="recib" type="number" inputmode="numeric" min="0" placeholder="¿Con cuánto paga?" value="${esc(S.rc)}"></label>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn-line" data-act="rec" data-v="${total}">Justo</button>${billetes.map(b => `<button class="btn-line" data-act="rec" data-v="${b}">${money(b)}</button>`).join('')}</div>
      <div class="total" style="margin:0"><span>Vuelto a entregar</span><span id="vuelto" data-total="${total}">—</span></div></div>`;
  }
  if (S.metodo === 'Tarjeta') return `<div class="card" style="margin-top:10px;background:#eff6ff"><b>Pago con tarjeta</b><div class="mut" style="margin-top:4px">Cobra <b>${money(total)}</b> en el terminal de tarjeta y confirma cuando salga aprobado.</div></div>`;
  return `<div class="card" style="margin-top:10px;background:#faf5ff"><b>Pago por transferencia</b><div class="mut" style="margin-top:4px">Confirma que la transferencia de <b>${money(total)}</b> ya llegó a la cuenta antes de cobrar.</div></div>`;
}
const totalPago = base => calcPago(base).total;
const recibidoMal = base => (S.metodo === 'Efectivo' || S.metodo === 'Mixto') && S.rc !== '' && S.rc !== undefined && Math.round(+S.rc) < (S.metodo === 'Mixto' ? calcPago(base).mxe : totalPago(base));
/* Pago mixto: al escribir, recalcula la parte con tarjeta sin redibujar */
function actualizaMixto() {
  const t = $('#totpagar'), x = $('#mxtj'); if (!t || !x || S.metodo !== 'Mixto') return;
  const cp = calcPago(+t.dataset.base), ok = cp.mxe > 0 && cp.mxe < cp.neto + cp.prop;
  x.textContent = ok ? money(cp.mxt) : '—'; x.style.color = ok ? '' : 'var(--bad)';
  const m = $('#mxmsg'); if (m) m.textContent = ok ? 'Cobra ' + money(cp.mxt) + ' en el terminal de tarjeta y recibe ' + money(cp.mxe) + ' en efectivo.' : 'Escribe cuánto paga en efectivo: debe ser menor al total (el resto se cobra con tarjeta).';
}
function actualizaVuelto() {
  const v = $('#vuelto'); if (!v) return;
  if (S.rc === '' || S.rc === undefined) { v.textContent = '—'; v.style.color = ''; return; }
  const d = Math.round(+S.rc) - (+v.dataset.total);
  v.textContent = d >= 0 ? money(d) : 'Faltan ' + money(-d); v.style.color = d >= 0 ? 'var(--ok)' : 'var(--bad)';
}
function baseCobro(a) {
  if (a === 'pagar') return totalMesa(S.mesa);
  if (a === 'mospagar') return L().menu.filter(i => S.cart[i.id]).reduce((s, i) => s + i.p * S.cart[i.id], 0);
  return abiertas(S.mesa).reduce((s, c) => s + c.items.reduce((t, i, ix) => t + Math.min(S.sel[c.id + ':' + ix] || 0, i.q - (i.pg || 0)) * i.p, 0), 0);
}
/* ---------- Anulación de productos ya enviados ----------
   El garzón solicita; la administradora aprueba (en su pantalla o con su PIN en el equipo del garzón).
   Cafetería sale directo de la mesa: se quita sin autorización, pero queda registrado. */
const ANU_MOTIVOS = ['El cliente cambió de opinión', 'Error al anotar el pedido', 'Demora en la entrega', 'Producto no disponible', 'Otro'];
const anuPend = (cid, n) => ((D && D.anulaciones) || []).find(a => a.comanda_id === cid && a.item_n === n && a.estado === 'pendiente');
const anuLibre = i => i.q - (i.pg || 0);
const anuDirecto = c => esAdm() || esCafe(c);
const ahoraIso = () => new Date().toISOString();
async function anuAplicar(a, por) {
  const cierra = async (estado, quien) => fallo(await sb.from('resto_anulaciones').update({ estado, resuelta_por: quien, resuelta_at: ahoraIso() }).eq('id', a.id));
  const c = D.comandas.find(x => x.id === a.comanda_id && !x.cerrada), it = c && c.items.find(i => i.n === a.item_n);
  const cant = it ? Math.min(a.cantidad, anuLibre(it)) : 0;
  if (!c || !it || cant <= 0) { alert('Ese producto ya no está en una mesa abierta (se cobró o ya se quitó). La solicitud se cierra.'); await cierra('rechazada', 'Sistema'); return false; }
  const items = c.items.map(i => i === it ? { ...i, q: i.q - cant } : i).filter(i => i.q > 0);
  const lista = !items.length || (items.every(i => (i.pg || 0) >= i.q) && c.estado === 'entregado');
  if (fallo(await sb.from('resto_comandas').update({ items, ...(lista ? { cerrada: true } : {}) }).eq('id', c.id))) return false;
  /* si cocina todavía no lo tocaba, el producto vuelve al stock; si ya lo preparaba, queda como pérdida */
  const perdida = c.estado !== 'pendiente' && !esCafe(c);
  if (!perdida) { const m = D.menu.find(x => x.n === a.item_n && x.s != null); if (m) await sb.rpc('resto_stock_mover', { p_menu: m.id, p_delta: cant, p_motivo: 'anulación', p_por: por, p_log: true }); }
  fallo(await sb.from('resto_anulaciones').update({ estado: 'aprobada', cantidad: cant, perdida, resuelta_por: por, resuelta_at: ahoraIso() }).eq('id', a.id));
  return true;
}
function anuItemHTML(c, i, ix) {
  const pen = anuPend(c.id, i.n);
  const pg = i.pg ? ' <small class="mut">(' + (i.pg >= i.q ? 'pagado' : i.pg + ' pagado') + ')</small>' : '';
  const mini = 'padding:2px 8px;font-size:.8rem';
  let acc = '';
  if (D.anuOk && pen) {
    acc = ` <span class="pill" style="background:#fef3c7;color:#92400e">anulación pendiente (${pen.cantidad})</span>` + (esAdm()
      ? ` <button class="btn-ok" style="${mini}" data-act="anuaprobar" data-id="${pen.id}">Aprobar</button> <button class="btn-bad" style="${mini}" data-act="anurech" data-id="${pen.id}">Rechazar</button>`
      : ` <button class="btn-line" style="${mini}" data-act="anupin" data-id="${pen.id}">Autorizar con PIN</button>`);
  } else if (D.anuOk && anuLibre(i) > 0 && !S.mos) acc = ` <button class="btn-line" style="${mini}" data-act="anuabrir" data-c="${c.id}" data-i="${ix}">${anuDirecto(c) ? 'Quitar' : 'Solicitar anulación'}</button>`;
  return `<div style="margin-top:4px">${i.q}× ${esc(i.n)}${pg}${acc}</div>`;
}
function anuFormHTML(n) {
  let h = '';
  if (S.an) {
    const f = S.an, c = abiertas(n).find(x => x.id === f.c), it = c && c.items.find(x => x.n === f.n);
    if (!c || !it) S.an = null;
    else {
      const max = anuLibre(it), directo = anuDirecto(c);
      h += `<div class="card" style="margin:8px 0;border:2px solid var(--warn);display:grid;gap:8px"><b>${directo ? 'Quitar de la cuenta' : 'Solicitar anulación de'} «${esc(it.n)}»</b>
        <label class="mut">Cantidad a anular (hay ${max})<input id="anu-q" data-keep type="number" inputmode="numeric" min="1" max="${max}" value="${S.f['anu-q'] === undefined ? 1 : fv('anu-q')}"></label>
        <label class="mut">Motivo<select id="anu-m" data-keep>${ANU_MOTIVOS.map(m => `<option ${S.f['anu-m'] === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
        <input id="anu-t" data-keep placeholder="Detalle (opcional)" value="${fv('anu-t')}">
        ${c.estado !== 'pendiente' && !esCafe(c) ? '<p class="mut" style="color:var(--bad)">Cocina ya empezó o terminó este pedido: quedará registrado como pérdida.</p>' : ''}
        ${directo ? '' : '<p class="mut">La administradora recibe la solicitud y debe aprobarla. Mientras tanto, el producto sigue en la cuenta.</p>'}
        <div style="display:flex;gap:8px"><button class="btn" data-act="anuok">${directo ? 'Quitar ahora' : 'Enviar solicitud'}</button><button class="btn-line" data-act="anucancel">Cancelar</button></div></div>`;
    }
  }
  if (S.anp) {
    const a = (D.anulaciones || []).find(x => x.id === S.anp && x.estado === 'pendiente');
    if (!a) S.anp = null;
    else h += `<div class="card" style="margin:8px 0;border:2px solid var(--warn);display:grid;gap:8px"><b>Autorizar anulación · ${a.cantidad}× ${esc(a.item_n)}</b>
      <label class="mut">PIN de la administradora<input id="anu-pin" data-keep type="password" inputmode="numeric" autocomplete="off" placeholder="••••" value="${fv('anu-pin')}"></label>
      ${S.anpE ? `<div style="color:var(--bad);font-size:.9rem">${esc(S.anpE)}</div>` : ''}
      <div style="display:flex;gap:8px"><button class="btn" data-act="anupinok">Autorizar</button><button class="btn-line" data-act="anucancel">Cancelar</button></div></div>`;
  }
  return h;
}
/* solicitudes pendientes, a la vista de la administradora en la pantalla de Mesas */
/* ---------- Avisos en el celular (push): le llegan a la administradora aunque Resto esté cerrado ---------- */
const pushSoporta = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const esIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const enPWA = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const b64u = t => { const r = atob((t + '='.repeat((4 - t.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map(c => c.charCodeAt(0))); };
async function pushSubActual() { try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch (e) { return null; } }
async function pushGuardar(sub) { const j = sub.toJSON(); return sb.from('resto_push_subs').upsert({ local_id: D.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, quien: S.quien || 'Administradora', ...(esGarzonRol() ? { rol: 'garzon' } : {}) }, { onConflict: 'endpoint' }); }
/* Estado: 'no' (apagado), 'si' (activo en este equipo), 'denegado' (bloqueado en el navegador), 'ios' (en iPhone hay que instalar la app primero), 'nosoporta' */
/* Cuando entra otra persona en el mismo celular, la suscripción pasa a su nombre (los avisos del garzón le llegan a quien está usando el equipo) */
const pushClave = () => (S.rol || '') + ':' + (S.quien || '');
async function pushEstado() {
  if (!pushSoporta()) S.pushOn = 'nosoporta';
  else if (esIOS && !enPWA()) S.pushOn = 'ios';
  else if (Notification.permission === 'denied') S.pushOn = 'denegado';
  else { const sub = await pushSubActual(); S.pushOn = sub ? 'si' : 'no'; if (sub && D && S.pushSync !== pushClave()) { S.pushSync = pushClave(); pushGuardar(sub).catch(() => { }); } }
  render();
}
async function pushActivar() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { S.pushOn = perm === 'denied' ? 'denegado' : 'no'; render(); return; }
  const r = await fetch(SB_URL + '/functions/v1/resto-push', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SB_KEY }, body: JSON.stringify({ accion: 'clave' }) });
  const j = r.ok ? await r.json() : {};
  if (!j.clave) throw new Error('El servicio de avisos todavía no está activado. Falta publicar la función resto-push en Supabase.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(j.clave) });
  const g = await pushGuardar(sub); if (g.error) throw new Error(g.error.message);
  S.pushOn = 'si'; render();
}
async function pushApagar() {
  const sub = await pushSubActual();
  if (sub) { const ep = sub.endpoint; await sub.unsubscribe().catch(() => { }); await sb.from('resto_push_subs').delete().eq('endpoint', ep); }
  S.pushOn = 'no'; render();
}
function pushCardHTML() {
  if ((!esAdm() && !esGarzonRol()) || !D) return '';
  if (S.pushOn === undefined || (S.pushOn === 'si' && S.pushSync !== pushClave())) { if (S.pushOn === undefined) S.pushOn = null; S.pushSync = pushClave() + '…'; pushEstado(); }
  const e = S.pushOn;
  if (!e || e === 'nosoporta') return '';
  const caja = t => `<div class="card" style="margin-bottom:12px">${t}</div>`;
  if (e === 'si') return `<p class="mut" style="margin:0 0 10px">🔔 Avisos activados en este equipo: te llega una notificación aunque Resto esté cerrado. <button class="btn-line" style="margin-left:6px" data-act="pushoff">Desactivar</button></p>`;
  if (e === 'ios') return caja(`<b>Avisos en el celular</b><p class="mut" style="margin:4px 0 0">Para recibir avisos en iPhone, primero instala Resto: toca <b>Compartir</b> y luego <b>Agregar a pantalla de inicio</b>. Ábrela desde ese ícono y activa los avisos aquí.</p>`);
  if (e === 'denegado') return caja(`<b>Avisos en el celular</b><p class="mut" style="margin:4px 0 0">Los avisos están bloqueados en este equipo. Actívalos en la configuración del navegador (permiso de notificaciones de este sitio) y vuelve a esta pantalla.</p>`);
  return caja(`<b>Avisos en el celular</b><p class="mut" style="margin:4px 0 8px">${esGarzonRol() ? 'Te llega una notificación aunque tengas el celular bloqueado o Resto cerrado: cuando cocina tenga listo tu pedido y cuando una de tus mesas te llame o pida la cuenta.' : 'Recibe una notificación, aunque Resto esté cerrado, cuando alguien pida anular un producto o un gasto, o se dé un descuento. Actívalo en el celular de la administradora.'}</p><button class="btn-ok" data-act="pushon">Activar avisos en este celular</button>`);
}
function anuPendientesHTML() {
  if (!esAdm() || !D.anuOk) return '';
  const p = (D.anulaciones || []).filter(a => a.estado === 'pendiente' && D.comandas.some(c => c.id === a.comanda_id && !c.cerrada));
  if (!p.length) return '';
  return `<div class="card" style="margin-bottom:12px;border:2px solid var(--bad)"><b>Solicitudes de anulación (${p.length})</b>${p.map(a => { const c = D.comandas.find(x => x.id === a.comanda_id); const ya = c && c.estado !== 'pendiente' && !esCafe(c);
    return `<div class="row"><div><b>${nm(a.mesa)}</b> · ${a.cantidad}× ${esc(a.item_n)}${a.garzon ? ' <small class="mut">' + esc(a.garzon) + '</small>' : ''}<div class="mut">${esc(a.motivo || '')}${ya ? ' · <b style="color:var(--bad)">cocina ya lo preparó: quedará como pérdida</b>' : ''}</div></div><div style="display:flex;gap:6px"><button class="btn-ok" data-act="anuaprobar" data-id="${a.id}">Aprobar</button><button class="btn-bad" data-act="anurech" data-id="${a.id}">Rechazar</button></div></div>`; }).join('')}</div>`;
}
function mesaDetalle() {
  const l = L(), n = S.mesa;
  const disp = l.menu.filter(i => i.on), cats = catsDe(disp.filter(enCat(disp)));
  const carta = cats.map(c => `<div class="cat">${esc(c)}</div>` + l.menu.filter(i => i.on && i.c === c).map(i => `
    <div class="row"><div>${esc(i.n)}<div class="mut">${money(i.p)}${i.s != null ? (i.s <= 0 ? ' · <b style="color:var(--bad)">Sin stock</b>' : ' · quedan ' + i.s) : ''}</div></div>
    <div class="q"><button data-act="dec" data-id="${i.id}">−</button><span>${S.cart[i.id] || 0}</span><button data-act="inc" data-id="${i.id}" ${i.s != null && (S.cart[i.id] || 0) >= i.s ? 'disabled style="opacity:.4"' : ''}>+</button></div></div>`).join('')).join('');
  const sel = l.menu.filter(i => S.cart[i.id]);
  const subt = sel.reduce((a, i) => a + i.p * S.cart[i.id], 0);
  const ab = abiertas(n), tot = totalMesa(n);
  const env = ab.map(c => `<div class="row" style="align-items:flex-start"><div><span class="pill">${c.estado}</span>${esCafe(c) ? ' <small class="mut">cafetería</small>' : ''}${c.garzon ? ' <small class="mut">' + esc(c.garzon) + '</small>' : ''}${c.items.map((i, ix) => anuItemHTML(c, i, ix)).join('')}</div>${c.estado === 'listo' ? `<button class="btn-ok" data-act="avanzar" data-id="${c.id}" data-to="entregado">Entregado</button>` : ''}</div>`).join('');
  const resta = ab.some(c => c.items.some(i => i.pg));
  const cierre = S.cerrando ? `<div class="card" style="margin-top:12px"><b>Cerrar cuenta · ${nm(n)}</b>
    <div class="row"><span>${resta ? 'Consumo restante' : 'Consumo'}</span><b>${money(tot)}</b></div>
    ${tot > 0 ? camposPago(tot) : '<p class="mut" style="margin:8px 0">Todo está pagado: solo falta cerrar la mesa.</p>'}
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn-ok" data-act="pagar">Confirmar pago</button><button class="btn-line" data-act="nocerrar">Volver</button></div></div>` : '';
  const selSub = ab.reduce((a, c) => a + c.items.reduce((s, i, ix) => s + (S.sel[c.id + ':' + ix] || 0) * i.p, 0), 0);
  const parcial = S.parcial ? `<div class="card" style="margin-top:12px"><b>Cobrar parte de la mesa · ${nm(n)}</b>
    <p class="mut" style="margin:6px 0">Marca lo que consumió quien se retira. Lo que pague se descuenta del total de la mesa.</p>
    ${ab.map(c => c.items.map((i, ix) => { const rem = i.q - (i.pg || 0); return rem <= 0 ? '' : `<div class="row"><div>${esc(i.n)}<div class="mut">${money(i.p)} · quedan ${rem}</div></div><div class="q"><button data-act="pdec" data-c="${c.id}" data-i="${ix}">−</button><span>${S.sel[c.id + ':' + ix] || 0}</span><button data-act="pinc" data-c="${c.id}" data-i="${ix}">+</button></div></div>`; }).join('')).join('')}
    <div class="row"><span>Consumo seleccionado</span><b>${money(selSub)}</b></div>
    ${selSub > 0 ? camposPago(selSub) : ''}
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn-ok" data-act="pagarparte" ${selSub > 0 ? '' : 'disabled'}>Confirmar pago parcial</button><button class="btn-line" data-act="noparcial">Volver</button></div></div>` : '';
  const pd = pedDe(n);
  const pinfo = pd ? `<div class="card" style="margin-bottom:12px"><b>${pd.tipo === 'delivery' ? '🛵 Delivery' : '🥡 Para llevar'}</b> · ${esc(pd.cliente || '')}${pd.telefono ? ' · ' + esc(pd.telefono) : ''}${pd.direccion ? `<div class="mut">${esc(pd.direccion)}</div>` : ''}${!ab.length ? `<button class="btn-bad" style="margin-top:8px" data-act="cancelped">Cancelar pedido</button>` : ''}</div>` : '';
  const rvm = resDe(n);
  const rinfo = rvm ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--brand)"><b>Reserva ${esc(rvm.hora)}</b> · ${esc(rvm.nombre)} · ${rvm.personas} personas${rvm.nota ? `<div class="mut">${esc(rvm.nota)}</div>` : ''}</div>` : '';
  const pedidaInfo = cuentaPedida(n) ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--brand)">🧾 <b>${soloPideCuenta() ? 'Cuenta pedida: la caja la cobrará' : 'El garzón pidió la cuenta de esta mesa'}</b></div>` : '';
  const sinCaja = !puedeCobrarMesa() ? '<p class="mut" style="margin-top:8px;color:var(--bad)">Esta cuenta se cobra en la caja.</p>' : !cajaAbierta() ? '<p class="mut" style="margin-top:8px;color:var(--bad)">La caja está cerrada. La administradora debe abrir la caja para poder cobrar.</p>' : '';
  return `<div style="display:flex;gap:10px;align-items:center;margin-bottom:12px"><button class="btn-line" data-act="volver">← Mesas</button><h2 style="margin:0">${nm(n)}</h2></div>${pinfo}${rinfo}${pedidaInfo}
  <div class="cols"><div class="card"><b>Carta</b><div class="fijo">${buscadorHTML()}${catBar(disp)}</div>${carta || '<p class="mut">La carta está vacía. Agrega platos en "Carta y mesas".</p>'}${irPedido(sel, subt)}</div>
  <div><div class="card" id="ped-nuevo"><b>Nuevo pedido</b>
    ${garzSel(n)}
    ${sel.map(i => `<div class="row"><span>${S.cart[i.id]}× ${esc(i.n)}</span><b>${money(i.p * S.cart[i.id])}</b></div>`).join('') || '<p class="mut" style="margin:8px 0">Agrega platos desde la carta.</p>'}
    <input id="nota" placeholder="Nota (sin cebolla, sin azúcar, etc.)" value="${esc(S.note)}" style="margin-top:8px">${chipsOpc(sel)}
    <div class="total"><span>Subtotal</span><span>${money(subt)}</span></div>
    <button class="btn" style="width:100%;margin-top:8px" data-act="enviar" ${sel.length && (garzonDe(n) || !l.garzones.some(x => x.on)) ? '' : 'disabled'}>${sel.length && sel.every(i => i.e === 'cafeteria') ? 'Anotar cafetería (sale directo)' : sel.some(i => i.e === 'cafeteria') ? 'Enviar a cocina y anotar cafetería' : 'Enviar a cocina'}</button>${!garzonDe(n) && l.garzones.some(x => x.on) ? '<p class="mut" style="margin-top:6px">Elige qué garzón atiende la mesa.</p>' : ''}</div>
  <div class="card" style="margin-top:12px"><b>Pedidos de la mesa</b>${anuFormHTML(n)}${env || '<p class="mut" style="margin:8px 0">Sin pedidos enviados.</p>'}
    <div class="total"><span>Cuenta</span><span>${money(tot)}</span></div>
    ${soloPideCuenta() ? '' : `<button class="btn-line" style="width:100%;margin-top:8px" data-act="parcial" ${tot > 0 && cajaAbierta() && puedeCobrarMesa() ? '' : 'disabled'}>Cobrar parte (alguien se retira)</button>`}
    ${ab.length && n < 1000 ? `<div style="margin-top:10px"><label class="mut">Dividir en partes iguales<div style="display:flex;gap:8px;align-items:center"><input id="div-n" data-keep type="number" min="2" max="30" inputmode="numeric" style="width:70px" value="${S.f['div-n'] || 2}"><b>${(+S.f['div-n'] >= 2 ? money(Math.ceil(tot / Math.min(30, +S.f['div-n']))) : money(Math.ceil(tot / 2)))} por persona</b></div></label></div>
    <div style="margin-top:10px"><label class="mut">Mover o unir con otra mesa<div style="display:flex;gap:8px"><select id="mv-mesa" data-keep><option value="">Elige mesa…</option>${mesasLista().filter(x => x !== n).map(x => `<option value="${x}" ${String(S.f['mv-mesa']) === String(x) ? 'selected' : ''}>${nm(x)}${abiertas(x).length ? ' (ocupada: se unen)' : ''}</option>`).join('')}</select><button class="btn-line" data-act="mover">Mover</button></div></label></div>` : ''}
    ${soloPideCuenta() ? propinaGarzonHTML(n, ab) + `<button class="btn-ok" style="width:100%;margin-top:8px" data-act="pedircuenta" ${ab.length && !cuentaPedida(n) ? '' : 'disabled'}>${cuentaPedida(n) ? '🧾 Cuenta pedida · la caja la cobrará' : '🧾 Pedir cuenta a la caja'}</button>${cuentaPedida(n) ? '<button class="btn-line" style="width:100%;margin-top:8px" data-act="gpsave">Actualizar la propina</button>' : ''}` : `<button class="btn-ok" style="width:100%;margin-top:8px" data-act="cerrar" ${ab.length && cajaAbierta() && puedeCobrarMesa() ? '' : 'disabled'}>Cerrar cuenta</button>`}${sinCaja}</div>${cierre}${parcial}</div></div>`;
}
/* El garzón no registra pagos: solo indica la propina de la mesa. La caja la ve al cobrar. */
function propinaGarzonHTML(n, ab) {
  if (!ab.length) return '';
  const g = gpEst(n), ops = [0, 5, 10, 15, 20, 25].concat([pctProp(), g.pct]).filter((v, i, a) => a.indexOf(v) === i).sort((x, y) => x - y);
  return `<div class="card" style="margin-top:8px;background:#fbf4e4;display:grid;gap:8px"><b>Propina de esta mesa</b>
    <label class="row" style="cursor:pointer"><span>Incluir propina sugerida</span><input type="checkbox" style="width:auto" id="gp-inc" ${g.inc ? 'checked' : ''}></label>
    ${g.inc ? `<label class="mut">Porcentaje<select id="gp-pct">${ops.map(v => `<option value="${v}" ${v === +g.pct ? 'selected' : ''}>${v}%${v === pctProp() ? ' (sugerida)' : ''}</option>`).join('')}</select></label>` : ''}
    <label class="mut">Propina extra con tarjeta (se suma a la cuenta)<input id="gp-tj" type="number" inputmode="numeric" min="0" placeholder="0" value="${g.tj || ''}"></label>
    <label class="mut">Propina en efectivo<input id="gp-efe" type="number" inputmode="numeric" min="0" placeholder="0" value="${g.efe || ''}"></label>
    <label class="mut">¿Dónde quedó la propina en efectivo?<select id="gp-donde"><option value="caja" ${g.donde === 'caja' ? 'selected' : ''}>Quedó en la caja (del vuelto)</option><option value="mano" ${g.donde === 'mano' ? 'selected' : ''}>Me la dieron directo a mí</option></select></label>
    <p class="mut" style="margin:0">Tú no registras el pago: la caja lo cobra y ve esta propina junto con tu nombre y la mesa.</p></div>`;
}
function estacionHTML(esta) {
  const delEsta = (c) => (c.items || []).filter(i => (i.e === 'cafeteria' ? 'cafeteria' : 'cocina') === esta);
  const cs = L().comandas.filter(c => !c.cerrada && c.estado !== 'entregado' && delEsta(c).length).map(c => ({ ...c, items: delEsta(c) })).sort((a, b) => a.t - b.t);
  const col = (est, titulo, cls, btn, next) => `<div class="col"><h3>${titulo} (${cs.filter(c => c.estado === est).length})</h3>` +
    (cs.filter(c => c.estado === est).map(c => `<div class="tk ${cls}"><h4><span>${nm(c.mesa)}${c.garzon ? ' · ' + esc(c.garzon) : ''}</span><span class="pill" ${mins(c.t) >= 20 ? 'style="background:var(--bad);color:#fff"' : mins(c.t) >= 10 ? 'style="background:var(--warn);color:#000"' : ''}>${mins(c.t)} min${mins(c.t) >= 20 ? ' · ATRASADA' : ''}</span></h4>
      <ul>${c.items.map(i => `<li>${i.q}× ${esc(i.n)}</li>`).join('')}</ul>${c.note ? `<em>Nota: ${esc(c.note)}</em>` : ''}
      <button class="btn" style="width:100%" data-act="avanzar" data-id="${c.id}" data-to="${next}">${btn}</button></div>`).join('') || '<p class="mut">Sin comandas</p>') + '</div>';
  if (esta === 'cafeteria') {
    /* registro de lo que salió directo de la cafetería en las mesas abiertas: no hay nada que marcar */
    const todos = L().comandas.filter(c => !c.cerrada && esCafe(c)).sort((a, b) => b.t - a.t);
    return `<h2>Cafetería</h2><div class="card"><p class="mut" style="margin-bottom:8px">Lo de cafetería sale directo de la mesa: queda anotado y no hay que marcar nada. Aquí ves lo servido en las mesas abiertas.</p>` +
      (todos.map(c => `<div class="row"><div><b>${nm(c.mesa)}</b>${c.garzon ? ' <small class="mut">' + esc(c.garzon) + '</small>' : ''} · ${c.items.map(i => i.q + '× ' + esc(i.n)).join(', ')}${c.note ? ` <em class="mut">(${esc(c.note)})</em>` : ''}</div><span class="pill">${mins(c.t)} min</span></div>`).join('') || '<p class="mut">Sin cafés en mesas abiertas.</p>') + '</div>';
  }
  return `<h2>Cocina</h2><div class="kan">${col('pendiente', 'Pendientes', '', 'Empezar a preparar', 'preparando')}${col('preparando', 'Preparando', 'p2', 'Marcar listo', 'listo')}${col('listo', 'Listos para servir', 'p3', 'Entregado en mesa', 'entregado')}</div>`;
}
const cocinaHTML = () => estacionHTML('cocina');
const cafeHTML = () => estacionHTML('cafeteria');
function garzonDe(n) { const a = abiertas(n).find(c => c.garzon); return a ? a.garzon : (S.garzon || ''); }
function garzSel(n) {
  const g = L().garzones.filter(x => x.on); const cur = garzonDe(n);
  if (!g.length) return '<p class="mut" style="margin:6px 0">Sin garzones: agrégalos en "Carta y mesas".</p>';
  const fijo = abiertas(n).some(c => c.garzon) || esGarzonRol();
  return `<label class="mut">Atiende<select id="garz" ${fijo ? 'disabled' : ''}><option value="">— elegir garzón —</option>${g.map(x => `<option ${x.n === cur ? 'selected' : ''}>${esc(x.n)}</option>`).join('')}</select></label>`;
}
function fechaIso(d) { const z = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); }
/* Propinas por garzón, separadas según dónde está el dinero:
   · tarjeta: la propina de cuentas pagadas con tarjeta o transferencia y el recargo extra con tarjeta (el dinero entró por el terminal o el banco; se le paga en efectivo desde la caja)
   · caja: la propina de cuentas pagadas en efectivo y la propina en efectivo que quedó en la caja del vuelto (ya está en la caja; se le paga al cerrar)
   · mano: la propina en efectivo que el cliente le dio directo al garzón (ya la recibió) */
function resumenGarz(rows) {
  const m = {}; rows.forEach(c => { const k = c.garzon || '(sin garzón)'; const o = m[k] || (m[k] = { n: k, cuentas: 0, venta: 0, tarj: 0, caja: 0, mano: 0 }); o.cuentas++; o.venta += c.total;
    if (c.metodo === 'Efectivo') o.caja += c.propina || 0; else if (c.metodo === 'Mixto') { const f = Math.round((c.propina || 0) * Math.min(1, (c.pef || 0) / Math.max(1, c.total + c.propina))); o.caja += f; o.tarj += (c.propina || 0) - f; } else o.tarj += c.propina || 0;
    o.tarj += c.pt || 0;
    if (c.pq) o.caja += c.pe || 0; else o.mano += c.pe || 0; });
  Object.values(m).forEach(o => { o.pagar = o.tarj + o.caja; o.prop = o.pagar + o.mano; });
  return Object.values(m).sort((a, b) => b.prop - a.prop);
}
async function garzCargar() {
  if (!S.rpd) S.rpd = fechaIso(new Date()); if (!S.rph) S.rph = S.rpd;
  const d = new Date(S.rpd + 'T00:00:00'), h = new Date(S.rph + 'T00:00:00'); h.setDate(h.getDate() + 1);
  const { data, error } = await sb.from('resto_cuentas').select('*').eq('local_id', D.id).gte('created_at', d.toISOString()).lt('created_at', h.toISOString()).order('created_at');
  S.rp = error ? [] : data.map(r => ({ mesa: r.mesa, total: r.total, propina: r.propina, pe: r.propina_efec || 0, pq: !!r.propina_efec_caja, pt: r.propina_tarj || 0, pef: r.pago_efec || 0, metodo: r.metodo, garzon: r.garzon || '', t: +new Date(r.created_at) }));
}
/* Acceso al RRHH (fichas, asistencia GPS y propinas por trabajador): solo administración de locales con RRHH */
const RRHH_URL = 'https://superpastel-rrhh.netlify.app/';
const RRHH_LOCALES = ['acc13591-e235-400d-8f1b-3b5f4eea9944'];
function rrhhCard() {
  if (!esAdm() || !(RRHH_LOCALES.includes(D.id) || esIng())) return '';
  if (S.rrhhP === undefined) { S.rrhhP = null; sb.rpc('rrhh_panel_resto').then(r => { S.rrhhP = r && !r.error && r.data && r.data.ok ? r.data : false; if (S.view === 'garz') render(); }).catch(() => { S.rrhhP = false; }); }
  const p = S.rrhhP, lnk = (h, t) => `<a class="btn-line" style="text-decoration:none;font-size:.8rem;padding:4px 10px" href="${RRHH_URL}#${h}" target="_blank" rel="noopener">${t} ↗</a>`;
  let hoy = '', falta = '';
  if (p && !p.sin_rrhh) {
    const tol = (p.hoy[0] || {}).tolerancia || 5;
    hoy = `<div style="margin-top:10px"><b>Hoy en el local</b>${p.hoy.length ? p.hoy.map(x => {
      const est = x.entrada ? (x.atraso > tol ? `<span style="color:var(--bad)">entró ${x.entrada} · ${x.atraso} min tarde</span>` : `<span style="color:var(--ok,#15803d)">entró ${x.entrada}</span>`) : x.inicio ? '<span class="mut">sin marcar entrada</span>' : '';
      return `<div class="row"><div>${esc(x.nombre)}<div class="mut">${x.turno ? esc(x.turno) + ' ' + esc(x.inicio || '') + '–' + esc(x.fin || '') : 'Sin turno asignado'}</div></div><div style="text-align:right">${est}${x.salida ? `<div class="mut">salió ${x.salida}</div>` : ''}</div></div>`; }).join('')
      : '<p class="mut" style="margin:4px 0">Nadie tiene turno asignado hoy ni ha marcado.</p>'}</div>`;
    const f = p.falta, it = [];
    if (f.ubicacion) it.push(`📍 Falta guardar la <b>ubicación del local</b>: sin ella nadie puede marcar. Hazlo estando en el local. ${lnk('ajustes', 'Configurar')}`);
    if (f.sin_turno_semana.length) it.push(`🗓 ${f.sin_turno_semana.length} sin turnos esta semana (${esc(f.sin_turno_semana.slice(0, 4).join(', '))}${f.sin_turno_semana.length > 4 ? '…' : ''}). ${lnk('turnos', 'Asignar turnos')}`);
    if (f.sin_sueldo.length) it.push(`💵 ${f.sin_sueldo.length} sin sueldo en su ficha: no se pueden calcular las liquidaciones. ${lnk('personal', 'Completar fichas')}`);
    if (f.sin_rut.length) it.push(`🪪 ${f.sin_rut.length} sin RUT en su ficha (lo piden el contrato y la liquidación). ${lnk('personal', 'Completar fichas')}`);
    falta = it.length ? `<div style="margin-top:10px;padding:10px;border-radius:10px;background:#fff8e6;border:1px solid #f3d27a"><b>Para que RRHH funcione falta:</b>${it.map(x => `<div style="margin-top:6px">${x}</div>`).join('')}</div>` : '<div class="mut" style="margin-top:8px">✅ RRHH completo: ubicación, turnos y fichas al día.</div>';
  }
  return `<div class="card" style="margin-bottom:12px"><div style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap"><div><b>👥 RRHH: asistencia, turnos, fichas y pagos</b><div class="mut">Los garzones marcan entrada y salida desde su celular en Resto (pestaña "Mi asistencia", con su mismo PIN y GPS).</div></div><a class="btn" style="text-decoration:none" href="${RRHH_URL}" target="_blank" rel="noopener">Abrir RRHH ↗</a></div>
    ${p === null ? '<p class="mut">Cargando asistencia…</p>' : ''}${hoy}${falta}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${lnk('turnos', 'Turnos')}${lnk('asistencia', 'Asistencia del mes')}${lnk('remuneraciones', 'Liquidaciones')}${lnk('propinas', 'Propinas')}${lnk('vacaciones', 'Vacaciones y permisos')}</div></div>`;
}
/* ---------- Mi asistencia (garzón): marca con GPS desde su sesión de Resto, ve su turno y su semana ---------- */
const DIAS_C = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
function asisHTML() {
  if (S.asis === undefined) { S.asis = null; sb.rpc('rrhh_mi_asistencia').then(r => { S.asis = r && !r.error ? r.data : { ok: false, error: 'No se pudo cargar. Revisa tu conexión.' }; if (S.view === 'asis') render(); }).catch(() => { S.asis = { ok: false, error: 'No se pudo cargar. Revisa tu conexión.' }; render(); }); }
  const x = S.asis;
  if (!x) return '<h2>Mi asistencia</h2><p class="mut">Cargando…</p>';
  if (!x.ok) return `<h2>Mi asistencia</h2><div class="card"><p>${esc(x.error || 'Este local aún no usa asistencia.')}</p><button class="btn-line" data-act="asis-recargar">Reintentar</button></div>`;
  const ult = x.marcas[x.marcas.length - 1], dentro = ult && ult.tipo === 'entrada';
  const hm = t => new Date(t).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  const tTxt = t => t ? `${esc(t.n)}${t.i ? ' · ' + esc(t.i) + '–' + esc(t.f) : ''}` : 'Libre';
  const msg = S.asisMsg ? `<div class="card" style="margin-top:10px;border:2px solid ${S.asisMsg.ok ? '#16a34a' : 'var(--bad)'}">${esc(S.asisMsg.txt)}</div>` : '';
  return `<h2>Mi asistencia</h2>
  <div class="card"><div class="mut">Hola, ${esc(x.nombre)}</div>
    <div style="font-size:1.15rem;margin:6px 0"><b>Hoy:</b> ${x.ausencia ? esc(x.ausencia) : tTxt(x.hoy)}</div>
    ${x.marcas.length ? `<div class="mut">${x.marcas.map(m => (m.tipo === 'entrada' ? 'Entrada ' : 'Salida ') + hm(m.ts)).join(' · ')}</div>` : '<div class="mut">Aún no marcas hoy.</div>'}
    ${x.geo ? `<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;margin-top:12px">
      <button class="btn" style="padding:16px;font-size:1.05rem${dentro ? ';opacity:.55' : ''}" data-act="asis-marcar" data-t="entrada" ${S.asisBusy ? 'disabled' : ''}>🟢 Marcar entrada</button>
      <button class="btn" style="padding:16px;font-size:1.05rem${!dentro ? ';opacity:.55' : ''}" data-act="asis-marcar" data-t="salida" ${S.asisBusy ? 'disabled' : ''}>🔴 Marcar salida</button></div>
      <p class="mut" style="margin:8px 0 0">${S.asisBusy ? '📍 Buscando tu ubicación…' : `Debes estar en el local (radio ${x.radio || 100} m) y con la ubicación del celular activada.`}</p>`
      : '<p style="margin-top:10px">📍 El local aún no configuró su ubicación, así que todavía no se puede marcar. Avisa a la administradora.</p>'}
  </div>${msg}
  <div class="card" style="margin-top:12px"><b>Mis turnos de la semana</b>${(x.semana || []).map((d, i) => { const f = new Date(d.dia + 'T12:00:00'); return `<div class="row"><div>${i === 0 ? '<b>Hoy</b>' : DIAS_C[f.getDay()] + ' ' + f.getDate()}</div><div>${tTxt(d.turno)}</div></div>`; }).join('')}</div>`;
}
async function asisMarcar(tipo) {
  if (S.asisBusy) return;
  if (!navigator.geolocation) { S.asisMsg = { ok: false, txt: 'Este celular no permite obtener la ubicación.' }; render(); return; }
  S.asisBusy = true; S.asisMsg = null; render();
  const pos = await new Promise(res => {
    let mejor = null; const fin = () => { navigator.geolocation.clearWatch(w); res(mejor); };
    const w = navigator.geolocation.watchPosition(p => { if (!mejor || p.coords.accuracy < mejor.coords.accuracy) mejor = p; if (p.coords.accuracy <= 25) fin(); },
      er => { S.asisMsg = { ok: false, txt: er.code === 1 ? 'Debes permitir la ubicación para marcar. Actívala en el navegador y vuelve a intentar.' : 'No se pudo obtener tu ubicación.' }; fin(); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    setTimeout(fin, 12000);
  });
  if (pos) {
    const r = await sb.rpc('rrhh_marcar_sesion', { p_tipo: tipo, p_lat: pos.coords.latitude, p_lng: pos.coords.longitude, p_acc: pos.coords.accuracy, p_disp: navigator.userAgent.slice(0, 180) });
    const j = r && !r.error ? r.data : { ok: false, error: 'No se pudo marcar: ' + ((r && r.error && r.error.message) || 'sin conexión') };
    S.asisMsg = j.ok ? { ok: true, txt: (tipo === 'entrada' ? '✅ Entrada' : '✅ Salida') + ' marcada a las ' + new Date(j.ts).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) + ' (a ' + j.distancia + ' m del local).' } : { ok: false, txt: j.error };
    if (j.ok) { S.asis = undefined; toast(S.asisMsg.txt, 'tk-l'); }
  } else if (!S.asisMsg) S.asisMsg = { ok: false, txt: 'No se pudo obtener tu ubicación. Activa el GPS e inténtalo de nuevo.' };
  S.asisBusy = false; render();
}
function garzHTML() {
  if (!S.rpd) S.rpd = fechaIso(new Date()); if (!S.rph) S.rph = S.rpd;
  if (S.rp === null) { garzCargar().then(render); return '<h2>Garzones</h2><p class="mut">Cargando…</p>'; }
  const r = resumenGarz(S.rp), tp = r.reduce((a, x) => a + x.prop, 0), tv = r.reduce((a, x) => a + x.venta, 0), tm = r.reduce((a, x) => a + x.mano, 0), tpg = r.reduce((a, x) => a + x.pagar, 0), tt = r.reduce((a, x) => a + x.tarj, 0), tc = r.reduce((a, x) => a + x.caja, 0);
  return `<h2>Garzones · ventas y propinas</h2>${vozPedCard()}
  ${rrhhCard()}
  <div class="card" style="display:grid;gap:8px"><div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px">
    <label class="mut">Desde<input id="rpd" type="date" value="${S.rpd}"></label><label class="mut">Hasta<input id="rph" type="date" value="${S.rph}"></label></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="rpver">Ver</button><button class="btn-line" data-act="rphoy">Hoy</button><button class="btn-line" data-act="rpsem">Últimos 7 días</button><button class="btn-line" data-act="rpmes">Este mes</button><button class="btn-ok" data-act="rpcsv">Descargar Excel (CSV)</button></div></div>
  ${L().adminPin ? `<div class="card" style="margin-top:12px"><b>PIN de los garzones</b><p class="mut">PIN de cada garzón (vacío = entra sin PIN). Todos los garzones cobran sus mesas. "Cobra mostrador" además le permite vender por mostrador y usar la pestaña Caja; para autorizarlo necesita PIN.</p>${L().garzones.map(g => `<div class="row"><div>${esc(g.n)}<div class="mut">${g.pin ? 'con PIN' : 'sin PIN'} · ${g.pin && g.cj ? '<b style="color:var(--ok)">cobra mostrador</b>' : 'solo mesas'}</div></div><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><input id="gp-${g.id}" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN" style="width:90px"><button class="btn-line" data-act="setgpin" data-id="${g.id}">Guardar PIN</button><button class="${g.pin && g.cj ? 'btn-bad' : 'btn-ok'}" data-act="gcaja" data-id="${g.id}">${g.pin && g.cj ? 'Quitar mostrador' : 'Autorizar mostrador'}</button></div></div>`).join('') || ''}</div>` : '<div class="card" style="margin-top:12px"><b>PIN de los garzones</b><p class="mut">Primero crea el PIN de la administradora en "Carta y mesas" para poder asignar PIN a los garzones.</p></div>'}
  <div class="card" style="margin-top:12px"><b>Propinas por garzón</b><p class="mut" style="margin:4px 0 8px">Cada propina se muestra según dónde está el dinero, para que la caja cuadre: <b>tarjeta o transferencia</b> (entró por el terminal o el banco y se le paga en efectivo desde la caja), <b>efectivo en caja</b> (quedó en la caja, por ejemplo del vuelto, y se le paga al cerrar) y <b>directo en mano</b> (el cliente se la dio al garzón: ya la recibió).</p>
    ${r.map(x => `<div class="row" style="align-items:flex-start"><div>${esc(x.n)}<div class="mut">${x.cuentas} cuenta${x.cuentas === 1 ? '' : 's'} · ventas ${money(x.venta)}</div>
      <div class="mut" style="margin-top:4px">💳 Tarjeta o transferencia <b>${money(x.tarj)}</b> · 💵 Efectivo en caja <b>${money(x.caja)}</b> · 🤝 Directo en mano <b>${money(x.mano)}</b></div></div>
      <div style="text-align:right"><b>${money(x.prop)}</b><div class="mut">Se le paga de la caja</div><b style="color:var(--ok)">${money(x.pagar)}</b></div></div>`).join('') || '<p class="mut" style="margin-top:8px">Sin cuentas cerradas en ese período.</p>'}
    <div class="total"><span>Total propinas</span><span>${money(tp)}</span></div>
    <div class="row"><span class="mut">💳 Tarjeta o transferencia</span><span class="mut">${money(tt)}</span></div>
    <div class="row"><span class="mut">💵 Efectivo en caja</span><span class="mut">${money(tc)}</span></div>
    <div class="row"><span class="mut">🤝 Directo en mano (ya recibido)</span><span class="mut">${money(tm)}</span></div>
    <div class="row"><b>Total a pagar desde la caja</b><b>${money(tpg)}</b></div>
    <div class="row"><span class="mut">Total ventas</span><span class="mut">${money(tv)}</span></div></div>
  <p class="mut" style="margin-top:12px">"Se le paga de la caja" es lo que cada garzón debe retirar de la caja: tarjeta o transferencia más efectivo en caja. Lo que recibió directo en mano no se paga de nuevo. Las cuentas sin garzón elegido aparecen como "(sin garzón)".</p>`;
}
function garzCSV() {
  const q = v => '"' + String(v).replace(/"/g, '""') + '"';
  let t = '﻿Garzón;Cuentas;Ventas;Propina tarjeta o transferencia;Propina efectivo en caja;Propina directa en mano;Total propinas;A pagar desde la caja\n' + resumenGarz(S.rp).map(x => [q(x.n), x.cuentas, x.venta, x.tarj, x.caja, x.mano, x.prop, x.pagar].join(';')).join('\n');
  t += '\n\nFecha;Mesa;Garzón;Consumo;Propina 10%;Propina extra tarjeta;Propina efectivo en caja;Propina efectivo directa;Forma de pago\n' + S.rp.map(c => [new Date(c.t).toLocaleString('es-CL'), c.mesa === 0 ? 'Mostrador' : c.mesa >= 1000 ? 'Pedido ' + (c.mesa - 1000) : c.mesa > 100 ? 'Piso 2 - ' + (c.mesa - 100) : c.mesa, q(c.garzon), c.total, c.propina, c.pt || 0, c.pq ? c.pe || 0 : 0, c.pq ? 0 : c.pe || 0, c.metodo].join(';')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv;charset=utf-8' }));
  a.download = 'propinas_' + S.rpd + '_a_' + S.rph + '.csv'; document.body.appendChild(a); a.click(); a.remove();
}
/* ---------- Comandas por garzón (solo administradora): revisar lo que se envió para detectar errores de venta ---------- */
async function cmPagina(tabla, d, h) {
  let rows = [], err = false;
  for (let p = 0; p < 10; p++) {
    const r = await sb.from(tabla).select('*').eq('local_id', D.id).gte('created_at', d.toISOString()).lt('created_at', h.toISOString()).order('created_at', { ascending: false }).range(p * 1000, p * 1000 + 999);
    if (r.error) { err = true; break; }
    rows = rows.concat(r.data || []); if ((r.data || []).length < 1000) break;
  }
  return { rows, err };
}
async function cmCargar() {
  if (!S.cmd) S.cmd = fechaIso(new Date()); if (!S.cmh) S.cmh = S.cmd;
  const d = new Date(S.cmd + 'T00:00:00'), h = new Date(S.cmh + 'T00:00:00'); h.setDate(h.getDate() + 1);
  const [a, b, an] = await Promise.all([cmPagina('resto_comandas', d, h), cmPagina('resto_cuentas', d, h), cmPagina('resto_anulaciones', d, h)]);
  S.cm = {
    err: a.err || b.err,
    rows: a.rows.map(r => ({ id: r.id, mesa: r.mesa, items: r.items || [], nota: r.nota || '', garzon: r.garzon || '(sin garzón)', estado: r.estado, cerrada: !!r.cerrada, est: (r.items && r.items[0] && r.items[0].e === 'cafeteria') ? 'cafeteria' : 'cocina', t: +new Date(r.created_at) })),
    cuentas: b.rows.map(r => ({ mesa: r.mesa, total: r.total, garzon: r.garzon || '(sin garzón)' })),
    anu: an.err ? [] : an.rows.map(r => ({ t: +new Date(r.created_at), mesa: r.mesa, garzon: r.garzon || '(sin garzón)', n: r.item_n, q: r.cantidad, p: r.precio, motivo: r.motivo || '', estado: r.estado, por: r.resuelta_por || '', pedida: r.pedida_por || '', perdida: !!r.perdida }))
  };
}
const cmValor = c => c.items.reduce((s, i) => s + i.q * i.p, 0);
const cmPend = c => c.cerrada ? 0 : c.items.reduce((s, i) => s + (i.q - (i.pg || 0)) * i.p, 0);
const cmMesaTxt = m => m === 0 ? 'Mostrador' : m >= 1000 ? 'Pedido ' + (m - 1000) : m > 100 ? 'Piso 2 · Mesa ' + (m - 100) : 'Mesa ' + m;
function cmFiltradas() { const g = S.f.cmg || ''; return S.cm.rows.filter(c => !g || c.garzon === g); }
const cmAnu = () => (S.cm.anu || []).filter(x => !(S.f.cmg || '') || x.garzon === S.f.cmg);
function anuListaHTML() {
  const l = cmAnu(); if (!l.length) return '';
  const col = { aprobada: 'var(--ok)', rechazada: 'var(--bad)', pendiente: '#92400e' };
  return `<div class="card" style="margin-top:12px"><b>Anulaciones de productos (${l.length})</b><p class="mut" style="margin:4px 0">Productos que se quitaron de la cuenta después de enviarlos, con el motivo y quién lo autorizó.</p>${l.map(x => `<div class="row" style="align-items:flex-start"><div><b>${esc(cmMesaTxt(x.mesa))}</b> · ${hora(x.t)} · ${esc(x.garzon)}<div>${x.q}× ${esc(x.n)} <span class="mut">${money(x.p)}</span></div><div class="mut">${esc(x.motivo)}${x.por ? ' · autorizó ' + esc(x.por) : ''}${x.perdida ? ' · <b style="color:var(--bad)">pérdida (ya preparado)</b>' : ''}</div></div><b style="color:${col[x.estado] || 'inherit'}">${esc(x.estado)}</b></div>`).join('')}</div>`;
}
function comsHTML() {
  if (!S.cmd) S.cmd = fechaIso(new Date()); if (!S.cmh) S.cmh = S.cmd;
  if (S.cm === null || S.cm === undefined) { cmCargar().then(render); return '<h2>Comandas</h2><p class="mut">Cargando…</p>'; }
  const garz = [...new Set(S.cm.rows.map(c => c.garzon))].sort();
  const por = {};
  S.cm.rows.forEach(c => { const o = por[c.garzon] || (por[c.garzon] = { n: c.garzon, cant: 0, env: 0, pend: 0, cob: 0 }); o.cant++; if (c.mesa !== 0) { o.env += cmValor(c); o.pend += cmPend(c); } });
  S.cm.cuentas.filter(c => c.mesa !== 0).forEach(c => { const o = por[c.garzon] || (por[c.garzon] = { n: c.garzon, cant: 0, env: 0, pend: 0, cob: 0 }); o.cob += c.total; });
  const res = Object.values(por).sort((a, b) => b.env - a.env);
  const fil = cmFiltradas(), sel = S.f.cmg || '';
  const estPill = c => `<span class="pill">${c.est === 'cafeteria' ? 'Cafetería' : 'Cocina'}</span> <span class="pill">${esc(c.estado || '')}</span>${c.cerrada ? ' <span class="pill" style="background:#dcfce7;color:var(--ok)">cobrada</span>' : ''}`;
  return `<h2>Comandas enviadas por garzón</h2>
  <div class="card" style="display:grid;gap:8px"><div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px">
    <label class="mut">Desde<input id="cmd" type="date" value="${S.cmd}"></label><label class="mut">Hasta<input id="cmh" type="date" value="${S.cmh}"></label></div>
    <label class="mut">Garzón<select id="cmg" data-keep><option value="">Todos</option>${garz.map(g => `<option ${g === sel ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="cmver">Ver</button><button class="btn-line" data-act="cmhoy">Hoy</button><button class="btn-line" data-act="cmsem">Últimos 7 días</button><button class="btn-line" data-act="cmmes">Este mes</button><button class="btn-ok" data-act="cmcsv">Descargar Excel (CSV)</button></div></div>
  ${S.cm.err ? '<div class="card" style="margin-top:12px;color:var(--bad)">No se pudieron cargar todos los datos. Intenta de nuevo con "Ver".</div>' : ''}
  <div class="card" style="margin-top:12px"><b>Resumen por garzón</b>${res.map(x => { const dif = x.env - x.pend - x.cob; return `<div class="row"><div>${esc(x.n)}<div class="mut">${x.cant} comanda${x.cant === 1 ? '' : 's'} · enviado ${money(x.env)} · cobrado ${money(x.cob)}${x.pend ? ' · mesas abiertas ' + money(x.pend) : ''}</div></div><b style="color:${dif === 0 ? 'var(--ok)' : 'var(--bad)'}">${dif === 0 ? 'Cuadra' : (dif > 0 ? 'Falta cobrar ' : 'Cobró de más ') + money(Math.abs(dif))}</b></div>`; }).join('') || '<p class="mut" style="margin-top:8px">Sin comandas en ese período.</p>'}
    <p class="mut" style="margin-top:8px">"Cuadra" significa que lo enviado coincide con lo cobrado más lo que sigue en mesas abiertas. Si no cuadra, revisa las comandas de ese garzón abajo (ítems anotados de más o de menos, descuentos, cobros distintos). Las comandas del mostrador llegan a cocina ya pagadas, por eso no entran en esta comparación.</p></div>
  <div class="card" style="margin-top:12px"><b>Detalle de comandas${sel ? ' · ' + esc(sel) : ''} (${fil.length})</b>${fil.map(c => `<div class="row" style="align-items:flex-start"><div><b>${esc(cmMesaTxt(c.mesa))}</b> · ${hora(c.t)} · ${esc(c.garzon)}<div style="margin:4px 0">${estPill(c)}</div>${c.items.map(i => `<div>${i.q}× ${esc(i.n)} <span class="mut">${money(i.p)}</span></div>`).join('')}${c.nota ? `<div class="mut">Nota: ${esc(c.nota)}</div>` : ''}</div><b>${money(cmValor(c))}</b></div>`).join('') || '<p class="mut" style="margin-top:8px">Sin comandas para mostrar.</p>'}</div>${anuListaHTML()}`;
}
function cmCSV() {
  const q = v => '"' + String(v).replace(/"/g, '""') + '"';
  const t = '﻿Fecha;Mesa;Garzón;Estación;Estado;Cobrada;Detalle;Nota;Valor\n' + cmFiltradas().map(c => [new Date(c.t).toLocaleString('es-CL'), q(cmMesaTxt(c.mesa)), q(c.garzon), c.est === 'cafeteria' ? 'Cafetería' : 'Cocina', c.estado || '', c.cerrada ? 'Sí' : 'No', q(c.items.map(i => i.q + 'x ' + i.n + ' (' + i.p + ')').join(', ')), q(c.nota), cmValor(c)].join(';')).join('\n') + (cmAnu().length ? '\n\nAnulaciones\nFecha;Mesa;Garzón;Producto;Cantidad;Precio;Motivo;Estado;Autorizó;Pérdida\n' + cmAnu().map(x => [new Date(x.t).toLocaleString('es-CL'), q(cmMesaTxt(x.mesa)), q(x.garzon), q(x.n), x.q, x.p, q(x.motivo), x.estado, q(x.por), x.perdida ? 'Sí' : 'No'].join(';')).join('\n') : '');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv;charset=utf-8' }));
  a.download = 'comandas_' + S.cmd + '_a_' + S.cmh + '.csv'; document.body.appendChild(a); a.click(); a.remove();
}
async function turnoCargar() {
  const { data } = await sb.from('resto_turnos').select('*').eq('local_id', D.id).not('cerrado_at', 'is', null).order('abierto_at', { ascending: false }).limit(15);
  S.th = data || [];
}
/* Fecha de corte del cierre: la administradora puede cerrar el turno solo hasta el final de un día pasado (ej. cerrar ayer cuando hoy ya hay ventas).
   Lo posterior al corte pasa al turno nuevo. Devuelve el corte en milisegundos o null si se cierra todo el turno. */
function corteDe(t) {
  const v = +(S.f['c-corte'] || 0);
  return t && v > +new Date(t.abierto_at) && v <= Date.now() ? v : null;
}
function cortesPosibles(t) {
  const out = [], a = new Date(t.abierto_at); let d = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 1, 0, 0, 0, 0);
  while (+d > +a && +d <= Date.now() && out.length < 31) { out.push(+d); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0); }
  return out;
}
const diaCorte = ms => { const d = new Date(ms - 1); return d.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' }); };
const enCorte = (t, ms, hasta) => !hasta || ms <= hasta;
/* Propina pagada a un garzón durante el turno (antes del cierre). Se guarda en resto_gastos con este tipo y el nombre del garzón en "proveedor".
   No es un gasto ni un retiro: solo adelanta el pago de la propina que igual se descuenta del efectivo esperado, y baja lo que falta pagar al cerrar. */
const PTIPO = 'Propina pagada';
function turnoRes(t) {
  const hasta = corteDe(t), cu = D.cuentas.filter(c => c.t >= +new Date(t.abierto_at) && enCorte(t, c.t, hasta)); let ef = 0, tj = 0, tr = 0, pr = 0, vt = 0;
  cu.forEach(c => { vt += c.total; const pp0 = partesPago(c); ef += pp0.ef; tj += pp0.tj; tr += pp0.tr; if (c.pq) ef += c.pe; pr += c.propina + c.pe + c.pt; });
  /* Abonos de tortas recibidos durante el turno: entran a la caja según cómo se pagaron (el saldo se cobra al retirar como una venta normal) */
  let abT = 0; (D.abonosT || []).filter(a => !a.anul && a.t >= +new Date(t.abierto_at) && enCorte(t, a.t, hasta)).forEach(a => { const q = partesAb(a); abT += a.m; vt += a.m; ef += q.ef; tj += q.tj; tr += q.tr; });
  const gsT = (D.gastos || []).filter(g => g.turno_id === t.id && !g.anul && enCorte(t, g.t, hasta)), gs = gsT.filter(g => g.tipo !== 'Retiro' && g.tipo !== PTIPO), rts = gsT.filter(g => g.tipo === 'Retiro'), adv = gsT.filter(g => g.tipo === PTIPO), gt = gs.reduce((a, g) => a + g.m, 0), rt = rts.reduce((a, g) => a + g.m, 0);
  /* Propinas por garzón del turno. Se pagan en efectivo desde la caja: la propina de las cuentas (10%) y la propina extra con tarjeta.
     La propina en efectivo que quedó en la caja (del vuelto) también se le paga al cerrar; la que le dieron directo en la mano (pe) ya la recibió: solo se muestra. Cada turno nuevo parte en cero. */
  const pg = {}; cu.forEach(c => { const n = c.garzon || ''; const o = pg[n] || (pg[n] = { n, c: 0, pc: 0, pt: 0, pe: 0, pq: 0, m: 0, ad: 0 }); o.c++; o.pc += c.propina; o.pt += c.pt; if (c.pq) o.pq += c.pe; else o.pe += c.pe; o.m += c.propina + c.pt + (c.pq ? c.pe : 0); });
  /* Pagos adelantados: se descuentan de lo que falta pagar al cerrar. Si a alguien se le pagó más de lo que acumuló, ese exceso también salió de la caja y se descuenta del efectivo esperado. */
  adv.forEach(g => { const n = g.prov || ''; const o = pg[n] || (pg[n] = { n, c: 0, pc: 0, pt: 0, pe: 0, pq: 0, m: 0, ad: 0 }); o.ad += g.m; });
  Object.values(pg).forEach(o => { o.pen = Math.max(0, o.m - o.ad); o.ex = Math.max(0, o.ad - o.m); o.tot = o.m + o.ex; });
  const propGar = Object.values(pg).filter(o => o.n && (o.m > 0 || o.ad > 0)).sort((a, b) => a.n.localeCompare(b.n)), sinGar = (pg[''] || { m: 0 }).m;
  const pp = propGar.reduce((a, o) => a + o.tot, 0), pend = propGar.reduce((a, o) => a + o.pen, 0), adT = propGar.reduce((a, o) => a + o.ad, 0);
  const dsc = cu.filter(c => c.desc > 0), dt = dsc.reduce((a, c) => a + c.desc, 0);
  return { cuentas: cu.length, abT, vt, ef, tj, tr, pr, gt, gs: gs.length, pp, pend, adT, adv, propGar, sinGar, dsc, dt, rt, rts: rts.length, esp: (t.monto_inicial || 0) + ef - gt - rt - pp };
}
const hora = t => new Date(t).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function cajerosHTML(t) {
  const cu = D.cuentas.filter(c => c.turno_id === t.id), por = {};
  cu.forEach(c => { const k = c.cobrado_por || c.garzon || '(sin usuario)'; const o = por[k] || (por[k] = { n: 0, v: 0 }); o.n++; o.v += c.total; });
  const nombres = [...new Set([...(D.sesiones || []).map(x => x.usuario), ...Object.keys(por)])];
  const h = x => new Date(x).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  return nombres.map(n => { const ses = (D.sesiones || []).filter(x => x.usuario === n), o = por[n] || { n: 0, v: 0 }; const activo = ses.some(x => !x.salida);
    return `<div class="row"><div><b>${esc(n)}</b> ${activo ? '<span class="pill" style="background:#dcfce7;color:var(--ok)">en caja</span>' : ''}<div class="mut">${ses.map(x => h(x.entrada) + (x.salida ? '–' + h(x.salida) : ' en adelante')).join(' · ') || 'sin registro de entrada'} · ${o.n} cobro${o.n === 1 ? '' : 's'}</div></div><b>${money(o.v)}</b></div>`; }).join('') || '<p class="mut" style="margin-top:8px">Aún nadie ha cobrado en este turno.</p>';
}
/* ---------- Conteo de billetes y monedas (apertura y cierre de caja) ---------- */
const DEN = [[20000, 'Billetes de $20.000'], [10000, 'Billetes de $10.000'], [5000, 'Billetes de $5.000'], [2000, 'Billetes de $2.000'], [1000, 'Billetes de $1.000'], [500, 'Monedas de $500'], [100, 'Monedas de $100'], [50, 'Monedas de $50'], [10, 'Monedas de $10']];
const dnId = (p, v) => 'dn' + p + '-' + v;
/* El cajero escribe el MONTO EN PESOS de cada tipo (ej. 4 billetes de $20.000 → 80000). Solo cuentan los dígitos: sirve "80.000", "$80.000" o "80000". */
const dnM = (p, v) => { const d = String(S.f[dnId(p, v)] ?? '').replace(/\D/g, ''); return d ? Math.min(+d, 100000000) : 0; };
const dnOk = (p, v) => dnM(p, v) % v === 0;
const dnBad = p => DEN.filter(([v, n]) => !dnOk(p, v));
const dnQ = (p, v) => Math.floor(dnM(p, v) / v);
const dnTotal = p => DEN.reduce((a, [v]) => a + dnM(p, v), 0);
const dnSub = (p, v) => dnM(p, v) === 0 ? { t: '', bad: false } : dnOk(p, v) ? { t: dnQ(p, v) + (v >= 1000 ? (dnQ(p, v) === 1 ? ' billete' : ' billetes') : (dnQ(p, v) === 1 ? ' moneda' : ' monedas')), bad: false } : { t: 'no calza', bad: true };
const dnObj = p => { const o = {}; DEN.forEach(([v]) => { if (dnQ(p, v)) o[v] = dnQ(p, v); }); return o; }; /* se guarda como cantidades {valor: cantidad}, igual que antes */
const dnTxt = o => o && Object.keys(o).length ? Object.keys(o).map(Number).sort((a, b) => b - a).map(v => o[v] + '×' + money(v)).join(' · ') : '';
const numF = k => { const v = S.f[k]; return v === undefined || v === '' || isNaN(+v) ? null : Math.max(0, Math.round(+v)); };
function contadorHTML(p) {
  return `<div>${DEN.map(([v, n]) => `<label class="dnrow"><span>${n}</span><input id="${dnId(p, v)}" data-keep type="text" inputmode="numeric" autocomplete="off" placeholder="$0" value="${fv(dnId(p, v))}"><b id="${dnId(p, v)}-s" class="mut" style="${dnSub(p, v).bad ? 'color:var(--bad)' : ''}">${dnSub(p, v).t}</b></label>`).join('')}
    <div class="total"><span>Total en billetes y monedas</span><span id="dnt-${p}">${money(dnTotal(p))}</span></div></div>`;
}
/* Resultado del cuadre: compara lo que se contó con lo que el sistema registró como vendido en el turno */
/* Conteo ciego: el cierre no muestra cuánto debería haber hasta que se anotó todo lo contado y se tocó "Ya conté".
   El primer conteo queda guardado en el cierre (desglose_cierre.conteo_ciego), aunque después se recuente. */
const ciegoVisto = t => !!(t && S.cVer === t.id);
function cuadreHTML(t) {
  if (!ciegoVisto(t)) return `<p class="mut" style="margin:0 0 8px">Cuenta sin mirar el sistema: anota los billetes y monedas, el total del terminal de tarjetas y las transferencias. Recién entonces verás si la caja cuadra.</p><button class="btn-ok" data-act="cvercuadre" style="width:100%">Ya conté: ver cuadre</button>` + retiroHTML();
  const r = turnoRes(t), ec = dnTotal('c'), hayEf = DEN.some(([v]) => S.f[dnId('c', v)] !== undefined && S.f[dnId('c', v)] !== ''), tj = numF('ctarj'), tr = numF('ctrans');
  const fila = (n, esp, got, extra) => { const d = got - esp; return `<div class="row"><div>${n}<div class="mut">Sistema ${money(esp)} · contado ${money(got)}${extra || ''}</div></div><b style="color:${d === 0 ? 'var(--ok)' : 'var(--bad)'}">${d === 0 ? 'Cuadra' : (d > 0 ? 'Sobra ' : 'Falta ') + money(Math.abs(d))}</b></div>`; };
  const out = [];
  if (hayEf) out.push(fila('Efectivo', r.esp, ec, ' · incluye ' + money(t.monto_inicial || 0) + ' de sencillo inicial' + [r.gt ? money(r.gt) + ' de gastos' : '', r.rt ? money(r.rt) + ' de retiros' : '', r.pp ? money(r.pp) + ' de propinas pagadas' : ''].filter(Boolean).reduce((a, x, i, arr) => a + (i === 0 ? ' y descuenta ' : i === arr.length - 1 ? ' y ' : ', ') + x, '')));
  if (tj !== null) out.push(fila('Tarjetas', r.tj, tj));
  if (tr !== null) out.push(fila('Transferencias', r.tr, tr));
  const dif = (hayEf ? ec - r.esp : 0) + (tj !== null ? tj - r.tj : 0) + (tr !== null ? tr - r.tr : 0), mal = (hayEf && ec !== r.esp) || (tj !== null && tj !== r.tj) || (tr !== null && tr !== r.tr);
  const banner = out.length ? `<div class="cuadre-b ${mal ? 'mal' : 'ok'}">${mal ? '⚠️ La caja tiene diferencias. Revisa lo contado o escribe una observación.' : '✅ ¡La caja cuadra!'}</div>` : '';
  return banner + (out.join('') || '<p class="mut">Escribe lo que contaste para ver si la caja cuadra.</p>') + retiroHTML();
}
/* El sencillo ya NO es fijo: cada turno (mañana o tarde) debe recibir lo que dejó el anterior.
   Al partir (o si el último cierre es anterior a "fondo_desde") se usa el sencillo de partida del local. */
function sencEsp() {
  const u = D.ult, dej = u && u.desglose_deja ? DEN.reduce((a, [v]) => a + v * (+u.desglose_deja[v] || 0), 0) : 0;
  if (u && dej > 0 && +new Date(u.cerrado_at) >= (D.fondoDesde || 0)) return { m: dej, de: 'turno', quien: u.cerrado_por || '' };
  return { m: D.fondo || 0, de: 'partida', quien: '' };
}
const turnoNom = at => new Date(at).getHours() < 15 ? 'mañana' : 'tarde';
/* Sencillo que queda en caja: es libre y lo recibirá el turno siguiente. Lo demás del efectivo contado es efectivo de ventas y se retira. */
function retiroHTML() {
  const ec = dnTotal('c'), dj = dnTotal('d'), hayD = DEN.some(([v]) => S.f[dnId('d', v)] !== undefined && S.f[dnId('d', v)] !== '');
  if (!hayD && !ec) return '';
  const ret = ec - dj;
  return `<div class="row" style="margin-top:6px"><div>Sencillo que queda en caja<div class="mut">Lo recibirá el turno siguiente · dejas ${money(dj)}</div></div><b style="color:${dj > 0 ? 'var(--ok)' : 'var(--bad)'}">${dj > 0 ? 'Anotado' : 'Falta anotarlo'}</b></div>
    <div class="row"><div><b>Efectivo de ventas a retirar</b><div class="mut">Efectivo contado ${money(ec)} − sencillo que queda ${money(dj)}</div></div><b style="color:${ret < 0 ? 'var(--bad)' : ''}">${ret < 0 ? 'Revisa los montos' : money(ret)}</b></div>`;
}
function dnActualiza() {
  ['a', 'c', 'd'].forEach(p => { DEN.forEach(([v]) => { const el = document.getElementById(dnId(p, v) + '-s'); if (el) { const x = dnSub(p, v); el.textContent = x.t; el.style.color = x.bad ? 'var(--bad)' : ''; } }); const t = document.getElementById('dnt-' + p); if (t) t.textContent = money(dnTotal(p)); });
  const c = document.getElementById('cuadre'); if (c && D && D.turno) c.innerHTML = cuadreHTML(D.turno);
  const ap = document.getElementById('aper'); if (ap) ap.innerHTML = aperturaChk();
}
function aperturaChk() {
  const a = dnTotal('a'), e = sencEsp(), f = e.m; if (!a) return '';
  if (!f) return `<div class="cuadre-b ok">Abres con ${money(a)}</div>`;
  const d = a - f; return d === 0 ? `<div class="cuadre-b ok">✅ Coincide con ${e.de === 'turno' ? 'lo que dejó el turno anterior' : 'el sencillo de partida'} (${money(f)})</div>` : `<div class="cuadre-b mal">⚠️ ${d > 0 ? 'Sobran ' : 'Faltan '}${money(Math.abs(d))} respecto de ${e.de === 'turno' ? 'lo que dejó el turno anterior' : 'el sencillo de partida'} (${money(f)})</div>`;
}
function abrirCajaHTML() {
  return `<div class="card" style="display:grid;gap:10px"><b style="font-size:1.1rem">Abrir caja</b>
    <div class="paso"><span class="num">1</span><div><b>Cuenta el sencillo con el que recibes la caja</b><p class="mut" style="margin:2px 0 0">Escribe en pesos cuánto hay de cada tipo. Ejemplo: 4 billetes de $20.000 = 80000.${sencEsp().m ? ' Debes recibir <b>' + money(sencEsp().m) + '</b> (' + (sencEsp().de === 'turno' ? 'lo que dejó el turno anterior' : 'el sencillo de partida') + ').' : ''}</p></div></div>
    ${contadorHTML('a')}<div id="aper">${aperturaChk()}</div>
    <div class="paso"><span class="num">2</span><div><b>Abre la caja</b><p class="mut" style="margin:2px 0 0">Desde aquí se cuentan las ventas, los gastos y los retiros del turno.</p></div></div>
    <button class="btn-ok" data-act="tabrir">Abrir caja</button></div>`;
}
function corteHTML(t) {
  if (!esAdm()) return '';
  const cs = cortesPosibles(t); if (!cs.length) return '';
  const hasta = corteDe(t), fuera = hasta ? D.cuentas.filter(c => c.t >= +new Date(t.abierto_at) && c.t > hasta).length : 0;
  return `<div class="card" style="background:#faf1df;padding:10px;display:grid;gap:6px"><label><b>¿Hasta cuándo cierras?</b>
    <select id="c-corte" data-keep style="width:100%;margin-top:4px"><option value="">Todo el turno, hasta ahora</option>${cs.map(ms => `<option value="${ms}" ${hasta === ms ? 'selected' : ''}>Solo hasta el día ${diaCorte(ms)} (23:59)</option>`).join('')}</select></label>
    ${hasta ? `<p class="mut" style="margin:0">Se cierra solo lo cobrado, gastado y retirado hasta el ${diaCorte(hasta)} a las 23:59. ${fuera ? 'Los ' + fuera + ' cobro' + (fuera === 1 ? '' : 's') + ' de después, con sus gastos y retiros, pasan al turno nuevo.' : 'Lo de después pasa al turno nuevo.'} Cuenta el efectivo como estaba al terminar ese día.</p>` : '<p class="mut" style="margin:0">Elige un día anterior si el turno quedó abierto y quieres cerrar solo ese día.</p>'}</div>`;
}
function cerrarCajaHTML(t) {
  const r = turnoRes(t);
  return `<div class="card" style="margin-top:12px;display:grid;gap:10px"><b style="font-size:1.1rem">Cerrar caja (cuadre del día)</b>${corteHTML(t)}
    <div class="paso"><span class="num">1</span><div><b>Entrega las propinas</b><p class="mut" style="margin:2px 0 0">${r.pend ? 'Paga ' + money(r.pend) + ' en efectivo a los garzones (detalle arriba) antes de contar.' + (r.adT ? ' Ya pagaste ' + money(r.adT) + ' durante el turno.' : '') : r.pp ? 'Las propinas ya están pagadas (' + money(r.pp) + '). No queda nada por pagar.' : 'No hay propinas por pagar en este turno.'}</p></div></div>
    <div class="paso"><span class="num">2</span><div><b>Efectivo contado</b><p class="mut" style="margin:2px 0 0">Escribe en pesos cuánto hay de cada billete y moneda (ej.: 4 billetes de $20.000 = 80000). Cuenta con calma: el monto que debería haber se muestra recién al final.</p></div></div>
    ${contadorHTML('c')}
    <div class="paso"><span class="num">3</span><div><b>Tarjetas y transferencias</b><p class="mut" style="margin:2px 0 0">Anota el total del terminal de tarjetas y lo recibido por transferencia (0 si no hubo).</p></div></div>
    <label class="mut">Tarjetas: total según el terminal<input id="ctarj" data-keep type="number" inputmode="numeric" min="0" placeholder="0 si no hubo" value="${fv('ctarj')}"></label>
    <label class="mut">Transferencias recibidas<input id="ctrans" data-keep type="number" inputmode="numeric" min="0" placeholder="0 si no hubo" value="${fv('ctrans')}"></label>
    <div class="paso"><span class="num">4</span><div><b>Sencillo que queda en caja</b><p class="mut" style="margin:2px 0 0">Separa el sencillo para vueltos y escribe qué billetes y monedas dejas: es el que recibirá el turno siguiente (puede variar cada día). El resto del efectivo es de ventas y se retira.</p></div></div>
    ${contadorHTML('d')}
    <div class="paso"><span class="num">5</span><div><b>Cuadre con lo vendido</b></div></div>
    <div class="card" style="background:#f8fafc;padding:10px"><div id="cuadre">${cuadreHTML(t)}</div></div>
    <input id="tnota" data-keep placeholder="Observación (obligatoria si hay diferencia)" value="${fv('tnota')}"><button class="btn-bad" data-act="tcerrar">Cerrar caja</button></div>`;
}
/* ---------- Sencillo fijo y gastos pagados desde caja ---------- */
const GTIPOS = ['Boleta', 'Factura', 'Sin documento'];
function fondoHTML() {
  return `<div class="card" style="margin-bottom:12px"><b>Sencillo de partida de la caja</b><p class="mut" style="margin:4px 0 8px">El sencillo ya no es fijo: cada turno (mañana o tarde) recibe lo que dejó el anterior. Este monto solo se usa para recibir la primera caja o al reiniciar el control; al guardarlo, el control parte de cero desde ese momento.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><input id="fondo-in" data-keep inputmode="numeric" autocomplete="off" placeholder="Ej.: 160000" style="flex:1;min-width:150px" value="${S.f['fondo-in'] === undefined ? (D.fondo || '') : fv('fondo-in')}"><button class="btn-ok" data-act="setfondo">Guardar sencillo de partida</button></div>
    <div class="mut" style="margin-top:6px">De partida: <b>${D.fondo ? money(D.fondo) : 'sin definir'}</b> · La próxima apertura debe recibir: <b>${money(sencEsp().m)}</b> (${sencEsp().de === 'turno' ? 'lo que dejó el turno anterior' : 'sencillo de partida'})</div></div>`;
}
/* Una fila de gasto. Los anulados quedan a la vista tachados (el registro nunca se borra). Solo se pueden anular los del turno abierto. */
function gastoFila(g, editable) {
  const doc = `<b>${g.anul ? '<s>' : ''}${esc(g.tipo)}${g.num ? ' N° ' + esc(g.num) : ''}${g.anul ? '</s>' : ''}</b> · ${esc(g.prov || 'sin proveedor')}`;
  const sub = `${esc(g.det)} · ${hora(g.t)} · ${esc(g.por || '')}`;
  let extra = '';
  if (g.mOrig != null && g.mOrig !== g.m) extra += `<div class="mut" style="color:var(--warn)">Corregido por ${esc(g.edPor || 'la administradora')}: era ${money(g.mOrig)} · ${esc(g.edMot)}</div>`;
  if (g.anul) extra += `<div class="mut" style="color:var(--bad)">Anulado por ${esc(g.anPor)}: ${esc(g.anMot)}</div>`;
  else if (g.pedMot) extra += `<div class="mut" style="color:var(--warn)">Anulación solicitada por ${esc(g.pedPor)}: ${esc(g.pedMot)}${editable && !esAdm() ? ' · espera a la administradora' : ''}</div>`;
  const btn = !editable || g.anul ? '' : esAdm() ? `<button class="btn-line" data-act="geditar" data-id="${g.id}">Corregir monto</button> <button class="btn-bad" data-act="ganular" data-id="${g.id}">Anular</button>` : g.pedMot ? '' : `<button class="btn-line" data-act="gpedir" data-id="${g.id}">Pedir anulación</button>`;
  return `<div class="row"><div>${doc}<div class="mut">${sub}</div>${extra}</div><div style="text-align:right"><b style="${g.anul ? 'text-decoration:line-through;color:var(--mut)' : ''}">${money(g.m)}</b>${btn ? '<div style="margin-top:4px">' + btn + '</div>' : ''}</div></div>`;
}
/* Cobros del turno: la administradora puede corregir la forma de pago si el cajero se equivocó (queda el original y el motivo) */
const METODOS = ['Efectivo', 'Tarjeta', 'Transferencia'];
function cobrosHTML(t) {
  if (!esAdm()) return '';
  const hasta = corteDe(t), cu = D.cuentas.filter(c => c.t >= +new Date(t.abierto_at) && enCorte(t, c.t, hasta)).sort((a, b) => b.t - a.t);
  return `<div class="card" style="margin-top:12px"><b>Cobros del turno</b><p class="mut" style="margin:4px 0 8px">Si se cobró con una forma de pago equivocada (por ejemplo, se anotó tarjeta y fue efectivo), corrígela aquí. El cuadre de caja se recalcula y el cambio queda registrado.</p>
    ${cu.map(c => `<div class="row"><div><b>${esc(c.mesa > 0 ? nm(c.mesa) : 'Mostrador')}</b> · ${esc(c.metodo)}${c.metodo === 'Mixto' ? ' (' + money(c.pef) + ' efectivo + ' + money(c.total + c.propina - c.pef + c.pt) + ' tarjeta)' : ''}<div class="mut">${hora(c.t)} · ${esc(c.cobrado_por || c.garzon || '')}${c.pt ? ' · incluye propina extra con tarjeta ' + money(c.pt) : ''}</div>${c.mOrig && c.mOrig !== c.metodo ? `<div class="mut" style="color:var(--warn)">Corregido por ${esc(c.mPor || 'la administradora')}: era ${esc(c.mOrig)} · ${esc(c.mMot)}</div>` : ''}</div><div style="text-align:right"><b>${money(c.total + c.propina + c.pt)}</b><div style="margin-top:4px"><button class="btn-line" data-act="cmetodo" data-id="${c.id}">Corregir forma de pago</button></div></div></div>`).join('') || '<p class="mut" style="margin:0">Aún no hay cobros en este turno.</p>'}</div>`;
}
function descuentosHTML(t) {
  const r = turnoRes(t); if (!r.dsc.length) return '';
  return `<div class="card" style="margin-top:12px"><b>Descuentos y cortesías del turno</b> <span class="mut">· total ${money(r.dt)}</span>
    ${r.dsc.map(c => `<div class="row"><div>${esc(c.mesa > 0 ? nm(c.mesa) : 'Mostrador')} · ${esc(c.garzon || c.cobrado_por || '')}<div class="mut">${esc(c.descM || 'Sin motivo')} · autorizó ${esc(c.descA || '—')}</div></div><b style="color:var(--bad)">−${money(c.desc)}</b></div>`).join('')}</div>`;
}
function propinasHTML(t) {
  const r = turnoRes(t);
  return `<div class="card" style="margin-top:12px"><b>Propinas de los garzones (se pagan al cerrar)</b>
    <p class="mut" style="margin:4px 0 8px">Cada garzón recibe en efectivo, desde la caja, la propina acumulada de sus ventas de este turno (la propina de la cuenta, la propina extra con tarjeta y la propina en efectivo que quedó en la caja del vuelto). La caja es un solo turno para todo el día, pero los garzones trabajan mañana y tarde: si le pagas la propina a un garzón cuando termina su turno, anótalo con <b>Registrar pago ahora</b> para que al cerrar solo se pague lo que falta. Al cerrar la caja el acumulado vuelve a cero para el turno siguiente.</p>
    ${r.propGar.map(o => `<div class="row"><div><b>${esc(o.n)}</b><div class="mut">${o.c} cuenta${o.c === 1 ? '' : 's'} · propina de cuentas ${money(o.pc)}${o.pt ? ' · propina extra tarjeta ' + money(o.pt) : ''}${o.pq ? ' · efectivo que quedó en caja ' + money(o.pq) : ''}${o.pe ? ' · efectivo directo en mano (ya la recibió) ' + money(o.pe) : ''}</div>${o.ad ? `<div class="mut" style="color:var(--ok)">Ya pagado durante el turno ${money(o.ad)}${o.ex ? ' · <span style="color:var(--warn)">se le pagó ' + money(o.ex) + ' más de lo acumulado</span>' : ''}</div>` : ''}</div><div style="text-align:right"><b>${money(o.m)}</b>${o.ad ? `<div class="mut">${o.pen ? 'falta ' + money(o.pen) : 'pagada'}</div>` : ''}${o.pen ? `<div style="margin-top:4px"><button class="btn-line" data-act="proppag" data-n="${esc(o.n)}" data-m="${o.pen}">Registrar pago ahora</button></div>` : ''}</div></div>`).join('') || '<p class="mut" style="margin:0">Aún no hay propinas acumuladas en este turno.</p>'}
    ${r.pp ? `<div class="total"><span>Total a pagar en efectivo desde la caja</span><span>${money(r.pp)}</span></div>` : ''}
    ${r.adT ? `<div class="row"><span>Ya pagado durante el turno</span><b>${money(r.adT)}</b></div><div class="row"><span>Falta pagar al cerrar</span><b>${money(r.pend)}</b></div>` : ''}
    ${r.adv.length ? `<div style="margin-top:8px"><b>Pagos de propina durante el turno</b>${r.adv.map(g => gastoFila(g, true)).join('')}</div>` : ''}
    ${r.sinGar ? `<p class="mut" style="margin:6px 0 0">Propinas de ventas sin garzón asignado (mostrador de la administradora): ${money(r.sinGar)}. No se pagan a ningún garzón.</p>` : ''}</div>`;
}
function gastosHTML(t) {
  const todos = (D.gastos || []).filter(g => g.turno_id === t.id && g.tipo !== 'Retiro' && g.tipo !== PTIPO && enCorte(t, g.t, corteDe(t))), gs = todos.filter(g => !g.anul), tot = gs.reduce((a, g) => a + g.m, 0), tipo = GTIPOS.includes(S.f['g-tipo']) ? S.f['g-tipo'] : 'Boleta';
  return `<div class="card" style="margin-top:12px;display:grid;gap:8px"><b>Gastos pagados desde caja</b>
    <p class="mut" style="margin:0">Cada vez que salga dinero de la caja para pagar algo, anótalo aquí con el número de boleta o factura. Se descuenta del efectivo que debe haber y queda registrado. Si hay un error en el monto, la administradora puede corregirlo (queda el monto original) o anularlo.</p>
    <label class="mut">Documento<select id="g-tipo" data-keep>${GTIPOS.map(x => `<option ${x === tipo ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    ${tipo !== 'Sin documento' ? `<input id="g-num" data-keep inputmode="numeric" autocomplete="off" placeholder="Número de ${tipo.toLowerCase()}" value="${fv('g-num')}">` : ''}
    <input id="g-prov" data-keep autocomplete="off" placeholder="Proveedor o a quién se pagó" value="${fv('g-prov')}">
    <input id="g-det" data-keep autocomplete="off" placeholder="Detalle: qué se compró o pagó" value="${fv('g-det')}">
    <input id="g-monto" data-keep type="number" inputmode="numeric" min="1" placeholder="Monto que salió de la caja ($)" value="${fv('g-monto')}">
    <button class="btn-ok" data-act="gasto">Registrar gasto</button>
    ${todos.length ? todos.map(g => gastoFila(g, true)).join('') + `<div class="total"><span>Total gastos del turno</span><span>${money(tot)}</span></div>` : '<p class="mut" style="margin:0">Aún no hay gastos en este turno.</p>'}</div>`;
}
/* Retiros: la administradora saca efectivo de la caja durante el turno (depósito, pago personal, etc.). Se guardan como movimiento de caja tipo "Retiro" y se descuentan del efectivo esperado. */
function retirosHTML(t) {
  const lista = (D.gastos || []).filter(g => g.turno_id === t.id && g.tipo === 'Retiro' && enCorte(t, g.t, corteDe(t))), tot = lista.filter(g => !g.anul).reduce((a, g) => a + g.m, 0);
  if (!esAdm() && !lista.length) return '';
  return `<div class="card" style="margin-top:12px;display:grid;gap:8px"><b>Retiros de efectivo de la caja</b>
    <p class="mut" style="margin:0">${esAdm() ? 'Cuando saques dinero de la caja (para depositar, guardar o uso personal), anótalo aquí. Se descuenta del efectivo que debe haber, así la caja sigue cuadrando.' : 'Dinero que la administradora sacó de la caja. Ya está descontado del efectivo que debe haber.'}</p>
    ${esAdm() ? `<input id="r-monto" data-keep type="number" inputmode="numeric" min="1" placeholder="Monto retirado ($)" value="${fv('r-monto')}"><input id="r-mot" data-keep autocomplete="off" placeholder="Motivo o destino (ej.: depósito al banco)" value="${fv('r-mot')}"><button class="btn-ok" data-act="retiro">Registrar retiro</button>` : ''}
    ${lista.length ? lista.map(g => gastoFila(g, true).replace(/Retiro de efectivo/, 'Retiro')).join('') + `<div class="total"><span>Total retirado en el turno</span><span>${money(tot)}</span></div>` : '<p class="mut" style="margin:0">Aún no hay retiros en este turno.</p>'}</div>`;
}
function gastosHistHTML() {
  const g = (D.gastos || []).slice(0, 60);
  return `<div class="card" style="margin-top:12px"><b>Historial de gastos de caja</b>${g.map(x => gastoFila(x, false)).join('') || '<p class="mut" style="margin-top:8px">Aún no hay gastos registrados.</p>'}</div>`;
}
/* Vista de Caja para un garzón autorizado: cobra mesas y mostrador, abre y cierra la caja, y ve solo sus propios cobros */
function turnoCajeroHTML() {
  const t = D.turno;
  if (!t) return `<h2>Caja</h2>${abrirCajaHTML()}`;
  const mis = D.cuentas.filter(c => c.turno_id === t.id && (c.cobrado_por || '') === S.quien);
  return `<h2>Caja · ${esc(S.quien)}</h2>
  <div class="card"><b>Mis cobros de este turno</b>${mis.map(c => `<div class="row"><div>${nm(c.mesa)}<div class="mut">${hora(c.t)} · ${esc(c.metodo)}${c.metodo === 'Mixto' ? ' (' + money(c.pef) + ' efectivo + ' + money(c.total + c.propina - c.pef + c.pt) + ' tarjeta)' : ''}</div></div><b>${money(c.total + c.propina + c.pt)}</b></div>`).join('') || '<p class="mut" style="margin-top:8px">Aún no has cobrado en este turno.</p>'}
  ${mis.length ? `<div class="total"><span>Total cobrado por ti</span><span>${money(mis.reduce((a, c) => a + c.total + c.propina + c.pt, 0))}</span></div>` : ''}</div>${gastosHTML(t)}${retirosHTML(t)}${propinasHTML(t)}${cerrarCajaHTML(t)}`;
}
function turnoHTML() {
  if (!esAdm()) return turnoCajeroHTML();
  const t = D.turno;
  if (S.th === null) { turnoCargar().then(render); }
  const hist = (S.th || []).map(h => { const dc = h.desglose_cierre || {}; return `<div class="row"><div><b>${hora(h.abierto_at)}</b> → ${hora(h.cerrado_at)}<div class="mut">Abrió ${esc(h.abierto_por || '')} · cerró ${esc(h.cerrado_por || '')} · ${h.cuentas || 0} cuentas · ventas ${money(h.ventas_total || 0)}<br>Efectivo esperado ${money(h.esperado_efectivo || 0)} · contado ${money(h.contado_efectivo || 0)}${dc.conteo_ciego && dc.conteo_ciego.recontado ? ' · <b style="color:var(--warn)">recontó después de ver el cuadre (1er conteo ' + money(dc.conteo_ciego.ef || 0) + ')</b>' : ''}${dc.tarjeta != null ? ' · tarjetas ' + money(dc.tarjeta) + ' · transf. ' + money(dc.transferencia || 0) : ''}${h.desglose_apertura && dnTxt(h.desglose_apertura) ? '<br>Sencillo inicial: ' + dnTxt(h.desglose_apertura) : ''}${dnTxt(dc.efectivo) ? '<br>Efectivo contado: ' + dnTxt(dc.efectivo) : ''}${h.retiro_efectivo != null ? '<br>Efectivo de ventas retirado ' + money(h.retiro_efectivo) + (dnTxt(h.desglose_deja) ? ' · quedó en caja: ' + dnTxt(h.desglose_deja) : '') : ''}${h.gastos_total ? '<br>Gastos pagados desde caja ' + money(h.gastos_total) : ''}${(h.pago_propinas || []).length ? '<br>Propinas pagadas: ' + h.pago_propinas.map(x => esc(x.n) + ' ' + money(x.m) + (x.ad ? ' (' + money(x.ad) + ' antes del cierre)' : '')).join(' · ') + ' (total ' + money(h.propinas_pagadas || 0) + ')' : ''}${h.nota ? '<br>' + esc(h.nota) : ''}</div></div><b style="color:${h.diferencia === 0 ? 'var(--ok)' : 'var(--bad)'}">${h.diferencia === 0 ? 'Cuadra' : (h.diferencia > 0 ? 'Sobra ' : 'Falta ') + money(Math.abs(h.diferencia || 0))}</b></div>`; }).join('') || '<p class="mut" style="margin-top:8px">Aún no hay cierres.</p>';
  if (!t) return `<h2>Caja</h2>${fondoHTML()}${abrirCajaHTML()}${gastosHistHTML()}
    <div class="card" style="margin-top:12px"><b>Cierres anteriores</b>${hist}</div>`;
  const r = turnoRes(t);
  return `<h2>Caja · turno de la ${turnoNom(t.abierto_at)}</h2>${fondoHTML()}<div class="mut" style="margin-bottom:8px">Abrió ${esc(t.abierto_por || '')} el ${hora(t.abierto_at)} con ${money(t.monto_inicial)}${dnTxt(t.desglose_apertura) ? ' (' + dnTxt(t.desglose_apertura) + ')' : ''}</div>
  <div class="stats"><div class="card stat"><span class="mut">Ventas del turno</span><b>${money(r.vt)}</b></div><div class="card stat"><span class="mut">Cuentas</span><b>${r.cuentas}</b></div><div class="card stat"><span class="mut">Propinas</span><b>${money(r.pr)}</b></div></div>
  ${(esIng() || ciegoVisto(t)) ? `<div class="card"><b>Cobrado por forma de pago</b><div class="row"><span>Efectivo</span><b>${money(r.ef)}</b></div><div class="row"><span>Tarjeta</span><b>${money(r.tj)}</b></div><div class="row"><span>Transferencia</span><b>${money(r.tr)}</b></div>${r.abT ? `<p class="mut" style="margin:4px 0 0">Incluye ${money(r.abT)} en abonos de tortas.</p>` : ''}
    ${r.gt ? `<div class="row"><span>Gastos pagados desde caja</span><b>−${money(r.gt)}</b></div>` : ''}${r.rt ? `<div class="row"><span>Retiros de la administradora</span><b>−${money(r.rt)}</b></div>` : ''}${r.pp ? `<div class="row"><span>Propinas pagadas a garzones</span><b>−${money(r.pp)}</b></div>` : ''}<div class="total"><span>Efectivo que debe haber en caja</span><span>${money(r.esp)}</span></div><p class="mut">Incluye el efectivo inicial y descuenta gastos, retiros y propinas pagadas. No incluye la propina en efectivo entregada directo al garzón.</p></div>` : `<div class="card" data-ciego="1"><b>Cobrado por forma de pago</b><p class="mut" style="margin:6px 0 0">🔒 Conteo ciego: el efectivo, la tarjeta, la transferencia y el efectivo que debe haber se muestran después de contar la caja y tocar <b>"Ya conté: ver cuadre"</b> en Cerrar caja. Así el cuadre se hace con lo que dice el terminal y lo que hay en el cajón, no copiando el sistema.</p></div>`}
  ${cobrosHTML(t)}
  <div class="card" style="margin-top:12px"><b>Quién estuvo en caja</b>${cajerosHTML(t)}</div>
  ${gastosHTML(t)}${retirosHTML(t)}${descuentosHTML(t)}${propinasHTML(t)}${cerrarCajaHTML(t)}${gastosHistHTML()}
  <div class="card" style="margin-top:12px"><b>Cierres anteriores</b>${hist}</div>`;
}
/* Guardado local en este equipo (preferencias y alertas ya vistas) */
const lsx = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} return null; };
/* ---------- Inventario de producción: lo que se compra para producir (mermeladas, tarros de duraznos, cremas…). Aparte de la carta. ---------- */
const UNIDADES = [['un', 'unidades'], ['kg', 'kilos'], ['g', 'gramos'], ['lt', 'litros'], ['ml', 'mililitros'], ['tarro', 'tarros'], ['caja', 'cajas'], ['bolsa', 'bolsas'], ['paquete', 'paquetes']];
const unTxt = u => (UNIDADES.find(x => x[0] === u) || [0, u])[1];
const fmtQ = n => (Math.round(n * 100) / 100).toLocaleString('es-CL');
/* ---------- Registro de cambios (quién cambió qué y cuándo) ---------- */
const BIT_TABLA = { resto_menu: 'Carta', resto_garzones: 'Garzón', resto_cocineras: 'Cocinera', resto_locales: 'Local', resto_insumos: 'Inventario de producción', resto_turnos: 'Caja', resto_gastos: 'Gasto de caja', resto_cuentas: 'Cobro' };
const BIT_ACC = { INSERT: 'agregó', UPDATE: 'cambió', DELETE: 'eliminó' };
const BIT_CAMPO = { nombre: 'nombre', categoria: 'sección', precio: 'precio', activo: 'activo', estacion: 'se prepara en', codigo: 'código', stock_min: 'mínimo', mesas: 'mesas (piso 1)', mesas2: 'mesas (piso 2)', fondo_caja: 'sencillo fijo', garzon_cobra: 'los garzones cobran', tramo: 'tramo', qr_activo: 'pedido por QR', qr_confirmar: 'confirmar pedidos QR', qr_solo_avisos: 'QR solo avisos', pin: 'PIN', caja: 'cobra en caja', unidad: 'unidad', costo_unit: 'costo unitario', monto: 'monto', monto_original: 'monto original', metodo: 'forma de pago', metodo_original: 'forma de pago original', metodo_editado_por: 'corregido por', metodo_editado_motivo: 'motivo de la corrección', metodo_editado_at: 'corregido', propina_tarj: 'propina extra tarjeta', editado_por: 'corregido por', editado_at: 'corregido', editado_motivo: 'motivo de la corrección', anulado: 'anulado', anulado_por: 'anulado por', anulado_motivo: 'motivo', anul_pedida_por: 'anulación pedida por', anul_pedida_motivo: 'motivo pedido', tipo: 'documento', numero: 'número', proveedor: 'proveedor', detalle: 'detalle', cerrado_at: 'cerrado', cerrado_por: 'cerrado por', abierto_por: 'abierto por', monto_inicial: 'sencillo inicial', contado_efectivo: 'efectivo contado', diferencia: 'diferencia', esperado_efectivo: 'efectivo esperado' };
const bitVal = (k, v) => v === null || v === undefined ? '—' : typeof v === 'boolean' ? (v ? 'sí' : 'no') : ['precio', 'monto', 'monto_original', 'fondo_caja', 'monto_inicial', 'contado_efectivo', 'diferencia', 'esperado_efectivo', 'costo_unit'].includes(k) && typeof v === 'number' ? money(v) : String(v).length > 60 ? String(v).slice(0, 60) + '…' : String(v);
async function cargarBit() {
  S.bitCarg = true;
  const r = await sb.from('resto_bitacora').select('*').eq('local_id', D.id).order('at', { ascending: false }).limit(300);
  S.bit = r.error ? [] : (r.data || []); S.bitErr = r.error ? r.error.message : '';
  render();
}
function bitHTML() {
  if (S.bit == null) { if (!S.bitCarg) cargarBit(); return '<h2>Registro de cambios</h2><p class="mut">Cargando…</p>'; }
  const ft = S.f['bit-t'] || '', lista = S.bit.filter(b => !ft || b.tabla === ft);
  const fila = b => {
    const d = b.detalle || {}, upd = b.accion === 'UPDATE';
    const det = upd ? Object.keys(d).map(k => esc(BIT_CAMPO[k] || k) + ': <b>' + esc(bitVal(k, d[k] && d[k].antes)) + '</b> → <b>' + esc(bitVal(k, d[k] && d[k].despues)) + '</b>').join(' · ')
      : Object.keys(d).filter(k => d[k] !== null && d[k] !== '').slice(0, 6).map(k => esc(BIT_CAMPO[k] || k) + ': ' + esc(bitVal(k, d[k]))).join(' · ');
    return `<div class="row" style="align-items:flex-start"><div><b>${esc(b.quien || 'sin identificar')}</b>${b.rol ? ' <small class="mut">(' + esc(b.rol === 'admin' ? 'administradora' : b.rol) + ')</small>' : ''} ${BIT_ACC[b.accion] || ''} <b>${esc(BIT_TABLA[b.tabla] || b.tabla)}</b>${b.fila ? ': ' + esc(b.fila) : ''}<div class="mut">${det}</div></div><small class="mut" style="white-space:nowrap">${esc(new Date(b.at).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}</small></div>`;
  };
  return `<h2>Registro de cambios</h2><div class="card"><p class="mut" style="margin-bottom:8px">Aquí queda quién cambió precios, carta, garzones, PIN, caja, gastos e inventario de producción, y cuándo. No se puede editar ni borrar.</p>
    <select id="bit-t" data-keep style="margin-bottom:8px"><option value="">Todo</option>${Object.keys(BIT_TABLA).map(t => `<option value="${t}" ${ft === t ? 'selected' : ''}>${BIT_TABLA[t]}</option>`).join('')}</select>
    ${S.bitErr ? '<p class="mut" style="color:var(--bad)">Falta ejecutar la migración del registro de cambios.</p>' : ''}
    ${lista.map(fila).join('') || '<p class="mut">Aún no hay cambios registrados.</p>'}</div>`;
}
const numD = k => { const v = String(S.f[k] ?? '').replace(',', '.').trim(); return v !== '' && !isNaN(+v) ? +v : null; };
const bajoIns = () => ((D && D.insumos) || []).filter(i => i.on && i.s <= i.sm);
const MOTIVO = { compra: 'Compra', uso: 'Uso', merma: 'Merma', conteo: 'Conteo' };
/* ---- Escanear factura de compra: la IA (función resto-factura) lee la foto o PDF; la administradora revisa cada línea y la ingresa ---- */
async function facArchivo(file) {
  if (file.type === 'application/pdf') { if (file.size > 5e6) throw new Error('El PDF es muy grande (máximo 5 MB).'); return { blob: file, tipo: 'application/pdf' }; }
  if (!/^image\//.test(file.type)) throw new Error('Elige una foto o un PDF de la factura.');
  const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  const blob = await new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('No se pudo procesar la foto')), 'image/jpeg', 0.8));
  return { blob, tipo: 'image/jpeg' };
}
const aBase64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('No se pudo leer el archivo')); r.readAsDataURL(blob); });
async function escanearFactura(inp) {
  const f = inp.files && inp.files[0]; inp.value = '';
  if (!f) return;
  if (!esAdm()) { alert('El inventario de producción lo maneja la administradora.'); return; }
  S.facLee = true; render();
  try {
    const { blob, tipo } = await facArchivo(f), datos = await aBase64(blob);
    const { data } = await sb.auth.getSession();
    const h = { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: 'Bearer ' + (data.session ? data.session.access_token : '') };
    if (RTOK) h['x-rol-token'] = RTOK;
    const ac = new AbortController(), tmo = setTimeout(() => ac.abort(), 120000);
    let r; try { r = await fetch(SB_URL + '/functions/v1/resto-factura', { method: 'POST', headers: h, body: JSON.stringify({ datos, tipo }), signal: ac.signal }); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'La lectura tardó demasiado. Revisa la conexión a internet e intenta de nuevo (mejor con wifi).' : 'No se pudo enviar la factura. Revisa la conexión a internet e intenta de nuevo.'); }
    finally { clearTimeout(tmo); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = { ilegible: 'No se pudo leer la factura. Saca otra foto con buena luz, derecha y que se vea completa.', solo_admin: 'Solo la administradora puede escanear facturas.', sin_clave: 'La lectura de facturas aún no está activada (falta la clave de IA en Supabase). Avisa a Protech.', ia: 'La IA no respondió. Intenta de nuevo en un momento.', formato: 'Ese tipo de archivo no sirve. Usa una foto (JPG/PNG) o un PDF.', archivo: 'El archivo es muy grande.' }[j.error];
      alert(msg || (r.status === 404 ? 'Falta publicar la función resto-factura en Supabase. Avisa a Protech.' : 'No se pudo leer la factura (' + (j.error || r.status) + '). Intenta de nuevo.'));
      return;
    }
    Object.keys(S.f).filter(k => /^f[al]-/.test(k)).forEach(k => delete S.f[k]);
    const pv = (D.provs || []).find(p => norm(p.n) === norm(j.proveedor));
    S.fac = { rut: j.rut || '', fecha: j.fecha || '', total: j.total || 0, n: j.lineas.length, desc: j.lineas.map(l => l.descripcion) };
    Object.assign(S.f, { 'fa-prov': pv ? pv.n : j.proveedor || '', 'fa-tipo': j.tipo || 'Factura', 'fa-num': j.numero || '', 'fa-pago': 'otro' });
    j.lineas.forEach((l, k) => Object.assign(S.f, { ['fl-i-' + k]: l.insumo_id || 'nuevo', ['fl-n-' + k]: l.nombre_sugerido || l.descripcion, ['fl-u-' + k]: l.unidad || 'un', ['fl-q-' + k]: String(l.cantidad || ''), ['fl-m-' + k]: String(l.total || '') }));
    toast('Factura leída · revisa cada línea antes de ingresarla', 'tk-l');
  } catch (e) { alert(e.message || 'No se pudo leer la factura.'); }
  finally { S.facLee = false; render(); }
}
function facHTML() {
  const F = S.fac; if (!F) return '';
  const ins = D.insumos.filter(i => i.on).sort(porNombre), tipo = GTIPOS.includes(S.f['fa-tipo']) ? S.f['fa-tipo'] : 'Factura';
  let suma = 0;
  const filas = F.desc.map((d, k) => {
    const sel = S.f['fl-i-' + k] || 'nuevo', i = ins.find(x => x.id === sel), salta = sel === 'saltar';
    if (!salta) suma += Math.round(+S.f['fl-m-' + k] || 0);
    return `<div style="border-top:1px solid var(--line);padding:8px 0;display:grid;gap:6px;${salta ? 'opacity:.5' : ''}"><div class="mut">En la factura: <b style="color:var(--ink)">${esc(d)}</b></div>
      <select id="fl-i-${k}" data-keep><option value="nuevo" ${sel === 'nuevo' ? 'selected' : ''}>➕ Crear insumo nuevo</option><option value="saltar" ${salta ? 'selected' : ''}>✖ No ingresar esta línea</option>${ins.map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.n)} (${esc(unTxt(x.u))})</option>`).join('')}</select>
      ${salta ? '' : `${sel === 'nuevo' ? `<div style="display:flex;gap:6px"><input id="fl-n-${k}" data-keep placeholder="Nombre del insumo nuevo" value="${fv('fl-n-' + k)}" style="flex:1"><select id="fl-u-${k}" data-keep style="width:130px">${UNIDADES.map(([u, n]) => `<option value="${u}" ${(S.f['fl-u-' + k] || 'un') === u ? 'selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}
      <div style="display:flex;gap:6px;align-items:center"><input id="fl-q-${k}" data-keep inputmode="decimal" placeholder="Cantidad" value="${fv('fl-q-' + k)}" style="width:110px"><span class="mut">${esc(unTxt(i ? i.u : S.f['fl-u-' + k] || 'un'))}</span><span style="flex:1"></span><span class="mut">Total $</span><input id="fl-m-${k}" data-keep type="number" inputmode="numeric" min="1" placeholder="Total" value="${fv('fl-m-' + k)}" style="width:120px"></div>`}</div>`;
  }).join('');
  return `<div class="card" style="margin-bottom:12px;display:grid;gap:8px;border:2px solid var(--gold)"><b>Revisar factura escaneada</b>
    <p class="mut" style="margin:0">Revisa que cada producto calce con el insumo correcto, la cantidad en su unidad y el total con IVA. Nada se guarda hasta que toques "Ingresar factura".</p>
    <div style="display:grid;gap:6px;grid-template-columns:repeat(auto-fit,minmax(170px,1fr))"><label class="mut">Proveedor<input id="fa-prov" data-keep value="${fv('fa-prov')}" list="fa-pvl"></label><datalist id="fa-pvl">${(D.provs || []).map(p => `<option value="${esc(p.n)}">`).join('')}</datalist>
      <label class="mut">Documento<select id="fa-tipo" data-keep>${GTIPOS.map(x => `<option ${x === tipo ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      ${tipo !== 'Sin documento' ? `<label class="mut">Número<input id="fa-num" data-keep value="${fv('fa-num')}"></label>` : ''}
      <label class="mut">Se pagó con<select id="fa-pago" data-keep><option value="otro" ${S.f['fa-pago'] !== 'caja' ? 'selected' : ''}>Otro medio (no sale de la caja)</option><option value="caja" ${S.f['fa-pago'] === 'caja' ? 'selected' : ''}>Dinero de la caja${D.turno ? '' : ' (la caja está cerrada)'}</option></select></label></div>
    <p class="mut" style="margin:0">${F.rut ? 'RUT ' + esc(F.rut) + ' · ' : ''}${F.fecha ? 'Fecha ' + esc(F.fecha) + ' · ' : ''}Total del documento: <b>${F.total ? money(F.total) : 'no se leyó'}</b> · suma de las líneas: <b style="color:${F.total && Math.abs(suma - F.total) > Math.max(50, F.total * 0.01) ? 'var(--bad)' : 'inherit'}">${money(suma)}</b></p>
    ${filas}
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn-ok" data-act="facok">Ingresar factura</button><button class="btn-line" data-act="facno">Descartar</button></div></div>`;
}
function insumosHTML() {
  const ins = D.insumos.filter(i => i.on), bajos = bajoIns(), valor = ins.reduce((a, i) => a + (i.cu != null ? i.cu * i.s : 0), 0);
  const nm2 = id => (D.insumos.find(i => i.id === id) || {}).n || 'Insumo';
  const un2 = id => (D.insumos.find(i => i.id === id) || {}).u || 'un';
  const tipo = GTIPOS.includes(S.f['c-tipo']) ? S.f['c-tipo'] : 'Boleta';
  return `<h2>Inventario de producción</h2>${facHTML()}
  <p class="mut" style="margin:-6px 0 12px">Aquí van los insumos que compras para producir lo que vendes: mermeladas, tarros de duraznos, cremas, harinas, etc. Es aparte de la carta, que solo tiene los productos de venta.</p>
  ${D.insErr ? '<div class="card" style="color:var(--bad);margin-bottom:12px">No se pudo leer el inventario de producción. Falta ejecutar la migración resto_migracion_insumos.sql en Supabase.</div>' : ''}
  ${bajos.length ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--warn)"><b>Hay que comprar</b>${bajos.map(i => `<div class="row"><span>${esc(i.n)}</span><b style="color:var(--bad)">${fmtQ(i.s)} ${esc(unTxt(i.u))}</b></div>`).join('')}</div>` : ''}
  <div class="stats"><div class="card stat"><span class="mut">Insumos</span><b>${ins.length}</b></div><div class="card stat"><span class="mut">Por comprar</span><b>${bajos.length}</b></div><div class="card stat"><span class="mut">Valor en bodega</span><b>${money(valor)}</b></div></div>
  <div class="cols2" style="margin-top:12px"><div style="display:grid;gap:12px;align-self:start">
    <div class="card" style="display:grid;gap:8px"><b>Agregar insumo</b>
      <input id="i-n" data-keep autocomplete="off" placeholder="Nombre (ej. Mermelada de frambuesa)" value="${fv('i-n')}">
      <label class="mut">Se mide en<select id="i-u" data-keep>${UNIDADES.map(([k, n]) => `<option value="${k}" ${(S.f['i-u'] || 'un') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <input id="i-s" data-keep inputmode="decimal" placeholder="Cantidad que tienes ahora (opcional)" value="${fv('i-s')}">
      <input id="i-min" data-keep inputmode="decimal" placeholder="Avisar cuando quede (opcional)" value="${fv('i-min')}">
      <button class="btn-ok" data-act="insadd">Agregar insumo</button></div>
    <div class="card" style="display:grid;gap:8px;border:2px solid var(--gold)"><b>📷 Escanear factura de compra</b>
      <p class="mut" style="margin:0">Saca una foto a la factura o boleta (o sube el PDF). La IA lee el proveedor, el número y cada producto; tú revisas y recién ahí se suma al stock.</p>
      ${S.facLee ? '<p style="margin:0"><b>Leyendo la factura…</b> <span class="mut">puede tardar unos segundos</span></p>' : `<label class="btn" style="cursor:pointer;text-align:center">📷 Escanear factura<input type="file" accept="image/*,application/pdf" hidden data-factura="1"></label>`}</div>
    <div class="card" style="display:grid;gap:8px"><b>Registrar compra a mano</b>
      <label class="mut">Insumo<select id="c-ins" data-keep><option value="">Elige el insumo…</option>${ins.map(i => `<option value="${i.id}" ${S.f['c-ins'] === i.id ? 'selected' : ''}>${esc(i.n)} (${esc(unTxt(i.u))})</option>`).join('')}</select></label>
      <input id="c-q" data-keep inputmode="decimal" placeholder="Cantidad comprada" value="${fv('c-q')}">
      <input id="c-m" data-keep type="number" inputmode="numeric" min="1" placeholder="Total pagado ($)" value="${fv('c-m')}">
      <label class="mut">Documento<select id="c-tipo" data-keep>${GTIPOS.map(x => `<option ${x === tipo ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      ${tipo !== 'Sin documento' ? `<input id="c-num" data-keep inputmode="numeric" autocomplete="off" placeholder="Número de ${tipo.toLowerCase()}" value="${fv('c-num')}">` : ''}
      <input id="c-prov" data-keep autocomplete="off" placeholder="Proveedor" value="${fv('c-prov')}">
      <label class="mut">Se pagó con<select id="c-pago" data-keep><option value="otro" ${S.f['c-pago'] !== 'caja' ? 'selected' : ''}>Otro medio (no sale de la caja)</option><option value="caja" ${S.f['c-pago'] === 'caja' ? 'selected' : ''}>Dinero de la caja${D.turno ? '' : ' (la caja está cerrada)'}</option></select></label>
      ${S.f['c-pago'] === 'caja' ? '<p class="mut" style="margin:0">También quedará anotado como gasto de la caja, con su boleta o factura.</p>' : ''}
      <button class="btn-ok" data-act="inscompra">Registrar compra</button></div></div>
  <div style="display:grid;gap:12px"><div class="card"><b>Insumos</b><p class="mut" style="margin:4px 0 6px">Escribe una cantidad y usa "Usó" cuando se gasta en producción, "Merma" si se pierde o vence, y "Contar" para fijar lo que realmente hay.</p>
    ${buscaHTML('q-prod', 'Buscar insumo…')}${filtra(ins, 'q-prod').map(i => `<div class="row"><div>${esc(i.n)}<div class="mut">Hay <b style="color:${i.s <= i.sm ? 'var(--bad)' : 'inherit'}">${fmtQ(i.s)} ${esc(unTxt(i.u))}</b>${i.sm ? ' · avisar en ' + fmtQ(i.sm) : ''}${i.cu != null ? ' · última compra ' + money(i.cu) + ' por ' + esc(i.u) : ''}</div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><input id="iq-${i.id}" data-keep inputmode="decimal" placeholder="Cant." style="width:80px" value="${fv('iq-' + i.id)}"><button class="btn-line" data-act="insuso" data-id="${i.id}">Usó</button><button class="btn-line" data-act="insmerma" data-id="${i.id}">Merma</button><button class="btn-line" data-act="inscont" data-id="${i.id}">Contar</button><button class="btn-line" data-act="insmin" data-id="${i.id}">Mín.</button><button class="btn-bad" data-act="insoff" data-id="${i.id}">Quitar</button></div></div>`).join('') || '<p class="mut" style="margin-top:8px">Aún no hay insumos. Agrega el primero.</p>'}</div>
    <div class="card"><b>Movimientos</b>${D.insmov.slice(0, 60).map(m => `<div class="row"><div>${esc(nm2(m.iid))} · <b>${MOTIVO[m.mo] || esc(m.mo)}</b><div class="mut">${hora(m.t)} · ${esc(m.por)}${m.td ? ' · ' + esc(m.td) + (m.nd ? ' N° ' + esc(m.nd) : '') : ''}${m.pv ? ' · ' + esc(m.pv) : ''}${m.caja ? ' · pagado desde caja' : ''}${m.nota ? ' · ' + esc(m.nota) : ''}</div></div><div style="text-align:right"><b style="color:${m.d < 0 ? 'var(--bad)' : 'var(--ok)'}">${m.d > 0 ? '+' : ''}${fmtQ(m.d)} ${esc(unTxt(un2(m.iid)))}</b>${m.ct ? '<div class="mut">' + money(m.ct) + '</div>' : ''}</div></div>`).join('') || '<p class="mut" style="margin-top:8px">Aún no hay movimientos.</p>'}</div></div></div>`;
}

/* ---- Compras y recetas: recetas con descuento automático, proveedores, órdenes de compra, vencimientos, conteo guiado ---- */
const diasPara = f => f ? Math.round((new Date(f + 'T12:00:00') - new Date(hoyIso() + 'T12:00:00')) / 86400000) : null;
const vencen = () => ((D && D.insumos) || []).filter(i => i.on && i.v && diasPara(i.v) <= 7 && i.s > 0);
const sugerido = i => Math.max(1, Math.ceil((i.sm || 1) * 2 - i.s));
function ocTexto(o) { return 'Pedido de compra · ' + (D.name || '') + '\n' + o.items.map(x => '• ' + x.q + ' ' + x.u + ' de ' + x.n).join('\n') + (o.nota ? '\n' + o.nota : '') + '\nGracias.'; }
function abastHTML() {
  const ins = D.insumos.filter(i => i.on), menu = D.menu, bajos = bajoIns(), ven = vencen();
  const nmI = id => (D.insumos.find(i => i.id === id) || {}).n || 'Insumo', unI = id => unTxt((D.insumos.find(i => i.id === id) || {}).u || 'un');
  const conRec = menu.filter(m => D.recetas.some(r => r.m === m.id));
  const oc = o => { const pv = D.provs.find(p => p.n === o.pv) || {}, tx = encodeURIComponent(ocTexto(o)), tel = String(pv.tel || '').replace(/\D/g, '');
    return `<div class="row" style="align-items:flex-start"><div><b>${esc(o.pv)}</b> · <span class="pill">${o.est}</span><div class="mut">${hora(o.t)} · ${o.items.map(x => esc(x.q + ' ' + x.u + ' ' + x.n)).join(', ')}</div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${o.est === 'pendiente' ? `${tel ? `<a class="btn-line" target="_blank" rel="noopener" href="https://wa.me/${tel}?text=${tx}">WhatsApp</a>` : ''}${pv.mail ? `<a class="btn-line" href="mailto:${esc(pv.mail)}?subject=${encodeURIComponent('Pedido de compra · ' + (D.name || ''))}&body=${tx}">Correo</a>` : ''}<button class="btn-ok" data-act="ocrec" data-id="${o.id}">Recibida</button><button class="btn-line" data-act="ocanu" data-id="${o.id}">Anular</button>` : ''}</div></div>`; };
  return `<h2>Compras y recetas</h2>
  ${ven.length ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--bad)"><b>Por vencer o vencidos</b>${ven.map(i => `<div class="row"><span>${esc(i.n)} · ${fmtQ(i.s)} ${esc(unTxt(i.u))}</span><b style="color:var(--bad)">${diasPara(i.v) < 0 ? 'vencido hace ' + (-diasPara(i.v)) + ' d' : diasPara(i.v) === 0 ? 'vence hoy' : 'vence en ' + diasPara(i.v) + ' d'}</b></div>`).join('')}</div>` : ''}
  <div class="cols2"><div style="display:grid;gap:12px;align-self:start">
    <div class="card" style="display:grid;gap:8px"><b>Orden de compra</b>
      ${bajos.length ? `<p class="mut" style="margin:0">Con lo que está bajo el mínimo: ${bajos.map(i => esc(i.n)).join(', ')}.</p>` : '<p class="mut" style="margin:0">No hay insumos bajo el mínimo. Igual puedes armar una orden.</p>'}
      <label class="mut">Proveedor<select id="oc-pv" data-keep><option value="">Elige proveedor…</option>${D.provs.map(p => `<option ${S.f['oc-pv'] === p.n ? 'selected' : ''}>${esc(p.n)}</option>`).join('')}</select></label>
      <button class="btn-ok" data-act="ocnueva" ${bajos.length ? '' : 'disabled'}>Crear orden con lo que falta</button>
      ${D.ocs.length ? D.ocs.slice(0, 15).map(oc).join('') : ''}</div>
    <div class="card" style="display:grid;gap:8px"><b>Proveedores</b>
      <input id="pv-n" data-keep autocomplete="off" placeholder="Nombre del proveedor" value="${fv('pv-n')}">
      <input id="pv-t" data-keep inputmode="tel" placeholder="Teléfono (con 56…) para WhatsApp" value="${fv('pv-t')}">
      <input id="pv-m" data-keep type="email" placeholder="Correo (opcional)" value="${fv('pv-m')}">
      <button class="btn-ok" data-act="pvadd">Agregar proveedor</button>
      ${D.provs.map(p => `<div class="row"><div>${esc(p.n)}<div class="mut">${esc(p.tel)}${p.mail ? ' · ' + esc(p.mail) : ''}</div></div><button class="btn-bad" data-act="pvdel" data-id="${p.id}">Quitar</button></div>`).join('')}</div>
    <div class="card" style="display:grid;gap:8px"><b>Receta de un producto</b><p class="mut" style="margin:0">Cada vez que se venda el producto se descuenta solo lo que gasta de cada insumo.</p>
      <label class="mut">Producto<select id="r-m" data-keep><option value="">Elige el producto…</option>${menu.map(m => `<option value="${m.id}" ${S.f['r-m'] === m.id ? 'selected' : ''}>${esc(m.n)}</option>`).join('')}</select></label>
      <label class="mut">Insumo<select id="r-i" data-keep><option value="">Elige el insumo…</option>${ins.map(i => `<option value="${i.id}" ${S.f['r-i'] === i.id ? 'selected' : ''}>${esc(i.n)} (${esc(unTxt(i.u))})</option>`).join('')}</select></label>
      <input id="r-q" data-keep inputmode="decimal" placeholder="Cantidad por cada unidad vendida" value="${fv('r-q')}">
      <button class="btn-ok" data-act="recadd">Agregar a la receta</button>
      ${conRec.map(m => `<div style="border-top:1px solid var(--line,#ddd);padding-top:6px"><b>${esc(m.n)}</b>${D.recetas.filter(r => r.m === m.id).map(r => `<div class="row"><span>${fmtQ(r.q)} ${esc(unI(r.i))} de ${esc(nmI(r.i))}</span><button class="btn-line" data-act="recdel" data-id="${r.id}">Quitar</button></div>`).join('')}</div>`).join('')}</div></div>
  <div style="display:grid;gap:12px"><div class="card"><b>Conteo físico guiado</b><p class="mut" style="margin:4px 0 6px">Recorre la bodega y escribe lo que realmente hay. Los insumos que dejes en blanco no se tocan. Al aplicar, el sistema ajusta las diferencias y las deja registradas.</p>
    ${ins.map(i => `<div class="row"><div>${esc(i.n)}<div class="mut">Sistema: ${fmtQ(i.s)} ${esc(unTxt(i.u))}${i.v ? ' · vence ' + esc(i.v) : ''}</div></div><div style="display:flex;gap:6px;align-items:center"><input id="cg-${i.id}" data-keep inputmode="decimal" placeholder="Hay…" style="width:84px" value="${fv('cg-' + i.id)}"><button class="btn-line" data-act="insvence" data-id="${i.id}" title="Fecha de vencimiento">Vence</button></div></div>`).join('') || '<p class="mut">Sin insumos.</p>'}
    ${ins.length ? '<button class="btn-ok" style="margin-top:8px;width:100%" data-act="cgapl">Aplicar conteo</button>' : ''}</div></div></div>`;
}

/* ---- Resumen del dueño: períodos, comparación con el período anterior, Excel, PDF, respaldo y envío ---- */
const RSP = { hoy: 'Hoy', ayer: 'Ayer', '7': 'Últimos 7 días', '30': 'Últimos 30 días', mes: 'Este mes' };
function rsRango(p) {
  const a = new Date(); a.setHours(0, 0, 0, 0); let d0 = new Date(a), d1 = new Date(a); d1.setDate(d1.getDate() + 1);
  if (p === 'ayer') { d0.setDate(d0.getDate() - 1); d1 = new Date(a); }
  else if (p === '7') d0.setDate(d0.getDate() - 6);
  else if (p === '30') d0.setDate(d0.getDate() - 29);
  else if (p === 'mes') d0.setDate(1);
  const ms = d1 - d0, p1 = new Date(d0), p0 = new Date(+d0 - ms);
  return { d0, d1, p0, p1 };
}
async function rsTraer(d0, d1) {
  const q = (t, extra) => sb.from(t).select('*').eq('local_id', D.id).gte('created_at', d0.toISOString()).lt('created_at', d1.toISOString()).order('created_at').limit(20000);
  const [cu, ga, im, ab] = await Promise.all([q('resto_cuentas'), q('resto_gastos'), q('resto_insumo_mov'), q('resto_tortas_abonos')]);
  if (cu.error) throw new Error(cu.error.message);
  return { cu: cu.data || [], ga: (ga.data) || [], im: ((im.data) || []).filter(m => m.motivo === 'compra' && !m.pagado_caja), ab: ((ab && ab.data) || []).filter(a => !a.anulado) };
}
function rsAgg(x) {
  let venta = x.cu.reduce((a, c) => a + (+c.total || 0), 0); const prop = x.cu.reduce((a, c) => a + (+c.propina || 0) + (+c.propina_efec || 0) + (+c.propina_tarj || 0), 0),
    desc = x.cu.reduce((a, c) => a + (+c.descuento || 0), 0), gasto = x.ga.filter(g => g.tipo !== 'Propina pagada').reduce((a, g) => a + (+g.monto || 0), 0) + x.im.reduce((a, m) => a + (+m.costo_total || 0), 0);
  const pop = {}, pg = {}, mp = {};
  x.cu.forEach(c => { (c.items || []).forEach(i => { pop[i.n] = (pop[i.n] || 0) + (+i.q || 0); }); const g = c.garzon || '(sin garzón)'; pg[g] = (pg[g] || 0) + (+c.total || 0); mp[c.metodo || '—'] = (mp[c.metodo || '—'] || 0) + (+c.total || 0); });
  /* Abonos de tortas (incluye tortas pagadas completas por adelantado): son ingresos y suman a las ventas */
  const abT = (x.ab || []).reduce((a, b) => a + (+b.monto || 0), 0);
  (x.ab || []).forEach(b => { const q = partesAb({ m: +b.monto || 0, met: b.metodo, pef: b.pago_efec || 0 }); [['Efectivo', q.ef], ['Tarjeta', q.tj], ['Transferencia', q.tr]].forEach(([k, v]) => { if (v) mp[k] = (mp[k] || 0) + v; }); });
  if (abT) pg['Abonos de tortas (caja)'] = (pg['Abonos de tortas (caja)'] || 0) + abT;
  venta += abT;
  return { venta, abT, prop, desc, gasto, n: x.cu.length, tk: x.cu.length ? Math.round((venta - abT) / x.cu.length) : 0, util: venta - gasto, pop, pg, mp };
}
async function rsCargar() {
  const p = S.rsp || 'hoy', r = rsRango(p); S.rs = 'cargando'; render();
  try { const [c, a] = await Promise.all([rsTraer(r.d0, r.d1), rsTraer(r.p0, r.p1)]); S.rs = { p, cur: c, ant: a, A: rsAgg(c), B: rsAgg(a), t: Date.now() }; }
  catch (e) { S.rs = { err: e.message }; }
  render();
}
const rsVar = (a, b) => b ? ((a - b) / b * 100) : null;
const rsVarTxt = (a, b, malo) => { const v = rsVar(a, b); if (v === null) return a ? '<span class="mut">nuevo</span>' : ''; const up = v >= 0, bien = malo ? !up : up; return `<span style="color:${bien ? 'var(--ok)' : 'var(--bad)'}">${up ? '▲' : '▼'} ${Math.abs(Math.round(v))}%</span>`; };
function rsTexto() {
  const r = S.rs, A = r.A, B = r.B, top = Object.entries(A.pop).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const v = (a, b) => { const x = rsVar(a, b); return x === null ? '' : ' (' + (x >= 0 ? '+' : '') + Math.round(x) + '% vs período anterior)'; };
  return 'Resumen · ' + (D.name || '') + ' · ' + RSP[r.p] + '\nVentas: ' + money(A.venta) + v(A.venta, B.venta) + '\nCuentas: ' + A.n + ' · Ticket promedio: ' + money(A.tk) + '\nPropinas: ' + money(A.prop) + '\nDescuentos: ' + money(A.desc) + '\nGastos y compras: ' + money(A.gasto) + '\nResultado aprox.: ' + money(A.util) + (top.length ? '\nMás vendidos: ' + top.map(([k, q]) => k + ' (' + q + ')').join(', ') : '');
}
function rsExcel() {
  const r = S.rs, q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const t = '﻿Fecha;Mesa;Garzón;Método;Venta;Descuento;Propina;Detalle\n' + r.cur.cu.map(c => [new Date(c.created_at).toLocaleString('es-CL'), q(nm(+c.mesa)), q(c.garzon), q(c.metodo), c.total, c.descuento || 0, (+c.propina || 0) + (+c.propina_efec || 0) + (+c.propina_tarj || 0), q((c.items || []).map(i => i.q + '× ' + i.n).join(', '))].join(';')).join('\n')
    + (r.cur.ab || []).map(b => { const t = (L().tortas || []).find(x => x.id === b.torta_id); return '\n' + [new Date(b.created_at).toLocaleString('es-CL'), q('Torta'), q(b.recibido_por), q(b.metodo), b.monto, 0, 0, q('Abono torta' + (t ? ': ' + t.cli + ' · ' + t.desc : ''))].join(';'); }).join('');
  bajar(t, 'text/csv;charset=utf-8', 'ventas_' + (D.name || 'local').replace(/\W+/g, '_') + '_' + r.p + '.csv');
}
function bajar(txt, tipo, nombre) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: tipo })); a.download = nombre; document.body.appendChild(a); a.click(); a.remove(); }
async function respaldo() {
  const tablas = ['resto_locales', 'resto_menu', 'resto_garzones', 'resto_cocineras', 'resto_insumos', 'resto_recetas', 'resto_proveedores', 'resto_ordenes_compra', 'resto_cuentas', 'resto_gastos', 'resto_insumo_mov', 'resto_turnos', 'resto_tortas', 'resto_tortas_abonos'];
  const out = { local: D.name, fecha: new Date().toISOString(), version: 1, tablas: {} };
  for (const t of tablas) {
    const r = await sb.from(t).select('*').eq(t === 'resto_locales' ? 'id' : 'local_id', D.id).limit(50000);
    if (r.error) { out.tablas[t] = { error: r.error.message }; continue; }
    out.tablas[t] = (r.data || []).map(x => { const y = { ...x }; delete y.pin; delete y.admin_pin; delete y.pin_hash; return y; });
  }
  bajar(JSON.stringify(out, null, 1), 'application/json', 'respaldo_' + (D.name || 'local').replace(/\W+/g, '_') + '_' + fechaIso(new Date()) + '.json');
}
function resumenHTML() {
  const r = S.rs, p = S.rsp || 'hoy';
  const bar = `<div class="noimp" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">${Object.entries(RSP).map(([k, n]) => `<button class="${p === k ? 'btn' : 'btn-line'}" data-act="rsp" data-p="${k}">${n}</button>`).join('')}</div>`;
  const resp = `<div class="card noimp" style="margin-top:12px"><b>Respaldo</b><p class="mut" style="margin:4px 0 8px">Descarga una copia de toda la información del local (carta, cuentas, gastos, inventario). Guárdala en tu computador o en tu correo. No incluye los PIN.</p><button class="btn-line" data-act="respaldo">Descargar respaldo</button></div>`;
  if (!r || r === 'cargando') return `<h2>Resumen del dueño</h2>${bar}<p class="mut">${r === 'cargando' ? 'Cargando…' : 'Elige un período.'}</p>${resp}`;
  if (r.err) return `<h2>Resumen del dueño</h2>${bar}<div class="card" style="color:var(--bad)">No se pudo cargar: ${esc(r.err)}</div>${resp}`;
  const A = r.A, B = r.B, top = Object.entries(A.pop).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const st = (t, a, b, f, d, malo) => `<div class="card stat"><span class="mut">${t}</span><b>${f(a)}</b><small>${rsVarTxt(a, b, malo)}</small><small class="mut stat-x">${d}</small></div>`;
  const lista = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="row"><span>${esc(k)}</span><b>${money(v)}</b></div>`).join('') || '<p class="mut">Sin datos.</p>';
  return `<h2>Resumen del dueño · ${RSP[r.p]}</h2>${bar}
  <div class="stats">${st('Ventas', A.venta, B.venta, money, 'Lo que vendió el local, con abonos de tortas y sin propinas.')}${st('Cuentas', A.n, B.n, x => x, 'Cobros ya pagados, de mesas y de mostrador.')}${st('Ticket promedio', A.tk, B.tk, money, 'Lo que gasta en promedio cada cuenta, sin propinas ni abonos de tortas.')}${st('Propinas', A.prop, B.prop, money, 'Dinero de los garzones, no es venta del local.')}${st('Descuentos', A.desc, B.desc, money, 'Lo que se rebajó a los clientes. Ya está restado de las ventas.', true)}${st('Gastos y compras', A.gasto, B.gasto, money, 'Gastos de caja más compras de insumos.', true)}${st('Resultado aprox.', A.util, B.util, money, 'Ventas menos gastos y compras.')}</div>
  <p class="mut" style="margin:6px 0">Las flechas comparan con el período anterior de igual duración. El resultado es ventas menos gastos de caja y compras de insumos; no incluye sueldos ni arriendo.</p>
  <div class="cols"><div class="card"><b>Más vendidos</b>${top.map(([k, v]) => `<div class="row"><span>${esc(k)}</span><b>${v}</b></div>`).join('') || '<p class="mut">Sin datos.</p>'}</div>
  <div class="card"><b>Por forma de pago</b><p class="mut" style="margin:2px 0 6px">Solo ventas, sin propinas.</p>${lista(A.mp)}<b style="display:block;margin-top:12px">Por garzón</b><p class="mut" style="margin:2px 0 6px">Ventas de cada garzón, sin propinas.</p>${lista(A.pg)}</div></div>
  <div class="card noimp" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn-line" data-act="rsxls">Descargar Excel</button><button class="btn-line" data-act="rspdf">Imprimir / guardar PDF</button><button class="btn-line" data-act="rswa">Enviar por WhatsApp</button><a class="btn-line" href="mailto:?subject=${encodeURIComponent('Resumen · ' + (D.name || ''))}&body=${encodeURIComponent(rsTexto())}">Enviar por correo</a></div>${resp}`;
}
function invHTML() {
  const l = L(), bajos = bajoStock();
  const nuevo = S.nuevo ? `<div class="card" style="margin-bottom:12px;display:grid;gap:8px;border:2px solid var(--warn)"><b>Código nuevo: ${esc(S.nuevo.cb)}</b>
    <p class="mut">Ese código no está en tu carta. Completa los datos para crear el producto y registrar su primera entrada.</p>
    <input id="nn" data-keep placeholder="Nombre del producto" value="${fv('nn')}">
    <input id="nc" data-keep placeholder="Categoría (Bebidas, Pasteles…)" list="cl2" value="${fv('nc')}"><datalist id="cl2">${[...new Set(l.menu.map(i => i.c))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    <input id="np" data-keep type="number" inputmode="numeric" min="0" placeholder="Precio de venta" value="${fv('np')}">
    <input id="nq" data-keep type="number" inputmode="numeric" min="0" placeholder="Cantidad que ingresa" value="${fv('nq')}">
    <label class="mut">Se prepara en<select id="ne" data-keep><option value="cocina" ${S.f.ne !== 'cafeteria' ? 'selected' : ''}>Cocina</option><option value="cafeteria" ${S.f.ne === 'cafeteria' ? 'selected' : ''}>Cafetería</option></select></label>
    <div style="display:flex;gap:8px"><button class="btn-ok" data-act="crearcb">Crear y registrar entrada</button><button class="btn-line" data-act="cancelcb">Cancelar</button></div></div>` : '';
  const bajosF = filtra(bajos, 'q-inv'), reps = repetidos();
  const borrarBtn = i => esAdm() ? `<button class="btn-bad" data-act="invdel" data-id="${i.id}" title="Borrar el producto de la carta y del inventario">🗑 Borrar</button>` : '';
  const repCard = reps.length ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--bad)"><b>Productos repetidos (${reps.length})</b><p class="mut" style="margin:2px 0 6px">Estos productos están ingresados más de una vez con el mismo nombre. Deja uno solo y borra los demás con "🗑 Borrar".</p>${reps.map(g => `<div style="border-top:1px solid var(--line);padding-top:6px;margin-top:6px"><b>${esc(g[0].n)}</b>${g.map(i => `<div class="row"><div class="mut">${esc(i.c)} · ${money(i.p)} · ${i.s == null ? 'sin control de stock' : 'stock ' + i.s}${i.on ? '' : ' · agotado'} · ${i.e === 'cafeteria' ? 'Cafetería' : 'Cocina'}${i.cb ? ' · código ' + esc(i.cb) : ''}</div>${borrarBtn(i)}</div>`).join('')}</div>`).join('')}</div>` : '';
  const repIds = new Set(reps.flat().map(i => i.id));
  return `<h2>Inventario</h2><div class="fijo">${buscaHTML('q-inv', 'Buscar producto en el inventario…')}</div>${repCard}${bajosF.length ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--warn)"><b>Stock bajo o agotado</b><p class="mut" style="margin:2px 0 4px">Escribe la cantidad que ingresa y toca "+ Entrada" para sumarla al stock.</p>${bajosF.map(i => `<div class="row"><div>${esc(i.n)}<div class="mut">Stock <b style="color:var(--bad)">${i.s}</b>${i.sm ? ' · mínimo ' + i.sm : ''}</div></div><div style="display:flex;gap:6px;align-items:center"><input id="sqb-${i.id}" data-keep type="number" inputmode="numeric" min="1" placeholder="Cant." aria-label="Cantidad que ingresa" style="width:80px" value="${fv('sqb-' + i.id)}"><button class="btn-ok" data-act="sk_add" data-src="sqb" data-id="${i.id}">+ Entrada</button></div></div>`).join('')}</div>` : ''}
  <div class="card" style="margin-bottom:12px;display:grid;gap:8px"><b>Ingreso por código de barras</b>
    <p class="mut">Haz clic en el campo y escanea cada producto: se suma a su stock. Si el código no existe, te pide crear el producto. Cambia la cantidad para ingresar de a varias unidades.</p>
    <div style="display:flex;gap:8px"><input id="scan-inv" autocomplete="off" placeholder="Escanear código de barras…" style="flex:1"><input id="scan-q" data-keep type="number" inputmode="numeric" min="1" placeholder="Cant." style="width:80px" value="${S.f['scan-q'] === undefined ? 1 : fv('scan-q')}"></div></div>
  ${nuevo}
  <div class="card"><p class="mut" style="margin-bottom:6px">Escribe una cantidad y usa "Controlar" para empezar a llevar el stock de un producto. Cada venta lo descuenta sola. "Entrada" suma mercadería; "Contar" fija el stock real; "Mín." fija el aviso de stock bajo. El código de barras se escanea directo en el campo de cada producto.</p>
  ${filtra([...l.menu].sort(porNombre), 'q-inv').map(i => `<div class="row"><div>${esc(i.n)}${repIds.has(i.id) ? ' <b style="color:var(--bad);font-size:12px">REPETIDO</b>' : ''}<div class="mut">${esc(i.c)} · ${i.s == null ? 'sin control de stock' : 'stock <b>' + i.s + '</b>' + (i.sm ? ' · mínimo ' + i.sm : '')}${i.cb ? ' · código ' + esc(i.cb) : ''}</div></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><input id="pr-${i.id}" data-keep type="number" inputmode="numeric" min="1" placeholder="Precio" style="width:90px" value="${S.f['pr-' + i.id] === undefined ? i.p : fv('pr-' + i.id)}"><button class="btn-line" data-act="pr_set" data-id="${i.id}">Cambiar precio</button><input id="cb-${i.id}" data-keep autocomplete="off" placeholder="Código de barras" style="width:150px" value="${S.f['cb-' + i.id] === undefined ? esc(i.cb) : fv('cb-' + i.id)}"><button class="btn-line" data-act="cb_set" data-id="${i.id}">Guardar código</button>
    <input id="sq-${i.id}" data-keep type="number" inputmode="numeric" placeholder="Cant." style="width:80px" value="${fv('sq-' + i.id)}">
    ${i.s == null ? `<button class="btn" data-act="sk_set" data-id="${i.id}">Controlar</button>` : `<button class="btn-ok" data-act="sk_add" data-id="${i.id}">+ Entrada</button><button class="btn-line" data-act="sk_set" data-id="${i.id}">Contar</button><button class="btn-line" data-act="sk_min" data-id="${i.id}">Mín.</button><button class="btn-bad" data-act="sk_off" data-id="${i.id}" title="Deja de controlar el stock (el producto sigue en la carta)">Quitar stock</button>`}${borrarBtn(i)}</div></div>`).join('') || '<p class="mut">Sin productos.</p>'}</div>`;
}
/* ---------- Ventas de tortas: encargos con abonos, datos del cliente y calendario de entregas ---------- */
const TMET = ['Efectivo', 'Tarjeta', 'Transferencia'];
const tAbonado = t => t.abonos.filter(a => !a.anul).reduce((s, a) => s + a.m, 0);
const tSaldo = t => Math.max(0, t.precio - tAbonado(t));
const diaTorta = t => fechaIso(new Date(t.ent));
const horaTorta = t => new Date(t.ent).toTimeString().slice(0, 5);
const fonoWa = f => { const d = String(f || '').replace(/\D/g, ''); return d.length === 9 ? '56' + d : d.length >= 11 ? d : ''; };
const lblDia = d => { const m = fechaIso(new Date(Date.now() + 864e5)); return (d === hoyIso() ? 'Hoy · ' : d === m ? 'Mañana · ' : '') + new Date(d + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' }); };
const tMetSel = (id, cur) => `<select id="${id}" data-keep>${TMET.map(m => `<option ${cur === m ? 'selected' : ''}>${m}</option>`).join('')}<option value="Mixto" ${cur === 'Mixto' ? 'selected' : ''}>Mixto (efectivo + tarjeta)</option></select>`;
/* Pago mixto en tortas: una parte en efectivo y el resto con tarjeta (abonos y saldo) */
const tMixHTML = (idE, idTj, total) => { const e = Math.round(+S.f[idE] || 0), ok = e > 0 && e < total; return `<label class="mut">¿Cuánto paga en efectivo?<input id="${idE}" data-keep type="number" inputmode="numeric" min="1" placeholder="Parte en efectivo" value="${fv(idE)}"></label><div class="total" style="margin:0"><span>El resto va con tarjeta</span><span id="${idTj}" data-total="${total}" style="${ok ? '' : 'color:var(--bad)'}">${ok ? money(total - e) : '—'}</span></div>`; };
function tMixAct(idE, idTj) { const x = $('#' + idTj); if (!x) return; const total = +x.dataset.total, e = Math.round(+S.f[idE] || 0), ok = e > 0 && e < total; x.textContent = ok ? money(total - e) : '—'; x.style.color = ok ? '' : 'var(--bad)'; }
const tMixMal = (met, e, total) => met === 'Mixto' && !(e > 0 && e < total);
const partesAb = a => { if (a.met === 'Mixto') { const e = Math.min(a.m, a.pef || 0); return { ef: e, tj: a.m - e, tr: 0 }; } return a.met === 'Efectivo' ? { ef: a.m, tj: 0, tr: 0 } : a.met === 'Tarjeta' ? { ef: 0, tj: a.m, tr: 0 } : { ef: 0, tj: 0, tr: a.m }; };
const abTxt = a => a.met === 'Mixto' ? 'Mixto (' + money(a.pef) + ' efectivo + ' + money(a.m - a.pef) + ' tarjeta)' : a.met;
function tortaFormHTML(l) {
  const ed = S.ted ? l.tortas.find(x => x.id === S.ted) : null, hoyS = hoyIso();
  return `<div class="card" style="display:grid;gap:8px;align-self:start"><b>${ed ? 'Editar encargo' : 'Nuevo encargo de torta'}</b>
    <input id="tn" data-keep placeholder="Nombre del cliente" value="${fv('tn')}">
    <input id="tt" data-keep type="tel" inputmode="tel" placeholder="Teléfono (ej. 9 1234 5678)" value="${fv('tt')}">
    <input id="td" data-keep placeholder="Torta (sabor, tamaño, dedicatoria…)" value="${fv('td')}">
    <label class="mut">Fecha de entrega<input id="tf" data-keep type="date" value="${esc(S.f.tf || hoyS)}"></label>
    <label class="mut">Hora de entrega<input id="th" data-keep type="time" value="${fv('th')}"></label>
    <label class="mut">Precio total de la torta<input id="tp" data-keep type="number" inputmode="numeric" min="1" placeholder="$" value="${fv('tp')}"></label>
    ${ed ? '' : `<label class="mut">Abono inicial (opcional)<input id="ta" data-keep type="number" inputmode="numeric" min="0" placeholder="$ 0" value="${fv('ta')}"></label>
    <label class="mut">Forma de pago del abono${tMetSel('tam', S.f.tam)}</label>
    ${S.f.tam === 'Mixto' ? tMixHTML('tae', 'tae-tj', Math.round(+S.f.ta || 0)) : ''}`}
    <input id="tnota" data-keep placeholder="Nota (sin gluten, retira otra persona…)" value="${fv('tnota')}">
    <button class="btn" data-act="tqcrear">${ed ? 'Guardar cambios' : 'Guardar encargo'}</button>${ed ? '<button class="btn-line" data-act="tqedno">Cancelar edición</button>' : ''}</div>`;
}
function tortaCardHTML(t) {
  const ab = tAbonado(t), sal = tSaldo(t), w = fonoWa(t.tel), vivos = t.abonos.filter(a => !a.anul), caja = cajaAbierta();
  let acc;
  if (S.tabo === t.id) acc = `<div class="card" style="margin-top:10px;background:#f0fdf4;display:grid;gap:8px"><b>Nuevo abono</b>
      <label class="mut">Monto (saldo actual ${money(sal)})<input id="tab-m" data-keep type="number" inputmode="numeric" min="1" max="${sal}" value="${fv('tab-m')}"></label>
      <label class="mut">Forma de pago${tMetSel('tab-mt', S.f['tab-mt'])}</label>
      ${S.f['tab-mt'] === 'Mixto' ? tMixHTML('tab-e', 'tab-tj', Math.round(+S.f['tab-m'] || 0)) : ''}
      ${caja ? '' : '<p class="mut" style="color:var(--bad);margin:0">La caja está cerrada: hay que abrirla para recibir un abono.</p>'}
      <div style="display:flex;gap:8px"><button class="btn-ok" style="flex:1" data-act="tqabok" data-id="${t.id}" ${caja ? '' : 'disabled'}>Guardar abono</button><button class="btn-line" data-act="tqabno">Cancelar</button></div></div>`;
  else if (S.tret === t.id) { const met = S.f['tr-mt'] || 'Efectivo';
    acc = `<div class="card" style="margin-top:10px;background:#fefce8;display:grid;gap:8px"><b>${sal ? 'Cobrar el saldo y entregar' : 'Entregar torta (ya pagada)'}</b>
      ${sal ? `<div class="total" style="margin:0"><span>Saldo a pagar</span><span>${money(sal)}</span></div>
      <label class="mut">Forma de pago${tMetSel('tr-mt', met)}</label>
      ${met === 'Mixto' ? tMixHTML('tr-e', 'tr-tj', sal) : ''}
      ${met === 'Efectivo' || met === 'Mixto' ? `<label class="mut">Efectivo recibido<input id="tr-rc" data-keep type="number" inputmode="numeric" min="0" placeholder="¿Con cuánto paga${met === 'Mixto' ? ' en efectivo' : ''}?" value="${fv('tr-rc')}"></label>
      <div class="total" style="margin:0"><span>Vuelto a entregar</span><span id="tr-vuelto" data-saldo="${met === 'Mixto' ? Math.round(+S.f['tr-e'] || 0) : sal}">—</span></div>` : `<div class="mut">Cobra ${money(sal)} ${met === 'Tarjeta' ? 'en el terminal de tarjeta' : 'y confirma que la transferencia llegó'} antes de entregar.</div>`}` : ''}
      ${sal && !caja ? '<p class="mut" style="color:var(--bad);margin:0">La caja está cerrada: hay que abrirla para cobrar el saldo.</p>' : ''}
      <div style="display:flex;gap:8px"><button class="btn-ok" style="flex:1" data-act="tqretok" data-id="${t.id}" ${!sal || caja ? '' : 'disabled'}>Confirmar entrega</button><button class="btn-line" data-act="tqretno">Volver</button></div></div>`; }
  else acc = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${sal ? `<button class="btn-line" data-act="tqabrir" data-id="${t.id}">+ Abono</button>` : ''}<button class="btn-ok" data-act="tqretabrir" data-id="${t.id}">${sal ? 'Retirar y cobrar saldo' : 'Entregar torta'}</button><button class="btn-line" data-act="tqedit" data-id="${t.id}">Editar</button>${esAdm() ? `<button class="btn-bad" data-act="tqcancel" data-id="${t.id}">Cancelar encargo</button>` : ''}</div>`;
  return `<div class="card" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div style="min-width:0"><b>${esc(horaTorta(t))} · ${esc(t.cli)}</b><div>${esc(t.desc)}</div>
      <div class="mut">${t.tel ? `<a href="tel:${esc(t.tel)}">${esc(t.tel)}</a>${w ? ` · <a href="https://wa.me/${w}" target="_blank" rel="noopener">WhatsApp</a>` : ''}` : 'Sin teléfono'}${t.nota ? ' · ' + esc(t.nota) : ''}</div></div>
    <div style="text-align:right"><div class="mut">Total ${money(t.precio)}</div><div class="mut">Abonado ${money(ab)}</div><b style="color:${sal ? 'var(--bad)' : 'var(--ok)'}">${sal ? 'Saldo ' + money(sal) : 'Pagada'}</b></div></div>
    ${vivos.map(a => `<div class="mut" style="margin-top:4px;display:flex;justify-content:space-between;gap:8px;align-items:center"><span>Abono ${money(a.m)} · ${esc(abTxt(a))} · ${hora(a.t)}${a.por ? ' · ' + esc(a.por) : ''}</span>${esAdm() ? `<button class="btn-line" style="padding:2px 8px;font-size:.8rem" data-act="tqabanul" data-id="${a.id}">Anular</button>` : ''}</div>`).join('')}${acc}</div>`;
}
/* Encargos de torta que dejó el asistente de WhatsApp (por confirmar). Se cargan solo al abrir esta pestaña. */
function waSolHTML() {
  if (S.wsol === undefined) { S.wsol = null; sb.from('resto_wa_solicitudes').select('id,tipo,telefono,nombre,descripcion,entrega_at,nota,created_at').eq('local_id', D.id).eq('estado', 'nueva').order('created_at').limit(30)
    .then(r => { S.wsol = r && !r.error ? (r.data || []).filter(x => (x.tipo || 'torta') === 'torta') : []; if (S.view === 'tortas' && S.wsol.length) render(); }, () => { S.wsol = []; }); }
  if (!S.wsol || !S.wsol.length) return '';
  const f = t => t ? new Date(t).toLocaleString('es-CL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'sin fecha';
  return `<div class="card" style="margin-bottom:12px;border:2px solid #25d366"><b>💬 Encargos pedidos por WhatsApp (${S.wsol.length})</b><p class="mut" style="margin:4px 0 8px">El asistente los dejó por confirmar: no tienen precio ni abono. Llama o escribe al cliente, y toca "Pasar a encargo" para completarlo en el formulario.</p>
    ${S.wsol.map(s => `<div class="row" style="align-items:flex-start;gap:8px"><div><b>${esc(s.nombre || 'Cliente')}</b> · <a href="https://wa.me/${esc(String(s.telefono || '').replace(/\D/g, ''))}" target="_blank" rel="noopener">${esc(s.telefono || '')}</a><div>${esc(s.descripcion || '')}</div><div class="mut">Retira: ${f(s.entrega_at)}${s.nota ? ' · ' + esc(s.nota) : ''}</div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button class="btn" data-act="wsol-pasar" data-id="${esc(s.id)}">Pasar a encargo</button><button class="btn-line" data-act="wsol-desc" data-id="${esc(s.id)}">Descartar</button></div></div>`).join('')}</div>`;
}
function tortasHTML() {
  const l = L();
  if (!l.tortaOk) return `<h2>Ventas de tortas</h2><div class="card"><b>Falta activar esta pestaña</b><p class="mut" style="margin:6px 0 0">Protech debe ejecutar la migración 030 en Supabase para poder guardar los encargos de tortas.</p></div>`;
  const hoyS = hoyIso(), mes = S.tcm || hoyS.slice(0, 7), sel = S.tcd || '';
  const pend = l.tortas.filter(t => t.est === 'pendiente'), porDia = {};
  pend.forEach(t => { const d = diaTorta(t); porDia[d] = (porDia[d] || 0) + 1; });
  const [Y, M] = mes.split('-').map(Number), prim = new Date(Y, M - 1, 1), nd = new Date(Y, M, 0).getDate(), off = (prim.getDay() + 6) % 7, celdas = [];
  for (let i = 0; i < off; i++) celdas.push('<span></span>');
  for (let d = 1; d <= nd; d++) { const iso = mes + '-' + String(d).padStart(2, '0'), n = porDia[iso] || 0; celdas.push(`<button class="cal-d${iso === hoyS ? ' hoy' : ''}${iso === sel ? ' sel' : ''}${n ? ' con' : ''}" data-act="tqdia" data-d="${iso}" title="${n} entrega${n === 1 ? '' : 's'}">${d}${n ? `<i>${n}</i>` : ''}</button>`); }
  const cal = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px"><button class="btn-line" data-act="tqmes" data-v="-1">←</button><b style="text-transform:capitalize">${prim.toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}</b><button class="btn-line" data-act="tqmes" data-v="1">→</button></div>
    <div class="cal-h">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(x => `<span>${x}</span>`).join('')}</div><div class="cal">${celdas.join('')}</div>
    <p class="mut" style="margin:8px 0 0">Los días con número tienen tortas por entregar. Toca un día para ver solo esas entregas.</p>${sel ? '<button class="btn-line" style="margin-top:8px;width:100%" data-act="tqdia" data-d="">Ver todas las entregas</button>' : ''}</div>`;
  const vis = (sel ? pend.filter(t => diaTorta(t) === sel) : pend).slice().sort((a, b) => +new Date(a.ent) - +new Date(b.ent)), dias = [...new Set(vis.map(diaTorta))];
  const lista = dias.map(d => `<div class="piso">${lblDia(d)}${d < hoyS ? ' · <span style="color:var(--bad)">atrasada</span>' : ''}</div>` + vis.filter(t => diaTorta(t) === d).map(tortaCardHTML).join('')).join('') || `<div class="card"><p class="mut">${sel ? 'No hay entregas ese día.' : 'No hay tortas encargadas pendientes.'}</p></div>`;
  const ret = l.tortas.filter(t => t.est === 'retirada').sort((a, b) => +new Date(b.ret || b.ent) - +new Date(a.ret || a.ent)).slice(0, 8);
  const hist = ret.length ? `<div class="piso">Retiradas recientes</div><div class="card">${ret.map(t => `<div class="row"><div>${esc(t.cli)} · ${esc(t.desc)}<div class="mut">${t.tel ? esc(t.tel) + ' · ' : ''}entregada ${hora(+new Date(t.ret || t.ent))}</div></div><b>${money(t.precio)}</b></div>`).join('')}</div>` : '';
  return `<h2>Ventas de tortas</h2>${waSolHTML()}<div class="cols"><div>${cal}${lista}${hist}</div>${tortaFormHTML(l)}</div>`;
}
function actualizaVueltoT() {
  const v = $('#tr-vuelto'); if (!v) return; const rc = S.f['tr-rc'];
  if (rc === '' || rc === undefined) { v.textContent = '—'; v.style.color = ''; return; }
  const d = Math.round(+rc) - (+v.dataset.saldo); v.textContent = d >= 0 ? money(d) : 'Faltan ' + money(-d); v.style.color = d >= 0 ? 'var(--ok)' : 'var(--bad)';
}
function resvHTML() {
  const l = L(), hoyS = hoyIso();
  const mesasOpt = ['<option value="">Sin asignar</option>'];
  for (let n = 1; n <= l.mesas; n++) mesasOpt.push(`<option value="${n}" ${String(S.f.rm) === String(n) ? 'selected' : ''}>${nm(n)}</option>`);
  for (let k = 1; k <= l.mesas2; k++) mesasOpt.push(`<option value="${100 + k}" ${String(S.f.rm) === String(100 + k) ? 'selected' : ''}>${nm(100 + k)}</option>`);
  const pend = l.reservas.filter(r => r.estado === 'pendiente'), dias = [...new Set(pend.map(r => r.fecha))];
  const ahora = new Date().toTimeString().slice(0, 5);
  return `<h2>Reservas</h2><div class="cols"><div>${dias.map(d => `<div class="piso">${d === hoyS ? 'Hoy' : new Date(d + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })}</div><div class="card">${pend.filter(r => r.fecha === d).map(r => `<div class="row"><div><b>${esc(r.hora)}</b> · ${esc(r.nombre)} · ${r.personas} pers.${d === hoyS && r.hora < ahora ? ' <span class="pill" style="background:#fee2e2;color:var(--bad)">atrasada</span>' : ''}<div class="mut">${r.mesa ? nm(r.mesa) : 'Sin mesa asignada'}${r.telefono ? ' · ' + esc(r.telefono) : ''}${r.nota ? ' · ' + esc(r.nota) : ''}</div></div><div style="display:flex;gap:6px"><button class="btn-ok" data-act="rllego" data-id="${r.id}">Llegó</button><button class="btn-bad" data-act="rcancel" data-id="${r.id}">Cancelar</button></div></div>`).join('')}</div>`).join('') || '<p class="mut">No hay reservas pendientes.</p>'}</div>
  <div class="card" style="display:grid;gap:8px;align-self:start"><b>Nueva reserva</b>
    <label class="mut">Fecha<input id="rf" data-keep type="date" value="${S.f.rf || hoyS}" min="${hoyS}"></label>
    <label class="mut">Hora<input id="rh" data-keep type="time" value="${fv('rh')}"></label>
    <label class="mut">Personas<input id="rp" data-keep type="number" inputmode="numeric" min="1" value="${S.f.rp || 2}"></label>
    <input id="rn" data-keep placeholder="Nombre" value="${fv('rn')}"><input id="rt" data-keep type="tel" inputmode="tel" placeholder="Teléfono" value="${fv('rt')}">
    <label class="mut">Mesa<select id="rm" data-keep>${mesasOpt.join('')}</select></label>
    <input id="rnota" data-keep placeholder="Nota (cumpleaños, terraza…)" value="${fv('rnota')}"><button class="btn" data-act="rcrear">Guardar reserva</button></div></div>`;
}
/* Separa cada cobro en venta y propina por forma de pago: así Ventas + Propinas = Total cobrado siempre calza */
function repartoPago(cu, abs) {
  const f = () => ({ v: 0, p: 0 }), o = { Tarjeta: f(), Efectivo: f(), Transferencia: f(), mano: 0 };
  cu.forEach(c => {
    const q = partesPago(c), mx = c.metodo === 'Mixto';
    const vE = mx ? Math.min(c.total, q.ef) : q.ef ? c.total : 0, vJ = mx ? c.total - vE : q.tj ? c.total : 0, vT = !mx && q.tr ? c.total : 0;
    o.Efectivo.v += vE; o.Efectivo.p += q.ef - vE + c.pe; o.Tarjeta.v += vJ; o.Tarjeta.p += q.tj - vJ; o.Transferencia.v += vT; o.Transferencia.p += q.tr - vT;
    if (c.metodo !== 'Mixto' && c.metodo !== 'Tarjeta') o.Tarjeta.p += c.pt;
    if (!c.pq) o.mano += c.pe;
  });
  abs.forEach(a => { const q = partesAb(a); o.Efectivo.v += q.ef; o.Tarjeta.v += q.tj; o.Transferencia.v += q.tr; });
  return o;
}
function cajaHTML() {
  const cu = L().cuentas.filter(c => hoy(c.t)); const sum = k => cu.reduce((a, c) => a + c[k], 0);
  /* Abonos de tortas: también son ingresos de dinero del día (tarjeta, efectivo o transferencia) y se muestran como ventas para cuadrar la caja */
  const abs = (L().abonosT || []).filter(a => !a.anul && hoy(a.t)).sort((a, b) => a.t - b.t), sumAb = abs.reduce((a, x) => a + x.m, 0);
  const tor = id => (L().tortas || []).find(t => t.id === id);
  const rp = repartoPago(cu, abs), fp = ['Tarjeta', 'Efectivo', 'Transferencia'].filter(k => rp[k].v || rp[k].p);
  const vCu = sum('total'), venta = vCu + sumAb, prop = sum('propina') + sum('pe') + sum('pt');
  const propTxt = fp.filter(k => rp[k].p).map(k => k + ' ' + money(rp[k].p)).join(' · ');
  const pop = {}; cu.forEach(c => c.items.forEach(i => pop[i.n] = (pop[i.n] || 0) + i.q));
  const top = Object.entries(pop).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const listaAb = abs.map(a => { const t = tor(a.tid); return `<div class="row"><div>${hora(a.t)} · ${esc(t ? t.cli : 'Torta')}${t ? ' · ' + esc(t.desc) : ''}<div class="mut">${esc(abTxt(a))}${a.por ? ' · recibió ' + esc(a.por) : ''}${t && t.precio ? (a.m >= t.precio ? ' · pagada completa' : ' · abono de ' + money(t.precio)) : ''}</div></div><b>${money(a.m)}</b></div>`; }).join('');
  const st = (t, v, d, x) => `<div class="card stat"><span class="mut">${t}</span><b>${v}</b><small class="mut">${d}</small>${x ? `<small class="mut stat-x">${x}</small>` : ''}</div>`;
  return `<h2>Ventas de hoy</h2><div class="stats">
    ${st('Ventas (incluye tortas)', money(venta), 'Lo que vendió el local. No incluye propinas.', sumAb ? `Cuentas ${money(vCu)} + abonos de tortas ${money(sumAb)}` : '')}
    ${st('Propinas', money(prop), 'Es dinero de los garzones, no es venta del local.', propTxt)}
    ${st('Total cobrado', money(venta + prop), 'Todo lo que pagaron los clientes: ventas + propinas.')}
    ${st('Cuentas cerradas', cu.length, 'Cobros ya pagados, de mesas y de mostrador. Si una mesa paga por separado, cada pago cuenta como una cuenta.', abs.length ? `+ ${abs.length} abono${abs.length > 1 ? 's' : ''} de tortas` : '')}
    ${st('Ticket promedio', money(cu.length ? vCu / cu.length : 0), 'Lo que gasta en promedio cada cuenta, sin propinas ni abonos de tortas.', cu.length ? `${money(vCu)} ÷ ${cu.length} cuenta${cu.length > 1 ? 's' : ''}` : '')}</div>
  <div class="cols"><div class="card"><b>Por forma de pago</b><p class="mut" style="margin:2px 0 6px">Cómo pagaron los clientes, separando la venta de la propina.</p>${fp.length ? `<table class="fp"><thead><tr><th></th><th>Ventas</th><th>Propinas</th><th>Total</th></tr></thead><tbody>${fp.map(k => `<tr><td>${k}</td><td>${money(rp[k].v)}</td><td>${money(rp[k].p)}</td><td><b>${money(rp[k].v + rp[k].p)}</b></td></tr>`).join('')}</tbody><tfoot><tr><td>Total</td><td>${money(venta)}</td><td>${money(prop)}</td><td>${money(venta + prop)}</td></tr></tfoot></table>
    <p class="mut" style="margin:8px 0 0">${rp.mano ? `De las propinas en efectivo, ${money(rp.mano)} los recibió el garzón en la mano y no entraron a la caja. ` : ''}Para saber cuánto efectivo debe haber en la caja, usa la pestaña Caja: ahí también se cuentan el sencillo inicial, los gastos y los retiros.</p>` : '<p class="mut" style="margin-top:8px">Aún no hay ventas hoy.</p>'}</div>
  <div class="card"><b>Más vendidos</b><p class="mut" style="margin:2px 0 6px">Los 5 productos con más unidades vendidas hoy.</p>${top.map(([k, v]) => `<div class="row"><span>${esc(k)}</span><b>${v}</b></div>`).join('') || '<p class="mut" style="margin-top:8px">Sin datos.</p>'}</div></div>
  <div class="card" style="margin-top:12px"><b>Tortas pagadas hoy (abonos y pagos completos)</b>${listaAb || '<p class="mut" style="margin-top:8px">Hoy no se han recibido pagos de tortas.</p>'}${abs.length ? `<div class="row"><span><b>Total tortas</b></span><b>${money(sumAb)}</b></div><p class="mut" style="margin:6px 0 0">El saldo que se paga al retirar una torta aparece como cuenta normal ("Venta de tortas"). Aquí van los abonos y las tortas pagadas por adelantado.</p>` : ''}</div>
  <p class="mut" style="margin-top:12px">Este sistema no emite boletas ni facturas; solo controla pedidos, cuentas y ventas internas.</p>`;
}
function cartaHTML() {
  const l = L();
  return `<h2>Carta y mesas</h2><div class="cols"><div class="card"><b>Platos</b>
    <div class="fijo">${buscaHTML('q-carta', 'Buscar plato o producto de la carta…')}${catBar(l.menu)}</div>${filtra(l.menu.filter(enCat(l.menu)), 'q-carta').map(i =>`<div class="row plato ${i.on ? '' : 'off'}"><div class="plato-n">${i.f ? `<img src="${esc(i.f)}" alt="" loading="lazy" style="width:44px;height:44px;object-fit:cover;border-radius:8px;flex-shrink:0">` : ''}<div>${esc(i.n)}<div class="mut">${esc(i.c)} · ${money(i.p)} · se prepara en ${i.e === 'cafeteria' ? 'cafetería' : 'cocina'}${i.cb ? ' · código ' + esc(i.cb) : ''}</div></div></div>
      <div class="plato-b"><button class="btn-line" data-act="est" data-id="${i.id}">${i.e === 'cafeteria' ? '☕ Cafetería' : 'Cocina'}</button>${esIng() ? `<label class="btn-line plato-f" title="Foto de referencia para el cliente (pedido por QR)">📷 ${i.f ? 'Cambiar foto' : 'Foto'}<input type="file" accept="image/*" hidden data-foto="${i.id}"></label>${i.f ? `<button class="btn-line" data-act="fotoquitar" data-id="${i.id}">Quitar foto</button>` : ''}` : ''}<button class="btn-line" data-act="opcedit" data-id="${i.id}" title="Opciones rápidas para la comanda">Opciones${i.o ? ' ✓' : ''}</button><button class="btn-line" data-act="toggle" data-id="${i.id}">${i.on ? 'Disponible' : 'Agotado'}</button><button class="btn-bad" data-act="del" data-id="${i.id}">Quitar</button></div></div>`).join('') || '<p class="mut">Sin platos.</p>'}</div>
  <div>${esIng() ? tramosCardHTML() : ''}<div class="card" style="display:grid;gap:8px"><b>Agregar plato</b><p class="mut" style="margin:0">Aquí solo se agregan productos para la venta. Lo que compras para producirlos (mermeladas, tarros de duraznos, cremas…) va en la pestaña Inventario de producción.</p>
    <input id="an" placeholder="Nombre"><input id="ac" placeholder="Categoría (Café, Platos…)" list="cl"><datalist id="cl">${[...new Set(l.menu.map(i => i.c))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    <input id="ap" type="number" inputmode="numeric" placeholder="Precio">
    <input id="acb" autocomplete="off" placeholder="Código de barras (opcional, escanéalo aquí)">
    <input id="ast" type="number" inputmode="numeric" min="0" placeholder="Stock inicial (opcional)">
    <label class="mut">Se prepara en<select id="ae"><option value="cocina">Cocina (platos, sándwiches, fríos, pasteles)</option><option value="cafeteria">Cafetería (cafés y bebidas calientes)</option></select></label>
    <button class="btn" data-act="add">Agregar</button></div>
  <div class="card" style="margin-top:12px"><b>Garzones</b>${l.garzones.map(g => `<div class="row ${g.on ? '' : 'off'}"><span>${esc(g.n)}</span><div style="display:flex;gap:6px"><button class="btn-line" data-act="gtoggle" data-id="${g.id}">${g.on ? 'Activo' : 'Inactivo'}</button><button class="btn-bad" data-act="gdel" data-id="${g.id}">Quitar</button></div></div>`).join('') || '<p class="mut" style="margin:8px 0">Aún no hay garzones.</p>'}
    <div style="display:flex;gap:8px;margin-top:8px"><input id="gn" placeholder="Nombre del garzón"><button class="btn" data-act="gadd">Agregar</button></div></div>
  <div class="card" style="margin-top:12px"><b>Cocineras</b>
    <p class="mut" style="margin:4px 0 6px">${l.adminPin ? 'Cada cocinera entra con su PIN en el dispositivo de la cocina. Ese dispositivo se queda en Cocina y suena con cada comanda nueva. Si no hay cocineras, entra el botón "Cocina" sin PIN.' : 'Primero crea el PIN de la administradora (más abajo): las cocineras entran con su PIN cuando el local tiene accesos por usuario.'}</p>
    ${(l.cocineras || []).map(c => `<div class="row ${c.on ? '' : 'off'}"><div>${esc(c.n)}<div class="mut">${c.pin ? 'con PIN' : 'sin PIN'}</div></div><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${l.adminPin ? `<input id="cp-${c.id}" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN" style="width:90px"><button class="btn-line" data-act="setcpin" data-id="${c.id}">Guardar PIN</button>` : ''}<button class="btn-line" data-act="ctoggle" data-id="${c.id}">${c.on ? 'Activa' : 'Inactiva'}</button><button class="btn-bad" data-act="cdel" data-id="${c.id}">Quitar</button></div></div>`).join('') || '<p class="mut" style="margin:6px 0">Aún no hay cocineras.</p>'}
    <div style="display:flex;gap:8px;margin-top:8px"><input id="cn" placeholder="Nombre de la cocinera"><button class="btn" data-act="cadd">Agregar</button></div></div>
  <div class="card" style="margin-top:12px;display:grid;gap:6px"><b>📺 Pantalla de pedidos listos</b>
    <p class="mut" style="margin:0">Muestra en la tele del local los pedidos que cocina marca listos, con sonido: lo que el cliente retira en el mesón y las mesas que el garzón debe servir. Sin pedidos, pasa las fotos de la carta.</p>
    <p class="mut" style="margin:0">En la tele (Android TV) abre el navegador en <b>resto.protechdigital.cl/?pantalla</b>, entra con el correo del local y presiona OK para activar el sonido. Queda fija aunque se apague la tele. Para la venta mostrador, escribe el nombre del cliente en la nota y saldrá en la pantalla.</p>
    ${esAdm() ? `<label class="mut">Música de la pantalla: link de YouTube (un video, una lista o una transmisión). Vacío = piano suave incluido.${l.tvMusicaPor ? ' La puso: ' + esc(l.tvMusicaPor) + '.' : ''} Los garzones también la pueden cambiar desde Mesas.<input id="tvmus-url" data-keep placeholder="https://www.youtube.com/watch?v=… o …?list=…" value="${S.f['tvmus-url'] !== undefined ? fv('tvmus-url') : esc(l.tvMusica || '')}"></label>
    <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn-ok" data-act="tvmusguardar">Guardar música</button>${l.tvMusica ? '<button class="btn-line" data-act="tvmusquitar">Volver al piano</button>' : ''}</div>
    <p class="mut" style="margin:0">En la tele se ve un mini reproductor en una esquina (YouTube no deja reproducir escondido) y baja el volumen cuando suena la campana. Si el video tiene anuncios, también se escucharán. La música que se pone en el local es responsabilidad del local.</p>` : ''}</div>
  <div class="card" style="margin-top:12px;display:grid;gap:8px"><b>Pedido por QR</b>
    <p class="mut">${l.qr ? (l.qrc ? 'Activado con confirmación: el cliente escanea el QR de su mesa, elige y el pedido espera en Mesas hasta que la caja lo confirme; recién ahí llega a cocina (y a cafetería). El cliente ve en su celular cómo va y puede llamar al garzón o pedir la cuenta.' : 'Activado: el cliente escanea el QR de su mesa, elige y el pedido llega solo a cocina (y a cafetería), con aviso sonoro. Sin cuenta ni descarga.') : 'Apagado. Al activarlo, cada mesa tendrá un QR para que el cliente pida desde su celular.'}</p>
    <button class="${l.qr ? 'btn-bad' : 'btn-ok'}" data-act="qrtoggle">${l.qr ? 'Desactivar pedido por QR' : 'Activar pedido por QR'}</button>
    ${l.qrOk ? `<button class="${l.qrc ? 'btn-line' : 'btn-ok'}" data-act="qrconf">${l.qrc ? 'Dejar de confirmar (los pedidos van directo a cocina)' : 'Confirmar los pedidos en caja antes de enviarlos a cocina'}</button>` : '<p class="mut">Para confirmar pedidos y recibir llamados de las mesas falta ejecutar la migración 032 en Supabase.</p>'}
    ${l.qr && l.qrOk ? `<button class="${l.qrsa ? 'btn-ok' : 'btn-line'}" data-act="qrsolo">${l.qrsa ? 'Volver a dejar pedir desde el QR en el piso 1' : 'QR solo para llamar al garzón y pedir la cuenta (todas las mesas)'}</button>${l.qrsa ? '<p class="mut">Ahora el QR de todas las mesas solo sirve para llamar al garzón y pedir la cuenta. Los clientes no pueden pedir desde el QR.</p>' : ''}` : ''}
    <button class="btn-line" data-act="qrimprimir">Imprimir QR de las mesas</button></div>
  <div class="card" style="margin-top:12px;display:grid;gap:8px"><b>Cantidad de mesas</b>
    <label class="mut">Mesas del primer piso<input id="nm" type="number" min="1" max="60" value="${l.mesas}"></label>
    <label class="mut">Mesas del segundo piso (0 si no tiene)<input id="nm2" type="number" min="0" max="30" value="${l.mesas2}"></label>
    <button class="btn-line" data-act="mesas">Guardar</button></div>
  <div class="card" style="margin-top:12px;display:grid;gap:8px"><b>¿Quién cobra las mesas?</b>
    <p class="mut">Solo cobra la caja: tú o un garzón con PIN de caja. El garzón toca "Pedir cuenta a la caja", anota la propina de la mesa y la caja ve el aviso con la mesa y el garzón a cargo. Una misma cuenta no se puede cobrar dos veces.</p></div>
  <div class="card" style="margin-top:12px;display:grid;gap:8px"><b>Propina sugerida</b>
    <p class="mut">Porcentaje que se sugiere al cobrar cada cuenta. Quitarla o cambiarla en una cuenta necesita tu autorización (o tu PIN en el equipo del garzón).</p>
    <label class="mut">Porcentaje (%)<input id="ppct" type="number" min="0" max="30" value="${pctProp()}"></label>
    <button class="btn-line" data-act="setppct">Guardar</button></div>
  <div class="card" style="margin-top:12px;display:grid;gap:8px"><b>PIN de acceso</b>
    <p class="mut">${l.adminPin ? 'Activado: cada persona entra con su PIN. Los garzones solo ven Mesas y cobros; las ventas son solo para la administradora.' : 'Aún sin PIN: todos ven todo. Crea el PIN de la administradora para activar los accesos por usuario.'}</p>
    <label class="mut">${l.adminPin ? 'Cambiar PIN de la administradora' : 'PIN de la administradora (4 a 8 números)'}<input id="apin" type="password" inputmode="numeric" autocomplete="off" placeholder="••••"></label>
    <button class="btn" data-act="setadminpin">Guardar PIN de administradora</button>
    ${l.adminPin ? `<p class="mut">Los PIN de los garzones se crean en la pestaña Garzones.</p>
    <button class="btn-bad" data-act="quitarpin">Desactivar accesos por usuario</button>` : ''}</div></div></div>`;
}
function adminShell() {
  return `<header><div><b>Admin Protech</b><small>Protech Resto</small></div><nav></nav>
    <button class="btn-line" style="padding:6px 12px" data-act="logout">Salir</button></header><main>${adminHTML()}</main>`;
}
function adminLocalesHTML() {
  const v = S.av, f = S.af;
  const lista = v.locales.map(l => `<div class="card" style="margin-bottom:12px"><div class="row" style="padding-top:0"><div><b>${esc(l.nombre)}</b><div class="mut">${l.mesas} mesas</div></div></div>
    ${l.usuarios.map(u => `<div class="row"><div>${esc(u.email)} <span class="pill">${u.confirmado ? 'Activo' : 'Invitación pendiente'}</span></div>
      <div style="display:flex;gap:6px">${u.confirmado ? '' : `<button class="btn-line" data-act="a_reenviar" data-email="${esc(u.email)}">Reenviar</button>`}<button class="btn-line" style="color:var(--bad)" data-act="a_quitar" data-email="${esc(u.email)}" data-lid="${l.id}" data-ln="${esc(l.nombre)}">Quitar</button></div></div>`).join('') || '<p class="mut">Sin usuarios.</p>'}
    <div style="display:flex;gap:8px;margin-top:10px"><input id="ae-${l.id}" type="email" placeholder="Agregar otro correo a este local"><button class="btn" style="white-space:nowrap" data-act="a_add" data-lid="${l.id}">Invitar</button></div></div>`).join('');
  return `<h2>Admin Protech · Locales y usuarios</h2>
    ${v.msg ? `<div class="card" style="margin-bottom:12px;color:var(--ok)">${esc(v.msg)}</div>` : ''}
    ${v.err ? `<div class="card" style="margin-bottom:12px;color:var(--bad)">${esc(v.err)}</div>` : ''}
    <div class="card" style="display:grid;gap:8px;margin-bottom:16px"><b>Nuevo local</b>
      <input id="a-nombre" placeholder="Nombre del local (ej. Café Central)" value="${esc(f.nombre)}">
      <input id="a-mesas" type="number" min="1" max="60" placeholder="Cantidad de mesas" value="${esc(f.mesas)}">
      <input id="a-email" type="email" placeholder="Correo del dueño (recibirá la invitación)" value="${esc(f.email)}">
      <button class="btn" data-act="a_crear" ${S.busy ? 'disabled' : ''}>Crear local e invitar por correo</button>
      <div class="hint">El dueño recibe un correo desde Protech con un enlace para crear su clave. Si el correo ya tiene cuenta (por ejemplo del POS), solo se asigna al local.</div></div>
    ${v.cargado ? lista || '<p class="mut">Aún no hay locales.</p>' : '<p class="mut">Cargando locales…</p>'}`;
}
/* En celular solo se desplaza #app: así el menú de abajo y el encabezado no se mueven (iPhone los arrastraba con la página).
   Al cambiar de pestaña, mesa o usuario se parte desde arriba; en la misma pantalla se conserva la posición. */
let PANT = '';
function ajustaPantalla(app, chx) {
  const k = [S.rol, S.view, S.mesa, !!S.mos].join('|');
  if (k !== PANT) { PANT = k; app.scrollTop = 0; app.scrollLeft = 0; if (S.cat) { S.cat = ''; renderInner(app); } }
  else app.querySelectorAll('.chips').forEach((c, i) => { c.scrollLeft = chx[i] || 0; });
  const h = app.querySelector('header'), n = app.querySelector('.bnav');
  app.style.setProperty('--hh', (h ? h.offsetHeight : 0) + 'px'); app.style.setProperty('--nh', (n ? n.offsetHeight : 0) + 'px');
}
/* Al cerrar el teclado, iPhone a veces deja la página corrida: se devuelve a su lugar. */
document.addEventListener('focusout', () => setTimeout(() => { const e = document.activeElement; if (!e || !/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName)) { if (innerWidth <= 760) window.scrollTo(0, 0); } }, 60));
function render() {
  const app = $('#app');
  const ae = document.activeElement, aid = ae && ae.id, ss = ae && ae.selectionStart;
  const chx = [...app.querySelectorAll('.chips')].map(c => c.scrollLeft);
  try { renderInner(app); ajustaPantalla(app, chx); actualizaVuelto(); actualizaVueltoT(); } finally {
    if (aid) { const el = document.getElementById(aid); if (el && el !== document.activeElement) { el.focus(); try { el.setSelectionRange(ss, ss); } catch (x) {} } }
    /* en PC, en la venta mostrador el cursor vuelve solo al campo del lector */
    else if ((S.mos && S.view === 'mesas') && matchMedia('(pointer:fine)').matches) { const sc = document.getElementById('scan-mos'); if (sc) sc.focus(); }
    else if ((S.mesa && !S.mos && S.view === 'mesas' && !S.cerrando && !S.parcial) && matchMedia('(pointer:fine)').matches) { const bs = document.getElementById('bus-mos'); if (bs) bs.focus(); }
    try { if (typeof chatSync === 'function') chatSync(); } catch (x) { console.error(x); }
  }
}
function renderInner(app) {
  if (S.setpass || !S.user) { app.innerHTML = loginHTML(); return; }
  if (!D) { app.innerHTML = S.admin ? adminShell() : loginHTML(); return; }
  if (!S.rol && !S.tvNo && (TV_URL || tvGuardado())) entrarTV();
  if (esTV()) { app.innerHTML = tvHTML(); return; }
  restaurarRol();
  if (rolesOn() && !S.rol) { app.innerHTML = quienHTML(); return; }
  if (!S.admin || S.view !== 'admin') { if (!misTabs().includes(S.view)) S.view = misTabs()[0]; }
  const v = { mesas: mesasHTML, cocina: cocinaHTML, cafe: cafeHTML, resv: resvHTML, turno: turnoHTML, inv: invHTML, prod: insumosHTML, abast: abastHTML, resumen: resumenHTML, caja: cajaHTML, tortas: tortasHTML, garz: garzHTML, asis: asisHTML, coms: comsHTML, carta: cartaHTML, bit: bitHTML, soporte: ticketsHTML, admin: adminHTML }[S.view];
  const bloq = tabBloqueada(S.view) && !veTodo();
  const aviso = tabBloqueada(S.view) && veTodo() ? `<div class="card" style="margin-bottom:12px;border:2px solid var(--brand)">🔒 Esta pestaña está <b>bloqueada para la administradora</b> (el local está en el tramo ${D.tramo}). Tú la ves completa como Protech.</div>` : '';
  const pasos = S.view === 'mesas' && esAdm() && S.mesa === null && !S.mos ? pasosHTML() : '';
  app.innerHTML = shell(aviso + pasos + (bloq ? bloqueadoHTML(S.view) : v()));
}

/* ---------- Tramos: pestaña bloqueada, primeros pasos y selector de Protech ---------- */
function bloqueadoHTML(k) {
  const n = TAB_TRAMO[k] || 1, t = TRAMOS[n - 1], hoy = TRAMOS[D.tramo - 1];
  return `<div class="card" style="text-align:center;padding:24px"><div style="font-size:2.4rem">🔒</div>
    <h2 style="margin:6px 0">${esc(TAB_NOM[k] || '')} se activa en el tramo ${n}</h2>
    <p class="mut">Resto se activa por tramos para que lo aprendas paso a paso. Esta pestaña es del tramo <b>${n} · ${esc(t.nombre)}</b>. Ahora estás en el tramo <b>${D.tramo} · ${esc(hoy.nombre)}</b>.</p>
    <div style="text-align:left;max-width:440px;margin:12px auto">${TRAMOS.map(x => `<div class="row"><div>${x.n <= D.tramo ? '✅' : '🔒'} <b>Tramo ${x.n} · ${esc(x.nombre)}</b><div class="mut">${x.tabs.map(y => esc(TAB_NOM[y])).join(' · ')}</div></div></div>`).join('')}</div>
    <p class="mut">Cuando domines el tramo actual, pídele a Protech que active el siguiente.</p>
    <a class="btn" style="display:inline-block;text-decoration:none" href="https://wa.me/56939473588" target="_blank" rel="noopener">Pedir a Protech el tramo ${n}</a>
    <button class="btn-line" data-act="tab" data-v="mesas">Volver a Mesas</button></div>`;
}
function pasosHTML() {
  if (!D || D.tramo >= 4) return '';
  const pasos = [
    [1, 'Cargar la carta (platos y precios) en "Carta y mesas"', L().menu.length > 0],
    [1, 'Crear tu PIN de administradora en "Carta y mesas"', !!D.adminPin],
    [1, 'Agregar a los garzones y darles su PIN en "Garzones"', (D.garzones || []).some(g => g.on && g.pin)],
    [1, 'Tomar un pedido de prueba en una mesa y cobrarlo', (D.cuentas || []).length > 0],
    [2, 'Definir el sencillo de partida en "Caja"', (D.fondo || 0) > 0],
    [2, 'Abrir la caja contando el sencillo', !!D.turno]
  ].filter(p => p[0] <= D.tramo);
  if (!pasos.some(p => !p[2])) return '';
  return `<div class="card" style="margin-bottom:12px"><b>Primeros pasos · tramo ${D.tramo} (${esc(TRAMOS[D.tramo - 1].nombre)})</b>
    ${pasos.map(p => `<div class="row"><div>${p[2] ? '✅' : '⬜'} ${esc(p[1])}</div></div>`).join('')}</div>`;
}
function tramosCardHTML() {
  return `<div class="card" style="display:grid;gap:8px;margin-bottom:12px;border:2px solid var(--brand)"><b>Tramos de Resto (solo Protech)</b>
    <p class="mut" style="margin:0">Define qué pestañas ve la administradora. Hoy: <b>tramo ${D.tramo}</b>.</p>
    <select id="tramo-sel">${TRAMOS.map(t => `<option value="${t.n}" ${t.n === D.tramo ? 'selected' : ''}>Tramo ${t.n} · ${esc(t.nombre)}</option>`).join('')}</select>
    <div class="mut">${TRAMOS.map(t => `<b>${t.n}.</b> ${t.tabs.map(k => esc(TAB_NOM[k])).join(', ')}`).join('<br>')}</div>
    <button class="btn-ok" data-act="settramo">Guardar tramo</button></div>`;
}

/* ---------- QR de las mesas: una hoja imprimible, un QR por mesa ---------- */
function imprimirQR() {
  const l = L(), base = location.origin + location.pathname.replace(/[^/]*$/, '') + 'pedir.html?l=' + encodeURIComponent(l.id) + '&m=';
  const mesas = []; for (let n = 1; n <= l.mesas; n++) mesas.push(n); for (let k = 1; k <= (l.mesas2 || 0); k++) mesas.push(100 + k);
  const svg = m => { const q = qrcode(0, 'M'); q.addData(base + m); q.make(); return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); };
  const w = window.open('', '_blank'); if (!w) { alert('Permite las ventanas emergentes para imprimir los QR.'); return; }
  w.document.write('<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>QR de mesas · ' + esc(l.name) + '</title><style>' +
    'body{font-family:system-ui,sans-serif;margin:0;padding:12px}h1{font-size:1rem;margin:0 0 10px}.g{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}' +
    '.t{border:2px solid #0f172a;border-radius:14px;padding:14px;text-align:center;break-inside:avoid}.t svg{width:100%;max-width:220px;height:auto}' +
    '.t b{display:block;font-size:1.5rem;margin-top:6px}.t b.ll{font-size:1.35rem;margin:0 0 8px}.t span{display:block;font-size:.95rem;color:#475569;margin-top:2px}' +
    '@media print{h1{display:none}body{padding:0}}</style></head><body><h1>Imprime esta hoja (Ctrl+P) y recorta un QR por mesa.</h1><div class="g">' +
    mesas.map(m => '<div class="t">' + (m > 100 || l.qrsa ? '<b class="ll">🔔 Aquí llama a tu garzón</b>' : '') + svg(m) + '<b>' + esc(nm(m)) + '</b><span>' + (m > 100 || l.qrsa ? 'Escanea para llamar al garzón o pedir la cuenta' : 'Escanea y pide desde tu mesa') + '</span><span>' + esc(l.name) + '</span></div>').join('') + '</div></body></html>');
  w.document.close();
}

/* ---------- Acciones ---------- */
document.addEventListener('input', e => {
  if (e.target.dataset && 'keep' in e.target.dataset) S.f[e.target.id] = e.target.value;
  if (e.target.id === 'bus-mos' || BUSQ.includes(e.target.id)) render();
  /* si el lector no manda Enter al final, el código se toma solo cuando termina de llegar */
  if (e.target.id === 'scan-mos') { clearTimeout(scanT); const el = e.target; scanT = setTimeout(() => { const v = el.value; if (S.mos && el.isConnected && v.trim().length >= 6) { el.value = ''; escanMostrador(v); } }, 250); }
  if (e.target.id === 'nota') S.note = e.target.value;
  if (/^(dn[acd]-\d+|ctarj|ctrans)$/.test(e.target.id)) dnActualiza();
  if (e.target.id === 'pefec') {
    S.pe = e.target.value;
    const t = $('#totpagar');
    if (t) { const b = +t.dataset.base, tot = calcPago(b).total; t.textContent = money(tot); const v = $('#vuelto'); if (v) { v.dataset.total = S.metodo === 'Mixto' ? calcPago(b).mxe : tot; actualizaVuelto(); } actualizaMixto(); const j = document.querySelector('[data-act="rec"]'); if (j) j.dataset.v = tot; }
  }
  if (e.target.id === 'recib') { S.rc = e.target.value; actualizaVuelto(); }
  if (e.target.id === 'tr-rc') actualizaVueltoT();
  if (e.target.id === 'tr-e') { const v = $('#tr-vuelto'); if (v) { v.dataset.saldo = Math.round(+S.f['tr-e'] || 0); actualizaVueltoT(); } tMixAct('tr-e', 'tr-tj'); }
  if (e.target.id === 'tab-m' || e.target.id === 'tab-e') { const x = $('#tab-tj'); if (x) { x.dataset.total = Math.round(+S.f['tab-m'] || 0); tMixAct('tab-e', 'tab-tj'); } }
  if (e.target.id === 'ta' || e.target.id === 'tae') { const x = $('#tae-tj'); if (x) { x.dataset.total = Math.round(+S.f.ta || 0); tMixAct('tae', 'tae-tj'); } }
  if (e.target.id === 'gp-tj' && S.mesa != null) gpEst(S.mesa).tj = e.target.value;
  if (e.target.id === 'gp-efe' && S.mesa != null) gpEst(S.mesa).efe = e.target.value;
  if (e.target.id === 'ptarj') {
    S.pt = e.target.value;
    /* actualiza el total en pantalla sin redibujar (así no se pierde el cursor al escribir) */
    const t = $('#totpagar');
    if (t) { const b = +t.dataset.base; t.textContent = money(calcPago(b).total); actualizaMixto(); }
  }
  if (e.target.id === 'mxe') { S.mxe = e.target.value; actualizaMixto(); const v = $('#vuelto'); if (v) { v.dataset.total = calcPago(+$('#totpagar').dataset.base).mxe; actualizaVuelto(); } }
  if (e.target.id === 'a-nombre') S.af.nombre = e.target.value;
  if (e.target.id === 'a-mesas') S.af.mesas = e.target.value;
  if (e.target.id === 'a-email') S.af.email = e.target.value;
});
/* Fotos de referencia: se achican a 640 px (JPG) antes de subir, así la carta carga rápido en el celular del cliente */
async function achicarFoto(file) {
  const bmp = await createImageBitmap(file), k = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  return await new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error('No se pudo procesar la imagen')), 'image/jpeg', 0.8));
}
function borrarFotoVieja(url) { try { const m = String(url || '').match(/resto-fotos\/(.+)$/); if (m) sb.storage.from('resto-fotos').remove([decodeURIComponent(m[1])]); } catch (e) {} }
async function subirFoto(inp) {
  const f = inp.files && inp.files[0], id = inp.dataset.foto; inp.value = '';
  if (!esIng()) { alert('Las fotos de la carta las sube el ingeniero de Protech.'); return; }
  const i = f && (L().menu || []).find(x => x.id === id); if (!i) return;
  if (!/^image\//.test(f.type)) { alert('Elige un archivo de imagen (foto).'); return; }
  try {
    toast('Subiendo foto de ' + i.n + '…', 'tk-l');
    const blob = await achicarFoto(f), ruta = D.id + '/' + id + '-' + Date.now() + '.jpg';
    const up = await sb.storage.from('resto-fotos').upload(ruta, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
    if (up.error) { alert('No se pudo subir la foto: ' + up.error.message + (/bucket|not found/i.test(up.error.message) ? '\n\nFalta ejecutar la migración 033 en Supabase.' : '')); return; }
    const url = sb.storage.from('resto-fotos').getPublicUrl(ruta).data.publicUrl;
    if (!fallo(await sb.from('resto_menu').update({ foto: url }).eq('id', id))) { borrarFotoVieja(i.f); await cargar(); render(); toast('Foto guardada · ' + i.n, 'tk-l'); }
  } catch (e) { alert('No se pudo procesar la foto: ' + (e.message || e)); }
}
document.addEventListener('change', e => {
  if (e.target && e.target.dataset && e.target.dataset.foto) { subirFoto(e.target); return; }
  if (e.target && e.target.dataset && e.target.dataset.factura) { escanearFactura(e.target); return; }
  if (e.target.dataset && 'keep' in e.target.dataset) S.f[e.target.id] = e.target.value;
  if (e.target.id === 'metodo') { S.metodo = e.target.value; render(); }
  if (['tr-mt', 'tab-mt', 'tam'].includes(e.target.id)) render();
  if (e.target.id === 'pedonde') { S.peDonde = e.target.value; render(); }
  if (e.target.id === 'garz') { S.garzon = e.target.value; render(); }
  if (e.target.id === 'cmg') render();
  if (/^fl-[ium]-\d+$/.test(e.target.id) || e.target.id === 'fa-tipo' || e.target.id === 'fa-pago') render();
  if (e.target.id === 'g-tipo' || e.target.id === 'c-tipo' || e.target.id === 'c-pago' || e.target.id === 'bit-t' || e.target.id === 'd-tipo' || e.target.id === 'c-corte') render();
  if (e.target.dataset && e.target.dataset.act === 'propina') {
    /* quitar o dejar la propina ya no necesita autorización: la decide el garzón */
    S.propina = e.target.checked;
    render();
  }
  if (S.mesa != null && e.target.id === 'gp-inc') { gpEst(S.mesa).inc = e.target.checked; render(); }
  if (S.mesa != null && e.target.id === 'gp-pct') { gpEst(S.mesa).pct = +e.target.value; render(); }
  if (S.mesa != null && e.target.id === 'gp-donde') { gpEst(S.mesa).donde = e.target.value === 'mano' ? 'mano' : 'caja'; render(); }
  if (e.target.id === 'proppct') {
    const v = +e.target.value;
    S.propPct = v === pctProp() ? null : v;
    render();
  }
});
/* Código de barras: el lector USB escribe el código y pulsa Enter, igual que un teclado */
/* compara códigos sin espacios, guiones, mayúsculas ni ceros a la izquierda (EAN-13 y UPC-A del mismo producto) */
const cbN = t => String(t ?? '').replace(/[\s\-]/g, '').toLowerCase().replace(/^0+/, '');
const buscaCb = cb => { const n = cbN(cb); return n ? L().menu.find(x => x.cb && cbN(x.cb) === n) : null; };
let scanT = null;
function escanMostrador(raw) {
  const cb = (raw || '').trim(); if (!cb) return;
  delete S.f['scan-mos'];
  const it = buscaCb(cb);
  if (!it) toast('Código no registrado: ' + cb, 'tk-c');
  else if (!it.on) toast(it.n + ' está agotado en la carta', 'tk-c');
  else if (it.s != null && (S.cart[it.id] || 0) >= it.s) toast('Sin stock suficiente de ' + it.n, 'tk-c');
  else { S.cart[it.id] = (S.cart[it.id] || 0) + 1; toast('+1 ' + it.n + ' · ' + money(it.p), 'tk-l'); }
  render();
}
async function escanInventario(raw) {
  const cb = (raw || '').trim(); if (!cb || S.busy) return;
  const it = buscaCb(cb);
  if (!it) { S.nuevo = { cb }; render(); return; }
  const q = Math.max(1, Math.round(+S.f['scan-q'] || 1));
  S.busy = true;
  try {
    const r = it.s == null ? await sb.from('resto_menu').update({ stock: q }).eq('id', it.id) : await sb.rpc('resto_stock_mover', { p_menu: it.id, p_delta: q, p_motivo: 'entrada', p_por: S.quien || '', p_log: true });
    if (!fallo(r)) { if (it.s == null) await sb.from('resto_stock_mov').insert({ local_id: D.id, menu_id: it.id, delta: q, motivo: 'entrada', por: S.quien || '' }); await cargar(); const n = L().menu.find(x => x.id === it.id); toast('+' + q + ' ' + it.n + ' · stock ' + (n && n.s != null ? n.s : q), 'tk-l'); }
  } catch (x) { console.error(x); }
  S.busy = false; render();
}
document.addEventListener('keydown', e => {
  /* en venta mostrador, si el cursor no está en un campo, lo que escribe el lector va al campo de escaneo */
  if ((S.mos && S.view === 'mesas') && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName || '')) { const sc = document.getElementById('scan-mos'); if (sc) sc.focus(); }
  else if ((S.mesa && !S.mos && S.view === 'mesas' && !S.cerrando && !S.parcial) && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName || '')) { const bs = document.getElementById('bus-mos'); if (bs) bs.focus(); }
  if (e.key !== 'Enter') return;
  const id = e.target.id || '';
  if (id === 'lpass' || id === 'lmail') document.querySelector('[data-act=login]').click();
  else if (id === 'qpin') { e.preventDefault(); const b = document.querySelector('[data-act=qok]'); if (b) b.click(); }
  else if (id === 'scan-mos') { e.preventDefault(); clearTimeout(scanT); const v = e.target.value; e.target.value = ''; escanMostrador(v); }
  else if (id === 'scan-inv') { e.preventDefault(); const v = e.target.value; e.target.value = ''; escanInventario(v); }
  else if (id === 'bus-mos') { e.preventDefault(); const r = busMos(); if (r.length) { addMos(r[0].id); render(); } }
  else if (id.startsWith('bq-')) { e.preventDefault(); S.f[id] = e.target.value; addMos(id.slice(3)); render(); }
  else if (id.startsWith('pr-')) { e.preventDefault(); S.f[id] = e.target.value; const b = document.querySelector('[data-act=pr_set][data-id="' + id.slice(3) + '"]'); if (b) b.click(); }
  else if (id.startsWith('cb-')) { e.preventDefault(); S.f[id] = e.target.value; const b = document.querySelector('[data-act=cb_set][data-id="' + id.slice(3) + '"]'); if (b) b.click(); }
  else if (id === 'acb') e.preventDefault();
});
/* ---------- Sin conexión: cola de envío ----------
   Tomar un pedido, marcarlo entregado y cobrar una mesa siguen funcionando sin internet: se guardan en este equipo,
   se ven en pantalla y se envían solos al volver la conexión. Cada fila lleva su propio id, así un reintento nunca duplica. */
const esRed = r => !!(r && r.error && (/fetch|network|load failed|timeout|conexi|offline/i.test(r.error.message || '') || (typeof navigator !== 'undefined' && navigator.onLine === false)));
/* Evita cobrar dos veces lo mismo: una venta por mostrador idéntica a una mesa cobrada hace poco pide confirmación */
const firmaItems = its => (its || []).map(i => i.n + '×' + i.q).sort().join('|');
const DUP_MIN = 30;
function mesaYaCobrada(items) {
  const f = firmaItems(items); if (!f) return null;
  return (D.cuentas || []).filter(c => c.mesa > 0 && Date.now() - c.t < DUP_MIN * 60000 && firmaItems(c.items) === f).sort((a, b) => b.t - a.t)[0] || null;
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
let OUT = [], outBusy = false, OUTLID = null;
const outKey = () => 'resto_out_' + (D ? D.id : '');
function outLoad() { if (!D || OUTLID === D.id) return; OUTLID = D.id; try { OUT = JSON.parse(localStorage.getItem(outKey()) || '[]'); } catch (e) { OUT = []; } }
function outSave() { try { localStorage.setItem(outKey(), JSON.stringify(OUT)); } catch (e) {} outBar(); }
function outBar() {
  let el = document.getElementById('offbar');
  if (!el) { el = document.createElement('div'); el.id = 'offbar'; el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:60;padding:8px 14px;font-weight:700;text-align:center;color:#fff;font-size:.95rem'; document.body.appendChild(el); }
  const off = navigator.onLine === false || S.sinRed;
  if (!OUT.length && !off) { el.style.display = 'none'; return; }
  el.style.display = 'block'; el.style.background = off ? '#b45309' : '#1c1917';
  el.textContent = off ? '📶 Sin conexión' + (OUT.length ? ' · ' + OUT.length + ' operación(es) guardada(s), se enviarán solas' : ' · puedes seguir tomando pedidos y cobrando mesas') : '⏳ Enviando ' + OUT.length + ' operación(es) pendiente(s)…';
}
function comandaOpt(f) { return { id: f.id, mesa: f.mesa, items: f.items, est: (f.items && f.items[0] && f.items[0].e === 'cafeteria') ? 'cafeteria' : 'cocina', note: f.nota || '', estado: f.estado, garzon: f.garzon || '', t: f.t || Date.now(), cerrada: false }; }
/* vuelve a poner en pantalla lo que aún no llegó al servidor (para que una recarga no lo haga desaparecer) */
function outAplicar() {
  if (!D || !OUT.length) return;
  OUT.forEach(o => {
    if (o.k === 'enviar') {
      o.filas.forEach(f => { if (!D.comandas.some(c => c.id === f.id)) D.comandas.push(comandaOpt(f)); });
      if (!o.insOk) (o.stock || []).forEach(([mid, q]) => { const m = D.menu.find(x => x.id === mid); if (m && m.s != null) m.s -= q; });
    } else if (o.k === 'pagar') {
      D.comandas = D.comandas.filter(c => !o.cids.includes(c.id));
      if (!D.cuentas.some(c => c.id === o.cuenta.id)) D.cuentas.push({ id: o.cuenta.id, mesa: o.cuenta.mesa, total: o.cuenta.total, propina: o.cuenta.propina || 0, pe: o.cuenta.propina_efec || 0, pq: !!o.cuenta.propina_efec_caja, pt: o.cuenta.propina_tarj || 0, pef: o.cuenta.pago_efec || 0, metodo: o.cuenta.metodo, garzon: o.cuenta.garzon || '', items: o.cuenta.items, turno_id: o.cuenta.turno_id || null, cobrado_por: o.cuenta.cobrado_por || '', t: o.t });
    } else if (o.k === 'avanzar') {
      const c = D.comandas.find(x => x.id === o.id); if (c) { c.estado = o.to; if (o.cierra) D.comandas = D.comandas.filter(x => x.id !== o.id); }
    }
  });
}
async function outVaciar() {
  if (outBusy || !D || !OUT.length || navigator.onLine === false) return;
  outBusy = true; outBar();
  try {
    while (OUT.length) {
      const o = OUT[0]; let r;
      if (o.k === 'enviar') {
        if (!o.insOk) { r = await sb.from('resto_comandas').upsert(o.filas.map(f => ({ id: f.id, local_id: f.local_id, mesa: f.mesa, items: f.items, nota: f.nota, garzon: f.garzon, estado: f.estado })), { onConflict: 'id', ignoreDuplicates: true }); if (r && r.error) { if (esRed(r)) { S.sinRed = true; break; } OUT.shift(); outSave(); alert('No se pudo enviar un pedido guardado (mesa ' + o.filas[0].mesa + '): ' + r.error.message); continue; } o.insOk = true; outSave(); }
        let cortado = false;
        while ((o.stockHecho || 0) < (o.stock || []).length) { const [mid, q] = o.stock[o.stockHecho || 0]; const rr = await sb.rpc('resto_stock_mover', { p_menu: mid, p_delta: -q, p_motivo: 'venta', p_por: o.por || '', p_log: false }); if (rr && rr.error && esRed(rr)) { cortado = true; break; } o.stockHecho = (o.stockHecho || 0) + 1; outSave(); }
        if (cortado) { S.sinRed = true; break; }
      } else if (o.k === 'pagar') {
        if (!o.cuentaOk && o.cuenta.total > 0) { r = await sb.from('resto_cuentas').upsert(o.cuenta, { onConflict: 'id', ignoreDuplicates: true }); if (errPq(r)) r = await sb.from('resto_cuentas').upsert(sinColPq(o.cuenta), { onConflict: 'id', ignoreDuplicates: true }); if (r && r.error) { if (esRed(r)) { S.sinRed = true; break; } OUT.shift(); outSave(); alert('No se pudo enviar un cobro guardado (mesa ' + o.cuenta.mesa + '): ' + r.error.message); continue; } }
        o.cuentaOk = true; outSave();
        r = await sb.from('resto_comandas').update({ cerrada: true }).in('id', o.cids); if (r && r.error && esRed(r)) { S.sinRed = true; break; }
        if (o.pedido) await sb.from('resto_pedidos').update({ cerrado: true }).eq('local_id', D.id).eq('num', o.pedido);
      } else if (o.k === 'avanzar') {
        r = await sb.from('resto_comandas').update({ estado: o.to, ...(o.cierra ? { cerrada: true } : {}) }).eq('id', o.id); if (r && r.error && esRed(r)) { S.sinRed = true; break; }
      }
      OUT.shift(); S.sinRed = false; outSave();
    }
  } catch (e) { S.sinRed = true; }
  outBusy = false; outBar();
  if (!OUT.length && D) { try { await cargar(); render(); } catch (e) {} }
}
window.addEventListener('online', () => { S.sinRed = false; outBar(); outVaciar(); });
window.addEventListener('offline', () => { S.sinRed = true; outBar(); });
setInterval(() => { if (OUT.length) outVaciar(); outBar(); }, 12000);
const fallo = r => { if (r && r.error) { if (esRed(r)) { S.sinRed = true; outBar(); alert('Sin conexión: esto no se pudo guardar. Reintenta cuando vuelva internet.'); return true; } if (/row-level security|permission denied|violates row-level/i.test(r.error.message || '')) { S.aut = null; S.desc = null; S.propina = true; S.propPct = null; alert('No tienes permiso para hacer esto, o la autorización venció. Si debería poder, vuelve a entrar con tu PIN o pide de nuevo la autorización de la administradora.'); sb.rpc('resto_sesion_estado').then(x => { if (!x.error && !x.data && rolesOn() && S.rol && S.rol !== 'cocina') { S.rol = null; S.quien = ''; olvidarRol(); render(); } }); return true; }
    S.lastErr = true; S.err = 'Error: ' + r.error.message; alert('No se pudo guardar: ' + r.error.message); return true; } return false; };

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'INPUT') return;
  if (S.busy) return;
  const a = b.dataset.act, d = b.dataset;
  if (['mostrador', 'mospagar'].includes(a) && !puedeCobrar()) { alert('La venta por mostrador la cobra la administradora o un garzón autorizado con PIN.'); return; }
  if (a.startsWith('ins') && ['insadd', 'inscompra', 'insuso', 'insmerma', 'inscont', 'insmin', 'insoff'].includes(a) && !esAdm()) { alert('El inventario de producción lo maneja la administradora.'); return; }
  if (['tabrir', 'tcerrar', 'gasto', 'retiro', 'proppag'].includes(a) && !puedeCobrar()) { alert('Solo la administradora o un garzón autorizado con PIN puede abrir y cerrar la caja.'); return; }
  if (['cobrarmesa', 'cerrar', 'parcial', 'pagar', 'pagarparte'].includes(a) && !puedeCobrarMesa()) { alert(esGarzonRol() ? 'Los garzones no registran pagos: toca "Pedir cuenta a la caja", anota la propina y la caja cobrará esta mesa.' : 'Solo la administradora o los garzones pueden cobrar mesas.'); return; }
  if (a === 'mesa' && !puedeVerMesa(+d.n)) { alert('Esta mesa la atiende ' + (duenoMesa(+d.n) || 'otro garzón') + '. Solo ella o él puede tomar pedidos en esta mesa.'); return; }
  if (a === 'cobrarmesa' && !puedeCobrarEsta(+d.n)) { alert('Esta mesa la atiende ' + (duenoMesa(+d.n) || 'otro garzón') + '. Solo ella o él puede cobrarla.'); return; }
  if (['enviar', 'cerrar', 'parcial', 'pagar', 'pagarparte'].includes(a) && S.mesa !== null && !S.mos) {
    if (a === 'enviar' ? !mesaPropia(S.mesa) : !puedeCobrarEsta(S.mesa)) { alert('Esta mesa la atiende ' + (duenoMesa(S.mesa) || 'otro garzón') + '. Tú no puedes ' + (a === 'enviar' ? 'tomar pedidos' : 'cobrar') + ' en ella.'); return; }
  }
  let pagoInfo = null;
  if (['pagar', 'pagarparte', 'mospagar'].includes(a)) {
    const b = baseCobro(a);
    if (b > 0 && mixtoMal(b)) { alert('Pago mixto: escribe cuánto paga en efectivo. Debe ser mayor a 0 y menor al total; el resto se cobra con tarjeta.'); return; }
    if (b > 0 && recibidoMal(b)) { alert(S.metodo === 'Mixto' ? 'El efectivo recibido es menor a la parte que paga en efectivo. Revisa el monto.' : 'El efectivo recibido es menor al total a pagar. Revisa el monto.'); return; }
    const tp = totalPago(b), rc = S.rc !== '' && S.rc !== undefined ? Math.round(+S.rc) : null;
    pagoInfo = a === 'mospagar' && !cajaAbierta() ? null : { m: S.metodo, tp, rc, me: calcPago(b).mxe }; S.lastErr = false;
  }
  try {
    if (a === 'login') {
      const email = $('#lmail').value.trim(), password = $('#lpass').value;
      if (!email || !password) { S.err = 'Escribe tu correo y clave'; render(); return; }
      S.busy = true; S.err = ''; render();
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) { S.busy = false; S.err = 'Correo o clave incorrectos'; render(); return; }
      S.user = data.user; await cargar(); suscribir(); S.view = 'mesas'; S.busy = false; render(); return;
    }
    if (a === 'vig-visto') { await vigVisto(d.id); render(); return; }
    if (a === 'sonido') {
      const o = ['ambos', 'cocina', 'salon', 'off']; SND = o[(o.indexOf(SND) + 1) % o.length];
      try { localStorage.setItem('pr-snd', SND); } catch (x) {}
      if (SND === 'cocina' || SND === 'ambos') sonarCocina(); else if (SND === 'salon') sonarListo();
      pantalla(); render(); return;
    }
    if (a === 'olvide') { S.olvide = true; S.err = ''; S.ok = ''; render(); return; }
    if (a === 'volverlogin') { S.olvide = false; S.err = ''; S.ok = ''; render(); return; }
    if (a === 'enviarlink') {
      const email = $('#rmail').value.trim(); if (!email) { S.err = 'Escribe tu correo'; render(); return; }
      S.busy = true; S.err = ''; render();
      await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      S.busy = false; S.ok = 'Si el correo está registrado, te enviamos un enlace. Revisa tu bandeja (y spam).'; render(); return;
    }
    if (a === 'guardarclave') {
      const p1 = $('#np1').value, p2 = $('#np2').value;
      if (p1.length < 8) { S.err = 'La clave debe tener al menos 8 caracteres'; render(); return; }
      if (p1 !== p2) { S.err = 'Las claves no coinciden'; render(); return; }
      S.busy = true; S.err = ''; render();
      const { error } = await sb.auth.updateUser({ password: p1 });
      if (error) { S.busy = false; S.err = 'No se pudo guardar: ' + error.message; render(); return; }
      history.replaceState(null, '', location.pathname); S.setpass = false;
      const { data } = await sb.auth.getSession(); S.user = data.session ? data.session.user : null;
      if (S.user) { await cargar(); suscribir(); }
      S.busy = false; render(); return;
    }
    if (a === 'a_quitar') {
      if (!confirm('¿Quitar a ' + d.email + ' del local "' + d.ln + '"?\n\nPierde el acceso a este local. Su cuenta no se elimina.')) return;
      S.busy = true; S.av.msg = ''; S.av.err = ''; render();
      try {
        const { data: n, error } = await sb.rpc('resto_quitar_usuario', { p_email: d.email, p_local: d.lid });
        if (error) throw new Error(error.message);
        S.av.msg = n ? d.email + ' fue quitado del local ' + d.ln : 'No se encontró a ' + d.email + ' en ese local';
        const l = await llamarAdmin({ action: 'list' }); S.av.locales = l.locales;
      } catch (x) { S.av.err = x.message; }
      S.busy = false; render(); return;
    }
    if (a === 'a_crear' || a === 'a_add' || a === 'a_reenviar') {
      const emIn = a === 'a_add' ? (($('#ae-' + d.lid) || {}).value || '') : '';
      S.busy = true; S.av.msg = ''; S.av.err = ''; render();
      try {
        if (a === 'a_crear') {
          const j = await llamarAdmin({ action: 'create_local', nombre: S.af.nombre, mesas: S.af.mesas, email: S.af.email });
          S.av.msg = 'Local creado. ' + (j.persona.estado === 'invitado' ? 'Invitación enviada a ' : 'Asignado a ') + j.persona.email;
          S.af = { nombre: '', mesas: '6', email: '' };
        } else if (a === 'a_add') {
          const em = emIn;
          const j = await llamarAdmin({ action: 'add_user', local_id: d.lid, email: em });
          S.av.msg = (j.persona.estado === 'invitado' ? 'Invitación enviada a ' : 'Asignado: ') + j.persona.email;
        } else {
          await llamarAdmin({ action: 'resend_invite', email: d.email }); S.av.msg = 'Invitación reenviada a ' + d.email;
        }
        const l = await llamarAdmin({ action: 'list' }); S.av.locales = l.locales;
      } catch (x) { S.av.err = x.message; }
      S.busy = false; render(); return;
    }
    if (a === 'qsel') {
      S.pinErr = '';
      if (d.k === 'tv') { entrarTV(); render(); return; }
      if (d.k === 'cocina') { entrar('cocina', 'Cocina'); render(); return; }
      if (d.k.startsWith('c:')) { const c = D.cocineras.find(x => x.n === d.k.slice(2) && x.on); if (c && !c.pin) { entrar('cocina', c.n); render(); return; } }
      if (d.k.startsWith('g:')) { const g = D.garzones.find(x => x.n === d.k.slice(2)); if (g && !g.pin) { const r = await loginRol('garzon', g.id, ''); if (r.legacy) SIN_PASES = true; entrar('garzon', g.n, r.ok ? r.token : ''); render(); return; } }
      S.qk = d.k; render(); return;
    }
    if (a === 'tvvoz') { TVVOZ.on = !TVVOZ.on; try { localStorage.setItem('pr-tv-voz', TVVOZ.on ? 'si' : 'no'); } catch (x) {} if (TVVOZ.on) tvHablar('Anuncios con voz activados.'); else try { speechSynthesis.cancel(); } catch (x) {} render(); return; }
    if (a === 'tvmusabrir') { S.tvMusAbrir = true; render(); return; }
    if (a === 'tvmuscerrar') { S.tvMusAbrir = false; delete S.f['tvmus-g']; render(); return; }
    if ((a === 'tvmusgg' || a === 'tvmusgq') && puedeMusica()) { if (await tvMusGuardar(a === 'tvmusgq' ? '' : ($('#tvmus-g') || {}).value)) S.tvMusAbrir = false; render(); return; }
    if (a === 'tvmus') { TVM.on = !TVM.on; try { localStorage.setItem('pr-tv-mus', TVM.on ? 'si' : 'no'); } catch (x) {} if (TVM.on) tvMusica(); else tvMusicaOff(); render(); return; }
    if (a === 'tvytok') { TVY.pide = false; tvYT(true); render(); return; }
    if (a === 'tvon') { S.tvOn = true; ctx(); if (TVM.on) setTimeout(tvMusica, 2500); try { const el = document.documentElement; if (!document.fullscreenElement && el.requestFullscreen) await el.requestFullscreen(); } catch (x) {} pantalla(); tvSonar(); render(); return; }
    if (a === 'tvsalir') { if (!pideOk('¿Salir de la pantalla de pedidos? La tele dejará de mostrar los pedidos listos.')) return; salirTV(); S.tvNo = true; render(); return; }
    if (a === 'qback') { S.qk = null; S.pinErr = ''; render(); return; }
    if (a === 'qok') {
      const pin = ($('#qpin') || {}).value || '', k = S.qk; if (!k) return;
      if (k === 'ing') {
        const r = await sb.rpc('resto_login_ing', { p_clave: pin });
        if (r.error && sinFuncion(r.error)) {
          const v = await sb.rpc('resto_verificar_ingeniero', { p_clave: pin });
          if (v.error) { S.pinErr = 'No se pudo verificar la clave. Intenta de nuevo.'; render(); return; }
          if (v.data !== true) { S.pinErr = 'Clave incorrecta'; render(); return; }
          SIN_PASES = true; entrar('ingeniero', 'Carlos Oporto'); render(); return;
        }
        if (r.error) { S.pinErr = 'No se pudo verificar la clave. Intenta de nuevo.'; render(); return; }
        if (!(r.data && r.data.ok)) { S.pinErr = 'Clave incorrecta'; render(); return; }
        entrar('ingeniero', 'Carlos Oporto', r.data.token); render(); return;
      }
      if (k.startsWith('c:')) {
        const c = D.cocineras.find(x => x.n === k.slice(2) && x.on);
        if (!c) { S.pinErr = 'PIN incorrecto'; render(); return; }
        const r = await loginRol('cocina', c.id, pin);
        if (r.legacy) { SIN_PASES = true; if (!(c.pin && (await hpin('c:' + c.id, pin)) === c.pin)) { S.pinErr = 'PIN incorrecto'; render(); return; } entrar('cocina', c.n); render(); return; }
        if (!r.ok) { S.pinErr = msgLogin(r); render(); return; }
        entrar('cocina', c.n, r.token); render(); return;
      }
      const adm = k === 'admin', g = adm ? null : D.garzones.find(x => x.n === k.slice(2));
      if (!adm && !g) { S.pinErr = 'PIN incorrecto'; render(); return; }
      const r = await loginRol(adm ? 'admin' : 'garzon', adm ? 'admin' : g.id, pin);
      if (r.legacy) {
        SIN_PASES = true;
        const ok = adm ? (await hpin('admin', pin)) === D.adminPin : (await hpin('g:' + g.id, pin)) === g.pin;
        if (!ok) { S.pinErr = 'PIN incorrecto'; render(); return; }
        entrar(adm ? 'admin' : 'garzon', adm ? 'Administradora' : g.n); render(); return;
      }
      if (!r.ok) { S.pinErr = msgLogin(r); render(); return; }
      entrar(adm ? 'admin' : 'garzon', adm ? 'Administradora' : g.n, r.token); render(); return;
    }
    if (a === 'descabrir') { S.autForm = 'desc'; S.autErr = ''; render(); return; }
    if (a === 'descquitar') { S.desc = null; render(); return; }
    if (a === 'autno') { S.autForm = null; S.autPend = null; S.autErr = ''; render(); return; }
    if (a === 'autok') {
      const f = S.autForm; if (!f) return;
      let dsc = null;
      if (f === 'desc') {
        const t = S.f['d-tipo'] === 'monto' ? 'monto' : S.f['d-tipo'] === 'cortesia' ? 'cortesia' : 'pct', v = Math.round(+S.f['d-val'] || 0);
        if (t !== 'cortesia' && !(v > 0)) { S.autErr = 'Ingresa el valor del descuento.'; render(); return; }
        if (t === 'pct' && v > 100) { S.autErr = 'El porcentaje no puede superar 100.'; render(); return; }
        dsc = { t, v, motivo: S.f['d-mot'] || DESC_MOTIVOS[0] };
      }
      let by = S.quien || 'Administradora', tok = null;
      if (!esAdm()) {
        const pin = (S.f['aut-pin'] || '').trim();
        if (!/^\d{4,8}$/.test(pin) || !D.adminPin) { S.autErr = 'PIN incorrecto'; render(); return; }
        const lr = await loginRol('admin', 'admin', pin, true);
        if (lr.legacy) { if ((await hpin('admin', pin)) !== D.adminPin) { S.autErr = 'PIN incorrecto'; render(); return; } }
        else if (!lr.ok) { S.autErr = lr.error === 'bloqueado' ? msgLogin(lr) : 'PIN incorrecto'; render(); return; }
        else tok = lr.token;
        by = 'Administradora (PIN en el equipo de ' + (S.quien || 'garzón') + ')';
      }
      S.aut = { by, tok };
      if (dsc) S.desc = { ...dsc, aut: by };
      if (S.autPend) { if ('propina' in S.autPend) S.propina = S.autPend.propina; if ('pct' in S.autPend) S.propPct = S.autPend.pct; }
      S.autForm = null; S.autPend = null; S.autErr = ''; delete S.f['aut-pin']; render(); return;
    }
    if (a === 'cambiar') { S.asis = undefined; S.asisMsg = null; await endSes(); if (RTOK) { try { await sb.rpc('resto_logout'); } catch (e) {} } S.rol = null; S.quien = ''; S.qk = null; S.mesa = null; S.garzon = ''; olvidarRol(); render(); return; }
    if (a === 'logout') { S.saliendo = true; EX = null; EXA = null; await endSes(); if (RTOK) { try { await sb.rpc('resto_logout'); } catch (e) {} } S.rol = null; S.quien = ''; S.qk = null; olvidarRol(); if (rt) { sb.removeChannel(rt); rt = null; } if (rt2) { sb.removeChannel(rt2); rt2 = null; } await sb.auth.signOut(); S.user = null; D = null; S.mesa = null; S.admin = false; S.av = { locales: [], cargado: false, msg: '', err: '' }; S.saliendo = false; render(); return; }
    if (a === 'rec') { S.rc = d.v; render(); return; }
    if (a === 'activarsonido') { ctx(); sonarListo(); pantalla(); setTimeout(render, 400); return; }
    if (a === 'navmas') { S.navMas = !S.navMas; render(); return; }
    if (a === 'vozped') { if (esIng()) { try { vozPedEq() ? localStorage.removeItem('pr-voz-ped') : localStorage.setItem('pr-voz-ped', '1'); } catch (e) {} render(); } return; }
    if (a === 'mfil') { S.mf = d.v; render(); return; }
    if (a === 'catsel') { S.cat = d.v; render(); const c = document.querySelector('.cols .card'), h = $('#app'); if (c && h.scrollTop > c.offsetTop) h.scrollTop = c.offsetTop - 70; return; }
    if (a === 'irped') { const x = document.getElementById('ped-nuevo'); if (x) x.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    if (a === 'tab' || a === 'btab') { S.navMas = false; if (a === 'btab') window.scrollTo(0, 0); S.view = d.v; S.mesa = null; if (d.v === 'garz') { S.rp = null; S.rrhhP = undefined; } if (d.v === 'tortas') S.wsol = undefined; if (d.v === 'asis') { S.asis = undefined; S.asisMsg = null; } if (d.v === 'coms') S.cm = null; if (d.v === 'soporte') TK.l = null; if (d.v === 'turno') S.th = null; if (d.v === 'resumen') { S.rs = null; setTimeout(rsCargar, 0); } if (d.v === 'bit') { S.bit = null; S.bitCarg = false; } S.mos = false; }
    else if (a === 'mesa') { S.an = null; S.anp = null; delete S.f['bus-mos']; S.mesa = +d.n; S.cart = {}; S.note = ''; S.cerrando = false; S.parcial = false; S.sel = {}; resetCobro(); }
    else if (a === 'volver') { S.an = null; S.anp = null; delete S.f['bus-mos']; if (S.back) { S.view = S.back; S.back = null; } S.mesa = null; S.cerrando = false; S.parcial = false; S.sel = {}; resetCobro(); }
    else if (a === 'inc') { const it = L().menu.find(x => x.id === d.id); if (!(it && it.s != null && (S.cart[d.id] || 0) >= it.s)) S.cart[d.id] = (S.cart[d.id] || 0) + 1; }
    else if (a === 'anuabrir') { const c = abiertas(S.mesa).find(x => x.id === d.c), it = c && c.items[+d.i]; if (c && it && puedeVerMesa(S.mesa)) { S.an = { c: c.id, n: it.n }; S.anp = null; ['anu-q', 'anu-m', 'anu-t'].forEach(k => delete S.f[k]); } }
    else if (a === 'anucancel') { S.an = null; S.anp = null; S.anpE = ''; delete S.f['anu-pin']; }
    else if (a === 'anupin') { S.anp = d.id; S.an = null; S.anpE = ''; delete S.f['anu-pin']; }
    else if (a === 'mosadd') addMos(d.id);
    else if (a === 'dec') { S.cart[d.id] = Math.max(0, (S.cart[d.id] || 0) - 1); if (!S.cart[d.id]) delete S.cart[d.id]; }
    else if (a === 'cobrarmesa') { S.back = S.mos ? 'mesas' : S.view; S.mos = false; S.view = 'mesas'; S.mesa = +d.n; S.cart = {}; S.note = ''; S.cerrando = true; S.parcial = false; S.sel = {}; resetCobro(); S.propina = true; S.metodo = 'Efectivo'; aplicarPP(S.mesa); }
    else if (a === 'mostrador') { delete S.f['bus-mos']; S.back = S.view; S.view = 'mesas'; S.mos = true; S.cart = {}; S.note = ''; S.propina = false; S.metodo = 'Efectivo'; resetCobro(); }
    else if (a === 'mosvolver') { delete S.f['bus-mos']; Object.keys(S.f).forEach(k => { if (k.startsWith('bq-')) delete S.f[k]; }); if (S.back && S.back !== 'mesas') S.view = S.back; S.back = null; S.mos = false; S.cart = {}; S.propina = true; resetCobro(); }
    else if (a === 'nuevoped') { S.np = { tipo: d.t }; S.f = {}; }
    else if (a === 'cancelnp') { S.np = null; S.f = {}; }
    else if (a === 'asis-marcar') { asisMarcar(d.t); return; }
    else if (a === 'asis-recargar') { S.asis = undefined; S.asisMsg = null; }
    else if (a === 'rphoy') { S.rpd = S.rph = fechaIso(new Date()); S.rp = null; }
    else if (a === 'rpsem') { const d = new Date(); S.rph = fechaIso(d); d.setDate(d.getDate() - 6); S.rpd = fechaIso(d); S.rp = null; }
    else if (a === 'rpmes') { const d = new Date(); S.rph = fechaIso(d); d.setDate(1); S.rpd = fechaIso(d); S.rp = null; }
    else if (a === 'rpver') { const x = $('#rpd').value, y = $('#rph').value; if (x && y) { S.rpd = x <= y ? x : y; S.rph = x <= y ? y : x; S.rp = null; } }
    else if (a === 'rpcsv') { if (S.rp) garzCSV(); }
    else if (a === 'cmhoy') { S.cmd = S.cmh = fechaIso(new Date()); S.cm = null; }
    else if (a === 'cmsem') { const d = new Date(); S.cmh = fechaIso(d); d.setDate(d.getDate() - 6); S.cmd = fechaIso(d); S.cm = null; }
    else if (a === 'cmmes') { const d = new Date(); S.cmh = fechaIso(d); d.setDate(1); S.cmd = fechaIso(d); S.cm = null; }
    else if (a === 'cmver') { const x = $('#cmd').value, y = $('#cmh').value; if (x && y) { S.cmd = x <= y ? x : y; S.cmh = x <= y ? y : x; S.cm = null; } }
    else if (a === 'cmcsv') { if (S.cm) cmCSV(); }
    else if (a === 'opc') { const t = d.o || ''; if (!(S.note || '').split(' · ').includes(t)) S.note = (S.note ? S.note + ' · ' : '') + t; }
    else if (a === 'mover') {
      const to = +S.f['mv-mesa'], ab = abiertas(S.mesa);
      if (!to || !ab.length) { toast('Elige la mesa de destino', 'tk-c'); }
      else if (!puedeCobrarEsta(S.mesa)) alert('Esta mesa la atiende ' + (duenoMesa(S.mesa) || 'otro garzón') + '.');
      else if (!pideOk('¿Mover los pedidos de ' + nm(S.mesa) + ' a ' + nm(to) + '?')) { }
      else if (!fallo(await sb.from('resto_comandas').update({ mesa: to }).in('id', ab.map(c => c.id)))) { toast('Pedidos movidos a ' + nm(to), 'tk-l'); delete S.f['mv-mesa']; S.mesa = to; await cargar(); }
    }
    else if (a === 'cerrar') { S.cerrando = true; S.parcial = false; S.sel = {}; resetCobro(); S.propina = true; aplicarPP(S.mesa); }
    else if (a === 'nocerrar') S.cerrando = false;
    else if (a === 'parcial') { S.parcial = true; S.cerrando = false; S.sel = {}; resetCobro(); }
    else if (a === 'noparcial') { S.parcial = false; S.sel = {}; resetCobro(); }
    else if (a === 'pinc' || a === 'pdec') {
      const c = abiertas(S.mesa).find(x => x.id === d.c), it = c && c.items[+d.i];
      if (it) { const k = d.c + ':' + d.i, v = (S.sel[k] || 0) + (a === 'pinc' ? 1 : -1); if (v > 0) S.sel[k] = Math.min(it.q - (it.pg || 0), v); else delete S.sel[k]; }
    }
    else {
      S.busy = true;
      if (a === 'enviar') {
        const conStock = L().menu.filter(i => S.cart[i.id] && i.s != null).map(i => [i.id, S.cart[i.id]]), vendidos = L().menu.filter(i => S.cart[i.id]).map(i => [i.id, S.cart[i.id]]);
        const items = L().menu.filter(i => S.cart[i.id]).map(i => ({ n: i.n, q: S.cart[i.id], p: i.p, e: i.e }));
        /* una comanda por estación: lo de cocina espera en Cocina; lo de cafetería queda anotado y ya entregado */
        const filas = ['cocina', 'cafeteria'].map(e => items.filter(x => x.e === e)).filter(g => g.length)
          .map(g => ({ id: uid(), local_id: D.id, mesa: S.mesa, items: g, nota: S.note.trim(), garzon: garzonDe(S.mesa) || null, estado: g[0].e === 'cafeteria' ? 'entregado' : 'pendiente', t: Date.now() }));
        if (filas.length) {
          const r = await sb.from('resto_comandas').insert(filas.map(({ t, ...f }) => f));
          if (r && r.error && esRed(r)) {
            OUT.push({ k: 'enviar', filas, stock: conStock, por: S.quien || '', t: Date.now() }); S.sinRed = true; outSave(); outAplicar();
            S.cart = {}; S.note = ''; toast('Sin conexión: pedido guardado, se enviará solo', 'tk-l');
          } else if (!fallo(r)) { for (const [mid, q] of conStock) await sb.rpc('resto_stock_mover', { p_menu: mid, p_delta: -q, p_motivo: 'venta', p_por: S.quien || '', p_log: false }); consumirRecetas(vendidos); S.cart = {}; S.note = ''; }
        }
      } else if (a === 'pagarparte') {
        /* un cliente se retira y paga solo lo suyo: se registra ese pago y esas unidades quedan descontadas de la mesa */
        const pick = [];
        abiertas(S.mesa).forEach(c => c.items.forEach((i, ix) => { const q = Math.min(S.sel[c.id + ':' + ix] || 0, i.q - (i.pg || 0)); if (q > 0) pick.push({ c, ix, q, i }); }));
        if (pick.length) {
          await ensureSes();
          const sub = pick.reduce((s, x) => s + x.q * x.i.p, 0);
          const pe = Math.max(0, Math.round(+S.pe || 0)), pt = conTarjeta() ? Math.max(0, Math.round(+S.pt || 0)) : 0;
          const cpp = calcPago(sub);
          const r = await conAut(() => insertarCuenta({ local_id: D.id, mesa: S.mesa, total: cpp.neto, propina: cpp.prop, metodo: S.metodo, garzon: garzonDe(S.mesa) || null, items: pick.map(x => ({ n: x.i.n, q: x.q, p: x.i.p, e: x.i.e })), ...extraCuenta(), ...descCampos(sub), ...peCampos(pe), ...mixCampos(cpp), ...(pt ? { propina_tarj: pt } : {}) }));
          if (!fallo(r)) {
            for (const c of new Set(pick.map(x => x.c))) {
              const items = c.items.map((it, ix) => { const x = pick.find(y => y.c === c && y.ix === ix); return x ? { ...it, pg: (it.pg || 0) + x.q } : it; });
              const lista = items.every(it => (it.pg || 0) >= it.q) && c.estado === 'entregado';
              if (fallo(await sb.from('resto_comandas').update({ items, ...(lista ? { cerrada: true } : {}) }).eq('id', c.id))) break;
            }
            S.parcial = false; S.sel = {}; resetCobro();
          }
        }
      } else if (a === 'pagar') {
        await ensureSes();
        const ab = abiertas(S.mesa), tot = totalMesa(S.mesa);
        const pe = Math.max(0, Math.round(+S.pe || 0)), pt = conTarjeta() ? Math.max(0, Math.round(+S.pt || 0)) : 0;
        const restantes = ab.flatMap(c => c.items.map(i => ({ n: i.n, q: i.q - (i.pg || 0), p: i.p, e: i.e })).filter(i => i.q > 0));
        const cpg = calcPago(tot);
        const cuenta = { id: uid(), local_id: D.id, mesa: S.mesa, total: cpg.neto, propina: cpg.prop, metodo: S.metodo, garzon: garzonDe(S.mesa) || null, items: restantes, ...extraCuenta(), ...descCampos(tot), ...peCampos(pe), ...mixCampos(cpg), ...(pt ? { propina_tarj: pt } : {}) };
        /* si otra persona u otro equipo ya cobró esta mesa, no se cobra de nuevo */
        let yaCobrada = false;
        if (tot > 0 && ab.length) { const chk = await sb.from('resto_comandas').select('id,cerrada').in('id', ab.map(c => c.id)); yaCobrada = !chk.error && Array.isArray(chk.data) && (chk.data.length < ab.length || chk.data.some(x => x.cerrada)); }
        const r = yaCobrada ? { yaCobrada: true } : tot > 0 ? await conAut(() => insertarCuenta(cuenta)) : {};
        const fin = () => { S.cerrando = false; S.mesa = null; if (S.back) { S.view = S.back; S.back = null; } resetCobro(); };
        if (r && r.error && esRed(r) && !S.desc && !S.aut) {
          OUT.push({ k: 'pagar', cuenta, cids: ab.map(c => c.id), pedido: S.mesa >= 1000 ? S.mesa : 0, t: Date.now() }); S.sinRed = true; outSave(); outAplicar();
          toast('Sin conexión: cobro guardado, se enviará solo', 'tk-l'); fin();
        } else if (r && r.yaCobrada) { S.lastErr = true; alert('Esta mesa ya fue cobrada (por otra persona o en otro equipo). No se cobró de nuevo.'); fin(); }
        else if (!fallo(r)) { fallo(await sb.from('resto_comandas').update({ cerrada: true }).in('id', ab.map(c => c.id))); if (S.mesa >= 1000) await sb.from('resto_pedidos').update({ cerrado: true }).eq('local_id', D.id).eq('num', S.mesa); fin(); }
      } else if (a === 'avanzar') {
        const c = L().comandas.find(x => x.id === d.id);
        const cierra = !!(d.to === 'entregado' && c && pagada(c));
        const r = await sb.from('resto_comandas').update({ estado: d.to, ...(cierra ? { cerrada: true } : {}) }).eq('id', d.id);
        if (r && r.error && esRed(r)) { OUT.push({ k: 'avanzar', id: d.id, to: d.to, cierra, t: Date.now() }); S.sinRed = true; outSave(); outAplicar(); toast('Sin conexión: se enviará solo', 'tk-l'); }
        else fallo(r);
      }
      else if (a === 'anuok') {
        const f = S.an, c = f && abiertas(S.mesa).find(x => x.id === f.c), it = c && c.items.find(x => x.n === f.n);
        if (c && it && puedeVerMesa(S.mesa) && !anuPend(c.id, it.n)) {
          const cant = Math.min(anuLibre(it), Math.max(1, Math.round(+S.f['anu-q'] || 1)));
          const det = (S.f['anu-t'] || '').trim(), motivo = ((S.f['anu-m'] || ANU_MOTIVOS[0]) + (det ? ' · ' + det : '')).slice(0, 200);
          const directo = anuDirecto(c), por = esAdm() ? (S.quien || 'Administradora') : 'Sin autorización (cafetería)';
          const fila = { local_id: D.id, comanda_id: c.id, item_n: it.n, cantidad: cant, precio: it.p, mesa: c.mesa, garzon: c.garzon || (S.rol === 'garzon' ? S.quien : null), estacion: esCafe(c) ? 'cafeteria' : 'cocina', estado_comanda: c.estado, motivo, pedida_por: S.quien || 'Administradora', estado: directo ? 'aprobada' : 'pendiente', ...(directo ? { resuelta_por: por, resuelta_at: ahoraIso() } : {}) };
          const r = await sb.from('resto_anulaciones').insert(fila).select().single();
          if (!fallo(r)) {
            if (directo) await anuAplicar(r.data, por);
            S.an = null; ['anu-q', 'anu-m', 'anu-t'].forEach(k => delete S.f[k]);
            toast(directo ? 'Producto quitado de la cuenta' : 'Solicitud enviada a la administradora', 'tk-l');
          }
        }
      }
      else if (a === 'anuaprobar' && esAdm()) { const x = (D.anulaciones || []).find(y => y.id === d.id && y.estado === 'pendiente'); if (x && await anuAplicar(x, S.quien || 'Administradora')) toast('Anulación aprobada', 'tk-l'); }
      else if (a === 'anurech' && esAdm()) { const x = (D.anulaciones || []).find(y => y.id === d.id && y.estado === 'pendiente'); if (x && !fallo(await sb.from('resto_anulaciones').update({ estado: 'rechazada', resuelta_por: S.quien || 'Administradora', resuelta_at: ahoraIso() }).eq('id', x.id))) toast('Solicitud rechazada', 'tk-l'); }
      else if (a === 'anupinok') {
        const x = (D.anulaciones || []).find(y => y.id === S.anp && y.estado === 'pendiente'), pin = S.f['anu-pin'] || '';
        if (!x) S.anp = null;
        else if ((S.anpN || 0) >= 5) S.anpE = 'Demasiados intentos. Pide a la administradora que la apruebe desde su pantalla.';
        else if (!/^\d{4,8}$/.test(pin) || !D.adminPin) { S.anpN = (S.anpN || 0) + 1; S.anpE = 'PIN incorrecto'; }
        else {
          /* el servidor verifica el PIN de la administradora y entrega un pase de 3 minutos solo para esta autorización */
          const lr = await loginRol('admin', 'admin', pin, true);
          let ok = false, tmp = null;
          if (lr.legacy) ok = (await hpin('admin', pin)) === D.adminPin; else if (lr.ok) { ok = true; tmp = lr.token; }
          if (!ok) { S.anpN = (S.anpN || 0) + 1; S.anpE = lr.error === 'bloqueado' ? msgLogin(lr) : 'PIN incorrecto'; }
          else { const keep = RTOK; if (tmp) RTOK = tmp; let done = false; try { done = await anuAplicar(x, 'Administradora (PIN en el equipo de ' + (S.quien || 'garzón') + ')'); } finally { RTOK = keep; }
            if (done) { S.anpN = 0; S.anp = null; S.anpE = ''; delete S.f['anu-pin']; toast('Anulación autorizada', 'tk-l'); } }
        }
      }
      else if (a === 'mospagar') {
        const sel = L().menu.filter(i => S.cart[i.id]), sub = sel.reduce((a, i) => a + i.p * S.cart[i.id], 0);
        const yaMesa = sub > 0 ? mesaYaCobrada(sel.map(i => ({ n: i.n, q: S.cart[i.id] }))) : null;
        /* Mostrador repetido: la misma venta (mismos productos y cantidades) ya se cobró por mostrador hace menos de 3 minutos → pedir confirmación explícita */
        const firmaM = its => its.map(i => i.n + '×' + i.q).sort().join('|'), fNueva = firmaM(sel.map(i => ({ n: i.n, q: S.cart[i.id] })));
        const yaMos = !yaMesa && sub > 0 ? D.cuentas.filter(c => c.mesa === 0 && Date.now() - c.t < 180000 && firmaM(c.items || []) === fNueva).sort((a, b) => b.t - a.t)[0] : null;
        if (yaMos && !confirm('¡Atención! Esta misma venta (' + sel.map(i => S.cart[i.id] + ' × ' + i.n).join(', ') + ') ya se cobró por mostrador hace ' + Math.max(1, Math.round((Date.now() - yaMos.t) / 1000)) + ' segundos (' + money(yaMos.total + (yaMos.propina || 0) + (yaMos.pt || 0)) + ', ' + String(yaMos.metodo || '').toLowerCase() + ').\n\nSi es el mismo cliente, NO la cobres de nuevo: revisa la máquina de tarjetas.\n\n¿Es otro cliente y quieres cobrarla igual?')) { S.lastErr = true; }
        else if (yaMesa && !confirm('¡Atención! Estos mismos productos ya se cobraron en la Mesa ' + yaMesa.mesa + ' (' + money(yaMesa.total) + ', hace ' + Math.max(1, Math.round((Date.now() - yaMesa.t) / 60000)) + ' min).\n\nSi es el mismo cliente, NO lo cobres de nuevo.\n\n¿Es otra venta distinta y quieres cobrarla igual?')) { S.lastErr = true; }
        else if (sub > 0 && cajaAbierta()) {
          const pe = Math.max(0, Math.round(+S.pe || 0)), pt = conTarjeta() ? Math.max(0, Math.round(+S.pt || 0)) : 0;
          await ensureSes();
          const cpm = calcPago(sub);
          const r = await conAut(() => insertarCuenta({ local_id: D.id, mesa: 0, total: cpm.neto, propina: cpm.prop, metodo: S.metodo, garzon: S.rol === 'garzon' ? S.quien : null, items: sel.map(i => ({ n: i.n, q: S.cart[i.id], p: i.p, e: i.e })), ...extraCuenta(), ...descCampos(sub), ...peCampos(pe), ...mixCampos(cpm), ...(pt ? { propina_tarj: pt } : {}) }));
          if (!fallo(r)) {
            for (const i of sel) if (i.s != null) await sb.rpc('resto_stock_mover', { p_menu: i.id, p_delta: -S.cart[i.id], p_motivo: 'venta', p_por: S.quien || '', p_log: false });
            consumirRecetas(sel.map(i => [i.id, S.cart[i.id]]));
            /* lo que lleva preparación va a Cocina como comanda del mostrador (ya pagada), con la observación del cliente.
               Cafetería la preparan los garzones y los productos con código de barras salen empacados: no pasan por cocina. */
            const aCocina = sel.filter(i => i.e !== 'cafeteria' && !i.cb).map(i => ({ n: i.n, q: S.cart[i.id], p: i.p, e: i.e, pg: S.cart[i.id] }));
            if (aCocina.length) fallo(await sb.from('resto_comandas').insert({ local_id: D.id, mesa: 0, items: aCocina, nota: (S.note || '').trim(), garzon: S.rol === 'garzon' ? S.quien : null, estado: 'pendiente' }));
            S.note = '';
            S.mos = false; if (S.back && S.back !== 'mesas') S.view = S.back; S.back = null; S.cart = {}; S.propina = true; resetCobro();
          }
        }
      }
      else if (a === 'crearped') {
        const c = (S.f['np-c'] || '').trim(), t = (S.f['np-t'] || '').trim(), dir = (S.f['np-d'] || '').trim();
        if (!c) alert('Escribe el nombre del cliente.');
        else if (S.np.tipo === 'delivery' && !dir) alert('Escribe la dirección de entrega.');
        else {
          const mx = await sb.from('resto_pedidos').select('num').eq('local_id', D.id).order('num', { ascending: false }).limit(1);
          const num = Math.max(1000, mx.data && mx.data[0] ? mx.data[0].num : 1000) + 1;
          if (!fallo(await sb.from('resto_pedidos').insert({ local_id: D.id, num, tipo: S.np.tipo, cliente: c, telefono: t || null, direccion: dir || null }))) { S.np = null; S.f = {}; S.mesa = num; S.cart = {}; S.note = ''; S.cerrando = false; S.parcial = false; S.sel = {}; resetCobro(); }
        }
      }
      else if (a === 'cancelped') { if (S.mesa >= 1000 && !abiertas(S.mesa).length && !fallo(await sb.from('resto_pedidos').delete().eq('local_id', D.id).eq('num', S.mesa))) S.mesa = null; }
      else if (a === 'tabrir') {
        const tot = dnTotal('a'), mal = dnBad('a');
        if (mal.length) alert('Revisa estos montos, no corresponden a billetes o monedas completos: ' + mal.map(([v, n]) => n).join(', ') + '.');
        else if (!D.turno && (tot > 0 || confirm('No anotaste billetes ni monedas. ¿Abrir la caja con $0 de sencillo?'))) {
          const base = { local_id: D.id, abierto_por: S.quien || 'Administradora', monto_inicial: tot }, desg = dnObj('a');
          let r = await sb.from('resto_turnos').insert({ ...base, desglose_apertura: desg });
          if (r.error && /desglose/i.test(r.error.message || '')) r = await sb.from('resto_turnos').insert({ ...base, nota: 'Sencillo inicial: ' + (dnTxt(desg) || 'sin detalle') });
          if (!fallo(r)) { S.f = {}; S.th = null; }
        }
      }
      else if (a === 'facno') { if (confirm('¿Descartar la factura escaneada? No se ingresa nada.')) { S.fac = null; Object.keys(S.f).filter(k => /^f[al]-/.test(k)).forEach(k => delete S.f[k]); } }
      else if (a === 'facok') {
        const F = S.fac, tipo = GTIPOS.includes(S.f['fa-tipo']) ? S.f['fa-tipo'] : 'Factura', num = (S.f['fa-num'] || '').trim(), prov = (S.f['fa-prov'] || '').trim(), caja = S.f['fa-pago'] === 'caja';
        const ls = F ? F.desc.map((d, k) => ({ d, k, sel: S.f['fl-i-' + k] || 'nuevo', n: (S.f['fl-n-' + k] || '').trim(), u: S.f['fl-u-' + k] || 'un', q: numD('fl-q-' + k), m: Math.round(+S.f['fl-m-' + k] || 0) })).filter(l => l.sel !== 'saltar') : [];
        const mal = ls.find(l => !(l.q > 0) || !(l.m > 0) || (l.sel === 'nuevo' && !l.n));
        const nuevos = ls.filter(l => l.sel === 'nuevo'), tot = ls.reduce((s, l) => s + l.m, 0);
        if (!esAdm()) alert('El inventario de producción lo maneja la administradora.');
        else if (!F || !ls.length) alert('No hay líneas para ingresar.');
        else if (mal) alert('Revisa la línea «' + mal.d + '»: ' + (mal.sel === 'nuevo' && !mal.n ? 'falta el nombre del insumo nuevo.' : !(mal.q > 0) ? 'falta la cantidad.' : 'falta el total.'));
        else if (!prov) alert('Escribe el proveedor.');
        else if (tipo !== 'Sin documento' && !num) alert('Escribe el número de la ' + tipo.toLowerCase() + '.');
        else if (caja && !D.turno) alert('La caja está cerrada: no se puede pagar con dinero de la caja. Elige "Otro medio" o abre la caja.');
        else if (new Set(nuevos.map(l => norm(l.n))).size < nuevos.length) alert('Hay dos insumos nuevos con el mismo nombre. Elige el insumo existente o cambia el nombre.');
        else if (confirm('¿Ingresar ' + tipo.toLowerCase() + (num && tipo !== 'Sin documento' ? ' N° ' + num : '') + ' de ' + prov + '?\n\n' + ls.map(l => '• ' + fmtQ(l.q) + ' ' + unTxt(l.sel === 'nuevo' ? l.u : (D.insumos.find(x => x.id === l.sel) || {}).u || 'un') + ' de ' + (l.sel === 'nuevo' ? l.n + ' (nuevo)' : (D.insumos.find(x => x.id === l.sel) || {}).n) + ' · ' + money(l.m)).join('\n') + '\n\nTotal ' + money(tot) + (caja ? ' pagado con dinero de la caja' : ''))) {
          const mover = (id, delta, motivo, extra) => sb.rpc('resto_insumo_mover', { p_insumo: id, p_delta: delta, p_motivo: motivo, p_por: S.quien || 'Administradora', ...(extra || {}) });
          let ok = 0; const errores = [];
          for (const l of ls) {
            let id = l.sel;
            if (id === 'nuevo') {
              const ya = D.insumos.find(x => x.on && norm(x.n) === norm(l.n));
              if (ya) id = ya.id;
              else { const r = await sb.from('resto_insumos').insert({ local_id: D.id, nombre: l.n, unidad: l.u, stock: 0, stock_min: 0 }).select('id').single(); if (r.error) { errores.push(l.n + ': ' + r.error.message); continue; } id = r.data.id; }
            }
            const r = await mover(id, l.q, 'compra', { p_costo: l.m, p_tipo: tipo, p_num: tipo === 'Sin documento' ? null : num, p_prov: prov, p_caja: caja });
            if (r.error) errores.push(l.d + ': ' + r.error.message); else ok++;
          }
          if (ok && caja) fallo(await sb.from('resto_gastos').insert({ local_id: D.id, turno_id: D.turno.id, tipo, numero: tipo === 'Sin documento' ? null : num, proveedor: prov, detalle: 'Compra de insumos (factura escaneada): ' + ls.map(l => l.sel === 'nuevo' ? l.n : (D.insumos.find(x => x.id === l.sel) || {}).n).join(', ').slice(0, 300), monto: tot, registrado_por: S.quien || 'Administradora' }));
          if (ok && !(D.provs || []).some(p => norm(p.n) === norm(prov))) await sb.from('resto_proveedores').insert({ local_id: D.id, nombre: prov, nota: S.fac.rut ? 'RUT ' + S.fac.rut : null });
          if (errores.length) alert('Se ingresaron ' + ok + ' de ' + ls.length + ' líneas. No se pudo ingresar:\n' + errores.join('\n') + '\n\nRegístralas a mano en "Registrar compra a mano".');
          S.fac = null; Object.keys(S.f).filter(k => /^f[al]-/.test(k)).forEach(k => delete S.f[k]);
          await cargar(); if (ok) toast('Factura ingresada · ' + ok + ' producto' + (ok === 1 ? '' : 's') + ' · ' + prov, 'tk-l');
        }
      }
      else if (['insadd', 'inscompra', 'insuso', 'insmerma', 'inscont', 'insmin', 'insoff'].includes(a) && esAdm()) {
        const mover = (id, delta, motivo, extra) => sb.rpc('resto_insumo_mover', { p_insumo: id, p_delta: delta, p_motivo: motivo, p_por: S.quien || 'Administradora', ...(extra || {}) });
        const it = D.insumos.find(x => x.id === d.id);
        if (a === 'insadd') {
          const n = (S.f['i-n'] || '').trim(), u = S.f['i-u'] || 'un', st = numD('i-s'), mn = numD('i-min');
          if (!n) alert('Escribe el nombre del insumo.');
          else if (D.insumos.some(x => x.on && norm(x.n) === norm(n))) alert('Ya existe un insumo llamado "' + n + '".');
          else if ((st !== null && st < 0) || (mn !== null && mn < 0)) alert('Las cantidades no pueden ser negativas.');
          else {
            const r = await sb.from('resto_insumos').insert({ local_id: D.id, nombre: n, unidad: u, stock: 0, stock_min: mn || 0 }).select().single();
            if (!fallo(r)) {
              if (st > 0 && r.data) fallo(await mover(r.data.id, st, 'conteo', { p_nota: 'Cantidad inicial' }));
              ['i-n', 'i-u', 'i-s', 'i-min'].forEach(k => delete S.f[k]); await cargar(); toast('Insumo agregado · ' + n, 'tk-l');
            }
          }
        }
        else if (a === 'inscompra') {
          const ins = D.insumos.find(x => x.id === S.f['c-ins']), q = numD('c-q'), m = Math.round(+S.f['c-m']), tipo = GTIPOS.includes(S.f['c-tipo']) ? S.f['c-tipo'] : 'Boleta', num = (S.f['c-num'] || '').trim(), prov = (S.f['c-prov'] || '').trim(), caja = S.f['c-pago'] === 'caja';
          if (!ins) alert('Elige el insumo que compraste.');
          else if (!(q > 0)) alert('Escribe la cantidad comprada.');
          else if (!(m > 0)) alert('Escribe el total pagado.');
          else if (tipo !== 'Sin documento' && !num) alert('Escribe el número de la ' + tipo.toLowerCase() + '. Si no hay documento, elige "Sin documento".');
          else if (!prov) alert('Escribe el proveedor.');
          else if (caja && !D.turno) alert('La caja está cerrada: no se puede pagar con dinero de la caja. Elige "Otro medio" o abre la caja.');
          else if (confirm('¿Registrar la compra de ' + fmtQ(q) + ' ' + unTxt(ins.u) + ' de ' + ins.n + ' por ' + money(m) + (caja ? ' pagada con dinero de la caja' : '') + '?')) {
            const r = await mover(ins.id, q, 'compra', { p_costo: m, p_tipo: tipo, p_num: tipo === 'Sin documento' ? null : num, p_prov: prov, p_caja: caja });
            if (!fallo(r)) {
              if (caja) fallo(await sb.from('resto_gastos').insert({ local_id: D.id, turno_id: D.turno.id, tipo, numero: tipo === 'Sin documento' ? null : num, proveedor: prov, detalle: 'Compra de insumo: ' + ins.n + ' (' + fmtQ(q) + ' ' + unTxt(ins.u) + ')', monto: m, registrado_por: S.quien || 'Administradora' }));
              ['c-ins', 'c-q', 'c-m', 'c-tipo', 'c-num', 'c-prov', 'c-pago'].forEach(k => delete S.f[k]); await cargar(); toast('Compra registrada · ' + ins.n, 'tk-l');
            }
          }
        }
        else if (it && (a === 'insuso' || a === 'insmerma' || a === 'inscont' || a === 'insmin')) {
          const q = numD('iq-' + it.id);
          if (q === null || q < 0 || (a !== 'inscont' && a !== 'insmin' && q === 0)) alert('Escribe una cantidad.');
          else if (a === 'insmin') { if (!fallo(await sb.from('resto_insumos').update({ stock_min: q }).eq('id', it.id))) { delete S.f['iq-' + it.id]; await cargar(); } }
          else if ((a === 'insuso' || a === 'insmerma') && q > it.s) alert('No alcanza: solo hay ' + fmtQ(it.s) + ' ' + unTxt(it.u) + ' de ' + it.n + '.');
          else {
            const nota = a === 'insmerma' ? ((prompt('Motivo de la merma (se pierde o vence):') || '').trim() || null) : null;
            const r = await mover(it.id, a === 'inscont' ? q - it.s : -q, a === 'insuso' ? 'uso' : a === 'insmerma' ? 'merma' : 'conteo', nota ? { p_nota: nota } : {});
            if (!fallo(r)) { delete S.f['iq-' + it.id]; await cargar(); }
          }
        }
        else if (it && a === 'insoff') { if (confirm('¿Quitar "' + it.n + '" del inventario de producción? Sus movimientos quedan registrados.')) { if (!fallo(await sb.from('resto_insumos').update({ activo: false }).eq('id', it.id))) await cargar(); } }
      }
      else if (['pvadd', 'pvdel', 'recadd', 'recdel', 'ocnueva', 'ocrec', 'ocanu', 'insvence', 'cgapl'].includes(a) && esAdm()) {
        if (a === 'pvadd') {
          const n = (S.f['pv-n'] || '').trim();
          if (!n) alert('Escribe el nombre del proveedor.');
          else if (!fallo(await sb.from('resto_proveedores').insert({ local_id: D.id, nombre: n, telefono: (S.f['pv-t'] || '').trim() || null, correo: (S.f['pv-m'] || '').trim() || null }))) { ['pv-n', 'pv-t', 'pv-m'].forEach(k => delete S.f[k]); await cargar(); }
        }
        else if (a === 'pvdel') { if (confirm('¿Quitar este proveedor?') && !fallo(await sb.from('resto_proveedores').update({ activo: false }).eq('id', d.id))) await cargar(); }
        else if (a === 'recadd') {
          const m = S.f['r-m'], i = S.f['r-i'], q = numD('r-q');
          if (!m || !i || !(q > 0)) alert('Elige el producto, el insumo y la cantidad.');
          else if (!fallo(await sb.from('resto_recetas').upsert({ local_id: D.id, menu_id: m, insumo_id: i, cantidad: q }, { onConflict: 'menu_id,insumo_id' }))) { ['r-i', 'r-q'].forEach(k => delete S.f[k]); await cargar(); toast('Receta actualizada', 'tk-l'); }
        }
        else if (a === 'recdel') { if (!fallo(await sb.from('resto_recetas').delete().eq('id', d.id))) await cargar(); }
        else if (a === 'ocnueva') {
          const pv = S.f['oc-pv'], bajos = bajoIns();
          if (!pv) alert('Elige el proveedor.');
          else if (!bajos.length) alert('No hay insumos bajo el mínimo.');
          else if (!fallo(await sb.from('resto_ordenes_compra').insert({ local_id: D.id, proveedor: pv, estado: 'pendiente', items: bajos.map(i => ({ insumo_id: i.id, n: i.n, u: unTxt(i.u), q: sugerido(i) })), creada_por: S.quien || 'Administradora' }))) { await cargar(); toast('Orden creada: envíala por WhatsApp o correo', 'tk-l'); }
        }
        else if (a === 'ocrec' || a === 'ocanu') {
          if (confirm(a === 'ocrec' ? '¿Marcar como recibida? Recuerda registrar la compra en Inventario de producción para sumar el stock.' : '¿Anular esta orden?') && !fallo(await sb.from('resto_ordenes_compra').update(a === 'ocrec' ? { estado: 'recibida', recibida_at: new Date().toISOString() } : { estado: 'anulada' }).eq('id', d.id))) await cargar();
        }
        else if (a === 'insvence') {
          const it = D.insumos.find(x => x.id === d.id);
          if (it) { const v = prompt('Fecha de vencimiento de «' + it.n + '» (AAAA-MM-DD). Vacío para quitar:', it.v || ''); if (v !== null) { const f = v.trim(); if (f && !/^\d{4}-\d{2}-\d{2}$/.test(f)) alert('Usa el formato AAAA-MM-DD, por ejemplo 2026-12-31.'); else if (!fallo(await sb.from('resto_insumos').update({ vence: f || null }).eq('id', it.id))) await cargar(); } }
        }
        else if (a === 'cgapl') {
          const cambios = D.insumos.filter(i => i.on && S.f['cg-' + i.id] !== undefined && String(S.f['cg-' + i.id]).trim() !== '').map(i => ({ i, q: +String(S.f['cg-' + i.id]).replace(',', '.') })).filter(x => !isNaN(x.q) && x.q >= 0 && x.q !== x.i.s);
          if (!cambios.length) alert('No hay diferencias que aplicar.');
          else if (confirm('Se ajustarán ' + cambios.length + ' insumos a lo contado. ¿Aplicar?')) {
            let mal = false;
            for (const c of cambios) { if (fallo(await sb.rpc('resto_insumo_mover', { p_insumo: c.i.id, p_delta: c.q - c.i.s, p_motivo: 'conteo', p_por: S.quien || 'Administradora', p_nota: 'Conteo físico guiado' }))) { mal = true; break; } }
            D.insumos.forEach(i => delete S.f['cg-' + i.id]);
            await cargar(); if (!mal) toast('Conteo aplicado', 'tk-l');
          }
        }
      }
      else if (a === 'rsp' && esAdm()) { S.rsp = d.p; await rsCargar(); }
      else if (a === 'rsxls' && esAdm() && S.rs && S.rs.cur) rsExcel();
      else if (a === 'rspdf' && esAdm()) window.print();
      else if (a === 'rswa' && esAdm() && S.rs && S.rs.A) {
        let num = ''; try { num = localStorage.getItem('resto_wa') || ''; } catch (e) { }
        const v = prompt('Número de WhatsApp al que se envía el resumen (con código de país, ej. 56912345678):', num);
        if (v !== null) { const n = v.replace(/\D/g, ''); try { localStorage.setItem('resto_wa', n); } catch (e) { } window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(rsTexto()), '_blank', 'noopener'); }
      }
      else if (a === 'respaldo' && esAdm()) { try { await respaldo(); toast('Respaldo descargado', 'tk-l'); } catch (e) { alert('No se pudo hacer el respaldo: ' + e.message); } }
      else if (a === 'setfondo' && esAdm()) {
        const raw = String(S.f['fondo-in'] ?? D.fondo ?? '').replace(/\D/g, ''), v = raw ? Math.min(+raw, 100000000) : 0;
        let rr = await sb.from('resto_locales').update({ fondo_caja: v, fondo_desde: new Date().toISOString() }).eq('id', D.id);
        if (rr.error && /fondo_desde/i.test(rr.error.message || '')) rr = await sb.from('resto_locales').update({ fondo_caja: v }).eq('id', D.id);
        if (!fallo(rr)) { delete S.f['fondo-in']; toast('Sencillo de partida guardado · ' + money(v), 'tk-l'); }
      }
      else if (a === 'gpedir' && D.turno) {
        const g = (D.gastos || []).find(x => x.id === d.id && x.turno_id === D.turno.id && !x.anul);
        const mot = g ? (prompt('¿Por qué hay que anular este gasto (' + g.tipo + (g.num ? ' N° ' + g.num : '') + ' · ' + money(g.m) + ')? La administradora lo revisará.') || '').trim() : '';
        if (g && mot) { if (!fallo(await sb.from('resto_gastos').update({ anul_pedida_por: S.quien || 'Caja', anul_pedida_motivo: mot }).eq('id', g.id))) toast('Solicitud enviada a la administradora', 'tk-l'); }
      }
      else if (a === 'ganular' && esAdm() && D.turno) {
        const g = (D.gastos || []).find(x => x.id === d.id && x.turno_id === D.turno.id && !x.anul);
        const mot = g ? (prompt('Motivo de la anulación del gasto ' + g.tipo + (g.num ? ' N° ' + g.num : '') + ' por ' + money(g.m) + ' (queda registrado):', g.pedMot || '') || '').trim() : '';
        if (g && mot) { if (!fallo(await sb.from('resto_gastos').update({ anulado: true, anulado_por: S.quien || 'Administradora', anulado_at: new Date().toISOString(), anulado_motivo: mot }).eq('id', g.id))) toast('Gasto anulado · el registro se conserva', 'tk-l'); }
      }
      else if (a === 'pushon' && (esAdm() || esGarzonRol())) { try { await pushActivar(); toast('Avisos activados en este equipo', 'tk-l'); } catch (e) { alert('No se pudieron activar los avisos: ' + (e.message || e)); } }
      else if (a === 'pushoff' && (esAdm() || esGarzonRol())) { try { await pushApagar(); toast('Avisos desactivados', 'tk-l'); } catch (e) { alert('No se pudieron desactivar los avisos: ' + (e.message || e)); } }
      else if (a === 'cmetodo' && esAdm() && D.turno) {
        const c = D.cuentas.find(x => x.id === d.id && x.t >= +new Date(D.turno.abierto_at));
        const sug = c ? (c.metodo === 'Tarjeta' ? 'Efectivo' : 'Tarjeta') : '';
        const raw = c ? prompt('Forma de pago correcta de ' + (c.mesa > 0 ? nm(c.mesa) : 'Mostrador') + ' (' + money(c.total + c.propina + c.pt) + '). Hoy figura ' + c.metodo + '. Escribe Efectivo, Tarjeta o Transferencia:', sug) : null;
        const x = String(raw || '').trim().toLowerCase(), nuevo = /^e/.test(x) ? 'Efectivo' : /^tar|^tj/.test(x) ? 'Tarjeta' : /^tr/.test(x) ? 'Transferencia' : '';
        if (c && raw !== null && !nuevo) alert('Escribe Efectivo, Tarjeta o Transferencia.');
        else if (c && nuevo === c.metodo) alert('Ese cobro ya figura como ' + c.metodo + '.');
        else if (c && nuevo && c.pt && nuevo !== 'Tarjeta' && !confirm('Este cobro incluía ' + money(c.pt) + ' de propina extra con tarjeta. Al pasarlo a ' + nuevo + ' esa propina extra se quita. ¿Continuar?')) { /* cancelado */ }
        else if (c && nuevo) {
          const mot = (prompt('Motivo de la corrección de ' + c.metodo + ' a ' + nuevo + ' (queda registrado):', 'Se registró con la forma de pago equivocada') || '').trim();
          if (mot && !fallo(await sb.from('resto_cuentas').update({ metodo: nuevo, ...(nuevo !== 'Tarjeta' && c.pt ? { propina_tarj: 0 } : {}), metodo_editado_por: S.quien || 'Administradora', metodo_editado_motivo: mot }).eq('id', c.id))) toast('Cobro corregido · ' + c.metodo + ' → ' + nuevo, 'tk-l');
        }
      }
      else if (a === 'geditar' && esAdm() && D.turno) {
        const g = (D.gastos || []).find(x => x.id === d.id && x.turno_id === D.turno.id && !x.anul);
        const raw = g ? prompt('Monto correcto del gasto ' + g.tipo + (g.num ? ' N° ' + g.num : '') + ' (' + g.prov + '). Hoy figura ' + money(g.m) + ':', g.m) : null;
        const m = raw === null ? 0 : Math.round(+String(raw).replace(/\D/g, ''));
        if (g && raw !== null && !(m > 0)) alert('Escribe un monto mayor a cero.');
        else if (g && m > 0 && m === g.m) alert('Ese ya es el monto del gasto.');
        else if (g && m > 0 && m > 20 * g.m && !confirm('El monto nuevo (' + money(m) + ') es mucho mayor que el actual (' + money(g.m) + '). ¿Es correcto?')) { /* cancelado */ }
        else if (g && m > 0) {
          const mot = (prompt('Motivo de la corrección (queda registrado junto al monto original ' + money(g.mOrig != null ? g.mOrig : g.m) + '):', 'Error al digitar el monto') || '').trim();
          if (mot && !fallo(await sb.from('resto_gastos').update({ monto: m, editado_por: S.quien || 'Administradora', editado_motivo: mot }).eq('id', g.id))) toast('Gasto corregido · ' + money(g.m) + ' → ' + money(m), 'tk-l');
        }
      }
      else if (a === 'gasto' && D.turno) {
        const tipo = GTIPOS.includes(S.f['g-tipo']) ? S.f['g-tipo'] : 'Boleta', num = (S.f['g-num'] || '').trim(), prov = (S.f['g-prov'] || '').trim(), det = (S.f['g-det'] || '').trim(), m = Math.round(+S.f['g-monto']);
        if (tipo !== 'Sin documento' && !num) alert('Escribe el número de la ' + tipo.toLowerCase() + '. Si no hay documento, elige "Sin documento".');
        else if (!prov) alert('Escribe a quién se le pagó (proveedor).');
        else if (!det) alert('Escribe el detalle: qué se compró o pagó.');
        else if (!(m > 0)) alert('Escribe el monto que salió de la caja.');
        else if (confirm('¿Registrar gasto de ' + money(m) + ' (' + tipo + (num ? ' N° ' + num : '') + ' · ' + prov + ')? Después solo la administradora podrá corregir el monto (queda registrado) o anularlo.')) {
          const r = await sb.from('resto_gastos').insert({ local_id: D.id, turno_id: D.turno.id, tipo, numero: tipo === 'Sin documento' ? null : num, proveedor: prov, detalle: det, monto: m, registrado_por: S.quien || 'Administradora' });
          if (!fallo(r)) { ['g-tipo', 'g-num', 'g-prov', 'g-det', 'g-monto'].forEach(k => delete S.f[k]); toast('Gasto registrado · ' + money(m), 'tk-l'); }
        }
      }
      else if (a === 'proppag' && D.turno) {
        const n = (d.n || '').trim(), pen = Math.round(+d.m) || 0;
        const v = n ? prompt('¿Cuánto le pagaste ahora a ' + n + ' de propina? Le faltan ' + money(pen) + ' por pagar. Se descuenta de lo que se paga al cerrar.', pen) : null;
        const m = v === null ? 0 : Math.round(+String(v).replace(/\D/g, ''));
        if (v !== null && !(m > 0)) alert('Escribe el monto en pesos que le pagaste.');
        else if (m > 0 && (m <= pen || confirm('Le vas a pagar ' + money(m) + ' a ' + n + ', más de lo que tiene acumulado (' + money(pen) + '). ¿Registrarlo igual?'))) {
          const r = await sb.from('resto_gastos').insert({ local_id: D.id, turno_id: D.turno.id, tipo: PTIPO, numero: null, proveedor: n, detalle: 'Propina pagada durante el turno', monto: m, registrado_por: S.quien || 'Administradora' });
          if (!fallo(r)) toast('Propina pagada a ' + n + ' · ' + money(m), 'tk-l');
        }
      }
      else if (a === 'retiro' && D.turno) {
        const m = Math.round(+S.f['r-monto']), mot = (S.f['r-mot'] || '').trim();
        if (!esAdm()) alert('Solo la administradora puede registrar retiros de la caja.');
        else if (!(m > 0)) alert('Escribe el monto que retiraste de la caja.');
        else if (!mot) alert('Escribe el motivo o destino del retiro.');
        else if (m > Math.max(0, turnoRes(D.turno).esp) && !confirm('El retiro (' + money(m) + ') es mayor que el efectivo que debe haber en caja (' + money(Math.max(0, turnoRes(D.turno).esp)) + '). ¿Registrarlo igual?')) { /* cancelado */ }
        else if (confirm('¿Registrar retiro de ' + money(m) + ' de la caja (' + mot + ')? Se descuenta del efectivo esperado.')) {
          const r = await sb.from('resto_gastos').insert({ local_id: D.id, turno_id: D.turno.id, tipo: 'Retiro', numero: null, proveedor: 'Retiro de efectivo', detalle: mot, monto: m, registrado_por: S.quien || 'Administradora' });
          if (!fallo(r)) { ['r-monto', 'r-mot'].forEach(k => delete S.f[k]); toast('Retiro registrado · ' + money(m), 'tk-l'); }
        }
      }
      else if (a === 'cvercuadre' && D.turno) {
        const t = D.turno, hayEf = DEN.some(([v]) => S.f[dnId('c', v)] !== undefined && S.f[dnId('c', v)] !== ''), tj = numF('ctarj'), tr = numF('ctrans'), mal = dnBad('c');
        if (!hayEf) alert('Primero anota los billetes y monedas que contaste.');
        else if (mal.length) alert('Revisa estos montos, no corresponden a billetes o monedas completos: ' + mal.map(([v, n]) => n).join(', ') + '.');
        else if (tj === null || tr === null) alert('Escribe el total de tarjetas del terminal y el de transferencias (0 si no hubo).');
        else { S.cVer = t.id; S.cPrimer = { ef: dnTotal('c'), tj, tr, esp: turnoRes(t).esp, at: new Date().toISOString() }; render(); }
      }
      else if (a === 'tcerrar' && D.turno) {
        const t = D.turno, r = turnoRes(t), open = D.comandas.filter(x => !x.cerrada).length;
        const ec = dnTotal('c'), tj = numF('ctarj'), tr = numF('ctrans'), nota = (S.f.tnota || '').trim(), mal = dnBad('c').concat(dnBad('d')), dj = dnTotal('d'), retiro = ec - dj;
        const dEf = ec - r.esp, dTj = tj === null ? 0 : tj - r.tj, dTr = tr === null ? 0 : tr - r.tr;
        if (mal.length) alert('Revisa estos montos, no corresponden a billetes o monedas completos: ' + mal.map(([v, n]) => n).join(', ') + '.');
        else if (tj === null || tr === null) alert('Escribe el total de tarjetas y el de transferencias (0 si no hubo).');
        else if (!ciegoVisto(t)) alert('Primero toca "Ya conté: ver cuadre" para comparar lo contado con el sistema.');
        else if (dj > ec) alert('El sencillo que dejas en caja (' + money(dj) + ') es mayor que el efectivo contado (' + money(ec) + '). Revisa los montos.');
        else if (!dj && !confirm('No anotaste el sencillo que queda en caja. ¿Cerrar sin dejar sencillo?')) { /* cancelado */ }
        else if ((dEf || dTj || dTr) && !nota) alert('La caja no cuadra. Escribe una observación que explique la diferencia antes de cerrar.');
        else if (r.pend && !confirm('Propinas a pagar en efectivo desde la caja: ' + money(r.pend) + '\n' + r.propGar.filter(o => o.pen > 0).map(o => o.n + ': ' + money(o.pen) + (o.ad ? ' (ya recibió ' + money(o.ad) + ' antes)' : '')).join('\n') + '\n\n¿Ya entregaste estas propinas a los garzones? Si no, entrégalas y vuelve a contar el efectivo antes de cerrar.')) { /* cancelado */ }
        else if (corteDe(t) && !confirm('Vas a cerrar la caja SOLO hasta el ' + diaCorte(corteDe(t)) + ' a las 23:59.\n\nSe cierra con ' + r.cuentas + ' cuenta' + (r.cuentas === 1 ? '' : 's') + ' y ventas por ' + money(r.vt) + '.\nTodo lo cobrado, gastado o retirado después pasa a un turno nuevo que parte con ' + money(dj) + ' de sencillo.\n\nEl cierre no se puede deshacer. ¿Continuar?')) { /* cancelado */ }
        else if (!open || confirm('Hay ' + open + ' pedido(s) todavía abiertos en mesas. ¿Cerrar la caja igual?')) {
          const hasta = corteDe(t);
          const base = { cerrado_at: new Date(hasta || Date.now()).toISOString(), cerrado_por: S.quien || 'Administradora', esperado_efectivo: r.esp, contado_efectivo: ec, diferencia: dEf, ventas_total: r.vt, ventas_efectivo: r.ef, ventas_tarjeta: r.tj, ventas_transf: r.tr, propinas: r.pr, cuentas: r.cuentas };
          const p1 = S.cPrimer || {}, des = { efectivo: dnObj('c'), tarjeta: tj, transferencia: tr, dif_tarjeta: dTj, dif_transferencia: dTr, conteo_ciego: { ef: p1.ef, tj: p1.tj, tr: p1.tr, esp: p1.esp, at: p1.at, recontado: p1.ef !== ec || p1.tj !== tj || p1.tr !== tr } }, deja = dnObj('d'), pagoProp = r.propGar.map(o => ({ n: o.n, m: o.tot, c: o.c, ...(o.ad ? { ad: o.ad } : {}) }));
          if (hasta) {
            /* Cierre con fecha de corte: una sola operación en la base (cierra el turno, abre el nuevo y traslada lo posterior) */
            const rr = await sb.rpc('resto_cerrar_turno_corte', { p_turno: t.id, p_corte: base.cerrado_at, p_cierre: { ...base, nota: nota || null, desglose_cierre: des, desglose_deja: deja, retiro_efectivo: retiro, gastos_total: r.gt, propinas_pagadas: r.pp, pago_propinas: pagoProp, monto_nuevo: dj } });
            if (rr.error && /resto_cerrar_turno_corte|schema cache|does not exist/i.test(rr.error.message || '')) alert('Falta ejecutar la migración 025 (cierre con corte) en Supabase. Avisa a Protech.');
            else if (!fallo(rr)) { await sb.from('resto_sesiones').update({ salida: new Date().toISOString() }).eq('turno_id', t.id).is('salida', null); S.ses = null; S.f = {}; S.th = null; toast('Caja cerrada hasta el ' + diaCorte(hasta) + ' · turno nuevo abierto', 'tk-l'); }
          } else {
          let u = await sb.from('resto_turnos').update({ ...base, nota: nota || null, desglose_cierre: des, desglose_deja: deja, retiro_efectivo: retiro, gastos_total: r.gt, propinas_pagadas: r.pp, pago_propinas: pagoProp }).eq('id', t.id);
          if (u.error && /desglose|retiro_efectivo|gastos_total|propinas_pagadas|pago_propinas/i.test(u.error.message || '')) u = await sb.from('resto_turnos').update({ ...base, nota: [t.nota, nota, 'Cierre: ' + (dnTxt(des.efectivo) || 'sin efectivo') + ' · tarjetas ' + money(tj) + ' · transferencias ' + money(tr), 'Quedó en caja: ' + (dnTxt(deja) || 'nada') + ' · efectivo de ventas retirado ' + money(retiro) + (r.gt ? ' · gastos ' + money(r.gt) : '') + (r.rt ? ' · retiros ' + money(r.rt) : ''), r.pp ? 'Propinas pagadas: ' + pagoProp.map(x => x.n + ' ' + money(x.m)).join(', ') : ''].filter(Boolean).join(' | ') }).eq('id', t.id);
          if (!fallo(u)) { await sb.from('resto_sesiones').update({ salida: new Date().toISOString() }).eq('turno_id', t.id).is('salida', null); S.ses = null; S.f = {}; S.th = null; }
          }
        }
      }
      else if (a === 'invdel') {
        const it = L().menu.find(x => x.id === d.id);
        if (!esAdm()) alert('Solo la administradora puede borrar productos.');
        else if (it && confirm('¿Borrar «' + it.n + '» (' + money(it.p) + (it.s == null ? '' : ', stock ' + it.s) + ')?\n\nSe quita de la carta y del inventario. Las ventas ya hechas no cambian. No se puede deshacer.')) {
          await sb.from('resto_recetas').delete().eq('menu_id', it.id);
          if (!fallo(await sb.from('resto_menu').delete().eq('id', it.id))) { ['pr-', 'cb-', 'sq-', 'sqb-'].forEach(k => delete S.f[k + it.id]); await cargar(); toast('Producto borrado · ' + it.n, 'tk-l'); }
        }
      }
      else if (a === 'sk_set' || a === 'sk_add' || a === 'sk_min' || a === 'sk_off') {
        const it = L().menu.find(x => x.id === d.id), raw = S.f[(d.src === 'sqb' ? 'sqb-' : 'sq-') + d.id], q = Math.round(+raw);
        if (it) {
          if (a === 'sk_off') fallo(await sb.from('resto_menu').update({ stock: null }).eq('id', d.id));
          else if (raw === undefined || raw === '' || isNaN(q) || q < 0) alert('Escribe una cantidad.');
          else {
            let r;
            if (a === 'sk_min') r = await sb.from('resto_menu').update({ stock_min: q }).eq('id', d.id);
            else if (a === 'sk_add') r = await sb.rpc('resto_stock_mover', { p_menu: d.id, p_delta: q, p_motivo: 'entrada', p_por: S.quien || '', p_log: true });
            else if (it.s == null) r = await sb.from('resto_menu').update({ stock: q }).eq('id', d.id);
            else r = await sb.rpc('resto_stock_mover', { p_menu: d.id, p_delta: q - it.s, p_motivo: 'conteo', p_por: S.quien || '', p_log: true });
            if (!fallo(r)) { delete S.f['sq-' + d.id]; delete S.f['sqb-' + d.id]; }
          }
        }
      }
      else if (a === 'pr_set') {
        const it = L().menu.find(x => x.id === d.id), raw = S.f['pr-' + d.id], p = Math.round(+raw);
        if (!it || raw === undefined) { /* sin cambios */ }
        else if (raw === '' || isNaN(p) || p <= 0) alert('Escribe un precio válido.');
        else if (p === it.p) { delete S.f['pr-' + d.id]; }
        else if (!fallo(await sb.from('resto_menu').update({ precio: p }).eq('id', d.id))) { delete S.f['pr-' + d.id]; toast('Precio actualizado · ' + it.n + ' · ' + money(p), 'tk-l'); }
      }
      else if (a === 'cb_set') {
        const cb = (S.f['cb-' + d.id] === undefined ? '' : S.f['cb-' + d.id]).trim(), it = L().menu.find(x => x.id === d.id), otro = cb && L().menu.find(x => x.cb === cb && x.id !== d.id);
        if (S.f['cb-' + d.id] === undefined) { /* sin cambios */ }
        else if (otro) alert('Ese código ya pertenece a "' + otro.n + '".');
        else if (it && !fallo(await sb.from('resto_menu').update({ codigo: cb || null }).eq('id', d.id))) { delete S.f['cb-' + d.id]; toast(cb ? 'Código guardado · ' + it.n : 'Código quitado · ' + it.n, 'tk-l'); }
      }
      else if (a === 'cancelcb') { S.nuevo = null; ['nn', 'nc', 'np', 'nq', 'ne'].forEach(k => delete S.f[k]); }
      else if (a === 'crearcb' && S.nuevo) {
        const n = (S.f.nn || '').trim(), c = (S.f.nc || '').trim() || 'General', p = Math.round(+S.f.np || 0), q = S.f.nq === undefined || S.f.nq === '' ? 0 : Math.round(+S.f.nq);
        if (!n || p <= 0) alert('Escribe el nombre y el precio de venta.');
        else if (isNaN(q) || q < 0) alert('La cantidad no es válida.');
        else {
          const r = await sb.from('resto_menu').insert({ local_id: D.id, nombre: n, categoria: c, precio: p, codigo: S.nuevo.cb, stock: q, ...(S.f.ne === 'cafeteria' ? { estacion: 'cafeteria' } : {}) }).select('id').single();
          if (!fallo(r)) {
            if (q > 0 && r.data) await sb.from('resto_stock_mov').insert({ local_id: D.id, menu_id: r.data.id, delta: q, motivo: 'entrada', por: S.quien || '' });
            S.nuevo = null; ['nn', 'nc', 'np', 'nq', 'ne'].forEach(k => delete S.f[k]); toast('Producto creado · ' + n, 'tk-l');
          }
        }
      }
      else if (a === 'rcrear') {
        const f = S.f, fecha = f.rf || hoyIso(), h = f.rh || '', nom = (f.rn || '').trim(), mesa = f.rm ? +f.rm : null;
        if (!h || !nom) alert('Escribe la hora y el nombre.');
        else {
          const mm = x => +x.slice(0, 2) * 60 + +x.slice(3, 5);
          const choca = mesa && L().reservas.some(r => r.estado === 'pendiente' && r.mesa === mesa && r.fecha === fecha && Math.abs(mm(r.hora) - mm(h)) < 120);
          if (!choca || confirm(nm(mesa) + ' ya tiene otra reserva cerca de esa hora. ¿Guardar igual?'))
            if (!fallo(await sb.from('resto_reservas').insert({ local_id: D.id, fecha, hora: h, personas: Math.max(1, Math.round(+f.rp || 2)), nombre: nom, telefono: (f.rt || '').trim() || null, mesa, nota: (f.rnota || '').trim() || null }))) S.f = {};
        }
      }
      else if (a === 'tqdia') { S.tcd = d.d || ''; if (d.d) S.tcm = d.d.slice(0, 7); }
      else if (a === 'tqmes') { const [y, m] = (S.tcm || hoyIso().slice(0, 7)).split('-').map(Number); S.tcm = fechaIso(new Date(y, m - 1 + (+d.v || 0), 1)).slice(0, 7); }
      else if (a === 'wsol-pasar') { const s = (S.wsol || []).find(x => x.id === d.id); if (s) { const e = s.entrega_at ? new Date(s.entrega_at) : null; S.ted = null; S.f = { tn: s.nombre || '', tt: s.telefono || '', td: s.descripcion || '', tnota: [s.nota, 'Pedido por WhatsApp'].filter(Boolean).join(' · '), ...(e ? { tf: fechaIso(e), th: e.toTimeString().slice(0, 5) } : {}) }; S.wsolSel = s.id; if (e) S.tcm = fechaIso(e).slice(0, 7); toast('Completa el precio y el abono, y guarda el encargo', 'tk-l'); } }
      else if (a === 'wsol-desc') { if (confirm('¿Descartar este pedido de WhatsApp? No se crea ningún encargo.')) { if (!fallo(await sb.from('resto_wa_solicitudes').update({ estado: 'descartada' }).eq('id', d.id))) { S.wsol = (S.wsol || []).filter(x => x.id !== d.id); if (S.wsolSel === d.id) S.wsolSel = null; } } }
      else if (a === 'tqcrear') {
        const f = S.f, cli = (f.tn || '').trim(), desc = (f.td || '').trim(), precio = Math.round(+f.tp || 0), fecha = f.tf || hoyIso(), h = f.th || '';
        const ab = S.ted ? 0 : Math.max(0, Math.round(+f.ta || 0)), met = f.tam || 'Efectivo', pe = Math.round(+f.tae || 0), ed = S.ted ? L().tortas.find(x => x.id === S.ted) : null;
        if (!cli || !desc || !h) alert('Escribe el nombre del cliente, la torta y la hora de entrega.');
        else if (!(precio > 0)) alert('Escribe el precio total de la torta.');
        else if (ab > precio) alert('El abono no puede ser mayor al precio total.');
        else if (ab > 0 && !cajaAbierta()) alert('La caja está cerrada: hay que abrirla para recibir un abono.');
        else if (ab > 0 && tMixMal(met, pe, ab)) alert('Pago mixto: escribe cuánto del abono paga en efectivo. Debe ser mayor a 0 y menor al abono; el resto va con tarjeta.');
        else if (ed && precio < tAbonado(ed)) alert('El precio no puede ser menor a lo ya abonado (' + money(tAbonado(ed)) + ').');
        else {
          const ent = new Date(fecha + 'T' + h).toISOString(), tel = (f.tt || '').trim() || null, nota = (f.tnota || '').trim() || null;
          if (ed) { if (!fallo(await sb.from('resto_tortas').update({ cliente: cli, telefono: tel, descripcion: desc, precio, entrega_at: ent, nota, editado_por: S.quien || 'Administradora' }).eq('id', ed.id))) { S.ted = null; S.f = {}; S.tcm = fecha.slice(0, 7); toast('Encargo actualizado', 'tk-l'); } }
          else {
            const id = uid();
            if (!fallo(await sb.from('resto_tortas').insert({ id, local_id: D.id, cliente: cli, telefono: tel, descripcion: desc, precio, entrega_at: ent, nota, creado_por: S.quien || 'Administradora' }))) {
              if (ab > 0) await ensureSes();
              if (ab > 0 && fallo(await sb.from('resto_tortas_abonos').insert({ local_id: D.id, torta_id: id, monto: ab, metodo: met, ...(met === 'Mixto' ? { pago_efec: pe } : {}), turno_id: D.turno ? D.turno.id : null, recibido_por: S.quien || 'Administradora' }))) alert('El encargo se guardó, pero el abono no. Regístralo con "+ Abono".');
              if (S.wsolSel) { const sid = S.wsolSel; S.wsolSel = null; await sb.from('resto_wa_solicitudes').update({ estado: 'atendida' }).eq('id', sid); S.wsol = (S.wsol || []).filter(x => x.id !== sid); }
              S.f = {}; S.tcm = fecha.slice(0, 7); toast('Encargo guardado para el ' + new Date(fecha + 'T12:00:00').toLocaleDateString('es-CL', { day: 'numeric', month: 'long' }), 'tk-l');
            }
          }
        }
      }
      else if (a === 'tqedit') { const t = L().tortas.find(x => x.id === d.id); if (t) { S.ted = t.id; S.tabo = null; S.tret = null; S.f = { tn: t.cli, tt: t.tel, td: t.desc, tf: diaTorta(t), th: horaTorta(t), tp: String(t.precio), tnota: t.nota }; window.scrollTo(0, 0); } }
      else if (a === 'tqedno') { S.ted = null; S.f = {}; }
      else if (a === 'tqabrir') { S.tabo = d.id; S.tret = null; delete S.f['tab-m']; delete S.f['tab-mt']; }
      else if (a === 'tqabno') { S.tabo = null; }
      else if (a === 'tqabok') {
        const t = L().tortas.find(x => x.id === d.id), m = Math.round(+(($('#tab-m') || {}).value) || 0), met = ($('#tab-mt') || {}).value || 'Efectivo', pe = Math.round(+S.f['tab-e'] || 0);
        if (!t) {} else if (!(m > 0)) alert('Escribe el monto del abono.');
        else if (m > tSaldo(t)) alert('El abono no puede ser mayor al saldo (' + money(tSaldo(t)) + '). Si el cliente paga todo, usa "Retirar y cobrar saldo".');
        else if (!cajaAbierta()) alert('La caja está cerrada: hay que abrirla para recibir un abono.');
        else if (tMixMal(met, pe, m)) alert('Pago mixto: escribe cuánto paga en efectivo. Debe ser mayor a 0 y menor al abono; el resto va con tarjeta.');
        else { await ensureSes(); if (!fallo(await sb.from('resto_tortas_abonos').insert({ local_id: D.id, torta_id: t.id, monto: m, metodo: met, ...(met === 'Mixto' ? { pago_efec: pe } : {}), turno_id: D.turno ? D.turno.id : null, recibido_por: S.quien || 'Administradora' }))) { S.tabo = null; delete S.f['tab-m']; delete S.f['tab-e']; delete S.f['tab-mt']; toast('Abono de ' + money(m) + ' guardado · saldo ' + money(tSaldo(t) - m), 'tk-l'); } }
      }
      else if (a === 'tqabanul' && esAdm()) {
        const t = L().tortas.find(x => x.abonos.some(y => y.id === d.id)), ab = t && t.abonos.find(y => y.id === d.id);
        if (ab) {
          if (D.turno && ab.t < +new Date(D.turno.abierto_at)) alert('Ese abono se recibió en un turno anterior, que ya está cerrado. No se puede anular: si hay que devolver dinero, regístralo como gasto en Caja.');
          else { const mot = (prompt('Motivo para anular el abono de ' + money(ab.m) + ' (queda registrado):', 'Abono mal ingresado') || '').trim();
            if (mot && !fallo(await sb.from('resto_tortas_abonos').update({ anulado: true, anulado_por: S.quien || 'Administradora', anulado_motivo: mot }).eq('id', ab.id))) toast('Abono anulado', 'tk-l'); }
        }
      }
      else if (a === 'tqretabrir') { S.tret = d.id; S.tabo = null; delete S.f['tr-rc']; delete S.f['tr-mt']; }
      else if (a === 'tqretno') { S.tret = null; }
      else if (a === 'tqretok') {
        const t = L().tortas.find(x => x.id === d.id);
        if (t && t.est === 'pendiente') {
          const sal = tSaldo(t), met = S.f['tr-mt'] || 'Efectivo', rcT = S.f['tr-rc'] !== undefined && S.f['tr-rc'] !== '' ? Math.round(+S.f['tr-rc']) : null, peT = Math.round(+S.f['tr-e'] || 0);
          if (sal > 0 && !cajaAbierta()) alert('La caja está cerrada: hay que abrirla para cobrar el saldo.');
          else if (sal > 0 && tMixMal(met, peT, sal)) alert('Pago mixto: escribe cuánto paga en efectivo. Debe ser mayor a 0 y menor al saldo; el resto se cobra con tarjeta.');
          else if (sal > 0 && met === 'Efectivo' && rcT !== null && rcT < sal) alert('El efectivo recibido es menor al saldo. Revisa el monto.');
          else if (sal > 0 && met === 'Mixto' && rcT !== null && rcT < peT) alert('El efectivo recibido es menor a la parte que paga en efectivo. Revisa el monto.');
          else {
            await ensureSes();
            let cid = null, ok = true;
            if (sal > 0) { cid = uid(); ok = !fallo(await insertarCuenta({ id: cid, local_id: D.id, mesa: 0, total: sal, propina: 0, metodo: met, ...(met === 'Mixto' ? { pago_efec: peT } : {}), garzon: null, items: [{ n: 'Venta de tortas (saldo al retirar)', q: 1, p: sal, e: 'cafeteria' }], ...extraCuenta() })); }
            if (ok && !fallo(await sb.from('resto_tortas').update({ estado: 'retirada', retirado_at: new Date().toISOString(), retirado_por: S.quien || 'Administradora', cuenta_id: cid }).eq('id', t.id))) {
              S.tret = null; delete S.f['tr-rc']; delete S.f['tr-mt']; delete S.f['tr-e'];
              toast(sal > 0 ? 'Torta entregada · cobrado ' + money(sal) + (met === 'Mixto' ? ' (' + money(peT) + ' efectivo + ' + money(sal - peT) + ' tarjeta)' : ' (' + met.toLowerCase() + ')') + ((met === 'Efectivo' || met === 'Mixto') && rcT !== null ? ' · VUELTO ' + money(rcT - (met === 'Mixto' ? peT : sal)) : '') : 'Torta entregada', 'tk-l');
            }
          }
        }
      }
      else if (a === 'tqcancel' && esAdm()) {
        const t = L().tortas.find(x => x.id === d.id), ab = t ? tAbonado(t) : 0;
        if (t && confirm('¿Cancelar el encargo de ' + t.cli + '?' + (ab ? '\n\nTiene ' + money(ab) + ' abonados. Si le devuelves ese dinero al cliente, regístralo como gasto en Caja.' : '')))
          if (!fallo(await sb.from('resto_tortas').update({ estado: 'cancelada', editado_por: S.quien || 'Administradora' }).eq('id', t.id))) toast('Encargo cancelado', 'tk-l');
      }
      else if (a === 'rllego' || a === 'rcancel') fallo(await sb.from('resto_reservas').update({ estado: a === 'rllego' ? 'llego' : 'cancelada' }).eq('id', d.id));
      else if (a === 'setadminpin' && esAdm()) {
        const p = ($('#apin') || {}).value || '';
        if (!/^\d{4,8}$/.test(p)) { alert('El PIN debe tener de 4 a 8 números.'); }
        else {
          let r = await pinSet('admin', 'admin', p);
          if (r.error && sinFuncion(r.error)) { SIN_PASES = true; r = await sb.from('resto_locales').update({ admin_pin: await hpin('admin', p) }).eq('id', D.id); if (!fallo(r)) { S.rol = 'admin'; S.quien = 'Administradora'; guardarRol(D.id, 'admin', 'Administradora', ''); alert('PIN guardado. Desde ahora cada persona entra con su PIN.'); } }
          else if (!fallo(r)) { const lr = await loginRol('admin', 'admin', p); S.rol = 'admin'; S.quien = 'Administradora'; RTOK = lr.ok ? lr.token : ''; guardarRol(D.id, 'admin', 'Administradora', RTOK); alert('PIN guardado. Desde ahora cada persona entra con su PIN.'); }
        }
      }
      else if (a === 'pedircuenta' || a === 'gpsave') {
        const ab = abiertas(S.mesa), ids = ab.map(c => c.id);
        if (!ab.length || !mesaPropia(S.mesa)) alert('Esta mesa no tiene pedidos abiertos o la atiende otro garzón.');
        else if (a === 'pedircuenta' && cuentaPedida(S.mesa)) { /* ya estaba pedida */ }
        else {
          const pp = gpPaquete(S.mesa), campos = a === 'pedircuenta' ? { cuenta_pedida_at: new Date().toISOString() } : {};
          let r = await sb.from('resto_comandas').update({ ...campos, propina_pedida: pp }).in('id', ids);
          if (r.error && /propina_pedida/i.test(r.error.message || '')) {
            /* falta la migración 037: la cuenta se pide igual, pero la propina no viaja a la caja */
            if (a === 'pedircuenta') { r = await sb.from('resto_comandas').update(campos).in('id', ids); if (!fallo(r)) { await cargar(); toast('Cuenta pedida · avisa a la caja la propina (falta activar la migración 037)', 'tk-c'); } }
            else alert('Todavía no se puede guardar la propina: falta activar la migración 037 en la base de datos.');
          }
          else if (!fallo(r)) { S.gp = null; await cargar(); toast(a === 'pedircuenta' ? 'Cuenta pedida · la caja la cobrará' : 'Propina actualizada', 'tk-l'); }
        }
      }
      else if (a === 'setppct' && esAdm()) {
        const v = Math.round(+($('#ppct') || {}).value);
        if (!(v >= 0 && v <= 30)) alert('La propina debe estar entre 0 y 30%.');
        else if (!fallo(await sb.from('resto_locales').update({ propina_pct: v }).eq('id', D.id))) toast('Propina sugerida: ' + v + '%', 'tk-l');
      }
      else if (a === 'setgpin' && esAdm()) {
        const p = ($('#gp-' + d.id) || {}).value || '';
        if (p && !/^\d{4,8}$/.test(p)) alert('El PIN debe tener de 4 a 8 números.');
        else { const r = await pinSet('garzon', d.id, p); if (r.error && sinFuncion(r.error)) fallo(await sb.from('resto_garzones').update(p ? { pin: await hpin('g:' + d.id, p) } : { pin: null, caja: false }).eq('id', d.id)); else fallo(r); }
      }
      else if (a === 'gcaja' && esAdm()) {
        const g = L().garzones.find(x => x.id === d.id), dar = !(g && g.pin && g.cj);
        if (!g) { /* ya no existe */ }
        else if (dar && !g.pin) alert('Primero asígnale un PIN a ' + g.n + ' y luego autorízalo para cobrar.');
        else fallo(await sb.from('resto_garzones').update({ caja: dar }).eq('id', d.id));
      }
      else if (a === 'quitarpin') {
        if (esAdm() && confirm('¿Desactivar los accesos por PIN? Todos volverán a ver todo.')) { const r = await pinSet('admin', 'admin', ''); if (r.error && sinFuncion(r.error)) fallo(await sb.from('resto_locales').update({ admin_pin: null }).eq('id', D.id)); else fallo(r); }
      }
      else if (a === 'settramo' && esIng()) { const v = Math.min(4, Math.max(1, Math.round(+$('#tramo-sel').value) || 4)); if (!fallo(await sb.from('resto_locales').update({ tramo: v }).eq('id', D.id))) toast('Tramo ' + v + ' · ' + TRAMOS[v - 1].nombre, 'tk-l'); }
      else if ((a === 'tvmusguardar' || a === 'tvmusquitar') && esAdm()) { await tvMusGuardar(a === 'tvmusquitar' ? '' : ($('#tvmus-url') || {}).value); }
      else if (a === 'qrtoggle' && esAdm()) { fallo(await sb.from('resto_locales').update({ qr_activo: !L().qr }).eq('id', D.id)); }
      else if (a === 'qrimprimir' && esAdm()) { imprimirQR(); }
      else if (a === 'fotoquitar' && esIng()) { const i = L().menu.find(x => x.id === d.id); if (i && confirm('¿Quitar la foto de «' + i.n + '»?')) { if (!fallo(await sb.from('resto_menu').update({ foto: null }).eq('id', i.id))) { borrarFotoVieja(i.f); await cargar(); } } }
      else if (a === 'qrsolo' && esAdm()) { if (!fallo(await sb.from('resto_locales').update({ qr_solo_avisos: !L().qrsa }).eq('id', D.id))) { await cargar(); toast(L().qrsa ? 'QR solo para llamar al garzón y pedir la cuenta' : 'Los clientes del piso 1 vuelven a pedir desde el QR', 'tk-l'); } }
      else if (a === 'qrconf' && esAdm()) { if (!fallo(await sb.from('resto_locales').update({ qr_confirmar: !L().qrc }).eq('id', D.id))) { await cargar(); toast(L().qrc ? 'Los pedidos QR esperan tu confirmación' : 'Los pedidos QR van directo a cocina', 'tk-l'); } }
      else if (a === 'qrok') { const r = await sb.rpc('resto_qr_confirmar', { p_pedido: d.id }); if (!fallo(r)) { await cargar(); toast(r.data && r.data.ya ? 'Otra persona ya resolvió este pedido' : 'Pedido enviado a cocina', 'tk-l'); } }
      else if (a === 'qrno') { S.qrr = d.id; }
      else if (a === 'qrnocancel') { S.qrr = null; }
      else if (a === 'qrnook') { const r = await sb.rpc('resto_qr_rechazar', { p_pedido: d.id, p_motivo: ($('#qrr-m') || {}).value || '' }); if (!fallo(r)) { S.qrr = null; delete S.f['qrr-m']; await cargar(); toast('Pedido rechazado · el cliente ya lo ve en su celular', 'tk-l'); } }
      else if (a === 'qratender') { const r = await sb.rpc('resto_qr_atender', { p_aviso: d.id }); if (!fallo(r)) await cargar(); }
      else if (a === 'toggle') { const i = L().menu.find(x => x.id === d.id); if (i) fallo(await sb.from('resto_menu').update({ activo: !i.on }).eq('id', d.id)); }
      else if (a === 'opcedit') { const i = L().menu.find(x => x.id === d.id); if (i) { const v = prompt('Opciones rápidas de «' + i.n + '», separadas por coma (ej: sin cebolla, bien cocido, sin hielo). Vacío para quitar:', i.o); if (v !== null) fallo(await sb.from('resto_menu').update({ opciones: v.trim() || null }).eq('id', d.id)); } }
      else if (a === 'est') { const i = L().menu.find(x => x.id === d.id); if (i) fallo(await sb.from('resto_menu').update({ estacion: i.e === 'cafeteria' ? 'cocina' : 'cafeteria' }).eq('id', d.id)); }
      else if (a === 'cadd' && esAdm()) { const n = ($('#cn') || {}).value.trim(); if (n) fallo(await sb.from('resto_cocineras').insert({ local_id: D.id, nombre: n })); }
      else if (a === 'ctoggle' && esAdm()) { const c = L().cocineras.find(x => x.id === d.id); if (c) fallo(await sb.from('resto_cocineras').update({ activo: !c.on }).eq('id', d.id)); }
      else if (a === 'cdel' && esAdm()) { const c = L().cocineras.find(x => x.id === d.id); if (c && confirm('¿Quitar a ' + c.n + '?')) fallo(await sb.from('resto_cocineras').delete().eq('id', d.id)); }
      else if (a === 'setcpin' && esAdm()) {
        const p = ($('#cp-' + d.id) || {}).value || '';
        if (p && !/^\d{4,8}$/.test(p)) alert('El PIN debe tener de 4 a 8 números.');
        else { const r = await pinSet('cocina', d.id, p); if (r.error && sinFuncion(r.error)) fallo(await sb.from('resto_cocineras').update({ pin: p ? await hpin('c:' + d.id, p) : null }).eq('id', d.id)); else fallo(r); }
      }
      else if (a === 'gadd') { const n = $('#gn').value.trim(); if (n) fallo(await sb.from('resto_garzones').insert({ local_id: D.id, nombre: n })); }
      else if (a === 'gtoggle') { const g = L().garzones.find(x => x.id === d.id); if (g) fallo(await sb.from('resto_garzones').update({ activo: !g.on }).eq('id', d.id)); }
      else if (a === 'gdel') fallo(await sb.from('resto_garzones').delete().eq('id', d.id));
      else if (a === 'del') fallo(await sb.from('resto_menu').delete().eq('id', d.id));
      else if (a === 'add') {
        const n = $('#an').value.trim(), c = $('#ac').value.trim() || 'General', p = +$('#ap').value;
        const est = ($('#ae') || {}).value === 'cafeteria' ? { estacion: 'cafeteria' } : {};
        const cb = (($('#acb') || {}).value || '').trim(), st = (($('#ast') || {}).value || '').trim();
        if (cb && L().menu.some(x => x.cb === cb)) alert('Ese código de barras ya pertenece a "' + L().menu.find(x => x.cb === cb).n + '".');
        else if (n && p > 0) fallo(await sb.from('resto_menu').insert({ local_id: D.id, nombre: n, categoria: c, precio: Math.round(p), ...est, ...(cb ? { codigo: cb } : {}), ...(st !== '' && +st >= 0 ? { stock: Math.round(+st) } : {}) }));
      } else if (a === 'mesas') { const n = Math.min(60, Math.max(1, +$('#nm').value || 1)), n2 = Math.min(30, Math.max(0, Math.round(+$('#nm2').value || 0))); fallo(await sb.from('resto_locales').update({ mesas: n, mesas2: n2 }).eq('id', D.id)); }
      await cargar(); S.busy = false;
      if (pagoInfo && pagoInfo.tp > 0 && !S.lastErr) {
        const x = pagoInfo;
        toast(x.m === 'Mixto' ? 'Cobrado ' + money(x.tp) + ': ' + money(x.me) + ' en efectivo' + (x.rc != null ? ' (recibido ' + money(x.rc) + ' · VUELTO ' + money(x.rc - x.me) + ')' : '') + ' + ' + money(x.tp - x.me) + ' con tarjeta' : x.m === 'Efectivo' ? 'Cobrado ' + money(x.tp) + ' en efectivo' + (x.rc != null ? ' · recibido ' + money(x.rc) + ' · VUELTO ' + money(x.rc - x.tp) : '') : 'Cobrado ' + money(x.tp) + (x.m === 'Tarjeta' ? ' con tarjeta' : ' por transferencia'), 'tk-l');
      }
      if (a === 'pagarparte' && S.mesa && !abiertas(S.mesa).length) S.mesa = null;
    }
  } catch (x) { S.busy = false; console.error(x); }
  render();
});
/* ---------- Vigilante de caja ----------
   Lee las alertas que deja el control de caja (resto_control_alertas) y las hace SONAR en la pantalla de la administradora
   hasta que alguien toca "Entendido". Solo lee y avisa: nunca corrige ni mueve dinero. */
const VIG = { lista: [], vistas: new Set(), ult: 0, firma: '' };
function sonarAlerta() { for (let i = 0; i < 4; i++) { tono(880, i * 0.9, 0.42, 'sawtooth', 1); tono(660, i * 0.9 + 0.45, 0.42, 'sawtooth', 1); } vibra([500, 200, 500, 200, 500, 200, 500]); }
function vigHTML() {
  if (!VIG.lista.length || !S.user || !D || !esAdm()) return '';
  const g = VIG.lista.slice(0, 3).map(a => `<div class="vig-i ${a.gravedad === 'alta' ? 'alta' : 'media'}"><b>🚨 ${esc(a.titulo)}</b><div>${esc(a.detalle)}</div>${a.revisar ? `<div class="vig-r">Qué revisar: ${esc(a.revisar)}</div>` : ''}<div class="vig-btns"><button class="btn" data-act="vig-visto" data-id="${esc(a.id)}">Entendido, lo estoy revisando</button></div></div>`).join('');
  return `<div class="vig" role="alert"><div class="vig-t">ALERTA DE CAJA · Se detectó ${VIG.lista.length === 1 ? 'algo para revisar' : VIG.lista.length + ' cosas para revisar'}</div>${g}${VIG.lista.length > 3 ? `<div class="vig-m">… y ${VIG.lista.length - 3} más</div>` : ''}</div>`;
}
/* Cobros repetidos en vivo (vigilancia.js): se calculan en este equipo con las cuentas ya cargadas; "Entendido" se recuerda aquí. */
const dupVistos = () => { try { return new Set(JSON.parse(lsx('pr-dup-vistos') || '[]')); } catch (e) { return new Set(); } };
async function dupAlertas() {
  if (!window.VigCaja || !D) return [];
  const ya = dupVistos(), ahora = Date.now();
  const cand = window.VigCaja.duplicados(D.cuentas, ahora).filter(a => !ya.has(a.id));
  if (!cand.length) return [];
  /* confirma contra lo pedido (comandas de las últimas 12 h, también las cerradas); si no se puede consultar, no suena: mejor callar que acusar un cobro legítimo */
  try {
    const mesas = [...new Set(D.cuentas.filter(c => cand.some(a => a.id === 'dup-' + c.id)).map(c => c.mesa))];
    const q = await sb.from('resto_comandas').select('mesa,items,created_at').eq('local_id', D.id).in('mesa', mesas).gte('created_at', new Date(ahora - 12 * 3600000).toISOString());
    if (!q || q.error) return [];
    const com = (q.data || []).map(r => ({ mesa: r.mesa, items: r.items, t: +new Date(r.created_at) }));
    return window.VigCaja.duplicados(D.cuentas, ahora, undefined, undefined, com).filter(a => !ya.has(a.id));
  } catch (e) { return []; }
}
async function vigRevisar() {
  if (!S.user || !D || !esAdm()) { if (VIG.lista.length) { VIG.lista = []; VIG.firma = ''; } return false; }
  const desde = new Date(Date.now() - 36 * 3600000).toISOString();
  const r = await sb.from('resto_control_alertas').select('id,gravedad,titulo,detalle,revisar,fase,created_at').eq('local_id', D.id).is('visto_at', null).in('gravedad', ['alta', 'media']).gte('created_at', desde).order('created_at', { ascending: false }).limit(20);
  if (!r || r.error) return false;
  const lista = (r.data || []).concat(await dupAlertas()).sort((a, b) => (a.gravedad === b.gravedad ? 0 : a.gravedad === 'alta' ? -1 : 1));
  const nuevas = lista.filter(a => !VIG.vistas.has(a.id));
  nuevas.forEach(a => VIG.vistas.add(a.id));
  const altas = lista.filter(a => a.gravedad === 'alta');
  const firma = lista.map(a => a.id).join(',');
  const cambio = firma !== VIG.firma; VIG.lista = lista; VIG.firma = firma;
  if (SND !== 'off') {
    const recordar = altas.length && Date.now() - VIG.ult > 120000;   // mientras haya una alerta grave sin ver, vuelve a sonar cada 2 minutos
    if (nuevas.some(a => a.gravedad === 'alta') || recordar) {
      VIG.ult = Date.now(); sonarAlerta();
      const a0 = altas[0]; if (a0) { toast('ALERTA DE CAJA · ' + a0.titulo, 'tk-c'); }
    } else if (nuevas.length) { sonarListo(); toast('AVISO DE CAJA · ' + nuevas[0].titulo, 'tk-l'); }
  }
  return cambio;
}
async function vigVisto(id) {
  if (String(id).startsWith('dup-')) {
    const s = dupVistos(); s.add(id); lsx('pr-dup-vistos', JSON.stringify([...s].slice(-200)));
    VIG.lista = VIG.lista.filter(a => a.id !== id); VIG.firma = VIG.lista.map(a => a.id).join(',');
    return;
  }
  const r = await sb.from('resto_control_alertas').update({ visto_at: new Date().toISOString(), visto_por: S.quien || (esIng() ? 'Carlos Oporto' : 'Administradora') }).eq('id', id);
  if (r && r.error) { alert('No se pudo marcar la alerta como vista: ' + r.error.message); return; }
  VIG.lista = VIG.lista.filter(a => a.id !== id); VIG.firma = VIG.lista.map(a => a.id).join(',');
}
setInterval(async () => {
  if (!S.user || !D || S.busy || document.hidden) return;
  try { if (await vigRevisar()) render(); } catch (e) { console.error(e); }
}, 60000);
/* Refresco de seguridad (por si el tiempo real se corta): cada 60 s solo lo liviano que cambia durante el servicio, y completo cada 15 minutos.
   Las cuentas NO van aquí (son la tabla más pesada); llegan por tiempo real y en el refresco completo. No redibuja si nada cambió. */
let POLLN = 0, ULT = 0;
setInterval(async () => {
  if (!S.user || !D || S.busy || document.hidden) return;
  if (!(S.view === 'cocina' || S.view === 'cafe' || S.view === 'mesas')) return;
  POLLN++; const completo = POLLN % 15 === 0, antes = JSON.stringify(D);
  await cargar(completo ? null : new Set(['com', 'ped', 'tur', 'qrp', 'qra']));
  if (!D) { render(); return; }
  if (JSON.stringify(D) !== antes || Date.now() - ULT > 60000) { ULT = Date.now(); render(); }
}, 60000);
inicio();
