/* PROTECH RESTO — Caja por voz (fase 1: cobrar y consultar mesas)
   La persona en caja toca el micrófono y habla: "cobra la mesa 30 en efectivo, paga con 20 lucas".
   - El navegador pasa la voz a texto (Chrome / Edge / Safari). Sin micrófono compatible, el botón no aparece.
   - La función resto-voz (Claude) solo INTERPRETA la frase. No cobra nada.
   - El cobro usa exactamente el mismo flujo de la pantalla "Cerrar cuenta" (permisos, caja abierta, protección contra
     cobros repetidos, vuelto) y SIEMPRE pide confirmación ("sí" hablado o botón) antes de tocar la plata.
   Pedidos por voz (en prueba): "mesa 5, dos cafés y un barros luco sin tomate". Lo ve el ingeniero y los equipos donde él lo
   active (Garzones → Pedidos por voz). Arma el pedido en la pantalla de la mesa y lo manda con el mismo botón "Enviar" solo
   después de confirmar; si algo no está claro, no está en la carta o no alcanza el stock, lo dice y no lo adivina.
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
    try { return !!(S.user && D && S.rol !== 'pantalla' && (puedeCobrarMesa() || (S.rol === 'garzon' && vozPedOn())) && S.view !== 'cocina' && S.view !== 'cafe' && S.view !== 'admin'); } catch (e) { return false; }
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
      ${V.bt === 'pedido' ? `<div class="vz-bt"><button class="btn-ok" data-vz="psi">Sí, enviar</button><button class="btn-line" data-vz="pno">No</button></div>` : ''}
      ${V.bt === 'duda' && V.ops ? `<div class="vz-bt" style="flex-direction:column">${V.ops.map(i => `<button class="btn" data-vz="op" data-id="${h(i.id)}">${h(i.n)}</button>`).join('')}<button class="btn-line" data-vz="op" data-id="">Ninguno</button></div>` : ''}
      ${V.bt === 'metodo' ? `<div class="vz-bt"><button class="btn" data-vz="m" data-m="Efectivo">Efectivo</button><button class="btn" data-vz="m" data-m="Tarjeta">Tarjeta</button><button class="btn" data-vz="m" data-m="Transferencia">Transf.</button></div>` : ''}`;
  }
  function cerrar() { paraEscucha(); try { speechSynthesis.cancel(); } catch (e) {} V.estado = 'libre'; V.pend = null; V.yo = ''; V.r = ''; V.bt = ''; if (V.elige) { const f = V.elige; V.elige = null; f(null); } pinta(); }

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
      const r = await fetch(SB_URL + '/functions/v1/resto-voz', { method: 'POST', headers: hd, body: JSON.stringify({ texto, mesas, quien: S.quien || '', ...(vozPedOn() ? { pedidos: true, todas: mesasLista().map(n => ({ n, e: nmHabla(n) })) } : {}) }), signal: ac.signal });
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
    largo: 'Es un pedido muy largo. Díctalo en dos partes.',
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

  /* ---------- pedidos ---------- */
  const NUMS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20 };
  function mesaDe(t) {
    let x = ' ' + nrm(t).replace(/[^a-z0-9 ]/g, ' ') + ' ';
    const p2 = /arriba|segundo piso|piso (dos|2)/.test(x);
    x = x.replace(/segundo piso|piso (dos|uno|1|2)/g, ' ');
    const d = x.match(/\d+/), w = x.split(/\s+/).find(k => NUMS[k]), n = d ? +d[0] : w ? NUMS[w] : 0;
    const m = p2 && n && n < 100 ? n + 100 : n;
    return mesasLista().includes(m) ? m : null;
  }
  const esSiPed = t => esSi(t) || (!esNo(t) && /^(envia|envialo|enviar|manda|mandalo|mandar|listo|eso|perfecto|correcto)\b/.test(nrm(t)));
  /* de varias opciones, la que más palabras comparte con lo hablado; si hay empate, no adivina */
  function calza(t, ops) {
    const w = nrm(t).split(/[^a-z0-9]+/).filter(k => k.length > 1 || /\d/.test(k));
    const p = ops.map(i => { const k = nrm(i.n).split(/[^a-z0-9]+/); return w.filter(z => k.includes(z)).length; });
    const mx = Math.max(...p); return mx > 0 && p.filter(z => z === mx).length === 1 ? ops[p.indexOf(mx)] : null;
  }
  /* pregunta cuál de las opciones quiso decir: sirve hablar o tocar. Devuelve el producto, '' (ninguno) o null (se cerró) */
  async function preguntaCual(dijo, ops) {
    V.ops = ops; V.estado = 'confirma-escucha';
    const toque = new Promise(res => { V.elige = res; });
    const voz = (async () => {
      await responde('¿Cuál ' + dijo + '? ' + ops.map(i => i.n).join(', o ') + '.', 'duda');
      if (!V.elige) return new Promise(() => {});
      const t = await escucha('si'); const i = calza(t, ops);
      if (i) return i.id;
      if (/\bningun[oa]?\b/.test(nrm(t))) return '';
      if (V.elige) { V.r = '¿Cuál ' + dijo + '? Toca el que corresponde.'; V.estado = 'libre'; pinta(); }
      return new Promise(() => {}); /* quedan los botones */
    })();
    const id = await Promise.race([toque, voz]);
    V.elige = null; V.ops = null; V.bt = ''; paraEscucha(); try { speechSynthesis.cancel(); } catch (e) {}
    return id === null ? null : id ? ops.find(i => i.id === id) : '';
  }
  async function preparaPedido(x) {
    if (!x.productos || !x.productos.length) return responde('No te entendí qué productos. Por ejemplo: mesa 5, dos cafés y un jugo.');
    const turno = V.turno, quien = S.rol + '|' + S.quien, sigue = () => V.turno === turno && S.user && D && S.rol + '|' + S.quien === quien;
    let n = x.mesa || (S.mesa != null && S.mesa > 0 ? S.mesa : null);
    if (!n) {
      await responde('¿Para qué mesa?'); if (!sigue()) return;
      V.estado = 'confirma-escucha'; pinta();
      const t = await escucha('si'); if (!sigue() || V.estado !== 'confirma-escucha') return;
      V.estado = 'libre'; n = mesaDe(t);
      if (!n) return responde('No entendí la mesa. Abre la mesa en pantalla y dicta el pedido de nuevo.');
    }
    if (!puedeVerMesa(n) || !mesaPropia(n)) return responde('Esa mesa la atiende ' + (duenoMesa(n) || 'otro garzón') + '. Tú no puedes tomar pedidos en ella.');
    if (S.mesa !== n && Object.keys(S.cart || {}).length) return responde('Tienes un pedido sin enviar' + (S.mesa ? ' en ' + nmHabla(S.mesa) : '') + '. Envíalo o bórralo primero.');
    /* resolver productos: los dudosos se preguntan */
    const pide = [], faltan = [];
    for (const p of x.productos) {
      let ops = p.ids.map(id => L().menu.find(i => i.id === id && i.on)).filter(Boolean);
      if (ops.length > 1) { const e = await preguntaCual(p.dijo, ops); if (e === null || !sigue()) return; ops = e ? [e] : []; }
      if (!ops.length) { faltan.push(p.dijo); continue; }
      pide.push({ i: ops[0], q: p.q, nota: p.nota });
    }
    V.estado = 'libre'; V.bt = '';
    if (!pide.length) return responde('No encontré en la carta: ' + faltan.join(', ') + '.');
    if (S.mesa !== n) { clicAct('mesa', { n: String(n) }); if (!await espera(() => S.mesa === n, 2500)) return responde('No pude abrir ' + nmHabla(n) + '. Ábrela en pantalla.'); }
    if (S.busy) await espera(() => !S.busy, 8000);
    if (S.mesa !== n) return;
    const cortos = [], notas = [];
    for (const p of pide) {
      const it = L().menu.find(i => i.id === p.i.id) || p.i, ya = S.cart[it.id] || 0, cabe = it.s == null ? p.q : Math.max(0, Math.min(p.q, it.s - ya));
      if (cabe < p.q) cortos.push(it.s - ya <= 0 ? 'no queda ' + it.n : 'de ' + it.n + ' solo quedan ' + it.s);
      if (cabe > 0) { S.cart[it.id] = ya + cabe; if (p.nota) notas.push(it.n + ': ' + p.nota); }
    }
    if (notas.length) S.note = [S.note, ...notas].filter(Boolean).join('; ');
    render(); irAlPedido();
    const ojo = (faltan.length ? ' Ojo: no encontré ' + faltan.join(', ') + '.' : '') + (cortos.length ? ' Ojo: ' + cortos.join('; ') + '.' : '');
    return confirmaPedido(n, ojo);
  }
  const irAlPedido = () => { const c = document.getElementById('ped-nuevo'); if (c && innerWidth <= 820) c.scrollIntoView({ block: 'start' }); };
  const foto = () => JSON.stringify([S.mesa, S.note, Object.entries(S.cart).sort()]);
  async function confirmaPedido(n, ojo) {
    const sel = L().menu.filter(i => S.cart[i.id]);
    if (!sel.length) return responde('No agregué nada.' + ojo);
    if (!garzonDe(n) && L().garzones.some(g => g.on)) return responde('Dejé el pedido listo en ' + nmHabla(n) + '.' + ojo + ' Elige el garzón y toca enviar.');
    V.pend = { tipo: 'pedido', n, foto: foto() };
    await responde(nmHabla(n) + ': ' + sel.map(i => S.cart[i.id] + ' ' + i.n).join(', ') + '.' + (S.note ? ' Nota: ' + S.note + '.' : '') + ojo + ' ¿Lo envío?', 'pedido');
    if (!V.pend || V.pend.tipo !== 'pedido') return;
    V.estado = 'confirma-escucha'; pinta();
    const t = await escucha('si');
    if (!V.pend || V.pend.tipo !== 'pedido') return;
    V.estado = 'libre';
    if (esSiPed(t)) return enviaPedido();
    if (esNo(t)) return dejaPedido();
    pinta(); /* no se entendió: quedan los botones */
  }
  async function enviaPedido() {
    const p = V.pend; if (!p || p.tipo !== 'pedido') return;
    V.pend = null; V.bt = '';
    /* si alguien cambió el pedido con el dedo mientras se confirmaba, no se manda algo distinto a lo que se leyó */
    if (foto() !== p.foto) { V.estado = 'libre'; if (S.mesa !== p.n) return responde('Se cambió de mesa. No envié nada.'); return confirmaPedido(p.n, ' Cambió el pedido.'); }
    const b = document.querySelector('#app [data-act="enviar"]');
    if (!b || b.disabled) { V.estado = 'libre'; return responde('No pude enviarlo. Revísalo en pantalla.'); }
    V.estado = 'piensa'; V.r = 'Enviando…'; pinta();
    b.click();
    await espera(() => S.busy, 1500); await espera(() => !S.busy, 20000);
    V.estado = 'libre';
    if (Object.keys(S.cart).length) return responde('No se pudo enviar. El pedido sigue en pantalla.');
    return responde(S.sinRed ? 'Sin conexión. El pedido quedó guardado y se enviará solo.' : 'Listo, pedido enviado de ' + nmHabla(p.n) + '.');
  }
  function dejaPedido() { V.pend = null; V.estado = 'libre'; return responde('No lo envié. Quedó en pantalla para que lo corrijas.'); }

  /* ---------- ciclo principal ---------- */
  async function orden() {
    try { speechSynthesis.cancel(); } catch (e) {}
    V.turno = (V.turno || 0) + 1; V.elige = null; V.ops = null;
    V.pend = null; V.bt = ''; V.r = ''; V.yo = ''; V.estado = 'escucha'; pinta();
    const t = await escucha('orden');
    if (V.estado !== 'escucha') return;
    if (!t) {
      V.estado = 'libre';
      return responde(V.err === 'service-not-allowed' && vozPedOn() ? 'Este equipo no deja usar la voz desde aquí. Prueba abriendo Resto en Safari o Chrome.' : V.err === 'not-allowed' || V.err === 'service-not-allowed' ? 'El navegador no deja usar el micrófono. Dale permiso en el candado de la barra de direcciones.' : 'No te escuché. Toca el micrófono y habla de nuevo.');
    }
    V.yo = t; V.estado = 'piensa'; pinta();
    const x = await interpreta(t);
    V.estado = 'libre';
    if (x.error) return responde(ERRORES[x.error] || 'Hubo un problema con el asistente. Cobra en pantalla por ahora.');
    if (x.accion === 'listar') return responde(textoLista());
    if (x.accion === 'pedir' && vozPedOn()) return preparaPedido(x);
    if (x.accion === 'consultar') return x.mesa && !puedeVerMesa(x.mesa) ? responde('Esa mesa la atiende ' + (duenoMesa(x.mesa) || 'otro garzón') + '.') : x.mesa ? responde(textoConsulta(x.mesa)) : responde(x.aclaracion || '¿Qué mesa quieres revisar?');
    if (x.accion === 'cobrar' && !puedeCobrarMesa()) return responde('Tú no puedes cobrar. Pide la cuenta a la caja.');
    if (x.accion === 'cobrar') return x.mesa ? preparaCobro(x) : responde(x.aclaracion || '¿Qué mesa cobro? Dime el número.');
    return responde(x.aclaracion || (vozPedOn() && !puedeCobrarMesa()) ? 'No te entendí. Por ejemplo: mesa 5, dos cafés y un jugo.' : 'No te entendí. Por voz puedo cobrar y consultar mesas, por ejemplo: cobra la mesa 5 con tarjeta.');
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
    if (a === 'psi') { paraEscucha(); V.estado = 'libre'; return enviaPedido(); }
    if (a === 'pno') { paraEscucha(); return dejaPedido(); }
    if (a === 'op' && V.elige) { const f = V.elige; V.elige = null; return f(b.dataset.id); }
    if (a === 'm' && V.pend && V.pend.tipo === 'metodo') { paraEscucha(); V.estado = 'libre'; const x = V.pend.x; V.pend = null; return confirma({ ...x, metodo: b.dataset.m }); }
  });
})();
