/* =====================================================
   PROTECH RESTO — Tickets de soporte con valor (migración 051)
   - Administradora (pestaña Soporte): pide un trabajo, ve el valor antes de enviarlo, paga con el link de Mercado Pago y avisa el N° de operación.
   - Protech (ingeniero en el local, o portal de soporte): confirma pagos, responde, y define tipos, valores y links.
   Usa las variables globales de app.js (sb, S, D, esc, money, render, toast, fv...).
   ===================================================== */
const TK = { l: null, tipos: null, carg: false, err: '', clave: '', tipo: null, sel: null, edT: null, ocup: false };
const TK_EST = {
  recibido: ['Recibido', 'Protech lo va a revisar.'], por_cotizar: ['En cotización', 'Protech te enviará el valor antes de partir.'],
  por_pagar: ['Por pagar', 'El trabajo parte cuando se confirma el pago.'], por_confirmar: ['Confirmando pago', 'Protech está revisando tu pago.'],
  en_trabajo: ['En trabajo', 'Protech ya está trabajando en esto.'], listo: ['Listo', 'Trabajo terminado.'], anulado: ['Anulado', '']
};
const TK_ERR = {
  sin_permiso: 'No tienes permiso para esto. Sal y entra de nuevo con tu PIN.', falta_titulo: 'Escribe un nombre o título (mínimo 3 letras).', falta_ref: 'Escribe el N° de operación que te dio Mercado Pago.',
  tipo_no_disponible: 'Ese tipo de trabajo ya no está disponible. Toca Actualizar.', precio_cambio: 'El valor cambió recién. Revisa el nuevo valor antes de enviar.', muchos_tickets: 'Ya se enviaron 20 tickets hoy. Escríbenos por WhatsApp.',
  ticket_no_disponible: 'Ese ticket ya cambió de estado. Toca Actualizar.', link_no_valido: 'El link debe ser de Mercado Pago (mpago.la, mpago.li o mercadopago.cl) y partir con https://', falta_precio: 'Escribe el valor en pesos: sin valor no se puede cobrar.',
  link_otro_monto: 'Cambiaste el valor, pero el link es el del monto anterior. Pega un link nuevo por el valor correcto, o déjalo vacío.'
};
const tkPortal = () => S.view === 'admin';
const tkProtech = () => tkPortal() || esIng();
const tkValor = p => p === null || p === undefined ? 'Se cotiza' : p === 0 ? 'Sin costo' : money(p);
const tkLink = u => /^https:\/\/([a-z0-9-]+\.)*(mercadopago\.(cl|com)|mpago\.(la|li|cl))\//i.test(u || '') ? u : '';
const tkMonto = v => { const x = String(v ?? '').replace(/[^\d]/g, ''); return x === '' ? null : +x; };

