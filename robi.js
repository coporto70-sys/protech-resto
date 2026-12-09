/* Protech Resto · Robi, el robot guía de caja
   Acompaña a quien abre y cierra la caja: dice qué hacer ahora y avisa, con cariño, si algo no cuadra.
   Los mensajes guía de este archivo salen SOLO de reglas fijas. Las preguntas libres las responde la IA (función resto-robi),
   que puede proponer soluciones, pero nada se aplica sin el PIN de la administradora o la clave del ingeniero. La voz usa la voz del propio dispositivo (speechSynthesis). */
(function (root) {
  const $ = n => '$' + Math.round(n).toLocaleString('es-CL');
  const dif = (d, que) => (d > 0 ? 'sobran ' : 'faltan ') + $(Math.abs(d)) + (que ? ' ' + que : '');

  /* Entrada (todo ya calculado por la app):
     { quien, esperado: {m, de: 'turno'|'partida'} (sencillo que se debe recibir: lo que dejó el turno anterior), turno: null | {monto_inicial, abierto_h}, apertura: {total, escribio},
       res: {cuentas, vt, esp, tj, tr, pp}, cierre: {escribio, ef, tj, tr, dj, hayD} }
     Salida: { tono: 'ok'|'aviso'|'mal'|'hola', txt, paso } */

  /* Consejo de cada pestaña: qué se puede hacer ahí. Robi lo muestra cuando no hay nada más urgente que decir. */
  const CONSEJOS = {
    mesas: ['Mesas', 'Aquí se toman los pedidos. Toca una mesa libre, agrega los productos y envía a cocina. Para cobrar, abre la mesa y toca Cobrar. Arriba tienes Para llevar y Delivery.'],
    cocina: ['Cocina', 'Aquí llegan las comandas. Cuando un pedido esté listo, márcalo para que el garzón lo vea y lo lleve a la mesa.'],
    cafe: ['Cafetería', 'Aquí llegan las comandas de cafés y bebidas calientes. Marca cada una como lista cuando salga.'],
    carta: ['Carta y mesas', 'Aquí se edita la carta: nombre, sección, precio y si se prepara en cocina o cafetería. También se define cuántas mesas hay.'],
    garz: ['Garzones', 'Aquí se agregan los garzones y se les da su PIN. Solo la administradora ve esta pestaña.'],
    turno: ['Caja', 'Aquí se abre y se cierra la caja. Al abrir, cuenta el sencillo que dejó el turno anterior; al cerrar, cuenta el efectivo, las tarjetas y las transferencias.'],
    caja: ['Ventas', 'Aquí ves lo vendido en el día y puedes descargar los reportes. Solo la administradora ve esta pestaña.'],
    resumen: ['Resumen', 'Aquí ves cómo va el día de un vistazo: ventas, productos más pedidos y propinas.'],
    coms: ['Comandas', 'Aquí se revisan todas las comandas enviadas, por si hubo un error en un pedido.'],
    inv: ['Inventario', 'Aquí ves el stock de cada producto, ingresas mercadería y ves lo que está por agotarse. El triángulo ⚠ avisa si algo está bajo el mínimo.'],
    tortas: ['Ventas de tortas', 'Aquí anotas los encargos de tortas con el nombre y teléfono del cliente, la fecha y hora de entrega y el precio. Los abonos quedan en la caja del turno en que los recibes. Al retirar la torta, toca «Retirar y cobrar saldo». El calendario muestra los días con entregas.'],
    resv: ['Reservas', 'Aquí anotas las reservas con fecha, hora, nombre, personas y mesa. La mesa aparece como reservada en el plano.'],
    bit: ['Registro de cambios', 'Aquí queda anotado quién cambió qué y cuándo: precios, montos de caja, anulaciones. Nada se borra.'],
    prod: ['Inventario de producción', 'Aquí va lo que se compra para producir (mermeladas, tarros de duraznos, cremas…), aparte de la carta.'],
    abast: ['Compras y recetas', 'Aquí defines las recetas de cada producto y haces las órdenes de compra a tus proveedores.'],
  };
  function consejo(vista, quien) {
    const c = CONSEJOS[vista];
    const hola = quien ? '¡Hola, ' + quien + '! ' : '¡Hola! ';
    const fiesta = mago() ? '¡Feliz noche de magia! ' : halloween() ? '¡Feliz Halloween! ' : '';
    if (!c) return { tono: 'hola', paso: 'Ayuda', txt: fiesta + hola + 'Soy Robi. Pregúntame lo que necesites del sistema.' };
    return { tono: 'hola', paso: c[0], txt: fiesta + hola + c[1] + ' Si tienes una duda, pregúntame abajo.' };
  }

  function mensaje(c) {
    if (c.vista && c.vista !== 'turno') return consejo(c.vista, c.quien);
    const nom = c.quien ? ', ' + c.quien : '';
    const esp = c.esperado || { m: 0, de: 'partida' }, fondo = esp.m || 0;
    const origen = esp.de === 'turno' ? 'lo que dejó el turno anterior' : 'el sencillo de partida';

    // ---- Caja cerrada: guía de apertura ----
    if (!c.turno) {
      const a = c.apertura || {};
      if (!a.escribio) {
        return { tono: 'hola', paso: 'Apertura · paso 1 de 2',
          txt: '¡Hola' + nom + '! Vamos a abrir la caja. Cuenta el sencillo billete por billete y escríbelo abajo.' + (fondo ? ' Debes recibir ' + $(fondo) + ' (' + origen + ').' : '') };
      }
      if (fondo && a.total !== fondo) {
        return { tono: 'aviso', paso: 'Apertura · paso 1 de 2',
          txt: 'Ojo: ' + dif(a.total - fondo, 'respecto de ' + origen + ' (' + $(fondo) + ')') + '. Vuelve a contar con calma antes de abrir. Si el sencillo realmente cambió, avísale a la administradora.' };
      }
      return { tono: 'ok', paso: 'Apertura · paso 2 de 2',
        txt: '¡Perfecto! ' + (fondo ? 'El sencillo coincide con ' + origen + ' (' + $(fondo) + '). ' : 'Abres con ' + $(a.total) + '. ') + 'Ahora toca el botón verde "Abrir caja".' };
    }

    // ---- Caja abierta ----
    const t = c.turno, r = c.res || {}, k = c.cierre || {};
    const avisos = [];
    if (fondo && !(t.monto_inicial > 0)) avisos.push('Esta caja se abrió sin registrar sencillo, y se esperaba recibir ' + $(fondo) + '. Por eso el cierre puede mostrar una diferencia que no es real. Avísale a la administradora.');
    if (t.abierto_h > 16) avisos.push('Este turno lleva ' + Math.round(t.abierto_h) + ' horas abierto. Conviene cerrar la caja al terminar cada día.');

    if (!k.escribio && k.tj == null && k.tr == null) {
      const base = 'Turno de la ' + (t.nombre || 'jornada') + ' abierto. Van ' + (r.cuentas || 0) + (r.cuentas === 1 ? ' cuenta' : ' cuentas') + ' y ' + $(r.vt || 0) + ' vendidos. Cuando termines el turno, te guío para cerrar.';
      const pp = r.pp ? ' Antes de contar, paga ' + $(r.pp) + ' de propinas a los garzones.' : '';
      return { tono: avisos.length ? 'aviso' : 'hola', paso: 'Caja abierta', txt: [base + pp].concat(avisos).join(' ') };
    }

    // Cierre en curso: revisa en este orden y dice lo primero que no cuadra
    if (k.ciego) {
      const falta = !k.escribio ? 'los billetes y monedas' : k.tj == null ? 'el total del terminal de tarjetas (0 si no hubo)' : k.tr == null ? 'las transferencias (0 si no hubo)' : '';
      return { tono: 'aviso', paso: 'Cierre de caja', txt: falta ? 'Cuenta sin mirar el sistema. Ahora anota ' + falta + '.' : 'Listo el conteo. Toca "Ya conté: ver cuadre" para compararlo con el sistema.' };
    }
    const pasos = [];
    if (k.escribio && r.esp != null && k.ef !== r.esp) pasos.push({ tono: 'mal', txt: 'En efectivo ' + dif(k.ef - r.esp) + '. Recuenta los billetes y las monedas. Recuerda que el sistema ya descontó gastos, retiros y propinas pagadas.' });
    if (k.tj != null && k.tj !== r.tj) pasos.push({ tono: 'mal', txt: 'Las tarjetas no cuadran: ' + dif(k.tj - r.tj) + '. Mira el comprobante de la máquina y confirma que sea solo de este turno.' });
    if (k.tr != null && k.tr !== r.tr) pasos.push({ tono: 'mal', txt: 'Las transferencias no cuadran: ' + dif(k.tr - r.tr) + '. Revisa lo recibido en el banco durante el turno.' });
    if (k.escribio && !k.hayD) pasos.push({ tono: 'aviso', txt: 'Falta anotar el sencillo que dejas en la caja: es el que recibirá el turno siguiente.' });
    if (k.escribio && k.tj == null) pasos.push({ tono: 'aviso', txt: 'Falta anotar el total de tarjetas del terminal (escribe 0 si no hubo).' });
    if (k.escribio && k.tr == null) pasos.push({ tono: 'aviso', txt: 'Falta anotar las transferencias recibidas (escribe 0 si no hubo).' });
    if (!k.escribio) pasos.push({ tono: 'aviso', txt: 'Ahora cuenta el efectivo de la caja y anota el total del terminal de tarjetas tal como lo marca el comprobante. El monto que debería haber lo verás después de tocar "Ya conté".' });

    const mal = pasos.find(p => p.tono === 'mal');
    if (mal) return { tono: 'mal', paso: 'Cierre de caja', txt: mal.txt + ' Cuando termines, escribe una observación para explicar la diferencia.' };
    if (pasos.length) return { tono: 'aviso', paso: 'Cierre de caja', txt: pasos[0].txt };
    return { tono: 'ok', paso: 'Cierre de caja', txt: '¡Todo cuadra' + nom + '! Dejas ' + $(k.dj || 0) + ' de sencillo: ese monto debe recibir el próximo turno. Escribe una observación si quieres y toca "Cerrar caja". ¡Buen trabajo!' };
  }

  /* Disfraz de Halloween: del 24 de octubre al 2 de noviembre Robi usa sombrero de bruja. Se puede apagar en este equipo con localStorage 'pr-robi-hw' = '0'. */
  function ventanaFiesta() {
    try { if (root.localStorage && root.localStorage.getItem('pr-robi-hw') === '0') return false; } catch (e) {}
    const f = new Date(), m = f.getMonth(), d = f.getDate();
    return (m === 9 && d >= 24) || (m === 10 && d <= 2);
  }
  /* Tema "Academia Arcana": en las mismas fechas Robi es aprendiz de mago (sombrero de estrellas, capa y varita de diseño propio).
     Para volver a la bruja en este equipo: localStorage 'pr-robi-tema' = 'bruja'. */
  function mago() {
    try { if (root.localStorage && root.localStorage.getItem('pr-robi-tema') === 'bruja') return false; } catch (e) {}
    return ventanaFiesta();
  }
  function halloween() { return ventanaFiesta() && !mago(); }
  /* Navidad: del 3 de noviembre al 31 de diciembre Robi se viste de Viejito Pascuero (gorro rojo con pompón, barba blanca,
     traje rojo con cinturón y botas; diseño propio de Protech). Apagar en este equipo con localStorage 'pr-robi-navidad' = '0'. */
  function navidad() {
    try { if (root.localStorage && root.localStorage.getItem('pr-robi-navidad') === '0') return false; } catch (e) {}
    const f = new Date(), m = f.getMonth(), d = f.getDate();
    return (m === 10 && d >= 3) || m === 11;
  }

  /* Robi es un chef amigable que flota: gorro de cocinero, lentes, bigote, chaqueta blanca con botones dorados, pañuelo al cuello,
     y el brazo derecho que saluda cuando habla. Diseño propio de Protech. En las fechas de fiesta cambia el gorro por el disfraz. */
  function svg(tono, habla) {
    const boca = tono === 'mal' ? 'M44 63.5 Q50 59 56 63.5' : tono === 'aviso' ? 'M45 61.5 L55 61.5' : 'M43.5 59.5 Q50 65.5 56.5 59.5';
    const hw = halloween(), mg = mago(), nv = !hw && !mg && navidad();
    const ROJO = '#c62828', ROJO_D = '#8e1b1b';
    const CAFE = '#7a4b26', CAFE_D = '#4a2c14', ORO = '#c9a24a', ORO_L = '#e8cf8a', PIEL = '#f6d2b0', PIEL_L = '#a8693a', BL = '#ffffff', BORDE = '#cfc6b8';
    const estrellaMg = (x, y, k, c) => '<path transform="translate(' + x + ' ' + y + ') scale(' + k + ')" d="M0 -5 L1.4 -1.4 L5 0 L1.4 1.4 L0 5 L-1.4 1.4 L-5 0 L-1.4 -1.4Z" fill="' + c + '"/>';
    const gorro = '<g class="robi-mg" transform="translate(0 2)">' +
      '<path d="M35 26 Q45 14 50 -5 Q56 14 65 26 Z" fill="#1e1b4b" stroke="#0f0d2e" stroke-width="2" stroke-linejoin="round"/>' +
      '<ellipse cx="50" cy="27" rx="31" ry="6" fill="#312e81" stroke="#0f0d2e" stroke-width="2"/>' +
      '<path d="M39 22.5 Q50 26 61 22.5 L62.5 26.5 Q50 30.5 37.5 26.5 Z" fill="#7f1d3a"/>' +
      '<circle cx="50" cy="26.4" r="2.2" fill="#e0b04a"/>' +
      estrellaMg(50, -7, 0.9, '#f6d98a') + estrellaMg(48, 9, 0.8, '#f6d98a') + estrellaMg(56, 17, 0.6, '#e0b04a') +
      '<path d="M44 16 A3.6 3.6 0 1 0 47 20.5 A2.7 2.7 0 1 1 44 16Z" fill="#f6d98a"/>' +
      '</g>';
    /* La capa va detrás del cuerpo; el broche va delante, en el cuello. */
    const capa = '<g class="robi-capa"><path d="M31 74 Q16 96 20 114 Q50 124 80 114 Q84 96 69 74 Z" fill="#7f1d3a" stroke="#4c0d22" stroke-width="2" stroke-linejoin="round"/></g>';
    const broche = '<circle cx="50" cy="73.5" r="3.2" fill="#e0b04a" stroke="#a16207" stroke-width="1"/>';
    /* La varita la sostiene la mano derecha (sube y baja con el saludo). */
    const varita = '<g class="robi-varita">' +
      '<path d="M83 66 L91 42" stroke="#5b3a1e" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M83 66 L84.4 61" stroke="#e0b04a" stroke-width="3" stroke-linecap="round"/>' +
      estrellaMg(91.5, 37, 1.1, '#fde047') +
      '<g class="robi-chispa">' + estrellaMg(82, 34, 0.55, '#f6d98a') + '</g>' +
      '<g class="robi-chispa">' + estrellaMg(95, 52, 0.5, '#c4b5fd') + '</g>' +
      '<g class="robi-chispa">' + estrellaMg(87, 46, 0.4, '#fde047') + '</g>' +
      '</g>';
    const sombrero = '<g class="robi-hw" transform="translate(0 2)">' +
      '<path d="M35 25 Q44 13 49 5 Q55 -1 61 6 Q57 7 57 12 Q58 19 65 25 Z" fill="#6d28d9" stroke="#3b0764" stroke-width="2" stroke-linejoin="round"/>' +
      '<ellipse cx="50" cy="26" rx="30" ry="5.5" fill="#5b21b6" stroke="#3b0764" stroke-width="2"/>' +
      '<path d="M40 21.5 Q50 24 61 21.5 L62 25 Q50 28 39 25 Z" fill="#c9a24a"/>' +
      '<rect x="46.5" y="21.5" width="7" height="5.5" rx="1" fill="none" stroke="#fde047" stroke-width="1.8"/>' +
      '<path d="M84 12 Q87 8 90 12 Q93 8 96 12 Q93 11 90 15 Q87 11 84 12Z" fill="#2b1b10"/>' +
      '</g>';
    /* Gorro de chef: nube de tres bolas sobre una banda con pliegues. Primero el contorno gris, encima el relleno blanco. */
    const formas = '<circle cx="37.5" cy="13" r="9"/><circle cx="62.5" cy="13" r="9"/><circle cx="50" cy="8" r="11"/><rect x="35" y="14" width="30" height="16" rx="3.5"/>';
    const chef = '<g class="robi-chef">' +
      '<g fill="' + BORDE + '" stroke="' + BORDE + '" stroke-width="4.4" stroke-linejoin="round">' + formas + '</g>' +
      '<g fill="' + BL + '">' + formas + '</g>' +
      '<path d="M43 19 L43 28 M50 19 L50 28 M57 19 L57 28" stroke="' + BORDE + '" stroke-width="1.3" stroke-linecap="round"/>' +
      '<path d="M35.5 25.5 L64.5 25.5" stroke="' + ORO + '" stroke-width="2" stroke-linecap="round"/>' +
      '</g>';
    /* Gorro de Viejito Pascuero: cono rojo que cae hacia la derecha, pompón y borde de piel blanca. */
    const pascuero = '<g class="robi-nv">' +
      '<path d="M29 27 Q31 5 52 2 Q71 1 81 15 Q73 11 66 14 Q70 20 71 27 Z" fill="' + ROJO + '" stroke="' + ROJO_D + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<circle cx="82" cy="17" r="5.4" fill="' + BL + '" stroke="' + BORDE + '" stroke-width="1.6"/>' +
      '<rect x="25" y="21.5" width="50" height="10" rx="5" fill="' + BL + '" stroke="' + BORDE + '" stroke-width="1.8"/>' +
      '</g>';
    const barba = '<g class="robi-barba">' +
      '<path d="M26.5 49 Q25 70 36 79 Q43 86 50 86.5 Q57 86 64 79 Q75 70 73.5 49 Q67 58.5 50 58.5 Q33 58.5 26.5 49Z" fill="' + BL + '" stroke="' + BORDE + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M37 70 Q39 75 42 77 M50 74 L50 80 M63 70 Q61 75 58 77" fill="none" stroke="' + BORDE + '" stroke-width="1.3" stroke-linecap="round"/>' +
      '</g>';
    /* Lentes de Robi: marcos redondeados oscuros con detalle dorado (diseño propio). */
    const lentes = '<g class="robi-lentes" fill="none" stroke="#2b1b10" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round">' +
      '<rect x="29.5" y="36" width="17" height="16" rx="6.5"/><rect x="53.5" y="36" width="17" height="16" rx="6.5"/>' +
      '<path d="M46.5 43 Q50 40.5 53.5 43" fill="none"/><path d="M29.5 42 L25.5 41 M70.5 42 L74.5 41" fill="none"/>' +
      '<path d="M33 40 L36 38.8 M57 40 L60 38.8" fill="none" stroke="#fff" stroke-opacity=".9" stroke-width="1.5"/>' +
      '<circle cx="50" cy="41.8" r="1" fill="' + ORO + '" stroke="none"/></g>';
    const cejas = tono === 'mal' ? '<path d="M32 33 L44 37 M68 33 L56 37" stroke="#5a3516" stroke-width="2.4" stroke-linecap="round"/>' : '';
    const manga = d => '<path d="' + d + '" fill="none" stroke="' + (nv ? ROJO_D : BORDE) + '" stroke-width="9.4" stroke-linecap="round"/><path d="' + d + '" fill="none" stroke="' + (nv ? ROJO : BL) + '" stroke-width="6.4" stroke-linecap="round"/>';
    /* Puño de piel blanca del traje de Pascuero, justo antes de la mano. */
    const puno = (x, y) => nv ? '<circle cx="' + x + '" cy="' + y + '" r="4.4" fill="' + BL + '" stroke="' + BORDE + '" stroke-width="1.4"/>' : '';
    const mano = (x, y) => '<circle cx="' + x + '" cy="' + y + '" r="4.6" fill="' + PIEL + '" stroke="' + PIEL_L + '" stroke-width="1.5"/>';
    /* Cuerpo: piernas y zapatos, brazo izquierdo, chaqueta con botones y pañuelo, cuello, brazo derecho que saluda. */
    const pierna = nv ? ROJO_D : '#3a3a44', zapato = nv ? '#1c1917' : CAFE_D;
    /* Traje de Pascuero: chaqueta roja con franja de piel blanca, cinturón negro con hebilla dorada. */
    const traje = '<rect x="31" y="72" width="38" height="33" rx="11" fill="' + ROJO + '" stroke="' + ROJO_D + '" stroke-width="2.5"/>' +
      '<path d="M50 82 L50 104" stroke="' + BL + '" stroke-width="5" stroke-linecap="round"/>' +
      '<rect x="31.5" y="91" width="37" height="6.5" fill="#1c1917"/>' +
      '<rect x="45" y="89.8" width="10" height="9" rx="1.5" fill="none" stroke="' + ORO + '" stroke-width="2"/>' +
      '<path d="M33 103.5 Q50 107 67 103.5" fill="none" stroke="' + BL + '" stroke-width="3.4" stroke-linecap="round"/>';
    const cuerpo =
      '<rect x="38" y="103" width="9" height="15" rx="4" fill="' + pierna + '"/><rect x="53" y="103" width="9" height="15" rx="4" fill="' + pierna + '"/>' +
      '<ellipse cx="41.5" cy="119.5" rx="8" ry="4.2" fill="' + zapato + '"/><ellipse cx="58.5" cy="119.5" rx="8" ry="4.2" fill="' + zapato + '"/>' +
      manga('M31 78 Q20 84 22 97') + puno(22, 97) + mano(22, 100.5) +
      '<rect x="44" y="66" width="12" height="8" rx="3" fill="' + PIEL + '"/>' +
      (nv ? traje :
      '<rect x="31" y="72" width="38" height="33" rx="11" fill="' + BL + '" stroke="' + BORDE + '" stroke-width="2.5"/>' +
      '<path d="M50 80 L50 104" stroke="' + BORDE + '" stroke-width="1.6"/>' +
      '<circle cx="44.5" cy="87" r="2" fill="' + ORO + '"/><circle cx="55.5" cy="87" r="2" fill="' + ORO + '"/><circle cx="44.5" cy="96" r="2" fill="' + ORO + '"/><circle cx="55.5" cy="96" r="2" fill="' + ORO + '"/>' +
      '<path d="M41.5 72.5 L58.5 72.5 L50 83 Z" fill="#b0553a" stroke="#8c3f28" stroke-width="1.2" stroke-linejoin="round"/>') +
      '<g class="robi-brazo">' + manga('M69 78 Q81 80 83.5 70') + (mg ? varita : '') + puno(83.5, 70) + mano(83.5, 66.5) + '</g>';
    return '<svg class="robi-svg' + (habla ? ' habla' : '') + '" viewBox="' + (mg ? '0 -8 100 134' : hw ? '0 0 100 126' : '0 -4 100 130') + '" aria-hidden="true" focusable="false">' +
      (mg ? capa : '') + cuerpo + (mg ? broche : '') +
      '<circle cx="25" cy="47" r="5.2" fill="' + PIEL + '" stroke="' + PIEL_L + '" stroke-width="1.8"/><circle cx="75" cy="47" r="5.2" fill="' + PIEL + '" stroke="' + PIEL_L + '" stroke-width="1.8"/>' +
      '<rect x="26" y="24" width="48" height="43" rx="18" fill="' + PIEL + '" stroke="' + PIEL_L + '" stroke-width="2.6"/>' +
      '<g class="robi-ojos"><ellipse cx="38" cy="44" rx="4.3" ry="5.2" fill="#2b1b10"/><ellipse cx="62" cy="44" rx="4.3" ry="5.2" fill="#2b1b10"/>' +
      '<circle cx="39.6" cy="42" r="1.7" fill="#fff"/><circle cx="63.6" cy="42" r="1.7" fill="#fff"/></g>' + lentes + cejas +
      '<circle cx="32" cy="57" r="3.4" fill="#ee9b8a" opacity=".65"/><circle cx="68" cy="57" r="3.4" fill="#ee9b8a" opacity=".65"/>' +
      (nv ? barba : '') +
      '<path d="M50 54.2 Q44 50.8 38.5 55 Q42.5 58.8 50 56.8 Q57.5 58.8 61.5 55 Q56 50.8 50 54.2Z" fill="' + (nv ? BL : '#5a3516') + '"' + (nv ? ' stroke="' + BORDE + '" stroke-width="1.4"' : '') + '/>' +
      '<path class="robi-boca" d="' + boca + '" fill="none" stroke="#7c3a22" stroke-width="2.4" stroke-linecap="round"/>' +
      (hw ? sombrero : mg ? gorro : nv ? pascuero : chef) +
      '</svg>';
  }

  /* Voz: usa la voz en español del dispositivo. Los iPhone solo dejan hablar después de tocar un botón. */
  const voz = {
    ok() { return !!(root.speechSynthesis && root.SpeechSynthesisUtterance); },
    hablando() { return !!(root.speechSynthesis && root.speechSynthesis.speaking); },
    decir(txt, fin) {
      if (!voz.ok()) return false;
      try {
        root.speechSynthesis.cancel();
        const u = new root.SpeechSynthesisUtterance(String(txt).replace(/\$(\d[\d.]*)/g, (m, n) => n.replace(/\./g, '') + ' pesos'));
        const vs = root.speechSynthesis.getVoices() || [];
        const v = vs.find(x => /^es-CL/i.test(x.lang)) || vs.find(x => /^es[-_]/i.test(x.lang)) || vs.find(x => /^es/i.test(x.lang));
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'es-CL';
        u.rate = 0.95; u.pitch = 1.15;
        u.onend = u.onerror = () => { if (fin) fin(); };
        root.speechSynthesis.speak(u);
        return true;
      } catch (e) { return false; }
    },
    callar() { try { root.speechSynthesis && root.speechSynthesis.cancel(); } catch (e) {} },
  };

  /* Cobros repetidos en vivo: mismo cobro (mesa, monto, forma de pago, garzón y productos) registrado dos veces con menos de 3 minutos de diferencia.
     Reglas fijas, sin IA. Recibe las cuentas ya cargadas por la app ({id, mesa, total, metodo, garzon, items, t}) y devuelve alertas con el formato del vigilante de caja. */
  const firma = its => (its || []).map(i => i.n + '×' + i.q).sort().join('|');
  /* Si se pasa `comandas` ({mesa, items, t}, últimas 12 h incluidas las cerradas), solo es repetido si lo cobrado de algún producto supera lo pedido en la mesa:
     dos cortados pedidos en comandas distintas y cobrados por separado NO son un cobro repetido. */
  const cant = (arr, mesa, n, ahora, ant) => (arr || []).filter(x => x.mesa === mesa && ahora - x.t < ant).reduce((s, x) => s + (x.items || []).filter(i => i.n === n).reduce((u, i) => u + (+i.q || 0), 0), 0);
  function duplicados(cuentas, ahora, ventanaMs, antiguedadMs, comandas) {
    const v = ventanaMs || 180000, ant = antiguedadMs || 12 * 3600000, out = [];
    /* Mostrador (mesa 0) también se revisa: no tiene comandas, así que se avisa con gravedad media para que la caja lo confirme con el voucher. */
    const cu = (cuentas || []).filter(c => c && c.mesa >= 0 && ahora - c.t < ant).sort((a, b) => a.t - b.t);
    for (let i = 0; i < cu.length; i++) {
      const b = cu[i];
      const a = cu.slice(0, i).reverse().find(x => x.mesa === b.mesa && x.total === b.total && x.metodo === b.metodo && (x.garzon || '') === (b.garzon || '') && firma(x.items) === firma(b.items) && b.t - x.t < v);
      if (!a) continue;
      if (b.mesa > 0 && comandas && !(b.items || []).some(i => cant(comandas, b.mesa, i.n, ahora, ant) < cant(cuentas.filter(x => x.id !== b.id && x.t <= b.t), b.mesa, i.n, ahora, ant) + (+i.q || 0))) continue;
      const seg = Math.round((b.t - a.t) / 1000);
      const mos = b.mesa === 0;
      out.push({ id: 'dup-' + b.id, gravedad: mos ? 'media' : 'alta', titulo: 'Posible cobro repetido: ' + (mos ? 'mostrador' : 'mesa ' + b.mesa),
        detalle: (mos ? 'En el mostrador' : 'La mesa ' + b.mesa) + (b.garzon ? ' (' + b.garzon + ')' : '') + (mos ? ' se registró dos veces' : ' se cobró dos veces') + ' con el mismo monto, ' + $(b.total) + ' en ' + String(b.metodo || '').toLowerCase() + ', con solo ' + seg + (seg === 1 ? ' segundo' : ' segundos') + ' de diferencia.',
        revisar: 'Pregunta si el cliente pagó una sola vez o dos. Si fue una sola, avisa a Protech para anular el cobro repetido antes de cerrar la caja.', fase: 'en vivo' });
    }
    return out;
  }

  const api = { mensaje, consejo, svg, voz, duplicados, mago, navidad };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Robi = api;
})(typeof window !== 'undefined' ? window : globalThis);
