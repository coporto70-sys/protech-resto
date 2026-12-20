/* PROTECH RESTO — Caja por voz (fase 1: cobrar y consultar mesas)
   La persona en caja toca el micrófono y habla: "cobra la mesa 30 en efectivo, paga con 20 lucas".
   - El navegador pasa la voz a texto (Chrome / Edge / Safari). Sin micrófono compatible, el botón no aparece.
   - La función resto-voz (Claude) solo INTERPRETA la frase. No cobra nada.
   - El cobro usa exactamente el mismo flujo de la pantalla "Cerrar cuenta" (permisos, caja abierta, protección contra
     cobros repetidos, vuelto) y SIEMPRE pide confirmación ("sí" hablado o botón) antes de tocar la plata.
   Depende de app.js (S, D, L, abiertas, totalMesa, nm, duenoMesa, puedeCobrarMesa, puedeCobrarEsta, cajaAbierta,
   calcPago, totalPago, mesasAbiertas, money, render, SB_URL, SB_KEY, sb, RTOK). Se carga después de app.js. */
(function () {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;

  const st = document.createElement('style');
  st.textContent = `
  #vz-btn{position:fixed;right:18px;bottom:22px;z-index:48;width:64px;height:64px;border-radius:50%;border:3px solid var(--gold,#c9a24a);
    background:var(--brand,#7a4b26);color:#fff;font-size:28px;box-shadow:0 6px 18px rgba(43,27,16,.35);cursor:pointer;display:none;align-items:center;justify-content:center}
  #vz-btn.on{display:flex}
  #vz-btn.esc{background:var(--bad,#dc2626);animation:vzp 1s infinite}
  #vz-btn.pen{background:var(--warn,#b9811f)}
  @keyframes vzp{0%{box-shadow:0 0 0 0 rgba(220,38,38,.55)}70%{box-shadow:0 0 0 16px rgba(220,38,38,0)}100%{box-shadow:0 0 0 0 rgba(220,38,38,0)}}
  #vz-box{position:fixed;right:18px;bottom:96px;z-index:48;width:min(360px,calc(100vw - 36px));background:#fff;border:2px solid var(--gold,#c9a24a);
    border-radius:14px;padding:12px 14px;box-shadow:0 8px 26px rgba(43,27,16,.25);display:none;font-size:.98rem}
  #vz-box.on{display:block}
  #vz-box .vz-yo{color:var(--mut,#7a6a5c);font-style:italic;margin-bottom:6px}
  #vz-box .vz-r{font-weight:600;color:var(--ink,#2a1d14)}
  #vz-box .vz-bt{display:flex;gap:8px;margin-top:10px}
  #vz-box .vz-bt button{flex:1;padding:12px;font-size:1.05rem}
  #vz-box .vz-x{float:right;background:none;border:0;font-size:18px;color:var(--mut,#7a6a5c);cursor:pointer;padding:0 0 0 8px}
  @media (max-width:820px){#vz-btn{bottom:84px}#vz-box{bottom:158px}}`;
  document.head.appendChild(st);

  const btn = document.createElement('button');
  btn.id = 'vz-btn'; btn.type = 'button'; btn.title = 'Caja por voz: toca y habla'; btn.setAttribute('aria-label', 'Caja por voz');
  btn.textContent = '🎤';
  const box = document.createElement('div'); box.id = 'vz-box'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
  document.body.appendChild(btn); document.body.appendChild(box);

  const V = { estado: 'libre', rec: null, pend: null, yo: '', r: '', bt: '' };
  const h = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const limpio = s => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&');
  const pesos = n => Math.round(n).toLocaleString('es-CL') + ' pesos';
  const nmHabla = n => limpio(nm(n));

  /* ---------- quién lo ve ---------- */
  const visible = () => {
    try { return !!(S.user && D && S.rol !== 'pantalla' && puedeCobrarMesa() && S.view !== 'cocina' && S.view !== 'cafe' && S.view !== 'admin'); } catch (e) { return false; }
  };
  setInterval(() => { const v = visible(); btn.classList.toggle('on', v); if (!v && V.estado !== 'libre') cerrar(); }, 800);

  /* ---------- pantalla ---------- */
  function pinta() {
    btn.classList.toggle('esc', V.estado === 'escucha' || V.estado === 'confirma-escucha');
    btn.classList.toggle('pen', V.estado === 'piensa');
    btn.textContent = V.estado === 'escucha' || V.estado === 'confirma-escucha' ? '●' : V.estado === 'piensa' ? '…' : '🎤';
    if (V.estado === 'libre' && !V.r) { box.classList.remove('on'); return; }
    box.classList.add('on');
    box.innerHTML = `<button class="vz-x" data-vz="cerrar" aria-label="Cerrar">✕</button>
      ${V.yo ? `<div class="vz-yo">“${h(V.yo)}”</div>` : ''}
      <div class="vz-r">${h(V.r || (V.estado === 'escucha' ? 'Te escucho…' : V.estado === 'piensa' ? 'Pensando…' : ''))}</div>
      ${V.bt === 'confirma' ? `<div class="vz-bt"><button class="btn-ok" data-vz="si">Sí, cobrar</button><button class="btn-line" data-vz="no">No</button></div>` : ''}
      ${V.bt === 'metodo' ? `<div class="vz-bt"><button class="btn" data-vz="m" data-m="Efectivo">Efectivo</button><button class="btn" data-vz="m" data-m="Tarjeta">Tarjeta</button><button class="btn" data-vz="m" data-m="Transferencia">Transf.</button></div>` : ''}`;
  }
  function cerrar() { paraEscucha(); try { speechSynthesis.cancel(); } catch (e) {} V.estado = 'libre'; V.pend = null; V.yo = ''; V.r = ''; V.bt = ''; pinta(); }

  /* ---------- hablar ---------- */
  let VOZ = null;
  /* Elige una voz en español. Si el equipo no tiene ninguna en español, usa la que haya (mejor que quedarse callada). */
  const eligeVoz = () => { try { const vs = speechSynthesis.getVoices() || []; VOZ = vs.find(v => /es[-_]CL/i.test(v.lang)) || vs.find(v => /es[-_](419|MX|US|AR|CO|PE)/i.test(v.lang)) || vs.find(v => /^es/i.test(v.lang)) || null; V.voces = vs.length; } catch (e) {} };
  try { eligeVoz(); speechSynthesis.addEventListener ? speechSynthesis.addEventListener('voiceschanged', eligeVoz) : (speechSynthesis.onvoiceschanged = eligeVoz); } catch (e) {}
  /* iPhone/Safari y algunos Chrome solo dejan hablar si el primer audio sale dentro del toque: se "desbloquea" con un audio mudo al tocar el micrófono. */
  let desbloqueada = false;
  function desbloquea() {
    if (desbloqueada) return; desbloqueada = true;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'es-ES'; speechSynthesis.speak(u); } catch (e) {}
  }
  function di(txt) {
    return new Promise(res => {
      try {
        if (!VOZ) eligeVoz();
        let hecho = false; const fin = () => { if (!hecho) { hecho = true; res(); } };
        const habla = () => {
          try {
            const u = new SpeechSynthesisUtterance(txt);
            if (VOZ) { u.voice = VOZ; u.lang = VOZ.lang; } else u.lang = 'es-ES';
            u.rate = 1.05; u.volume = 1;
            u.onend = fin; u.onerror = fin;
            try { speechSynthesis.resume(); } catch (e) {}
            speechSynthesis.speak(u);
            /* Chrome a veces se queda pegado en frases largas: un resume periódico lo destraba */
            const k = setInterval(() => { if (hecho) clearInterval(k); else try { speechSynthesis.resume(); } catch (e) {} }, 5000);
          } catch (e) { fin(); }
        };
        setTimeout(fin, 2500 + txt.length * 110);
        /* cancelar y hablar en el mismo instante hace que Chrome se trague la frase: se espera un poquito */
        if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); setTimeout(habla, 120); } else habla();
      } catch (e) { res(); }
    });
  }
  async function responde(txt, bt) { V.r = txt; V.bt = bt || ''; pinta(); await di(txt); }

  /* ---------- escuchar ---------- */
  function paraEscucha() { if (V.rec) { try { V.rec.onresult = V.rec.onend = V.rec.onerror = null; V.rec.abort(); } catch (e) {} V.rec = null; } }
  function escucha(modo) {
    return new Promise(res => {
      paraEscucha();
      const r = new SR(); r.lang = 'es-CL'; r.interimResults = true; r.maxAlternatives = 1; r.continuous = false;
      let final = '', ult = '';
      r.onresult = ev => {
        let t = ''; for (let i = ev.resultIndex; i < ev.results.length; i++) { t += ev.results[i][0].transcript; if (ev.results[i].isFinal) final += ev.results[i][0].transcript; }
        ult = t; if (modo === 'orden') { V.yo = (final || t).trim(); pinta(); }
      };
      r.onerror = ev => { V.err = ev.error; };
      r.onend = () => { V.rec = null; res((final || ult).trim()); };
      V.rec = r; V.err = '';
      try { r.start(); } catch (e) { V.rec = null; res(''); }
    });
  }

  /* ---------- interpretar (Claude) ---------- */
  async function interpreta(texto) {
    const mesas = mesasAbiertas().map(n => ({ n, e: nmHabla(n), g: duenoMesa(n) || '', t: totalMesa(n) }));
    const { data } = await sb.auth.getSession();
    const hd = { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: 'Bearer ' + (data.session ? data.session.access_token : '') };
    if (RTOK) hd['x-rol-token'] = RTOK;
    const ac = new AbortController(), tmo = setTimeout(() => ac.abort(), 20000);
    try {
      const r = await fetch(SB_URL + '/functions/v1/resto-voz', { method: 'POST', headers: hd, body: JSON.stringify({ texto, mesas, quien: S.quien || '' }), signal: ac.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return { error: j.error || ('http' + r.status) };
      return j;
    } catch (e) { return { error: 'red' }; } finally { clearTimeout(tmo); }
  }
  const ERRORES = {
    sin_permiso: 'No tienes permiso de caja. Entra con un PIN que pueda cobrar.',
    limite: 'Se usó mucho la voz en la última hora. Cobra en pantalla por ahora.',
    sin_clave: 'La voz todavía no está activada en este local. Avísale a Protech.',
    sin_sesion: 'Se cerró la sesión. Vuelve a entrar.',
    red: 'No hay conexión con el asistente. Revisa internet y prueba de nuevo.',
  };

  /* ---------- palabras rápidas (sin IA) ---------- */
  const nrm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  /* para cobrar hace falta un sí claro: cualquier "no", "espera" o "cancela" en la frase cuenta como no */
  const esNo = t => /\b(no|nop|cancela|cancelar|espera|para|todavia)\b/.test(nrm(t));
  const esSi = t => !esNo(t) && /^(si|sip|dale|confirmo|confirmar|correcto|cobra|cobrala|hazlo|de una|claro|ya|ok|okay|bueno)\b/.test(nrm(t));
  const metodoDe = t => { const x = nrm(t); return /tarjeta|debito|credito|maquina|redcompra|pos\b/.test(x) ? 'Tarjeta' : /transfer/.test(x) ? 'Transferencia' : /efectivo|plata|billete|cash/.test(x) ? 'Efectivo' : null; };

  /* ---------- acciones ---------- */
  const restantes = n => abiertas(n).flatMap(c => c.items.map(i => ({ n: i.n, q: i.q - (i.pg || 0) }))).filter(i => i.q > 0);
  function textoConsulta(n) {
    const its = restantes(n), tot = totalMesa(n), g = duenoMesa(n);
    const lista = its.slice(0, 6).map(i => i.q + ' ' + i.n).join(', ') + (its.length > 6 ? ' y ' + (its.length - 6) + ' cosas más' : '');
    return nmHabla(n) + (g ? ', de ' + g : '') + ', debe ' + pesos(tot) + '. ' + (lista ? 'Tiene ' + lista + '.' : '');
  }
  function textoLista() {
    const ms = mesasAbiertas();
    if (!ms.length) return 'No hay mesas por cobrar.';
    const tot = ms.reduce((a, n) => a + totalMesa(n), 0);
    return (ms.length === 1 ? 'Hay una mesa por cobrar: ' : 'Hay ' + ms.length + ' mesas por cobrar: ') + ms.slice(0, 6).map(n => nmHabla(n) + ', ' + pesos(totalMesa(n))).join('; ') + (ms.length > 6 ? '; y ' + (ms.length - 6) + ' más' : '') + '. En total ' + pesos(tot) + '.';
  }
  const espera = (cond, ms) => new Promise(res => { const t0 = Date.now(); const k = setInterval(() => { if (cond() || Date.now() - t0 > ms) { clearInterval(k); res(cond()); } }, 60); });
  function clicAct(act, extra) {
    const b = document.createElement('button'); b.dataset.act = act; Object.assign(b.dataset, extra || {}); b.style.display = 'none';
    document.body.appendChild(b); b.click(); b.remove();
  }

  async function preparaCobro(x) {
    const n = x.mesa;
    if (!cajaAbierta()) return responde('La caja está cerrada. Ábrela primero para poder cobrar.');
    if (!abiertas(n).length) return responde(nmHabla(n) + ' no tiene nada por cobrar.');
    if (!puedeCobrarEsta(n)) return responde('Esa mesa la atiende ' + (duenoMesa(n) || 'otro garzón') + '. Tú no puedes cobrarla.');
    /* abre la misma pantalla "Cerrar cuenta" que el botón Cobrar (con todos sus controles) */
    clicAct('cobrarmesa', { n: String(n) });
    const ok = await espera(() => S.cerrando && S.mesa === n, 2500);
    if (!ok) return responde('No pude abrir el cobro de ' + nmHabla(n) + '. Ábrelo en pantalla.');
    if (x.sin_propina) S.propina = false;
    let metodo = x.metodo;
    if (!metodo) {
      render();
      await responde('¿Cómo paga ' + nmHabla(n) + ': efectivo, tarjeta o transferencia?', 'metodo');
      V.estado = 'confirma-escucha'; V.pend = { tipo: 'metodo', x }; pinta();
      const t = await escucha('si');
      if (!V.pend || V.pend.tipo !== 'metodo') return;
      metodo = metodoDe(t);
      if (!metodo) { V.estado = 'libre'; return responde('Elige la forma de pago con los botones.', 'metodo'); }
    }
    return confirma({ ...x, metodo });
  }

  async function confirma(x) {
    const n = x.mesa;
    if (!(S.cerrando && S.mesa === n)) return responde('El cobro se cerró. Vuelve a pedirlo.');
    S.metodo = x.metodo;
    if (x.metodo === 'Efectivo' && x.recibido) S.rc = String(x.recibido); else if (x.metodo !== 'Efectivo') S.rc = '';
    render();
    const base = totalMesa(n), cp = calcPago(base), tp = totalPago(base);
    if (tp <= 0) { V.estado = 'libre'; return responde('Todo lo de ' + nmHabla(n) + ' ya está pagado. Ciérrala en pantalla.'); }
    if (x.metodo === 'Efectivo' && x.recibido && x.recibido < tp) { V.estado = 'libre'; return responde('Ojo: con ' + pesos(x.recibido) + ' no alcanza. La cuenta es ' + pesos(tp) + '. Revisa en pantalla.'); }
    const prop = cp.prop > 0 ? ', con propina' : (S.propina ? '' : ', sin propina');
    const vuelto = x.metodo === 'Efectivo' && x.recibido ? ' Paga con ' + pesos(x.recibido) + ', el vuelto es ' + pesos(x.recibido - tp) + '.' : '';
    const como = { Efectivo: 'en efectivo', Tarjeta: 'con tarjeta', Transferencia: 'por transferencia' }[x.metodo];
    V.pend = { tipo: 'confirma', x, tp };
    await responde('¿Cobro ' + nmHabla(n) + ' por ' + pesos(tp) + ' ' + como + prop + '?' + vuelto, 'confirma');
    if (!V.pend || V.pend.tipo !== 'confirma') return;
    V.estado = 'confirma-escucha'; pinta();
    const t = await escucha('si');
    if (!V.pend || V.pend.tipo !== 'confirma') return;
    V.estado = 'libre';
    if (esSi(t)) return ejecuta();
    if (esNo(t)) return cancela();
    pinta(); /* no se entendió: quedan los botones Sí / No */
  }

  async function ejecuta() {
    const p = V.pend; if (!p || p.tipo !== 'confirma') return;
    V.pend = null; V.bt = ''; V.estado = 'piensa'; V.r = 'Cobrando…'; pinta();
    const n = p.x.mesa;
    if (!(S.cerrando && S.mesa === n)) { V.estado = 'libre'; return responde('El cobro se cerró antes de confirmar. No se cobró nada.'); }
    const b = document.querySelector('#app [data-act="pagar"]');
    if (!b) { V.estado = 'libre'; return responde('No encontré el botón de pago. Cóbrala en pantalla.'); }
    b.click();
    await espera(() => S.busy, 1500);
    await espera(() => !S.busy, 20000);
    V.estado = 'libre';
    if (S.lastErr || S.mesa === n) return responde('No se pudo cobrar ' + nmHabla(n) + '. Revisa el aviso en pantalla.');
    return responde('Listo, ' + nmHabla(n) + ' cobrada.' + (p.x.metodo === 'Efectivo' && p.x.recibido ? ' Entrega ' + pesos(p.x.recibido - p.tp) + ' de vuelto.' : ''));
  }
  function cancela() { V.pend = null; V.estado = 'libre'; responde('No cobré nada. El cobro queda abierto en pantalla por si quieres cambiar algo.'); }

  /* ---------- ciclo principal ---------- */
  async function orden() {
    try { speechSynthesis.cancel(); } catch (e) {}
    V.pend = null; V.bt = ''; V.r = ''; V.yo = ''; V.estado = 'escucha'; pinta();
    const t = await escucha('orden');
    if (V.estado !== 'escucha') return;
    if (!t) {
      V.estado = 'libre';
      return responde(V.err === 'not-allowed' || V.err === 'service-not-allowed' ? 'El navegador no deja usar el micrófono. Dale permiso en el candado de la barra de direcciones.' : 'No te escuché. Toca el micrófono y habla de nuevo.');
    }
    V.yo = t; V.estado = 'piensa'; pinta();
    const x = await interpreta(t);
    V.estado = 'libre';
    if (x.error) return responde(ERRORES[x.error] || 'Hubo un problema con el asistente. Cobra en pantalla por ahora.');
    if (x.accion === 'listar') return responde(textoLista());
    if (x.accion === 'consultar') return x.mesa ? responde(textoConsulta(x.mesa)) : responde(x.aclaracion || '¿Qué mesa quieres revisar?');
    if (x.accion === 'cobrar') return x.mesa ? preparaCobro(x) : responde(x.aclaracion || '¿Qué mesa cobro? Dime el número.');
    return responde(x.aclaracion || 'No te entendí. Por voz puedo cobrar y consultar mesas, por ejemplo: cobra la mesa 5 con tarjeta.');
  }

  btn.addEventListener('click', () => {
    if (V.estado === 'escucha' || V.estado === 'confirma-escucha') { paraEscucha(); if (V.estado === 'escucha') V.estado = 'libre'; pinta(); return; }
    if (V.estado === 'piensa') return;
    orden(); /* primero orden() (cancela audio anterior y abre el micrófono), después el audio mudo que desbloquea la voz */
    desbloquea();
  });
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-vz]'); if (!b) return;
    const a = b.dataset.vz;
    if (a === 'cerrar') return cerrar();
    desbloquea();
    if (a === 'si') { paraEscucha(); V.estado = 'libre'; return ejecuta(); }
    if (a === 'no') { paraEscucha(); return cancela(); }
    if (a === 'm' && V.pend && V.pend.tipo === 'metodo') { paraEscucha(); V.estado = 'libre'; const x = V.pend.x; V.pend = null; return confirma({ ...x, metodo: b.dataset.m }); }
  });
})();