async function tkCargar() {
  TK.carg = true;
  const clave = tkPortal() ? 'portal' : D.id;
  let q = sb.from('resto_tickets').select('*'); if (!tkPortal()) q = q.eq('local_id', D.id);
  try {
    const [a, b] = await Promise.all([q.order('created_at', { ascending: false }).limit(200), sb.from('resto_ticket_tipos').select('*').order('orden')]);
    const e = a.error || b.error; TK.err = e ? (/does not exist|schema cache/i.test(e.message) ? 'La pestaña Soporte todavía no está activada.' : 'No se pudo cargar. Revisa tu conexión y toca Actualizar.') : '';
    TK.l = a.data || []; TK.tipos = b.data || [];
  } catch (e) { TK.err = 'No se pudo cargar. Revisa tu conexión y toca Actualizar.'; TK.l = []; TK.tipos = []; }
  TK.clave = clave; TK.carg = false; render();
}
function tkFila(t) {
  const [n, d] = TK_EST[t.estado] || [t.estado, ''], ab = TK.sel === t.id, link = tkLink(t.link);
  const loc = tkPortal() ? ((S.av.locales || []).find(l => l.id === t.local_id) || {}).nombre || 'Local' : '';
  let x = '';
  if (ab) {
    x = `<div style="margin-top:8px">${t.detalle ? `<p style="white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 8px">${esc(t.detalle)}</p>` : ''}${t.respuesta ? `<div class="hint" style="white-space:pre-wrap;margin-bottom:8px"><b>Protech:</b> ${esc(t.respuesta)}</div>` : ''}${t.pago_ref ? `<p class="mut" style="margin:0 0 8px">N° de operación: ${esc(t.pago_ref)}</p>` : ''}`;
    if (tkProtech()) {
      const v = k => esc(S.f['tk-' + k + t.id] ?? (k === 'p' ? t.precio ?? '' : k === 'l' ? t.link || '' : t.respuesta || ''));
      const est = S.f['tk-e' + t.id] || t.estado;
      x += `<div style="display:grid;gap:8px"><label class="mut">Estado<select id="tk-e${t.id}" data-keep>${Object.entries(TK_EST).map(([k, [m]]) => `<option value="${k}" ${k === est ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
        <label class="mut">Valor en pesos (vacío = se cotiza, 0 = sin costo)<input id="tk-p${t.id}" data-keep inputmode="numeric" value="${v('p')}"></label>
        <label class="mut">Link de Mercado Pago por ese valor<input id="tk-l${t.id}" data-keep placeholder="https://mpago.la/…" value="${v('l')}"></label>
        <label class="mut">Respuesta para el cliente<textarea class="tk-ta" id="tk-r${t.id}" data-keep rows="2">${v('r')}</textarea></label>
        ${t.estado === 'por_confirmar' ? '<p class="mut" style="margin:0">Antes de pasar a "En trabajo", busca esta operación en tu Mercado Pago y revisa que el monto esté acreditado.</p>' : ''}
        <button class="btn-ok" data-tk="gestionar" data-id="${t.id}">Guardar</button></div>`;
    } else if (t.estado === 'por_pagar') {
      x += link ? `<a class="btn tk-pagar" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Pagar ${money(t.precio)} con Mercado Pago</a>
        <p class="mut" style="margin:10px 0 4px">Después de pagar, escribe el N° de operación que aparece en el comprobante:</p>
        <div style="display:flex;gap:8px"><input id="tk-ref${t.id}" data-keep inputmode="numeric" placeholder="N° de operación" value="${fv('tk-ref' + t.id)}"><button class="btn-ok" style="white-space:nowrap" data-tk="pague" data-id="${t.id}">Ya pagué</button></div>` : '<p class="mut" style="margin:0">Protech te enviará aquí el link de pago.</p>';
    }
    if (!tkProtech() && ['recibido', 'por_cotizar', 'por_pagar'].includes(t.estado)) x += `<button class="btn-line" style="margin-top:10px" data-tk="anular" data-id="${t.id}">Anular ticket</button>`;
    x += '</div>';
  }
  return `<div class="card" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div style="min-width:0"><b>#${t.num} · ${esc(t.titulo)}</b><div class="mut">${loc ? esc(loc) + ' · ' : ''}${esc(t.tipo)} · ${fdt(t.created_at)}</div></div><b style="white-space:nowrap">${tkValor(t.precio)}</b></div>
    <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-top:8px"><div><span class="pill">${n}</span> <span class="mut">${d}</span></div><button class="btn-line" data-tk="abrir" data-id="${t.id}">${ab ? 'Cerrar' : tkProtech() ? 'Gestionar' : t.estado === 'por_pagar' ? 'Pagar' : 'Ver'}</button></div>${x}</div>`;
}
function tkNuevoHTML() {
  const ts = TK.tipos.filter(t => t.activo), sel = ts.find(t => t.id === TK.tipo);
  return `<div class="card" style="display:grid;gap:8px;align-self:start"><b>Pedir un trabajo a Protech</b><p class="mut" style="margin:0">Elige qué necesitas. Ves el valor antes de enviar.</p>
    ${ts.map(t => `<button class="${TK.tipo === t.id ? 'btn' : 'btn-line'}" style="text-align:left;white-space:normal" data-tk="tipo" data-id="${t.id}" aria-pressed="${TK.tipo === t.id}"><span style="display:flex;justify-content:space-between;gap:8px"><b>${esc(t.nombre)}</b><b style="white-space:nowrap">${tkValor(t.precio)}</b></span><span style="font-weight:400;font-size:.85rem">${esc(t.descripcion)}</span></button>`).join('') || '<p class="mut">Por ahora no hay trabajos disponibles.</p>'}
    ${sel ? `<input id="tk-tit" data-keep maxlength="120" placeholder="Qué necesitas, en pocas palabras" value="${fv('tk-tit')}"><textarea class="tk-ta" id="tk-det" data-keep rows="4" maxlength="2000" placeholder="Explica el detalle: en qué pestaña, qué debería pasar…">${fv('tk-det')}</textarea>
      <button class="btn-ok" data-tk="crear">Enviar ticket · ${tkValor(sel.precio)}</button><p class="mut" style="margin:0">${sel.precio ? 'El trabajo parte cuando Protech confirma tu pago.' : sel.precio === 0 ? 'Si al revisarlo no es un error del sistema, Protech te avisa el valor antes de hacer el cambio.' : 'No pagas nada hasta ver y aceptar el valor.'}</p>` : ''}</div>`;
}
function tkTiposHTML() {
  return `<div class="card" style="align-self:start"><b>Tipos de trabajo y valores</b><p class="mut" style="margin:4px 0 8px">Se aplican a los tickets nuevos de todos los locales. El link de Mercado Pago debe ser por el mismo valor.</p>
    ${TK.tipos.map(t => { const v = (k, y) => esc(S.f['tt-' + k + t.id] ?? y ?? ''); return TK.edT === t.id ? `<div style="display:grid;gap:8px;padding:10px 0;border-top:1px solid var(--line)"><input id="tt-n${t.id}" data-keep aria-label="Nombre" value="${v('n', t.nombre)}"><textarea class="tk-ta" id="tt-d${t.id}" data-keep rows="2" aria-label="Descripción">${v('d', t.descripcion)}</textarea>
      <label class="mut">Valor en pesos (vacío = se cotiza, 0 = sin costo)<input id="tt-p${t.id}" data-keep inputmode="numeric" value="${v('p', t.precio)}"></label><label class="mut">Link de Mercado Pago<input id="tt-l${t.id}" data-keep placeholder="https://mpago.la/…" value="${v('l', t.link)}"></label>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn-ok" data-tk="tguardar" data-id="${t.id}">Guardar</button><button class="btn-line" data-tk="tactivo" data-id="${t.id}">${t.activo ? 'Ocultar a los locales' : 'Mostrar a los locales'}</button><button class="btn-line" data-tk="teditar" data-id="">Cancelar</button></div></div>`
      : `<div class="row ${t.activo ? '' : 'off'}"><div>${esc(t.nombre)}<div class="mut">${tkValor(t.precio)}${t.precio ? (t.link ? ' · con link de pago' : ' · <span style="color:var(--bad)">falta el link de pago</span>') : ''}</div></div><button class="btn-line" data-tk="teditar" data-id="${t.id}">Editar</button></div>`; }).join('')}
    <button class="btn-line" style="margin-top:8px" data-tk="tnuevo">+ Agregar tipo</button></div>`;
}
function ticketsHTML() {
  const clave = tkPortal() ? 'portal' : D.id;
  if ((TK.l === null || TK.clave !== clave) && !TK.carg) setTimeout(tkCargar, 0);
  const cab = `<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap"><h2>${tkPortal() ? 'Tickets de los locales' : 'Soporte'}</h2><button class="btn-line" data-tk="recargar">Actualizar</button></div>`;
  if (TK.l === null || TK.clave !== clave) return cab + '<p class="mut">Cargando…</p>';
  if (TK.err) return cab + `<div class="card">${esc(TK.err)}</div>`;
  const ab = TK.l.filter(t => !['listo', 'anulado'].includes(t.estado)), ce = TK.l.filter(t => ['listo', 'anulado'].includes(t.estado));
  return cab + `<div class="cols"><div>${ab.map(tkFila).join('') || '<p class="mut">No hay tickets abiertos.</p>'}${ce.length ? `<div class="piso">Terminados</div>${ce.map(tkFila).join('')}` : ''}</div><div style="display:grid;gap:12px;align-content:start">${tkPortal() ? '' : tkNuevoHTML()}${tkProtech() ? tkTiposHTML() : ''}</div></div>`;
}
async function tkRpc(fn, p, ok) {
  if (TK.ocup) return false; TK.ocup = true;
  try {
    const r = await sb.rpc(fn, p);
    if (r.error) { const m = r.error.message || '', k = Object.keys(TK_ERR).find(x => m.includes(x)); alert(k ? TK_ERR[k] : 'No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.'); if (k === 'precio_cambio') await tkCargar(); return false; }
    toast(ok, 'tk-l'); return r.data || true;
  } catch (e) { alert('No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.'); return false; } finally { TK.ocup = false; }
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-tk]'); if (!b) return;
  const a = b.dataset.tk, id = b.dataset.id, val = k => { const x = document.getElementById(k); return x ? x.value : ''; };
  const limpia = (...ks) => ks.forEach(k => delete S.f[k]);
  if (a === 'recargar') { TK.l = null; render(); }
  else if (a === 'abrir') { TK.sel = TK.sel === id ? null : id; render(); }
  else if (a === 'tipo') { TK.tipo = id; render(); }
  else if (a === 'teditar') { TK.edT = id || null; render(); }
  else if (a === 'crear') {
    const t = TK.tipos.find(x => x.id === TK.tipo); if (!t) return;
    const r = await tkRpc('resto_ticket_crear', { p_tipo: t.id, p_titulo: val('tk-tit'), p_detalle: val('tk-det'), p_precio_visto: t.precio }, 'Ticket enviado');
    if (r) { limpia('tk-tit', 'tk-det'); TK.tipo = null; TK.sel = r.id || null; await tkCargar(); }
  }
  else if (a === 'pague') { if (await tkRpc('resto_ticket_pague', { p_id: id, p_ref: val('tk-ref' + id) }, 'Aviso de pago enviado')) { limpia('tk-ref' + id); await tkCargar(); } }
  else if (a === 'anular') { if (confirm('¿Anular este ticket?') && await tkRpc('resto_ticket_anular', { p_id: id }, 'Ticket anulado')) await tkCargar(); }
  else if (a === 'gestionar') {
    if (await tkRpc('resto_ticket_gestionar', { p_id: id, p_estado: val('tk-e' + id), p_precio: tkMonto(val('tk-p' + id)), p_link: val('tk-l' + id), p_respuesta: val('tk-r' + id) }, 'Ticket guardado')) { limpia('tk-e' + id, 'tk-p' + id, 'tk-l' + id, 'tk-r' + id); TK.sel = null; await tkCargar(); }
  }
  else if (a === 'tguardar' || a === 'tactivo') {
    const t = TK.tipos.find(x => x.id === id); if (!t) return;
    if (await tkRpc('resto_ticket_tipo_guardar', { p_id: id, p_nombre: val('tt-n' + id), p_descripcion: val('tt-d' + id), p_precio: tkMonto(val('tt-p' + id)), p_link: val('tt-l' + id), p_activo: a === 'tactivo' ? !t.activo : t.activo }, 'Valor guardado')) { limpia('tt-n' + id, 'tt-d' + id, 'tt-p' + id, 'tt-l' + id); TK.edT = null; await tkCargar(); }
  }
  else if (a === 'tnuevo') { const n = prompt('Nombre del nuevo tipo de trabajo:'); if (n && n.trim()) { const r = await tkRpc('resto_ticket_tipo_guardar', { p_id: null, p_nombre: n, p_descripcion: '', p_precio: null, p_link: '', p_activo: false }, 'Tipo creado, oculto hasta que lo muestres'); if (r) { TK.edT = r.id || null; await tkCargar(); } } }
});
