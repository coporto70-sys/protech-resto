import json, sys, threading, http.server, socketserver, functools, datetime
from playwright.sync_api import sync_playwright
import os
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.dirname(HERE)
H=functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Q(H.func):
    def log_message(self,*a): pass
socketserver.TCPServer.allow_reuse_address=True
srv=socketserver.TCPServer(('127.0.0.1',0),functools.partial(Q,directory=ROOT)); PORT=srv.server_address[1]
threading.Thread(target=srv.serve_forever,daemon=True).start()
stub=open(os.path.join(HERE,'stub.js')).read()
now=datetime.datetime.utcnow()
iso=lambda m: (now-datetime.timedelta(minutes=m)).isoformat()+'Z'
today=datetime.date.today().isoformat()
def ver(pg):
    # Conteo ciego: toca "Ya conté: ver cuadre" si el botón está a la vista
    pg.evaluate("(()=>{const b=document.querySelector('[data-act=cvercuadre]'); if(b) b.click();})()"); pg.wait_for_timeout(250)

def base_db(chat=True):
    db={
     'resto_miembros':[{'local_id':'L1'}],
     'resto_locales':[{'id':'L1','nombre':'Super Pastel','mesas':8,'mesas2':6,'admin_pin':''}],
     'resto_menu':[{'id':'m1','local_id':'L1','nombre':'Café','categoria':'Bebidas','precio':2500,'activo':True,'estacion':'cafeteria','stock':3,'stock_min':5,'codigo':'123'},
                   {'id':'m2','local_id':'L1','nombre':'Torta','categoria':'Pasteles','precio':0,'activo':True,'estacion':'cocina','stock':None,'stock_min':0}],
     'resto_comandas':[{'id':'c1','local_id':'L1','mesa':3,'items':[{'n':'Café','q':2}],'nota':'','estado':'pendiente','garzon':'Ana','created_at':iso(300),'cerrada':False}],
     'resto_cuentas':[{'id':'q1','local_id':'L1','mesa':2,'total':12000,'propina':1000,'propina_efec':500,'propina_tarj':500,'metodo':'Efectivo','garzon':'Ana','items':[{'n':'Café','q':2}],'turno_id':None,'cobrado_por':'Ana','created_at':iso(30)}],
     'resto_garzones':[{'id':'g1','local_id':'L1','nombre':'Ana','activo':True,'pin':'','caja':True}],
     'resto_cocineras':[], 'resto_turnos':[], 'resto_pedidos':[], 'resto_reservas':[], 'resto_sesiones':[],
    }
    if chat: db['resto_chat']=[]
    return db
results=[]
def check(name,cond):
    results.append((name,bool(cond))); print(('PASS ' if cond else 'FAIL ')+name)
def run(scen, fn, ls='', vp=None):
    with sync_playwright() as p:
        b=p.chromium.launch(); pg=b.new_page(viewport=vp or {'width':1200,'height':800})
        errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.on('console',lambda m: errs.append(m.text) if m.type=='error' else None)
        pg.add_init_script('window.__SCEN='+json.dumps(scen)+';'+stub+';'+ls)
        pg.route('**/@supabase/supabase-js@2',lambda r:r.fulfill(body='/*stub*/',content_type='application/javascript'))
        pg.route('**/functions/v1/admin-resto',lambda r:r.fulfill(json={'locales':[{'id':'L1','nombre':'Super Pastel','mesas':8,'usuarios':[{'email':'dueno@sp.cl','confirmado':True},{'email':'nuevo@sp.cl','confirmado':False}]},{'id':'L2','nombre':'Café Valeria','mesas':5,'usuarios':[]}]}))
        pg.route('**/functions/v1/resto-robi',lambda r:robi_fn(r,scen))
        pg.route('**/functions/v1/resto-voz',lambda r:voz_fn(r,scen))
        pg.goto('http://127.0.0.1:'+str(PORT)+'/index.html'); pg.wait_for_timeout(800)
        fn(pg); b.close(); return errs
VOZ_REQ=[]
def voz_fn(r,scen):
    # Simula la función resto-voz (Claude): responde lo que el escenario diga para cada frase
    try: body=json.loads(r.request.post_data or '{}')
    except Exception: body={}
    VOZ_REQ.append({'body':body,'rol':r.request.headers.get('x-rol-token','')})
    resp=(scen.get('voz') or {}).get(body.get('texto',''),{'accion':'no_entiendo','aclaracion':'No te entendí.'})
    r.fulfill(json=resp)
ROBI_REQ=[]
def robi_fn(r,scen):
    # Simula la función resto-robi: sin 'robi' en el escenario responde como si no hubiera IA (Robi usa la guía fija)
    try: body=json.loads(r.request.post_data or '{}')
    except Exception: body={}
    ROBI_REQ.append({'body':body,'rol':r.request.headers.get('x-rol-token','')})
    if scen.get('robi')!='sim': return r.fulfill(status=503,json={'error':'sin_clave'})
    q=body.get('messages',[{}])[-1].get('content','')
    r.fulfill(json={'texto':'IA Robi: revisé "'+q[:40]+'". Hay un cobro repetido en el mostrador; dejé la propuesta para autorizar.','acciones':[],'datos':True})

# --- A: cliente
def A(pg):
    check('A: ya no existe el chat de ayuda (botón naranja)', pg.locator('#chat-fab').count()==0 and pg.locator('#chat-root').count()==0)
    check('A: Robi ya no existe en Resto', pg.locator('#robi').count()==0 and pg.locator('.robi-llamar').count()==0)
    pg.click('[data-act="tab"][data-v="cocina"]'); pg.wait_for_timeout(300)
    check('A: sin Robi las pestañas siguen funcionando', pg.locator('#robi').count()==0 and 'cocina' in pg.inner_text('#app').lower())
e=run({'email':'dueno@sp.cl','role':'','db':base_db()},A); print('ERR A',e)

# --- B: soporte
def B(pg):
    check('B: Robi y el botón de ayuda NO aparecen para soporte', pg.locator('#robi').count()==0 and pg.locator('#chat-fab').count()==0)
    check('B: ve 4 pestañas del portal', pg.locator('[data-sp="sub"]').count()==4)
    pg.click('[data-sp="sub"][data-v="revisar"]'); pg.wait_for_timeout(200)
    pg.click('[data-sp="rev"][data-lid="L1"]'); pg.wait_for_timeout(700)
    t=pg.inner_text('#app')
    check('B: resumen muestra ventas de hoy', 'Ventas de hoy' in t and '12.000' in t)
    pg.click('[data-sp="tab"][data-v="diag"]'); pg.wait_for_timeout(200)
    t=pg.inner_text('#app')
    check('B: diagnóstico detecta precio 0', 'precio 0' in t)
    check('B: diagnóstico detecta stock bajo', 'stock bajo' in t.lower())
    check('B: diagnóstico detecta comanda vieja', 'más de 4 horas' in t)
    check('B: diagnóstico detecta invitación pendiente', 'nuevo@sp.cl' in t)
    pg.click('[data-sp="tab"][data-v="ventas"]'); pg.wait_for_timeout(200)
    check('B: ventas por garzón', 'Ana' in pg.inner_text('#app'))
    with pg.expect_download() as dl: pg.click('[data-sp="csv"]')
    check('B: descarga CSV', dl.value.suggested_filename.endswith('.csv'))
    for tab,txt in [('coms','Café'),('carta','Torta'),('equipo','Garzones'),('inv','stock'),('resv','Reservas'),('cajas','Turnos')]:
        pg.click(f'[data-sp="tab"][data-v="{tab}"]'); pg.wait_for_timeout(150)
        check(f'B: pestaña {tab} se muestra', txt.lower() in pg.inner_text('#app').lower())
    pg.evaluate("window.__emitSoporte({local_id:'L1',autor:'cliente',quien:'Ana',texto:'La caja no cierra',humano:true})"); pg.wait_for_timeout(300)
    check('B: aviso de nuevo mensaje (insignia)', '🔴1' in pg.inner_text('#app'))
    pg.click('[data-sp="sub"][data-v="chat"]'); pg.wait_for_timeout(300)
    check('B: bandeja muestra el hilo', 'Super Pastel' in pg.inner_text('#app') and 'nuevo' in pg.inner_text('#app'))
    pg.click('[data-sp="hilo"][data-lid="L1"]'); pg.wait_for_timeout(300)
    check('B: conversación visible', 'La caja no cierra' in pg.inner_text('#sp-msgs'))
    pg.fill('#sp-reply','Hola Ana, dime qué mensaje te sale'); pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
    rows=pg.evaluate('window.__DB.resto_chat')
    check('B: respuesta guardada como soporte', any(r['autor']=='soporte' and 'qué mensaje' in r['texto'] for r in rows))
    check('B: mensajes marcados vistos', all(r.get('visto_soporte') for r in rows if r['autor']=='cliente'))
    check('B: input se vacía tras enviar', pg.input_value('#sp-reply')=='')
db=base_db(); db['resto_miembros']=[]
db['resto_chat']=[]
e=run({'email':'gerencia@protechdigital.cl','role':'protech_admin','db':db},B); print('ERR B',e)

# --- C: sin migración
def C(pg):
    check('C: sin tabla de chat no hay botón de chat ni Robi', pg.locator('#robi').count()==0 and pg.locator('#chat-fab').count()==0)
    check('C: la app sigue funcionando', 'Mesa' in pg.inner_text('#app') or 'Mesas' in pg.inner_text('#app'))
e=run({'email':'dueno@sp.cl','role':'','db':base_db(chat=False),'missing':['resto_chat']},C); print('ERR C',e)
def C2(pg):
    pg.click('[data-sp="sub"][data-v="chat"]'); pg.wait_for_timeout(400)
    check('C2: soporte ve aviso de migración pendiente', 'migración' in pg.inner_text('#app'))
db=base_db(chat=False); db['resto_miembros']=[]
e=run({'email':'g@x.cl','role':'protech_admin','db':db,'missing':['resto_chat']},C2); print('ERR C2',e)

# --- E/F/G/H: caja con billetes y monedas
LS_ANA="localStorage.setItem('pr-rol', JSON.stringify({lid:'L1',rol:'garzon',quien:'Ana',tok:'T',t:Date.now()}));"
def db_roles(caja=True):
    d=base_db(); d['resto_locales'][0]['admin_pin']='x'; d['resto_garzones'][0].update({'pin':'h','caja':caja}); d['resto_comandas']=[]; return d
def nav_caja(pg):
    pg.click('[data-act="tab"][data-v="turno"]'); pg.wait_for_timeout(300)
dialogs=[]
def E(pg):
    pg.on('dialog',lambda d:(dialogs.append(d.message),d.accept()))
    check('E: garzón autorizado ve la pestaña Caja', pg.locator('[data-act="tab"][data-v="turno"]').count()==1)
    nav_caja(pg)
    t=pg.inner_text('#app')
    check('E: formulario de apertura con todos los billetes y monedas', 'Abrir caja' in t and all(x in t for x in ['$20.000','$10.000','$5.000','$2.000','$1.000','Monedas de $500','Monedas de $100','Monedas de $50','Monedas de $10']))
    pg.fill('#dna-20000','40000'); pg.fill('#dna-10000','30000'); pg.fill('#dna-500','2000'); pg.wait_for_timeout(150)
    check('E: total de apertura se calcula en vivo', '$72.000' in pg.inner_text('#dnt-a'))
    check('E: detalle por denominación (cantidad de billetes)', '2' in pg.inner_text('[id="dna-20000-s"]'))
    pg.click('[data-act="tabrir"]'); pg.wait_for_timeout(700)
    tu=pg.evaluate('window.__DB.resto_turnos')
    check('E: turno abierto con monto inicial correcto', len(tu)==1 and tu[0]['monto_inicial']==72000)
    check('E: se guarda el desglose de apertura', tu[0].get('desglose_apertura')=={'20000':2,'10000':3,'500':4})
    check('E: abrió quien corresponde', tu[0]['abierto_por']=='Ana')
    tid=tu[0]['id']
    pg.evaluate("""(tid)=>{const n=new Date().toISOString(); window.__DB.resto_cuentas.push({id:'v1',local_id:'L1',mesa:1,total:10000,propina:0,propina_efec:0,propina_tarj:0,metodo:'Efectivo',garzon:'Ana',items:[],turno_id:tid,cobrado_por:'Ana',created_at:n},{id:'v2',local_id:'L1',mesa:2,total:5000,propina:0,propina_efec:0,propina_tarj:0,metodo:'Tarjeta',garzon:'Ana',items:[],turno_id:tid,cobrado_por:'Ana',created_at:n});}""",tid)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(500)
    t=pg.inner_text('#app')
    check('E: con caja abierta aparece el cierre con conteo', 'Cerrar caja' in t and 'Efectivo contado' in t)
    pg.fill('#dnc-20000','40000'); pg.fill('#dnc-10000','40000'); pg.fill('#dnc-500','2000'); pg.fill('#ctarj','5000'); pg.fill('#ctrans','0'); pg.wait_for_timeout(200)
    c0=pg.inner_text('#cuadre'); a0=pg.inner_text('#app')
    check('E: conteo ciego: antes de "Ya conté" no muestra el esperado', 'Cuadra' not in c0 and 'Ya conté' in c0 and 'Debe haber' not in a0)
    pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(300)
    check('E: conteo ciego: no deja cerrar sin ver el cuadre', pg.evaluate('window.__DB.resto_turnos')[0].get('cerrado_at') is None)
    ver(pg)
    ver(pg); c=pg.inner_text('#cuadre'); print('DBG',repr(c),dialogs,pg.evaluate('JSON.stringify([D.turno,D.cuentas.map(x=>[x.t,x.metodo,x.total])])'))
    check('E: cuadre en vivo: efectivo, tarjetas y transferencias cuadran', c.count('Cuadra')==3)
    ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(800)
    tu=pg.evaluate('window.__DB.resto_turnos')[0]
    check('E: caja cerrada', tu.get('cerrado_at') is not None)
    check('E: efectivo contado y diferencia 0', tu['contado_efectivo']==82000 and tu['diferencia']==0 and tu['esperado_efectivo']==82000)
    dc=tu.get('desglose_cierre') or {}
    check('E: guarda el primer conteo ciego', (dc.get('conteo_ciego') or {}).get('ef')==82000 and dc['conteo_ciego'].get('recontado') is False)
    check('E: desglose de cierre guardado', dc.get('efectivo')=={'20000':2,'10000':4,'500':4} and dc.get('tarjeta')==5000 and dc.get('transferencia')==0)
    check('E: vuelve a mostrar apertura de caja', 'Abrir caja' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':db_roles()},E,LS_ANA); print('ERR E',e)

def F(pg):
    d=[]
    pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    nav_caja(pg); pg.fill('#dna-10000','10000'); pg.click('[data-act="tabrir"]'); pg.wait_for_timeout(600)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    pg.fill('#dnc-10000','20000'); pg.fill('#ctarj','0'); pg.fill('#ctrans','0'); pg.wait_for_timeout(200); ver(pg)
    check('F: el cuadre muestra lo que sobra', 'Sobra $10.000' in pg.inner_text('#cuadre'))
    ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(500)
    check('F: sin observación no deja cerrar si hay diferencia', any('no cuadra' in m for m in d) and pg.evaluate('window.__DB.resto_turnos')[0].get('cerrado_at') is None)
    pg.fill('#dnc-10000','30000'); pg.wait_for_timeout(150)
    pg.fill('#tnota','Sobró por un vuelto mal dado'); ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(700)
    tu=pg.evaluate('window.__DB.resto_turnos')[0]
    check('F: si recuenta después de ver el cuadre queda marcado', (tu.get('desglose_cierre') or {}).get('conteo_ciego',{}).get('recontado') is True and tu['desglose_cierre']['conteo_ciego']['ef']==20000)
    check('F: con observación cierra y registra la diferencia', tu.get('cerrado_at') and tu['diferencia']==20000 and 'vuelto' in tu['nota'])
e=run({'email':'u','role':'','db':db_roles()},F,LS_ANA); print('ERR F',e)

def F2(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    nav_caja(pg); pg.fill('#dna-5000','5000'); pg.click('[data-act="tabrir"]'); pg.wait_for_timeout(600)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    pg.fill('#dnc-5000','5000'); ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(400)
    check('F2: exige total de tarjetas y transferencias', any('tarjetas' in m for m in d) and pg.evaluate('window.__DB.resto_turnos')[0].get('cerrado_at') is None)
e=run({'email':'u','role':'','db':db_roles()},F2,LS_ANA); print('ERR F2',e)

def G(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    nav_caja(pg); pg.fill('#dna-20000','20000'); pg.fill('#dna-1000','2000'); pg.click('[data-act="tabrir"]'); pg.wait_for_timeout(700)
    tu=pg.evaluate('window.__DB.resto_turnos')
    check('G: sin columnas nuevas igual abre la caja', len(tu)==1 and tu[0]['monto_inicial']==22000)
    check('G: el detalle queda en la nota', 'Sencillo inicial' in (tu[0].get('nota') or '') and '1×$20.000' in tu[0]['nota'])
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    pg.fill('#dnc-20000','20000'); pg.fill('#dnc-1000','2000'); pg.fill('#ctarj','0'); pg.fill('#ctrans','0'); ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(700)
    tu=pg.evaluate('window.__DB.resto_turnos')[0]
    check('G: sin columnas nuevas igual cierra, con detalle en la nota', tu.get('cerrado_at') and 'Sencillo inicial' in tu['nota'] and 'Cierre:' in tu['nota'])
e=run({'email':'u','role':'','db':db_roles(),'noDesglose':True},G,LS_ANA); print('ERR G',e)


def J(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    nav_caja(pg); pg.fill('#dna-10000','10000'); pg.click('[data-act="tabrir"]'); pg.wait_for_timeout(600)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('J: la Caja ya no muestra productos ni venta', pg.locator('.pos-it').count()==0 and pg.locator('#scan-mos').count()==0 and pg.locator('#bus-mos').count()==0 and 'Venta mostrador' not in t and pg.locator('[data-act="mostrador"]').count()==0)
    check('J: la Caja muestra el cuadre y el cierre', 'Cobrado por' in t or 'Mis cobros' in t, ) if False else check('J: la Caja muestra el cierre con cuadre', 'Cerrar caja' in t and 'Cuadre con lo vendido' in t and 'Mis cobros de este turno' in t)
    pg.click('[data-act="tab"][data-v="mesas"]'); pg.wait_for_timeout(300)
    check('J: en Mesas sigue la venta mostrador', pg.locator('[data-act="mostrador"]').count()==1)
e=run({'email':'u','role':'','db':db_roles()},J,LS_ANA); print('ERR J',e)


def db_fondo():
    d=db_roles(); d['resto_locales'][0]['fondo_caja']=160000; d['resto_gastos']=[]; return d
def K(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    nav_caja(pg)
    check('K: al abrir se informa el sencillo fijo', '$160.000' in pg.inner_text('#app'))
    pg.fill('#dna-20000','100000'); pg.fill('#dna-10000','60000'); pg.click('[data-act="tabrir"]'); pg.wait_for_timeout(700)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    check('K: caja abierta muestra gastos y sencillo que queda', 'Gastos pagados desde caja' in pg.inner_text('#app') and 'Sencillo que queda en caja' in pg.inner_text('#app'))
    pg.fill('#g-prov','Panadería Lola'); pg.fill('#g-det','Pan para el día'); pg.fill('#g-monto','15000'); pg.click('[data-act="gasto"]'); pg.wait_for_timeout(400)
    check('K: exige número de boleta', any('número de la boleta' in m for m in d) and pg.evaluate('window.__DB.resto_gastos.length')==0)
    pg.fill('#g-num','1234'); pg.click('[data-act="gasto"]'); pg.wait_for_timeout(800)
    g=pg.evaluate('window.__DB.resto_gastos')
    check('K: gasto registrado con documento, número y monto', len(g)==1 and g[0]['tipo']=='Boleta' and g[0]['numero']=='1234' and g[0]['monto']==15000 and g[0]['registrado_por']=='Ana' and g[0]['turno_id'])
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('K: el gasto aparece en la lista del turno', 'Boleta N° 1234' in t and 'Panadería Lola' in t and 'Total gastos del turno' in t)
    tid=pg.evaluate('window.__DB.resto_turnos[0].id')
    pg.evaluate("""(tid)=>{window.__DB.resto_cuentas.push({id:'k1',local_id:'L1',mesa:1,total:30000,propina:0,propina_efec:0,propina_tarj:0,metodo:'Efectivo',garzon:'Ana',items:[],turno_id:tid,cobrado_por:'Ana',created_at:new Date().toISOString()});}""",tid)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(500)
    pg.fill('#dnc-20000','100000'); pg.fill('#dnc-10000','60000'); pg.fill('#dnc-5000','15000'); pg.fill('#ctarj','0'); pg.fill('#ctrans','0')
    pg.fill('#dnd-20000','80000'); pg.fill('#dnd-10000','60000'); pg.wait_for_timeout(300)
    ver(pg); c=pg.inner_text('#cuadre')
    check('K: el efectivo esperado descuenta el gasto y cuadra', 'Sistema $175.000' in c and 'descuenta $15.000' in c)
    check('K: el sencillo que se deja es libre (ya no hay sencillo fijo)', 'Anotado' in c and 'Falta $20.000' not in c and 'Efectivo de ventas a retirar' in c and '$35.000' in c)
    ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(800)
    tu=pg.evaluate('window.__DB.resto_turnos')[0]
    check('K: cierre guarda retiro, sencillo dejado y gastos', tu.get('cerrado_at') and tu['retiro_efectivo']==35000 and tu['desglose_deja']=={'20000':4,'10000':6} and tu['gastos_total']==15000 and tu['diferencia']==0)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(500)
    nav_caja(pg); t=pg.inner_text('#app')
    check('K: el turno siguiente debe recibir lo que dejó el anterior', 'Debes recibir $140.000' in t and 'lo que dejó el turno anterior' in t)
    pg.fill('#dna-20000','100000'); pg.wait_for_timeout(200)
    check('K: avisa si el sencillo recibido no coincide con el que se dejó', 'Faltan $40.000' in pg.inner_text('#aper'))
    pg.fill('#dna-20000','140000'); pg.wait_for_timeout(200)
    check('K: coincide con lo que dejó el turno anterior', 'Coincide con lo que dejó el turno anterior' in pg.inner_text('#aper'))
e=run({'email':'u','role':'','db':db_fondo()},K,LS_ANA); print('ERR K',e)

LS_ADM2="localStorage.setItem('pr-rol', JSON.stringify({lid:'L1',rol:'admin',quien:'Administradora',tok:'T',t:Date.now()}));"
def K2(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    nav_caja(pg)
    pg.fill('#fondo-in','160000'); pg.click('[data-act="setfondo"]'); pg.wait_for_timeout(600)
    check('K2: la administradora define el sencillo fijo', pg.evaluate('window.__DB.resto_locales[0].fondo_caja')==160000)
    check('K2: la administradora ve el historial de gastos', 'Historial de gastos de caja' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':db_roles()},K2,LS_ADM2); print('ERR K2',e)


def db_gasto():
    d=db_roles(); n=(__import__('datetime').datetime.utcnow()-__import__('datetime').timedelta(minutes=5)).isoformat()+'Z'
    d['resto_turnos']=[{'id':'T1','local_id':'L1','abierto_por':'Ana','monto_inicial':100000,'abierto_at':n,'created_at':n}]
    d['resto_gastos']=[{'id':'G1','local_id':'L1','turno_id':'T1','tipo':'Boleta','numero':'555','proveedor':'Ferretería','detalle':'Ampolleta','monto':4000,'registrado_por':'Ana','created_at':n,'anulado':False}]
    return d
def K3(pg):
    pg.on('dialog',lambda x:x.accept('Boleta duplicada') if x.type=='prompt' else x.accept())
    nav_caja(pg)
    check('K3: el cajero ve el botón Pedir anulación y no Anular', pg.locator('[data-act="gpedir"]').count()==1 and pg.locator('[data-act="ganular"]').count()==0)
    pg.click('[data-act="gpedir"]'); pg.wait_for_timeout(700)
    g=pg.evaluate('window.__DB.resto_gastos[0]')
    check('K3: la solicitud queda registrada con quién y por qué', g.get('anul_pedida_por')=='Ana' and g.get('anul_pedida_motivo')=='Boleta duplicada' and not g.get('anulado'))
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    check('K3: el cajero ve que espera a la administradora', 'espera a la administradora' in pg.inner_text('#app') and pg.locator('[data-act="gpedir"]').count()==0)
e=run({'email':'u','role':'','db':db_gasto()},K3,LS_ANA); print('ERR K3',e)

def K4(pg):
    pg.on('dialog',lambda x:x.accept('Se pagó dos veces') if x.type=='prompt' else x.accept())
    nav_caja(pg)
    check('K4: la administradora ve el botón Anular', pg.locator('[data-act="ganular"]').count()==1)
    check('K4: el gasto cuenta en el efectivo esperado', '$4.000' in pg.inner_text('#app'))
    pg.click('[data-act="ganular"]'); pg.wait_for_timeout(700)
    g=pg.evaluate('window.__DB.resto_gastos')
    check('K4: el gasto queda anulado y el registro se conserva', len(g)==1 and g[0]['anulado'] is True and g[0]['anulado_motivo']=='Se pagó dos veces' and g[0]['anulado_por']=='Administradora')
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('K4: se ve tachado con el motivo y ya no suma', 'Anulado por Administradora: Se pagó dos veces' in t and 'Total gastos del turno' not in t.split('Anulado por')[0][-5:] and pg.locator('[data-act="ganular"]').count()==0)
e=run({'email':'u','role':'','db':db_gasto()},K4,LS_ADM2); print('ERR K4',e)

def db_gasto_mal():
    d=db_gasto(); d['resto_gastos'][0]['monto']=1000000; return d
def K5(pg):
    pg.on('dialog',lambda x:x.accept('100.000' if 'Monto correcto' in x.message else 'Error al digitar el monto') if x.type=='prompt' else x.accept())
    nav_caja(pg)
    check('K5: la administradora ve el botón Corregir monto', pg.locator('[data-act="geditar"]').count()==1 and '$1.000.000' in pg.inner_text('#app'))
    pg.click('[data-act="geditar"]'); pg.wait_for_timeout(700)
    g=pg.evaluate('window.__DB.resto_gastos[0]')
    check('K5: el monto queda corregido con quién y por qué', g['monto']==100000 and g.get('editado_motivo')=='Error al digitar el monto' and g.get('editado_por')=='Administradora' and not g.get('anulado'))
    pg.evaluate("window.__DB.resto_gastos[0].monto_original=1000000")  # lo hace el trigger de la base real
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('K5: se ve el monto nuevo y el original', 'Corregido por Administradora: era $1.000.000' in t and '$100.000' in t)
e=run({'email':'u','role':'','db':db_gasto_mal()},K5,LS_ADM2); print('ERR K5',e)

def K6(pg):
    nav_caja(pg)
    check('K6: el cajero no ve Corregir monto', pg.locator('[data-act="geditar"]').count()==0)
e=run({'email':'u','role':'','db':db_gasto_mal()},K6,LS_ANA); print('ERR K6',e)


def db_cobro_mal():
    d=db_gasto(); n=(__import__('datetime').datetime.utcnow()-__import__('datetime').timedelta(minutes=2)).isoformat()+'Z'
    d['resto_gastos']=[]
    d['resto_cuentas']=[{'id':'C1','local_id':'L1','mesa':3,'total':20000,'propina':2000,'propina_efec':0,'propina_tarj':0,'metodo':'Tarjeta','garzon':'Ana','items':[],'turno_id':'T1','cobrado_por':'Ana','created_at':n}]
    return d
def K7(pg):
    pg.on('dialog',lambda x:x.accept('Efectivo' if 'Forma de pago correcta' in x.message else 'Garzona marcó tarjeta y pagaron en efectivo') if x.type=='prompt' else x.accept())
    nav_caja(pg)
    check('K7: la administradora ve el cobro y el botón Corregir forma de pago', pg.locator('[data-act="cmetodo"]').count()==1 and 'Cobros del turno' in pg.inner_text('#app'))
    pg.evaluate("S.cVer=null;render()"); pg.wait_for_timeout(200); _t=pg.inner_text('#app')
    check('CIEGO: con la caja abierta la administradora no ve tarjeta ni efectivo que debe haber', 'Conteo ciego' in _t and 'Efectivo que debe haber en caja' not in _t)
    pg.click('[data-act="cmetodo"]'); pg.wait_for_timeout(700)
    c=pg.evaluate('window.__DB.resto_cuentas[0]')
    check('K7: el cobro pasa a Efectivo con quién y por qué', c['metodo']=='Efectivo' and c.get('metodo_editado_motivo')=='Garzona marcó tarjeta y pagaron en efectivo' and c.get('metodo_editado_por')=='Administradora' and c['total']==20000)
    pg.evaluate("window.__DB.resto_cuentas[0].metodo_original='Tarjeta'")  # lo hace el trigger de la base real
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    pg.evaluate("S.cVer=D.turno&&D.turno.id;render()"); pg.wait_for_timeout(200)  # conteo ciego: ver cifras tras 'Ya conté'
    t=pg.inner_text('#app')
    check('K7: se ve la corrección y el efectivo esperado sube', 'Corregido por Administradora: era Tarjeta' in t and '$120.000' in t)
e=run({'email':'u','role':'','db':db_cobro_mal()},K7,LS_ADM2); print('ERR K7',e)

def K8(pg):
    nav_caja(pg)
    check('K8: el cajero no ve Corregir forma de pago', pg.locator('[data-act="cmetodo"]').count()==0)
e=run({'email':'u','role':'','db':db_cobro_mal()},K8,LS_ANA); print('ERR K8',e)


def K9(pg):
    pg.wait_for_timeout(800)
    t=pg.inner_text('#app')
    check('K9: la administradora ve la opción de activar avisos en el celular', 'Avisos en el celular' in t and pg.locator('[data-act="pushon"]').count()==1)
e=run({'email':'u','role':'','db':db_gasto()},K9,LS_ADM2+"try{Object.defineProperty(Notification,'permission',{get:()=>'default'})}catch(e){}"); print('ERR K9',e)

def K10(pg):
    pg.wait_for_timeout(800)
    t=pg.inner_text('#app')
    check('K10: el garzón ve SUS avisos (pedido listo y sus mesas), no los de la administradora', 'cocina tenga listo tu pedido' in t and 'anular un producto' not in t and pg.locator('[data-act="pushon"]').count()==1)
e=run({'email':'u','role':'','db':db_gasto()},K10,LS_ANA+"try{Object.defineProperty(Notification,'permission',{get:()=>'default'})}catch(e){}"); print('ERR K10',e)


def db_prop():
    d=db_roles(); n=(__import__('datetime').datetime.utcnow()-__import__('datetime').timedelta(minutes=5)).isoformat()+'Z'
    d['resto_turnos']=[{'id':'T1','local_id':'L1','abierto_por':'Ana','monto_inicial':100000,'abierto_at':n,'created_at':n}]
    d['resto_gastos']=[]
    def c(i,mesa,tot,pro,pe,pt,met,g): return {'id':i,'local_id':'L1','mesa':mesa,'total':tot,'propina':pro,'propina_efec':pe,'propina_tarj':pt,'metodo':met,'garzon':g,'items':[],'turno_id':'T1','cobrado_por':'Ana','created_at':n}
    d['resto_cuentas']=[c('p1',1,20000,2000,0,500,'Tarjeta','Ana'),c('p2',2,10000,1000,300,0,'Efectivo','Luis'),c('p3',0,8000,800,0,0,'Tarjeta',None)]
    return d
def L_(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    nav_caja(pg)
    t=pg.inner_text('#app')
    check('L: se muestran las propinas por garzón', 'Propinas de los garzones' in t and 'Ana' in t and 'Luis' in t)
    check('L: Ana acumula propina de cuenta y propina extra de tarjeta', '$2.500' in t)
    check('L: Luis acumula su propina y se avisa la directa', '$1.000' in t and 'ya la recibió' in t and '$300' in t)
    check('L: total a pagar en efectivo desde caja', 'Total a pagar en efectivo desde la caja' in t and '$3.500' in t)
    check('L: las propinas sin garzón no se pagan', '$800' in t and 'No se pagan a ningún garzón' in t)
    pg.fill('#dnc-20000','100000'); pg.fill('#dnc-5000','5000'); pg.fill('#dnc-2000','2000'); pg.fill('#dnc-500','500'); pg.fill('#ctarj','31300'); pg.fill('#ctrans','0')
    pg.fill('#dnd-20000','100000'); pg.wait_for_timeout(300)
    ver(pg); c=pg.inner_text('#cuadre')
    # esperado: 100000 inicial + efectivo 11000 (10000+1000) - propinas pagadas 3500 = 107500; contado 107500
    check('L: el efectivo esperado descuenta las propinas pagadas', 'Sistema $107.500' in c and 'propinas pagadas' in c)
    check('L: el efectivo cuadra', c.count('Cuadra')>=1 and 'Falta' not in c.split('Sencillo que queda')[0])
    ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(900)
    tu=pg.evaluate('window.__DB.resto_turnos')[0]
    check('L: el cierre pide confirmar la entrega de propinas', any('Propinas a pagar en efectivo' in m and 'Ana: $2.500' in m for m in d))
    pp=tu.get('pago_propinas') or []
    check('L: el cierre guarda el detalle de propinas pagadas', tu.get('cerrado_at') and tu.get('propinas_pagadas')==3500 and {(x['n'],x['m']) for x in pp}=={('Ana',2500),('Luis',1000)})
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    pg.fill('#dna-20000','100000'); pg.click('[data-act="tabrir"]'); pg.wait_for_timeout(800)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('L: con el turno nuevo las propinas parten en cero', 'Aún no hay propinas acumuladas en este turno' in t and 'Total a pagar en efectivo' not in t)
e=run({'email':'u','role':'','db':db_prop()},L_,LS_ANA); print('ERR L',e)


def L2_(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept('1500')))
    nav_caja(pg)
    pg.click('[data-act="proppag"][data-n="Ana"]'); pg.wait_for_timeout(700)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    g=pg.evaluate('window.__DB.resto_gastos')
    t=pg.inner_text('#app')
    check('L2: el pago de propina queda registrado con el garzón y el monto', len(g)==1 and g[0]['tipo']=='Propina pagada' and g[0]['proveedor']=='Ana' and g[0]['monto']==1500)
    check('L2: se ve lo ya pagado y lo que falta', 'Ya pagado durante el turno' in t and 'falta $1.000' in t and 'Falta pagar al cerrar' in t)
    check('L2: no cuenta como gasto de caja', 'Aún no hay gastos en este turno' in t)
    pg.fill('#dnc-20000','100000'); pg.fill('#dnc-5000','5000'); pg.fill('#dnc-2000','2000'); pg.fill('#dnc-500','500'); pg.fill('#ctarj','31300'); pg.fill('#ctrans','0')
    pg.fill('#dnd-20000','100000'); pg.wait_for_timeout(300)
    ver(pg); c=pg.inner_text('#cuadre')
    check('L2: el efectivo esperado sigue siendo el mismo (no se descuenta dos veces)', 'Sistema $107.500' in c and c.count('Cuadra')>=1)
    ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(900)
    tu=pg.evaluate('window.__DB.resto_turnos')[0]
    check('L2: al cerrar solo se pide pagar lo que falta', any('Propinas a pagar en efectivo desde la caja: $2.000' in m and 'Ana: $1.000 (ya recibió $1.500 antes)' in m and 'Luis: $1.000' in m for m in d))
    pp={x['n']:x for x in (tu.get('pago_propinas') or [])}
    check('L2: el cierre guarda el total y lo adelantado', tu.get('propinas_pagadas')==3500 and pp['Ana']['m']==2500 and pp['Ana'].get('ad')==1500 and pp['Luis']['m']==1000)
e=run({'email':'u','role':'','db':db_prop()},L2_,LS_ANA); print('ERR L2',e)


def db_ins(turno=False):
    d=db_roles(); d['resto_insumos']=[]; d['resto_insumo_mov']=[]; d['resto_gastos']=[]
    if turno:
        n=(__import__('datetime').datetime.utcnow()-__import__('datetime').timedelta(minutes=5)).isoformat()+'Z'
        d['resto_turnos']=[{'id':'T1','local_id':'L1','abierto_por':'Administradora','monto_inicial':100000,'abierto_at':n,'created_at':n}]
    return d
def M(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept('Se venció')) if x.type=='prompt' else (d.append(x.message),x.accept()))
    tabs=pg.inner_text('header nav')
    check('M: existe la pestaña Inventario de producción', 'Inventario de producción' in tabs)
    pg.click('[data-act="tab"][data-v="carta"]'); pg.wait_for_timeout(300)
    check('M: la carta aclara que solo van productos de venta', 'solo se agregan productos para la venta' in pg.inner_text('#app'))
    pg.click('[data-act="tab"][data-v="prod"]'); pg.wait_for_timeout(300)
    pg.fill('#i-n','Mermelada de frambuesa'); pg.select_option('#i-u','tarro'); pg.fill('#i-s','10'); pg.fill('#i-min','3'); pg.click('[data-act="insadd"]'); pg.wait_for_timeout(700)
    pg.fill('#i-n','Duraznos en tarro'); pg.select_option('#i-u','tarro'); pg.fill('#i-s','2'); pg.click('[data-act="insadd"]'); pg.wait_for_timeout(700)
    ins=pg.evaluate('window.__DB.resto_insumos')
    check('M: se agregan insumos con unidad, cantidad inicial y mínimo', len(ins)==2 and ins[0]['nombre']=='Mermelada de frambuesa' and ins[0]['unidad']=='tarro' and ins[0]['stock']==10 and ins[0]['stock_min']==3)
    mid=ins[0]['id']
    pg.select_option('#c-ins',mid); pg.fill('#c-q','5'); pg.fill('#c-m','12500'); pg.fill('#c-prov','Distribuidora Sur'); pg.click('[data-act="inscompra"]'); pg.wait_for_timeout(400)
    check('M: la compra exige número de boleta', any('número de la boleta' in m for m in d))
    pg.fill('#c-num','777'); pg.click('[data-act="inscompra"]'); pg.wait_for_timeout(800)
    ins=pg.evaluate('window.__DB.resto_insumos'); mv=pg.evaluate('window.__DB.resto_insumo_mov')
    compra=[m for m in mv if m['motivo']=='compra']
    check('M: la compra suma stock y deja el registro con boleta y proveedor', ins[0]['stock']==15 and len(compra)==1 and compra[0]['numero_doc']=='777' and compra[0]['proveedor']=='Distribuidora Sur' and compra[0]['costo_total']==12500 and ins[0]['costo_unit']==2500)
    check('M: una compra con otro medio no crea gasto de caja', pg.evaluate('window.__DB.resto_gastos.length')==0)
    pg.select_option('#c-ins',mid); pg.fill('#c-q','1'); pg.fill('#c-m','2500'); pg.fill('#c-num','778'); pg.fill('#c-prov','Distribuidora Sur'); pg.select_option('#c-pago','caja'); pg.wait_for_timeout(200)
    pg.fill('#c-q','1'); pg.fill('#c-m','2500'); pg.fill('#c-num','778'); pg.fill('#c-prov','Distribuidora Sur'); pg.select_option('#c-ins',mid); pg.click('[data-act="inscompra"]'); pg.wait_for_timeout(500)
    check('M: no se puede pagar con la caja si está cerrada', any('caja está cerrada' in m for m in d) and len(pg.evaluate('window.__DB.resto_insumo_mov.filter(m=>m.motivo==="compra")'))==1)
    pg.fill(f'#iq-{mid}','4'); pg.click(f'[data-act="insuso"][data-id="{mid}"]'); pg.wait_for_timeout(700)
    check('M: Usó descuenta el stock', pg.evaluate('window.__DB.resto_insumos[0].stock')==11)
    pg.fill(f'#iq-{mid}','50'); pg.click(f'[data-act="insuso"][data-id="{mid}"]'); pg.wait_for_timeout(400)
    check('M: no deja usar más de lo que hay', any('No alcanza' in m for m in d) and pg.evaluate('window.__DB.resto_insumos[0].stock')==11)
    pg.fill(f'#iq-{mid}','1'); pg.click(f'[data-act="insmerma"][data-id="{mid}"]'); pg.wait_for_timeout(700)
    mm=pg.evaluate('window.__DB.resto_insumo_mov.filter(m=>m.motivo==="merma")')
    check('M: la merma descuenta y guarda el motivo', pg.evaluate('window.__DB.resto_insumos[0].stock')==10 and len(mm)==1 and mm[0]['nota']=='Se venció')
    pg.fill(f'#iq-{mid}','2'); pg.click(f'[data-act="inscont"][data-id="{mid}"]'); pg.wait_for_timeout(700)
    check('M: Contar fija lo que realmente hay y avisa que hay que comprar', pg.evaluate('window.__DB.resto_insumos[0].stock')==2 and 'Hay que comprar' in pg.inner_text('#app'))
    check('M: el historial muestra los movimientos', 'Compra' in pg.inner_text('#app') and 'Merma' in pg.inner_text('#app') and 'Boleta N° 777' in pg.inner_text('#app'))
    pg.click(f'[data-act="insoff"][data-id="{mid}"]'); pg.wait_for_timeout(700)
    check('M: Quitar saca el insumo de la lista y conserva los movimientos', 'Mermelada de frambuesa (' not in pg.inner_text('#app').split('Movimientos')[0] and len(pg.evaluate('window.__DB.resto_insumo_mov'))>=4)
e=run({'email':'u','role':'','db':db_ins()},M,LS_ADM2); print('ERR M',e)

def M2(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    pg.click('[data-act="tab"][data-v="prod"]'); pg.wait_for_timeout(300)
    pg.fill('#i-n','Crema pastelera'); pg.select_option('#i-u','kg'); pg.click('[data-act="insadd"]'); pg.wait_for_timeout(700)
    iid=pg.evaluate('window.__DB.resto_insumos[0].id')
    pg.select_option('#c-ins',iid); pg.fill('#c-q','2,5'); pg.fill('#c-m','9000'); pg.select_option('#c-tipo','Factura'); pg.fill('#c-num','9001'); pg.fill('#c-prov','Lácteos del Valle'); pg.select_option('#c-pago','caja'); pg.wait_for_timeout(200)
    pg.fill('#c-q','2,5'); pg.fill('#c-m','9000'); pg.fill('#c-num','9001'); pg.fill('#c-prov','Lácteos del Valle'); pg.select_option('#c-ins',iid)
    pg.click('[data-act="inscompra"]'); pg.wait_for_timeout(900)
    g=pg.evaluate('window.__DB.resto_gastos'); i=pg.evaluate('window.__DB.resto_insumos[0]')
    check('M2: la compra pagada desde caja suma stock con decimales', i['stock']==2.5)
    check('M2: queda como gasto de la caja con factura y detalle', len(g)==1 and g[0]['tipo']=='Factura' and g[0]['numero']=='9001' and g[0]['monto']==9000 and 'Compra de insumo: Crema pastelera' in g[0]['detalle'] and g[0]['turno_id']=='T1')
e=run({'email':'u','role':'','db':db_ins(True)},M2,LS_ADM2); print('ERR M2',e)

def H(pg):
    check('H: garzón sin autorización NO ve Caja', pg.locator('[data-act="tab"][data-v="turno"]').count()==0)
e=run({'email':'u','role':'','db':db_roles(caja=False)},H,LS_ANA); print('ERR H',e)

LS_ADM="localStorage.setItem('pr-rol', JSON.stringify({lid:'L1',rol:'admin',quien:'Administradora',tok:'T',t:Date.now()}));"
def I(pg):
    pg.on('dialog',lambda x:x.accept())
    nav_caja(pg); pg.fill('#dna-20000','20000'); pg.click('[data-act="tabrir"]'); pg.wait_for_timeout(600)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('I: administradora ve el detalle de apertura y el cierre con conteo', '1×$20.000' in t and 'Cerrar caja' in t and 'Efectivo contado' in t)
    pg.fill('#dnc-20000','20000'); pg.fill('#ctarj','0'); pg.fill('#ctrans','0'); ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(700)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(600)
    check('I: historial muestra sencillo inicial y efectivo contado', 'Sencillo inicial: 1×$20.000' in pg.inner_text('#app') and 'Efectivo contado: 1×$20.000' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':db_roles()},I,LS_ADM); print('ERR I',e)



def N(pg):
    pg.on('dialog',lambda x:x.accept())
    pg.click('[data-act="mesa"][data-n="4"]'); pg.wait_for_timeout(300)
    pg.select_option('#garz','Ana'); pg.wait_for_timeout(200)
    pg.evaluate('window.__OFFLINE=true')
    pg.click('[data-act="inc"][data-id="m1"]'); pg.click('[data-act="inc"][data-id="m1"]'); pg.click('[data-act="enviar"]'); pg.wait_for_timeout(600)
    check('N: sin conexión el pedido se guarda y aparece en pantalla', pg.evaluate('OUT.length')==1 and pg.evaluate('D.comandas.some(c=>c.mesa===4)') and pg.evaluate('window.__DB.resto_comandas.filter(c=>c.mesa===4).length')==0)
    check('N: aviso de sin conexión visible', 'Sin conexión' in pg.inner_text('#offbar'))
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(300)
    check('N: una recarga fallida no hace desaparecer el pedido guardado', pg.evaluate('D.comandas.some(c=>c.mesa===4)'))
    pg.click('[data-act="cerrar"]'); pg.wait_for_timeout(200); pg.click('[data-act="pagar"]'); pg.wait_for_timeout(600)
    check('N: sin conexión el cobro de la mesa también se guarda', pg.evaluate('OUT.length')==2 and pg.evaluate('D.comandas.some(c=>c.mesa===4)')==False)
    pg.evaluate('window.__OFFLINE=false'); pg.evaluate('outVaciar()'); pg.wait_for_timeout(1200)
    db=pg.evaluate('window.__DB')
    com=[c for c in db['resto_comandas'] if c['mesa']==4]; cue=[c for c in db['resto_cuentas'] if c['mesa']==4]
    check('N: al volver internet el pedido llega una sola vez y queda cerrado', len(com)==1 and com[0].get('cerrada')==True and pg.evaluate('OUT.length')==0)
    check('N: al volver internet el cobro llega una sola vez', len(cue)==1 and cue[0]['total']==5000)
    check('N: el stock se descontó una sola vez', len([r for r in pg.evaluate('window.__RPC||[]') if r[0]=='resto_stock_mover'])==1)
    pg.evaluate('outVaciar()'); pg.wait_for_timeout(300)
    check('N: reintentar no duplica', len([c for c in pg.evaluate('window.__DB.resto_cuentas') if c['mesa']==4])==1)
def db_n():
    d=db_ins(True); d['resto_locales'][0]['admin_pin']=''; d['resto_garzones'][0]['pin']=''; return d
e=run({'email':'u','role':'','db':db_n()},N); print('ERR N',e)



import hashlib
def O1(pg):
    check('O: sin sesión pide quién eres', '¿Quién eres?' in pg.inner_text('#app'))
    pg.click('[data-act="qsel"][data-k="admin"]'); pg.wait_for_timeout(200)
    pg.fill('#qpin','0000'); pg.click('[data-act="qok"]'); pg.wait_for_timeout(500)
    check('O: PIN incorrecto se rechaza', 'PIN incorrecto' in pg.inner_text('#app') and pg.evaluate('RTOK')=='')
    pg.fill('#qpin','1234'); pg.click('[data-act="qok"]'); pg.wait_for_timeout(600)
    check('O: PIN correcto entra y guarda el pase del servidor', pg.evaluate('RTOK')=='TOKadmin' and pg.evaluate('S.rol')=='admin' and 'TOKadmin' in pg.evaluate("localStorage.getItem('pr-rol')"))
e=run({'email':'u','role':'','db':db_roles()},O1); print('ERR O1',e)
def O2(pg):
    pg.click('[data-act="qsel"][data-k="admin"]'); pg.wait_for_timeout(200)
    pg.fill('#qpin','1234'); pg.click('[data-act="qok"]'); pg.wait_for_timeout(500)
    check('O2: tras varios intentos el servidor bloquea y la app lo explica', 'Demasiados intentos' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':db_roles(),'bloq':True},O2); print('ERR O2',e)
def O3(pg):
    pg.click('[data-act="qsel"][data-k="admin"]'); pg.wait_for_timeout(200)
    pg.fill('#qpin','1234'); pg.click('[data-act="qok"]'); pg.wait_for_timeout(600)
    check('O3: si la base aún no tiene los pases, entra con la verificación antigua', pg.evaluate('S.rol')=='admin' and pg.evaluate('SIN_PASES')==True)
d3=db_roles(); d3['resto_locales'][0]['admin_pin']=hashlib.sha256(b'L1:admin:1234').hexdigest()
e=run({'email':'u','role':'','db':d3,'noPases':True},O3); print('ERR O3',e)
def O4(pg):
    check('O4: pase vencido en el servidor: vuelve a pedir quién eres', '¿Quién eres?' in pg.inner_text('#app') and pg.evaluate('RTOK')=='')
e=run({'email':'u','role':'','db':db_roles(),'sesionVencida':True},O4,LS_ADM); print('ERR O4',e)
def O5(pg):
    check('O5: sesión guardada sin pase se descarta y pide PIN', '¿Quién eres?' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':db_roles()},O5,"localStorage.setItem('pr-rol', JSON.stringify({lid:'L1',rol:'admin',quien:'Administradora',t:Date.now()}));"); print('ERR O5',e)
def O6(pg):
    pg.click('[data-act="qsel"][data-k="g:Ana"]'); pg.wait_for_timeout(500)
    check('O6: garzón sin PIN entra y recibe pase del servidor', pg.evaluate('S.rol')=='garzon' and pg.evaluate('RTOK')=='TOKgarzon')
d6=db_roles(); d6['resto_garzones'][0]['pin']=''
e=run({'email':'u','role':'','db':d6,'sinPinOk':True},O6); print('ERR O6',e)



def P(pg):
    pg.click('[data-act="tab"][data-v="bit"]'); pg.wait_for_timeout(500)
    t=pg.inner_text('#app')
    check('P: pestaña Registro de cambios muestra quién, qué y cuándo', 'Registro de cambios' in t and 'Administradora' in t and 'precio: $2.500 → $3.000' in t and 'Torta' in t)
    pg.select_option('#bit-t','resto_turnos'); pg.wait_for_timeout(200)
    check('P: se puede filtrar por tipo', 'Torta' not in pg.inner_text('#app'))
def db_p():
    d=db_ins(); d['resto_locales'][0]['admin_pin']=''; d['resto_garzones'][0]['pin']=''
    d['resto_bitacora']=[{'id':1,'local_id':'L1','at':'2026-10-17T03:00:00Z','quien':'Administradora','rol':'admin','tabla':'resto_menu','accion':'UPDATE','fila':'Torta','detalle':{'precio':{'antes':2500,'despues':3000}}}]
    return d
e=run({'email':'u','role':'','db':db_p()},P); print('ERR P',e)



def db_q(roles):
    d=db_ins(True)
    if not roles: d['resto_locales'][0]['admin_pin']=''; d['resto_garzones'][0]['pin']=''
    d['resto_comandas']=[{'id':'cq','local_id':'L1','mesa':5,'items':[{'n':'Café','q':2,'p':2500,'e':'cafeteria'}],'nota':'','estado':'entregado','garzon':'Ana','created_at':iso(10),'cerrada':False}]
    d['resto_cuentas']=[]
    return d
def Q1(pg):
    pg.on('dialog',lambda x:x.accept())
    pg.click('[data-act="mesa"][data-n="5"]'); pg.wait_for_timeout(300)
    pg.click('[data-act="cerrar"]'); pg.wait_for_timeout(300)
    check('Q1: el cobro ofrece descuento y propina del local', 'Aplicar descuento' in pg.inner_text('#app') and 'Propina sugerida 10%' in pg.inner_text('#app'))
    pg.click('[data-act="descabrir"]'); pg.wait_for_timeout(200)
    pg.fill('#d-val','10'); pg.click('[data-act="autok"]'); pg.wait_for_timeout(300)
    t=pg.inner_text('#app')
    check('Q1: la administradora aplica 10% sin PIN y el total baja', 'Descuento 10%' in t and '$4.950' in pg.inner_text('#totpagar'))
    pg.click('[data-act="pagar"]'); pg.wait_for_timeout(700)
    c=pg.evaluate('window.__DB.resto_cuentas')
    check('Q1: la cuenta guarda descuento, motivo y quién autorizó', len(c)==1 and c[0]['total']==4500 and c[0]['propina']==450 and c[0]['descuento']==500 and c[0]['desc_motivo']=='Cortesía de la casa' and c[0]['desc_aut']=='Administradora')
e=run({'email':'u','role':'','db':db_q(False)},Q1); print('ERR Q1',e)
def Q2(pg):
    pg.on('dialog',lambda x:x.accept())
    pg.click('[data-act="mesa"][data-n="5"]'); pg.wait_for_timeout(300)
    pg.click('[data-act="cerrar"]'); pg.wait_for_timeout(300)
    pg.evaluate("document.querySelector('[data-act=propina]').click()"); pg.wait_for_timeout(300)
    check('Q2: el garzón quita la propina sin pedir autorización', 'necesita autorización' not in pg.inner_text('#app') and pg.evaluate('S.propina')==False and '$5.000' in pg.inner_text('#totpagar'))
    pg.click('[data-act="pagar"]'); pg.wait_for_timeout(700)
    c=pg.evaluate('window.__DB.resto_cuentas'); lg=[r for r in pg.evaluate('window.__RPC') if r[0]=='resto_login' and r[1].get('p_temp')]
    check('Q2: se cobra sin propina sin pase de administradora', len(c)==1 and c[0]['propina']==0 and c[0]['total']==5000 and len(lg)==0)
e=run({'email':'u','role':'','db':db_q(True)},Q2,LS_ANA); print('ERR Q2',e)

def R1(pg):
    pg.on('dialog',lambda x:x.accept())
    pg.click('[data-act="mesa"][data-n="5"]'); pg.wait_for_timeout(300)
    check('R1: la mesa ofrece mover/unir y dividir en partes iguales', 'Mover o unir' in pg.inner_text('#app') and 'por persona' in pg.inner_text('#app'))
    pg.select_option('#mv-mesa','2'); pg.click('[data-act="mover"]'); pg.wait_for_timeout(700)
    c=pg.evaluate('window.__DB.resto_comandas')
    check('R1: los pedidos pasan a la mesa de destino', len(c)==1 and c[0]['mesa']==2 and pg.evaluate('S.mesa')==2)
    pg.fill('#nota','x'); 
def R2(pg):
    pg.click('[data-act="mesa"][data-n="3"]'); pg.wait_for_timeout(300)
    pg.evaluate("S.cart={}; var m=L().menu[0]; S.cart[m.id]=1; render()"); pg.wait_for_timeout(300)
    check('R2: las opciones rápidas del producto aparecen como botones', pg.locator('[data-act="opc"]').count()>=2)
    pg.click('[data-act="opc"]'); pg.wait_for_timeout(200)
    check('R2: tocar una opción la agrega a la nota de cocina', pg.evaluate('S.note').strip()!='')
def db_r():
    d=db_q(False)
    d['resto_menu'][0]['opciones']='sin cebolla, bien cocido'
    return d
e=run({'email':'u','role':'','db':db_q(False)},R1); print('ERR R1',e)
e=run({'email':'u','role':'','db':db_r()},R2); print('ERR R2',e)

def db_s():
    d=db_q(False)
    d['resto_insumos']=[{'id':'I1','local_id':'L1','nombre':'Harina','unidad':'kg','stock':2,'stock_min':5,'costo_unit':None,'activo':True,'vence':None,'created_at':iso(10)}]
    d['resto_insumo_mov']=[]; d['resto_recetas']=[]; d['resto_proveedores']=[]; d['resto_ordenes_compra']=[]
    return d
def S1(pg):
    pg.on('dialog',lambda x:x.accept())
    pg.evaluate("S.view='abast'; render()"); pg.wait_for_timeout(300)
    check('S1: existe la pestaña Compras y recetas con conteo guiado', 'Compras y recetas' in pg.inner_text('#app') and 'Conteo físico guiado' in pg.inner_text('#app'))
    pg.fill('#pv-n','Molino Sur'); pg.fill('#pv-t','56911112222'); pg.click('[data-act="pvadd"]'); pg.wait_for_timeout(600)
    check('S1: se agrega un proveedor', len(pg.evaluate('window.__DB.resto_proveedores'))==1)
    pg.select_option('#oc-pv','Molino Sur'); pg.click('[data-act="ocnueva"]'); pg.wait_for_timeout(600)
    o=pg.evaluate('window.__DB.resto_ordenes_compra')
    check('S1: la orden de compra incluye el insumo bajo el mínimo', len(o)==1 and o[0]['items'][0]['n']=='Harina' and 'wa.me/56911112222' in pg.inner_html('#app'))
    pg.select_option('#r-m',index=1); pg.select_option('#r-i','I1'); pg.fill('#r-q','0.2'); pg.click('[data-act="recadd"]'); pg.wait_for_timeout(600)
    check('S1: se guarda la receta', len(pg.evaluate('window.__DB.resto_recetas'))==1)
    pg.fill('#cg-I1','7'); pg.click('[data-act="cgapl"]'); pg.wait_for_timeout(700)
    ins=pg.evaluate('window.__DB.resto_insumos')[0]
    check('S1: el conteo ajusta el stock a lo contado', ins['stock']==7 and len(pg.evaluate('window.__DB.resto_insumo_mov'))==1)
e=run({'email':'u','role':'','db':db_s()},S1); print('ERR S1',e)

def T1(pg):
    pg.on('dialog',lambda x:x.accept())
    pg.click('header nav >> text=Resumen'); pg.wait_for_timeout(900)
    t=pg.inner_text('#app')
    check('T1: el resumen muestra ventas, comparación y botones de exportar', 'Resumen del dueño' in t and 'Ventas' in t and 'Descargar Excel' in t and 'Imprimir' in t and 'WhatsApp' in t)
    pg.click('[data-act="rsp"][data-p="7"]'); pg.wait_for_timeout(900)
    check('T1: se puede cambiar de período', 'Últimos 7 días' in pg.inner_text('#app'))
    with pg.expect_download() as dl: pg.click('[data-act="rsxls"]')
    check('T1: descarga el Excel (CSV) de ventas', dl.value.suggested_filename.endswith('.csv'))
    with pg.expect_download() as dl2: pg.click('[data-act="respaldo"]')
    check('T1: descarga el respaldo sin PIN', dl2.value.suggested_filename.startswith('respaldo_') and 'admin_pin' not in open(dl2.value.path()).read())
e=run({'email':'u','role':'','db':db_s()},T1); print('ERR T1',e)

def db_prop2():
    d=db_prop()
    n=d['resto_cuentas'][0]['created_at']
    def c(i,mesa,tot,pro,pe,pt,met,g,pq): return {'id':i,'local_id':'L1','mesa':mesa,'total':tot,'propina':pro,'propina_efec':pe,'propina_tarj':pt,'propina_efec_caja':pq,'metodo':met,'garzon':g,'items':[],'turno_id':'T1','cobrado_por':'Ana','created_at':n}
    d['resto_cuentas']=[c('p1',1,20000,2000,0,500,'Tarjeta','Ana',False),c('p2',2,10000,1000,300,0,'Efectivo','Luis',True),c('p3',3,5000,0,200,0,'Efectivo','Luis',False)]
    return d
def M_(pg):
    pg.click('[data-act="tab"][data-v="garz"]'); pg.wait_for_timeout(800)
    t=pg.inner_text('#app')
    check('M: Garzones separa tarjeta, efectivo en caja y directo en mano', 'Propinas por garzón' in t and '💳' in t and '💵' in t and '🤝' in t)
    check('M: Ana recibe $2.500 por tarjeta', 'Tarjeta o transferencia $2.500' in t)
    check('M: Luis tiene $1.300 en caja y $200 directo', 'Efectivo en caja $1.300' in t and 'Directo en mano $200' in t)
    check('M: total a pagar desde la caja = $3.800', 'Total a pagar desde la caja' in t and '$3.800' in t)
    check('M: total propinas $4.000', 'Total propinas' in t and '$4.000' in t)
e=run({'email':'u','role':'','db':db_prop2()},M_,LS_ADM2); print('ERR M',e)

def db_prop0(con_retiro=False):
    d=db_prop(); d['resto_cuentas']=[]; n=d['resto_turnos'][0]['created_at']
    if con_retiro: d['resto_gastos']=[{'id':'r1','local_id':'L1','turno_id':'T1','tipo':'Retiro','numero':None,'proveedor':'Retiro de efectivo','detalle':'Depósito al banco','monto':30000,'registrado_por':'Administradora','created_at':n}]
    return d

def R1(pg):
    d=[]; pg.on('dialog',lambda x:(d.append(x.message),x.accept()))
    nav_caja(pg)
    t=pg.inner_text('#app')
    check('R1: la administradora ve el formulario de retiros', 'Retiros de efectivo de la caja' in t and pg.locator('#r-monto').count()==1)
    pg.click('[data-act="retiro"]'); pg.wait_for_timeout(300)
    check('R1: pide monto antes de registrar el retiro', any('monto' in m for m in d) and not pg.evaluate('window.__DB.resto_gastos'))
    pg.fill('#r-monto','30000'); pg.fill('#r-mot','Depósito al banco'); pg.click('[data-act="retiro"]'); pg.wait_for_timeout(700)
    g=pg.evaluate('window.__DB.resto_gastos')
    check('R1: el retiro queda registrado como movimiento de caja', len(g)==1 and g[0]['tipo']=='Retiro' and g[0]['monto']==30000 and g[0]['detalle']=='Depósito al banco')
    pg.evaluate("S.cVer=D.turno&&D.turno.id;render()"); pg.wait_for_timeout(200)  # conteo ciego: ver cifras tras 'Ya conté'
    t=pg.inner_text('#app')
    check('R1: se muestra el total retirado', 'Total retirado en el turno' in t and '$30.000' in t)
    check('R1: el efectivo esperado descuenta el retiro', 'Retiros de la administradora' in t and 'Sistema $70.000' not in t and '$70.000' in t)
    check('R1: el retiro no aparece como gasto con boleta', 'Total gastos del turno' not in t)
    pg.fill('#dnc-20000','60000'); pg.fill('#dnc-10000','10000'); pg.wait_for_timeout(300)
    pg.evaluate("S.cVer=D.turno.id; dnActualiza()"); pg.wait_for_timeout(200); c=pg.inner_text('#cuadre')
    check('R1: el cuadre avisa que la caja cuadra', '¡La caja cuadra!' in c and 'de retiros' in c)
    pg.fill('#dnc-10000','20000'); pg.wait_for_timeout(300)
    check('R1: el cuadre avisa si hay diferencias', 'tiene diferencias' in pg.inner_text('#cuadre'))
e=run({'email':'u','role':'','db':db_prop0()},R1,LS_ADM2); print('ERR R1',e)

def R2(pg):
    nav_caja(pg)
    t=pg.inner_text('#app')
    check('R2: el cajero ve los retiros pero no puede registrarlos', 'Retiros de efectivo de la caja' in t and 'Depósito' in t and pg.locator('#r-monto').count()==0)
e=run({'email':'u','role':'','db':db_prop0(True)},R2,LS_ANA); print('ERR R2',e)

def A1(pg):
    pg.evaluate("1"); nav_caja(pg)
    pg.fill('#dna-20000','100000'); pg.wait_for_timeout(300)
    t=pg.inner_text('#aper')
    check('A1: la apertura muestra con cuánto se abre', 'Abres con $100.000' in t)
e=run({'email':'u','role':'','db':dict(db_roles(),**{})},A1,LS_ANA); print('ERR A1',e)


# --- CORTE: cerrar solo hasta el final de ayer cuando el turno quedó abierto y hoy ya hay ventas
def corte_db():
    d=db_roles(); mid=datetime.datetime.now().replace(hour=0,minute=0,second=0,microsecond=0).astimezone(datetime.timezone.utc).replace(tzinfo=None)
    f=lambda dt:dt.isoformat()+'Z'
    ayer=lambda h:f(mid-datetime.timedelta(hours=h)); hoy=lambda m:f(mid+datetime.timedelta(minutes=m))
    d['resto_turnos']=[{'id':'T1','local_id':'L1','abierto_por':'Administradora','abierto_at':ayer(20),'monto_inicial':100000,'cerrado_at':None}]
    mk=lambda i,tot,met,ts,**k:dict({'id':i,'local_id':'L1','mesa':2,'total':tot,'propina':0,'propina_efec':0,'propina_tarj':0,'metodo':met,'garzon':'Ana','items':[],'turno_id':'T1','cobrado_por':'Ana','created_at':ts},**k)
    d['resto_cuentas']=[mk('a1',10000,'Efectivo',ayer(5)),mk('a2',20000,'Tarjeta',ayer(3)),mk('h1',7000,'Efectivo',hoy(1)),mk('h2',9000,'Tarjeta',hoy(2))]
    d['resto_gastos']=[{'id':'g1','local_id':'L1','turno_id':'T1','tipo':'Factura','numero':'1','proveedor':'Mayorista','detalle':'Avena','monto':2000,'registrado_por':'Ana','created_at':ayer(4)},
                       {'id':'g2','local_id':'L1','turno_id':'T1','tipo':'Retiro','numero':None,'proveedor':'Retiro de efectivo','detalle':'depósito','monto':50000,'registrado_por':'Administradora','created_at':hoy(1)}]
    d['resto_sesiones']=[{'id':'s1','local_id':'L1','turno_id':'T1','usuario':'Ana','rol':'garzon','entrada':ayer(19),'salida':None}]
    return d
def CORTE(pg):
    pg.on('dialog',lambda x:x.accept()); nav_caja(pg)
    t=pg.inner_text('#app')
    check('CORTE: sin corte el turno incluye ayer y hoy (4 cuentas)', 'Cuentas\n4' in t.replace(' ','') or '4' in pg.inner_text('.stats'))
    check('CORTE: la administradora ve el selector de corte', pg.locator('#c-corte').count()==1)
    opts=pg.eval_on_selector_all('#c-corte option','o=>o.map(x=>x.value)')
    check('CORTE: ofrece cerrar hasta el día de ayer', len(opts)==2 and opts[0]=='' and opts[1]!='')
    pg.select_option('#c-corte',opts[1]); pg.wait_for_timeout(300)
    pg.evaluate("S.cVer=D.turno&&D.turno.id;render()"); pg.wait_for_timeout(200)  # conteo ciego: ver cifras tras 'Ya conté'
    t=pg.inner_text('#app'); st=pg.inner_text('.stats')
    check('CORTE: con corte solo cuenta lo de ayer (2 cuentas, $30.000)', '2' in st and '$30.000' in st and '$7.000' not in t)
    check('CORTE: efectivo esperado hasta el corte = 100.000 + 10.000 - 2.000', 'Debe haber $108.000' in t or '$108.000' in t)
    check('CORTE: el retiro de hoy no aparece en el cierre de ayer', 'Retiro de efectivo' not in pg.inner_text('#app').split('Retiros de efectivo de la caja')[1].split('Propinas de los garzones')[0] or '$50.000' not in pg.inner_text('#app').split('Retiros de efectivo de la caja')[1].split('Propinas de los garzones')[0])
    pg.fill('#dnc-20000','100000'); pg.fill('#dnc-5000','5000'); pg.fill('#dnc-2000','2000'); pg.fill('#dnc-1000','1000'); pg.fill('#ctarj','20000'); pg.fill('#ctrans','0')
    pg.fill('#dnd-20000','100000'); ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(900)
    T=pg.evaluate('window.__DB.resto_turnos'); old=[x for x in T if x['id']=='T1'][0]; new=[x for x in T if x['id']!='T1']
    check('CORTE: el turno viejo queda cerrado en el corte', old['cerrado_at'] is not None and old['ventas_total']==30000 and old['cuentas']==2 and old['esperado_efectivo']==108000)
    check('CORTE: se abre un turno nuevo con el sencillo que quedó', len(new)==1 and new[0]['cerrado_at'] is None and new[0]['monto_inicial']==100000 and new[0]['abierto_at']==old['cerrado_at'])
    cu={c['id']:c['turno_id'] for c in pg.evaluate('window.__DB.resto_cuentas')}; ga={g['id']:g['turno_id'] for g in pg.evaluate('window.__DB.resto_gastos')}
    check('CORTE: lo de ayer queda en el turno cerrado y lo de hoy pasa al nuevo', cu['a1']=='T1' and cu['a2']=='T1' and cu['h1']==new[0]['id'] and cu['h2']==new[0]['id'] and ga['g1']=='T1' and ga['g2']==new[0]['id'])
    check('CORTE: no se pierde ningún cobro ni gasto', len(cu)==4 and len(ga)==2)
    pg.evaluate("(async()=>{await cargar();render();})()"); pg.wait_for_timeout(500)
    t=pg.inner_text('#app'); st=pg.inner_text('.stats')
    check('CORTE: el turno nuevo muestra solo lo de hoy ($16.000, 2 cuentas)', '$16.000' in st and 'turno de la' in t.lower())
e=run({'email':'u','role':'','db':corte_db()},CORTE,LS_ADM); print('ERR CORTE',e)
def CORTE2(pg):
    pg.on('dialog',lambda x:x.accept()); nav_caja(pg)
    opts=pg.eval_on_selector_all('#c-corte option','o=>o.map(x=>x.value)'); pg.select_option('#c-corte',opts[1]); pg.wait_for_timeout(200)
    pg.fill('#dnc-20000','100000'); pg.fill('#dnd-20000','100000'); pg.fill('#ctarj','20000'); pg.fill('#ctrans','0'); pg.fill('#tnota','prueba'); ver(pg); pg.click('[data-act="tcerrar"]'); pg.wait_for_timeout(700)
    T=pg.evaluate('window.__DB.resto_turnos')
    check('CORTE2: sin la migración 025 no se cierra nada y avisa', len(T)==1 and T[0]['cerrado_at'] is None)
e=run({'email':'u','role':'','db':corte_db(),'sinCorte':True},CORTE2,LS_ADM); print('ERR CORTE2',e)

# --- TRAMOS: Resto se activa por etapas (1 salir a vender · 2 cuadrar el día · 3 control del local · 4 producción y costos)
def tramo_db(n):
    d=db_roles()
    if n is not None: d['resto_locales'][0]['tramo']=n
    return d
tabsx=lambda pg: pg.eval_on_selector_all('nav button[data-act="tab"]','b=>b.map(x=>x.innerText.trim())')
hay=lambda t,n: any(x==n or x.startswith(n+' ⚠') for x in t)  # el nombre puede llevar una insignia ⚠
def TR1(pg):
    t=tabsx(pg)
    check('TRAMOS: en el tramo 2 la administradora ve Caja sin candado', 'Caja' in t and '🔒 Caja' not in t)
    check('TRAMOS: Inventario queda abierto en el tramo 2 y Reservas con candado (tramo 3)', hay(t,'Inventario') and not hay(t,'🔒 Inventario') and hay(t,'🔒 Reservas'))
    check('TRAMOS: Inventario de producción y Compras con candado (tramo 4)', hay(t,'🔒 Inventario de producción') and hay(t,'🔒 Compras y recetas'))
    pg.click('[data-act="tab"][data-v="prod"]'); pg.wait_for_timeout(300)
    x=pg.inner_text('#app')
    check('TRAMOS: la pestaña bloqueada explica el tramo y no muestra el contenido', 'se activa en el tramo 4' in x and 'Pedir a Protech' in x and 'Agregar insumo' not in x)
    check('TRAMOS: el aviso muestra los 4 tramos con su estado', x.count('Tramo ')>=4 and '✅' in x and '🔒' in x)
    pg.click('[data-act="tab"][data-v="resv"]'); pg.wait_for_timeout(300)
    check('TRAMOS: Reservas dice tramo 3', 'se activa en el tramo 3' in pg.inner_text('#app'))
    nav_caja(pg)
    check('TRAMOS: Caja sí funciona en el tramo 2', 'se activa' not in pg.inner_text('#app') and 'Sencillo de partida' in pg.inner_text('#app'))
    check('TRAMOS: la administradora no ve el selector de tramos', pg.locator('#tramo-sel').count()==0)
e=run({'email':'u','role':'','db':tramo_db(2)},TR1,LS_ADM); print('ERR TR1',e)
def TR2(pg):
    t=tabsx(pg)
    check('TRAMOS: el garzón con caja no ve la pestaña Caja si el tramo es 1', 'Caja' not in t and '🔒 Caja' not in t)
    check('TRAMOS: el garzón ve solo Mesas', t==['Mesas'] or t==['Mesas', 'Admin Protech'][:1])
e=run({'email':'u','role':'','db':tramo_db(1)},TR2,LS_ANA); print('ERR TR2',e)
def TR3(pg):
    pg.click('[data-act="qsel"][data-k="ing"]'); pg.wait_for_timeout(200); pg.fill('#qpin','ing'); pg.click('[data-act="qok"]'); pg.wait_for_timeout(600)
    t=tabsx(pg)
    check('TRAMOS: el ingeniero ve todas las pestañas aunque estén bloqueadas', hay(t,'🔒 Inventario de producción') and hay(t,'🔒 Caja'))
    pg.click('[data-act="tab"][data-v="prod"]'); pg.wait_for_timeout(300)
    x=pg.inner_text('#app')
    check('TRAMOS: el ingeniero ve el contenido y el aviso de bloqueo', 'bloqueada para la administradora' in x and 'se activa en el tramo' not in x)
    pg.click('[data-act="tab"][data-v="carta"]'); pg.wait_for_timeout(300)
    check('TRAMOS: el ingeniero ve el selector de tramos', pg.locator('#tramo-sel').count()==1)
    pg.select_option('#tramo-sel','4'); pg.click('[data-act="settramo"]'); pg.wait_for_timeout(500)
    check('TRAMOS: guardar el tramo lo escribe en la base', pg.evaluate('window.__DB.resto_locales[0].tramo')==4)
e=run({'email':'u','role':'','db':tramo_db(1)},TR3); print('ERR TR3',e)
def TR4(pg):
    t=tabsx(pg)
    check('TRAMOS: un local sin tramo definido ve todo abierto, sin candados', not any('🔒' in x for x in t) and hay(t,'Inventario de producción'))
    check('TRAMOS: sin tramo no aparece la tarjeta de primeros pasos', 'Primeros pasos' not in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':tramo_db(None)},TR4,LS_ADM); print('ERR TR4',e)
def TR5(pg):
    x=pg.inner_text('#app')
    check('TRAMOS: la administradora del tramo 1 ve los primeros pasos', 'Primeros pasos · tramo 1' in x and 'Cargar la carta' in x)
    check('TRAMOS: marca como hecho lo que ya está (carta cargada y PIN creado)', x.count('✅')>=2 and '⬜' in x)
def tramo_nuevo():
    d=tramo_db(1); d['resto_cuentas']=[]; d['resto_garzones'][0]['pin']=''   # local recién partiendo: carta y PIN listos, falta lo demás
    return d
e=run({'email':'u','role':'','db':tramo_nuevo()},TR5,LS_ADM); print('ERR TR5',e)
def TR6(pg):
    check('TRAMOS: con todos los pasos hechos la tarjeta desaparece', 'Primeros pasos' not in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':tramo_db(1)},TR6,LS_ADM); print('ERR TR6',e)

# ---- Sin Robi: la caja se abre sin el robot y las alertas de caja siguen ----
def NR1(pg):
    pg.wait_for_timeout(800); pg.click('[data-act="tab"][data-v="turno"]'); pg.wait_for_timeout(300)
    check('NR1: en Caja ya no aparece Robi', pg.locator('#robi').count()==0 and 'Llamar a Robi' not in pg.inner_text('#app'))
    check('NR1: no se llama a la función resto-robi', len(ROBI_REQ)==0)
e=run({'email':'u','role':'','db':db_roles()},NR1,LS_ADM); print('ERR NR1',e)

# --- MX: pago mixto (efectivo + tarjeta) en la venta por mostrador
def mx_db():
    d=base_db(); d['resto_cuentas']=[]
    d['resto_turnos']=[{'id':'T1','local_id':'L1','abierto_por':'Administradora','abierto_at':iso(120),'monto_inicial':50000,'cerrado_at':None}]
    return d
def MX1(pg):
    pg.click('[data-act="mostrador"]'); pg.wait_for_timeout(300)
    pg.click('[data-act="inc"][data-id="m1"]'); pg.click('[data-act="inc"][data-id="m1"]'); pg.wait_for_timeout(200)
    check('MX: la forma de pago ofrece Mixto', pg.locator('#metodo option[value="Mixto"]').count()==1)
    pg.select_option('#metodo','Mixto'); pg.wait_for_timeout(200)
    check('MX: Mixto pide cuánto paga en efectivo', pg.locator('#mxe').count()==1 and pg.locator('#recib').count()==1)
    pg.fill('#mxe','2000'); pg.fill('#recib','5000'); pg.wait_for_timeout(200)
    check('MX: el resto va con tarjeta ($3.000) y el vuelto es sobre el efectivo ($3.000)', pg.inner_text('#mxtj')=='$3.000' and pg.inner_text('#vuelto')=='$3.000')
    pg.fill('#mxe','5000'); pg.wait_for_timeout(200)
    pg.once('dialog',lambda d: (setattr(pg,'_dlg',d.message), d.accept()))
    pg.click('[data-act="mospagar"]'); pg.wait_for_timeout(500)
    check('MX: no deja cobrar mixto si el efectivo cubre todo el total', 'pago mixto' in (getattr(pg,'_dlg','') or '').lower() and len(pg.evaluate('window.__DB.resto_cuentas'))==0)
    pg.fill('#mxe','2000'); pg.fill('#recib','5000'); pg.wait_for_timeout(200)
    pg.click('[data-act="mospagar"]'); pg.wait_for_timeout(900)
    c=pg.evaluate('window.__DB.resto_cuentas')
    check('MX: se guarda como Mixto con la parte en efectivo', len(c)==1 and c[0]['metodo']=='Mixto' and c[0]['pago_efec']==2000 and c[0]['total']==5000)
    nav_caja(pg); pg.wait_for_timeout(400)
    pg.evaluate("S.cVer=D.turno&&D.turno.id;render()"); pg.wait_for_timeout(200)  # conteo ciego: ver cifras tras 'Ya conté'
    t=pg.inner_text('#app')
    check('MX: la caja reparte el cobro entre efectivo y tarjeta', 'Efectivo\n$2.000' in t.replace(' ','\n').replace('\n\n','\n') or ('$2.000' in t and '$3.000' in t))
    check('MX: el efectivo esperado suma solo la parte en efectivo', '$52.000' in t)
    check('MX: el cobro del turno muestra el detalle', 'Mixto ($2.000 efectivo + $3.000 tarjeta)' in t)
e=run({'email':'u','role':'','db':mx_db()},MX1,LS_ADM); print('ERR MX1',e)

# --- TT: ventas de tortas (encargos con abonos y calendario)
def tt_db():
    d=base_db(); d['resto_cuentas']=[]
    d['resto_turnos']=[{'id':'T1','local_id':'L1','abierto_por':'Administradora','abierto_at':iso(120),'monto_inicial':50000,'cerrado_at':None}]
    return d
def TT1(pg):
    t=tabsx(pg)
    check('TT: existe la pestaña Ventas de tortas', hay(t,'Ventas de tortas'))
    pg.click('[data-act="tab"][data-v="tortas"]'); pg.wait_for_timeout(300)
    check('TT: muestra calendario y formulario del encargo', pg.locator('.cal-d').count()>=28 and pg.locator('#tn').count()==1 and pg.locator('#tt').count()==1)
    manana=pg.evaluate("fechaIso(new Date(Date.now()+864e5))")
    pg.fill('#tn','María Soto'); pg.fill('#tt','912345678'); pg.fill('#td','Torta de mil hojas 20 personas'); pg.fill('#tf',manana); pg.fill('#th','15:30'); pg.fill('#tp','40000'); pg.fill('#ta','10000')
    pg.click('[data-act="tqcrear"]'); pg.wait_for_timeout(800)
    tr=pg.evaluate('window.__DB.resto_tortas'); ab=pg.evaluate('window.__DB.resto_tortas_abonos')
    check('TT: guarda el encargo con los datos del cliente', len(tr)==1 and tr[0]['cliente']=='María Soto' and tr[0]['telefono']=='912345678' and tr[0]['precio']==40000)
    check('TT: el abono inicial queda en el turno abierto', len(ab)==1 and ab[0]['monto']==10000 and ab[0]['metodo']=='Efectivo' and ab[0]['turno_id']=='T1' and ab[0]['torta_id']==tr[0]['id'])
    x=pg.inner_text('#app')
    check('TT: la lista muestra el saldo y el teléfono', 'Saldo $30.000' in x and 'Abonado $10.000' in x and '912345678' in x and 'María Soto' in x)
    check('TT: el calendario marca el día de entrega', pg.locator('.cal-d.con').count()==1)
    pg.click('[data-act="tqabrir"]'); pg.fill('#tab-m','5000'); pg.select_option('#tab-mt','Tarjeta'); pg.click('[data-act="tqabok"]'); pg.wait_for_timeout(800)
    check('TT: segundo abono con tarjeta', len(pg.evaluate('window.__DB.resto_tortas_abonos'))==2 and 'Saldo $25.000' in pg.inner_text('#app'))
    pg.click('[data-act="tqretabrir"]'); pg.wait_for_timeout(200)
    pg.fill('#tr-rc','30000'); pg.wait_for_timeout(200)
    check('TT: al retirar calcula el vuelto del saldo', pg.inner_text('#tr-vuelto')=='$5.000')
    pg.click('[data-act="tqretok"]'); pg.wait_for_timeout(900)
    cu=pg.evaluate('window.__DB.resto_cuentas'); tr=pg.evaluate('window.__DB.resto_tortas')[0]
    check('TT: el saldo se cobra como venta en efectivo', len(cu)==1 and cu[0]['total']==25000 and cu[0]['metodo']=='Efectivo' and cu[0]['turno_id']=='T1')
    check('TT: la torta queda retirada', tr['estado']=='retirada' and tr['cuenta_id']==cu[0]['id'])
    nav_caja(pg); pg.wait_for_timeout(400)
    pg.evaluate("S.cVer=D.turno&&D.turno.id;render()"); pg.wait_for_timeout(200)  # conteo ciego: ver cifras tras 'Ya conté'
    x=pg.inner_text('#app')
    check('TT: la caja suma abonos y saldo (efectivo $50.000+$10.000+$25.000)', '$85.000' in x and 'Incluye $15.000 en abonos de tortas' in x)
e=run({'email':'u','role':'','db':tt_db()},TT1,LS_ADM); print('ERR TT1',e)

def TT2(pg):
    pg.click('[data-act="tab"][data-v="tortas"]'); pg.wait_for_timeout(300)
    manana=pg.evaluate("fechaIso(new Date(Date.now()+864e5))")
    pg.fill('#tn','Ana Pérez'); pg.fill('#td','Torta tres leches'); pg.fill('#tf',manana); pg.fill('#th','12:00'); pg.fill('#tp','40000'); pg.fill('#ta','10000')
    check('TT2: el abono inicial ofrece Mixto', pg.locator('#tam option[value="Mixto"]').count()==1)
    pg.select_option('#tam','Mixto'); pg.wait_for_timeout(200); pg.fill('#tae','4000'); pg.wait_for_timeout(200)
    check('TT2: el abono inicial muestra la parte con tarjeta', pg.inner_text('#tae-tj')=='$6.000')
    pg.click('[data-act="tqcrear"]'); pg.wait_for_timeout(800)
    ab=pg.evaluate('window.__DB.resto_tortas_abonos')
    check('TT2: el abono inicial queda mixto', len(ab)==1 and ab[0]['metodo']=='Mixto' and ab[0]['pago_efec']==4000 and ab[0]['monto']==10000)
    check('TT2: la lista muestra el detalle del abono mixto', 'Mixto ($4.000 efectivo + $6.000 tarjeta)' in pg.inner_text('#app'))
    pg.click('[data-act="tqabrir"]'); pg.fill('#tab-m','5000'); pg.select_option('#tab-mt','Mixto'); pg.wait_for_timeout(200); pg.fill('#tab-e','5000'); pg.wait_for_timeout(200)
    pg.once('dialog',lambda d: (setattr(pg,'_dlg',d.message), d.accept()))
    pg.click('[data-act="tqabok"]'); pg.wait_for_timeout(500)
    check('TT2: no deja un abono mixto sin parte con tarjeta', 'Pago mixto' in (getattr(pg,'_dlg','') or '') and len(pg.evaluate('window.__DB.resto_tortas_abonos'))==1)
    pg.click('[data-act="tqabno"]'); pg.wait_for_timeout(300)
    pg.click('[data-act="tqretabrir"]'); pg.select_option('#tr-mt','Mixto'); pg.wait_for_timeout(300)
    pg.fill('#tr-e','10000'); pg.fill('#tr-rc','15000'); pg.wait_for_timeout(300)
    check('TT2: al retirar muestra la tarjeta ($20.000) y el vuelto sobre el efectivo ($5.000)', pg.inner_text('#tr-tj')=='$20.000' and pg.inner_text('#tr-vuelto')=='$5.000')
    pg.click('[data-act="tqretok"]'); pg.wait_for_timeout(900)
    cu=pg.evaluate('window.__DB.resto_cuentas')
    check('TT2: el saldo queda como cobro mixto', len(cu)==1 and cu[0]['metodo']=='Mixto' and cu[0]['pago_efec']==10000 and cu[0]['total']==30000)
    nav_caja(pg); pg.wait_for_timeout(400)
    pg.evaluate("S.cVer=D.turno&&D.turno.id;render()"); pg.wait_for_timeout(200)  # conteo ciego: ver cifras tras 'Ya conté'
    x=pg.inner_text('#app')
    check('TT2: la caja reparte abono y saldo (efectivo $64.000 esperado)', '$64.000' in x and 'Incluye $10.000 en abonos de tortas' in x)
e=run({'email':'u','role':'','db':tt_db()},TT2,LS_ADM); print('ERR TT2',e)

def TT3(pg):
    pg.click('[data-act="tab"][data-v="tortas"]'); pg.wait_for_timeout(300)
    manana=pg.evaluate("fechaIso(new Date(Date.now()+864e5))")
    pg.fill('#tn','Barbara Castro'); pg.fill('#td','Tres leches 20p'); pg.fill('#tf',manana); pg.fill('#th','16:00'); pg.fill('#tp','33000'); pg.fill('#ta','33000')
    pg.select_option('#tam','Tarjeta'); pg.click('[data-act="tqcrear"]'); pg.wait_for_timeout(800)
    pg.click('[data-act="tqretabrir"]'); pg.wait_for_timeout(200); pg.click('[data-act="tqretok"]'); pg.wait_for_timeout(900)
    check('TT3: torta pagada completa no crea cuenta', len(pg.evaluate('window.__DB.resto_cuentas'))==0)
    pg.click('[data-act="tab"][data-v="caja"]'); pg.wait_for_timeout(400)
    x=pg.inner_text('#app')
    check('TT3: Ventas muestra la torta pagada completa con tarjeta', 'Barbara Castro' in x and '$33.000' in x and 'pagada completa' in x and 'Tarjeta' in x)
    check('TT3: el total de Ventas incluye el pago de la torta', 'abonos de tortas $33.000' in x)
e=run({'email':'u','role':'','db':tt_db()},TT3,LS_ADM); print('ERR TT3',e)

# --- DUP: no cobrar dos veces lo mismo (mesa cobrada y luego repetida por mostrador / cobro desde otro equipo)
def dup_db():
    d=mx_db()
    d['resto_comandas']=[{'id':'c1','local_id':'L1','mesa':3,'items':[{'n':'Café','q':2,'p':2500,'e':'cafeteria'}],'nota':'','estado':'entregado','garzon':'Ana','created_at':iso(20),'cerrada':False}]
    return d
def cobra_mesa3(pg):
    pg.click('[data-act="mesa"][data-n="3"]'); pg.wait_for_timeout(300)
    pg.click('[data-act="cerrar"]'); pg.wait_for_timeout(200); pg.click('[data-act="pagar"]'); pg.wait_for_timeout(900)
def DUP1(pg):
    msgs=[]; resp={'ok':False}
    pg.on('dialog',lambda d:(msgs.append(d.message), d.accept() if resp['ok'] else d.dismiss()))
    cobra_mesa3(pg)
    cu=pg.evaluate('window.__DB.resto_cuentas')
    check('DUP: la mesa 3 queda cobrada una vez', len(cu)==1 and cu[0]['mesa']==3 and cu[0]['total']==5000)
    pg.click('[data-act="mostrador"]'); pg.wait_for_timeout(300)
    pg.click('[data-act="inc"][data-id="m1"]'); pg.click('[data-act="inc"][data-id="m1"]'); pg.wait_for_timeout(200)
    n0=pg.inner_text('body').count('Cobrado')
    pg.click('[data-act="mospagar"]'); pg.wait_for_timeout(700)
    check('DUP: al repetir lo mismo por mostrador avisa que ya se cobró en la Mesa 3', any('Mesa 3' in m and 'ya se cobraron' in m for m in msgs))
    check('DUP: si la cajera cancela, no se cobra de nuevo', len(pg.evaluate('window.__DB.resto_cuentas'))==1)
    check('DUP: tampoco muestra un nuevo aviso "Cobrado" cuando se canceló', pg.inner_text('body').count('Cobrado')==n0)
    resp['ok']=True
    pg.click('[data-act="mospagar"]'); pg.wait_for_timeout(900)
    check('DUP: si confirma que es otra venta, sí la cobra', len(pg.evaluate('window.__DB.resto_cuentas'))==2)
e=run({'email':'u','role':'','db':dup_db()},DUP1,LS_ADM); print('ERR DUP1',e)

def DUP2(pg):
    msgs=[]; pg.on('dialog',lambda d:(msgs.append(d.message), d.accept()))
    cobra_mesa3(pg)
    pg.click('[data-act="mostrador"]'); pg.wait_for_timeout(300)
    pg.click('[data-act="inc"][data-id="m1"]'); pg.wait_for_timeout(200)
    pg.click('[data-act="mospagar"]'); pg.wait_for_timeout(900)
    check('DUP2: una venta distinta por mostrador (1 café) no molesta con avisos', not any('ya se cobraron' in m for m in msgs) and len(pg.evaluate('window.__DB.resto_cuentas'))==2)
e=run({'email':'u','role':'','db':dup_db()},DUP2,LS_ADM); print('ERR DUP2',e)

def DUP3(pg):
    msgs=[]; pg.on('dialog',lambda d:(msgs.append(d.message), d.accept()))
    pg.click('[data-act="mesa"][data-n="3"]'); pg.wait_for_timeout(300)
    pg.click('[data-act="cerrar"]'); pg.wait_for_timeout(200)
    # otro equipo cobra la misma mesa justo antes de que esta pantalla confirme
    pg.evaluate("window.__DB.resto_comandas.forEach(c=>c.cerrada=true); window.__DB.resto_cuentas.push({id:'otro',local_id:'L1',mesa:3,total:5000,propina:0,metodo:'Efectivo',garzon:'Ana',items:[{n:'Café',q:2,p:2500}],turno_id:'T1',created_at:new Date().toISOString()})")
    pg.click('[data-act="pagar"]'); pg.wait_for_timeout(900)
    check('DUP3: si otro equipo ya cobró la mesa, avisa', any('ya fue cobrada' in m for m in msgs))
    check('DUP3: no crea un segundo cobro de la misma mesa', len([c for c in pg.evaluate('window.__DB.resto_cuentas') if c['mesa']==3])==1)
    check('DUP3: no muestra "Cobrado" ni queda la mesa abierta en pantalla', 'Cobrado' not in pg.inner_text('body') and pg.locator('[data-act="pagar"]').count()==0)
e=run({'email':'u','role':'','db':dup_db()},DUP3,LS_ADM); print('ERR DUP3',e)

# ---- Pedir cuenta / "garzón cobra" por local ----
def pc_db(cobra, caja=False, pedida=False):
    d=db_roles(caja=caja); d['resto_locales'][0]['garzon_cobra']=cobra
    d['resto_comandas']=[{'id':'c1','local_id':'L1','mesa':3,'items':[{'n':'Café','q':2,'p':2500,'e':'cafeteria'}],'nota':'','estado':'entregado','garzon':'Ana','created_at':iso(20),'cerrada':False,'cuenta_pedida_at':(iso(1) if pedida else None)}]
    return d
def PC1(pg):
    pg.on('dialog',lambda d:d.accept())
    pg.click('[data-act="mesa"][data-n="3"]'); pg.wait_for_timeout(300)
    check('PC1: con "solo cobra la caja" el garzón sin PIN de caja no ve Cerrar cuenta', pg.locator('[data-act="cerrar"]').count()==0 and pg.locator('[data-act="parcial"]').count()==0)
    check('PC1: ve el botón Pedir cuenta a la caja', pg.locator('[data-act="pedircuenta"]').count()==1)
    n0=len(pg.evaluate('window.__DB.resto_cuentas'))
    pg.click('[data-act="pedircuenta"]'); pg.wait_for_timeout(700)
    check('PC1: la mesa queda marcada con cuenta pedida', bool(pg.evaluate('window.__DB.resto_comandas[0].cuenta_pedida_at')))
    check('PC1: pedir la cuenta no crea ningún cobro', len(pg.evaluate('window.__DB.resto_cuentas'))==n0)
    check('PC1: el botón pasa a "Cuenta pedida" y queda desactivado', 'Cuenta pedida' in pg.inner_text('#app') and pg.locator('[data-act="pedircuenta"][disabled]').count()==1)
e=run({'email':'u','role':'','db':pc_db(False)},PC1,LS_ANA); print('ERR PC1',e)

def PC2(pg):
    pg.on('dialog',lambda d:d.accept())
    check('PC2: la administradora ve la mesa con "Cuenta pedida" en el plano', 'Cuenta pedida' in pg.inner_text('[data-act="mesa"][data-n="3"]'))
    pg.click('[data-act="mesa"][data-n="3"]'); pg.wait_for_timeout(300)
    check('PC2: la administradora puede cobrarla (Cerrar cuenta) y ve el aviso', pg.locator('[data-act="cerrar"]').count()==1 and 'pidió la cuenta' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':pc_db(False,pedida=True)},PC2,LS_ADM); print('ERR PC2',e)

def PC3(pg):
    pg.click('[data-act="mesa"][data-n="3"]'); pg.wait_for_timeout(300)
    check('PC3: aunque el local tenga datos viejos con "garzones cobran", el garzón sin PIN de caja no cobra y pide la cuenta', pg.locator('[data-act="cerrar"]').count()==0 and pg.locator('[data-act="parcial"]').count()==0 and pg.locator('[data-act="pedircuenta"]').count()==1)
e=run({'email':'u','role':'','db':pc_db(True)},PC3,LS_ANA); print('ERR PC3',e)

def PC4(pg):
    pg.click('[data-act="mesa"][data-n="3"]'); pg.wait_for_timeout(300)
    check('PC4: el garzón con PIN de caja sí cobra aunque el local pida cuenta a la caja', pg.locator('[data-act="cerrar"]').count()==1 and pg.locator('[data-act="pedircuenta"]').count()==0)
e=run({'email':'u','role':'','db':pc_db(False,caja=True)},PC4,LS_ANA); print('ERR PC4',e)

def PC5(pg):
    pg.click('[data-act="tab"][data-v="carta"]'); pg.wait_for_timeout(300)
    check('PC5: la administradora ya no ve interruptor y se le explica que solo cobra la caja', pg.locator('[data-act="garzcobra"]').count()==0 and 'Solo cobra la caja' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':pc_db(True)},PC5,LS_ADM); print('ERR PC5',e)

# ---- El garzón solo indica la propina; la caja cobra y ve el aviso ----
def PT1(pg):
    pg.on('dialog',lambda d:d.accept())
    pg.click('[data-act="mesa"][data-n="3"]'); pg.wait_for_timeout(300)
    check('PT1: el garzón ve el formulario de propina (sin botones de cobro)', pg.locator('#gp-inc').count()==1 and pg.locator('[data-act="cerrar"]').count()==0 and pg.locator('[data-act="pagar"]').count()==0)
    pg.select_option('#gp-pct','15'); pg.wait_for_timeout(150)
    pg.fill('#gp-tj','500'); pg.fill('#gp-efe','300'); pg.select_option('#gp-donde','mano'); pg.wait_for_timeout(150)
    n0=len(pg.evaluate('window.__DB.resto_cuentas'))
    pg.click('[data-act="pedircuenta"]'); pg.wait_for_timeout(800)
    c=pg.evaluate('window.__DB.resto_comandas[0]')
    check('PT1: la cuenta queda pedida con la propina indicada', bool(c.get('cuenta_pedida_at')) and c.get('propina_pedida')=={'inc':True,'pct':15,'tj':500,'efe':300,'donde':'mano','por':'Ana'})
    check('PT1: el garzón no registra ningún cobro', len(pg.evaluate('window.__DB.resto_cuentas'))==n0)
    pg.fill('#gp-efe','800'); pg.click('[data-act="gpsave"]'); pg.wait_for_timeout(700)
    check('PT1: puede actualizar la propina mientras la caja no cobra', pg.evaluate('window.__DB.resto_comandas[0].propina_pedida.efe')==800)
e=run({'email':'u','role':'','db':pc_db(False)},PT1,LS_ANA); print('ERR PT1',e)

def pt_db():
    d=pc_db(False,pedida=True); n=iso(5)
    d['resto_comandas'][0]['propina_pedida']={'inc':True,'pct':15,'tj':500,'efe':300,'donde':'mano','por':'Ana'}
    d['resto_turnos']=[{'id':'T1','local_id':'L1','abierto_por':'Administradora','monto_inicial':100000,'abierto_at':n,'created_at':n}]
    return d
def PT2(pg):
    pg.on('dialog',lambda d:d.accept())
    t=pg.inner_text('#app')
    check('PT2: la caja ve el aviso con la mesa, el garzón y la propina indicada', 'Cuentas por cobrar en caja' in t and 'Mesa 3' in t and 'Ana' in t and 'Propina 15%' in t)
    pg.click('.card [data-act="cobrarmesa"][data-n="3"]'); pg.wait_for_timeout(500)
    check('PT2: al cobrar se precarga la propina que indicó el garzón', pg.input_value('#proppct')=='15' and pg.input_value('#pefec')=='300' and pg.input_value('#pedonde')=='mano' and 'indicó' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':pt_db()},PT2,LS_ADM); print('ERR PT2',e)

def PT3(pg):
    check('PT3: el garzón sin PIN de caja no ve el aviso de cuentas por cobrar', 'Cuentas por cobrar en caja' not in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':pt_db()},PT3,LS_ANA); print('ERR PT3',e)


# --- QR: pedidos por confirmar y avisos de mesa (migración 032)
def qr_db(roles=False):
    d=db_roles() if roles else base_db()
    d['resto_locales'][0].update({'qr_activo':True,'qr_confirmar':True})
    d['resto_qr_pedidos']=[{'id':'qp1','local_id':'L1','mesa':4,'items':[{'id':'m2','n':'Torta','q':2,'p':3000,'e':'cocina'},{'id':'m1','n':'Café','q':1,'p':2500,'e':'cafeteria'}],'nota':'📱 Pedido QR · Ana · sin sal','estado':'por_confirmar','created_at':iso(2)}]
    d['resto_qr_avisos']=[{'id':'qa1','local_id':'L1','mesa':5,'tipo':'garzon','atendido':False,'created_at':iso(1)},{'id':'qa2','local_id':'L1','mesa':3,'tipo':'cuenta','atendido':False,'created_at':iso(1)}]
    return d
def QR1(pg):
    t=pg.inner_text('#app')
    check('QR1: la administradora ve el pedido QR por confirmar con mesa, productos, nota y total', 'Pedidos QR por confirmar (1)' in t and 'Mesa 4' in t and '2× Torta' in t and 'sin sal' in t and '$8.500' in t)
    check('QR1: ve los avisos de las mesas (llamado y cuenta)', 'Mesa 5' in t and 'llama al garzón' in t and 'pidió la cuenta' in t)
    check('QR1: las mesas con aviso muestran el icono en el plano', '🔔' in pg.inner_text('button.mesa[data-n="5"]') and '🧾' in pg.inner_text('button.mesa[data-n="3"]'))
    pg.click('[data-act="qrok"]'); pg.wait_for_timeout(700)
    check('QR1: confirmar llama a la base con el id del pedido', pg.evaluate("window.__RPC.some(c=>c[0]==='resto_qr_confirmar'&&c[1].p_pedido==='qp1')"))
    check('QR1: el pedido sale del panel y llega a cocina como comanda', 'Pedidos QR por confirmar' not in pg.inner_text('#app') and any(c.get('qr_pedido_id')=='qp1' for c in pg.evaluate('window.__DB.resto_comandas')))
    pg.click('[data-act="qratender"][data-id="qa1"]'); pg.wait_for_timeout(700)
    check('QR1: "Atendido" saca el aviso del panel', pg.evaluate("window.__DB.resto_qr_avisos[0].atendido")==True and 'Mesa 5' not in pg.inner_text('.card[style*="var(--brand)"]') if pg.locator('.card[style*="var(--brand)"]').count() else True)
e=run({'email':'u','role':'','db':qr_db()},QR1,LS_ADM); print('ERR QR1',e)

def QR2(pg):
    pg.click('[data-act="qrno"]'); pg.wait_for_timeout(300)
    check('QR2: rechazar pide un motivo opcional', pg.locator('#qrr-m').count()==1)
    pg.fill('#qrr-m','Se acabó la torta'); pg.click('[data-act="qrnook"]'); pg.wait_for_timeout(700)
    check('QR2: rechaza con el motivo y el pedido sale del panel', pg.evaluate("window.__DB.resto_qr_pedidos[0].estado")=='rechazado' and pg.evaluate("window.__DB.resto_qr_pedidos[0].motivo")=='Se acabó la torta' and 'Pedidos QR por confirmar' not in pg.inner_text('#app'))
    check('QR2: un pedido rechazado no genera comanda', not any(c.get('qr_pedido_id') for c in pg.evaluate('window.__DB.resto_comandas')))
e=run({'email':'u','role':'','db':qr_db()},QR2,LS_ADM); print('ERR QR2',e)

def QR3(pg):
    pg.click('[data-act="tab"][data-v="carta"]'); pg.wait_for_timeout(300)
    check('QR3: la administradora ve el interruptor de confirmar pedidos QR', pg.locator('[data-act="qrconf"]').count()==1 and 'Dejar de confirmar' in pg.inner_text('[data-act="qrconf"]'))
    pg.click('[data-act="qrconf"]'); pg.wait_for_timeout(700)
    check('QR3: lo apaga en el local (los pedidos vuelven a ir directo a cocina)', pg.evaluate('window.__DB.resto_locales[0].qr_confirmar')==False)
    pg.click('[data-act="qrconf"]'); pg.wait_for_timeout(700)
    check('QR3: lo vuelve a encender', pg.evaluate('window.__DB.resto_locales[0].qr_confirmar')==True)
e=run({'email':'u','role':'','db':qr_db()},QR3,LS_ADM); print('ERR QR3',e)

def QR4(pg):
    t=pg.inner_text('#app')
    check('QR4: sin la migración 032 no aparece el panel ni se rompe nada', 'Pedidos QR por confirmar' not in t and 'Avisos de las mesas' not in t and pg.locator('[data-act="mesa"]').count()>0)
    pg.click('[data-act="tab"][data-v="carta"]'); pg.wait_for_timeout(300)
    check('QR4: en ajustes avisa que falta ejecutar la migración 032 y no ofrece confirmar', 'migración 032' in pg.inner_text('#app') and pg.locator('[data-act="qrconf"]').count()==0)
e=run({'email':'u','role':'','db':qr_db(),'missing':['resto_qr_pedidos','resto_qr_avisos']},QR4,LS_ADM); print('ERR QR4',e)

def QR5(pg):
    t=pg.inner_text('#app')
    check('QR5: el garzón ve los pedidos por confirmar', 'Pedidos QR por confirmar (1)' in t)
    check('QR5: el garzón ve el aviso de su mesa 3 pero no el de la mesa 5 de otro garzón', 'pidió la cuenta' in t and 'llama al garzón' not in t)
e_db=qr_db(True); e_db['resto_comandas']=[{'id':'c3','local_id':'L1','mesa':3,'items':[{'n':'Café','q':1,'p':2500,'e':'cafeteria'}],'nota':'','estado':'entregado','garzon':'Ana','created_at':iso(20),'cerrada':False},{'id':'c5','local_id':'L1','mesa':5,'items':[{'n':'Café','q':1,'p':2500,'e':'cafeteria'}],'nota':'','estado':'entregado','garzon':'Beto','created_at':iso(20),'cerrada':False}]
e=run({'email':'u','role':'','db':e_db},QR5,LS_ANA); print('ERR QR5',e)

# --- Pedido del cliente (pedir.html) con la base simulada
PEDIR_STUB = """
window.__CALLS=[]; window.__EST='por_confirmar'; window.__FASE=1; window.__MOT='';
window.supabase={createClient:()=>({rpc:async(n,p)=>{ window.__CALLS.push([n,p]);
  if(n==='resto_qr_menu') return {data:Object.assign({nombre:'Super Pastel',mesas:8,mesas2:6,menu:(window.__MENU||[{id:'m1',n:'Café',c:'Bebidas',p:2500,e:'cafeteria'},{id:'m2',n:'Torta',c:'Pasteles',p:3000,e:'cocina'}])}, window.__VIEJA?{}:{confirmar:true}),error:null};
  if(n==='resto_qr_pedir') return {data:window.__VIEJA?{ok:true}:{ok:true,pedido:'P1',estado:'por_confirmar'},error:null};
  if(n==='resto_qr_estado') return {data:{estado:window.__EST,fase:window.__FASE,motivo:window.__MOT},error:null};
  if(n==='resto_qr_avisar') return {data:{ok:true},error:null};
  return {data:null,error:{message:'rpc desconocida'}}; }})};
"""
def run_pedir(fn, pre=''):
    with sync_playwright() as p:
        b=p.chromium.launch(); ctx=b.new_context(viewport={'width':390,'height':800}); pg=ctx.new_page()
        errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.add_init_script(pre+PEDIR_STUB)
        pg.route('**/@supabase/supabase-js@2',lambda r:r.fulfill(body='/*stub*/',content_type='application/javascript'))
        pg.goto('http://127.0.0.1:'+str(PORT)+'/pedir.html?l=L1&m=4'); pg.wait_for_timeout(600)
        fn(pg); b.close(); return errs
def enviar_torta(pg):
    pg.click('[data-a="mas"][data-id="m2"]'); pg.click('[data-a="ver"]'); pg.wait_for_timeout(200); pg.click('[data-a="enviar"]'); pg.wait_for_timeout(500)

def CL1(pg):
    t=pg.inner_text('#app')
    check('CL1: la carta muestra Llamar al garzón y Pedir la cuenta y avisa que la caja confirma', 'Llamar al garzón' in t and 'Pedir la cuenta' in t and 'la caja confirmará' in t)
    enviar_torta(pg)
    check('CL1: tras enviar queda en "Pedido recibido" esperando a la caja', 'La caja lo está confirmando' in pg.inner_text('#app') and 'Pedido recibido' in pg.inner_text('.seg li.ahora'))
    check('CL1: el pedido se manda a la base con la mesa y la cantidad', pg.evaluate("window.__CALLS.some(c=>c[0]==='resto_qr_pedir'&&c[1].p_mesa===4&&c[1].p_items[0].id==='m2'&&c[1].p_items[0].q===1)"))
    pg.evaluate("window.__EST='confirmado'; window.__FASE=2"); pg.wait_for_timeout(4600)
    check('CL1: al confirmarse pasa a "Pedido confirmado" (cocina lo prepara)', 'Pedido confirmado' in pg.inner_text('.seg li.ahora') and 'Cocina ya lo está preparando' in pg.inner_text('#app'))
    pg.evaluate("window.__FASE=3"); pg.wait_for_timeout(4600)
    check('CL1: cuando cocina lo marca listo pasa a "En camino a tu mesa"', 'En camino' in pg.inner_text('.seg li.ahora'))
    pg.evaluate("window.__FASE=4"); pg.wait_for_timeout(4600)
    check('CL1: al entregarse muestra "¡Tu pedido llegó!" con los 4 pasos hechos', '¡Tu pedido llegó!' in pg.inner_text('#app') and pg.locator('.seg li.hecho').count()==4)
    pg.click('[data-a="llamar"]'); pg.wait_for_timeout(300)
    check('CL1: Llamar al garzón avisa a la base y queda como "Ya avisamos"', pg.evaluate("window.__CALLS.some(c=>c[0]==='resto_qr_avisar'&&c[1].p_tipo==='garzon'&&c[1].p_mesa===4)") and 'Ya avisamos al garzón' in pg.inner_text('.acc'))
    pg.click('[data-a="cuenta"]'); pg.wait_for_timeout(200)
    check('CL1: Pedir la cuenta pide tocar dos veces y no avisa con el primer toque', 'Toca otra vez' in pg.inner_text('.acc') and not pg.evaluate("window.__CALLS.some(c=>c[0]==='resto_qr_avisar'&&c[1].p_tipo==='cuenta')"))
    pg.click('[data-a="cuenta"]'); pg.wait_for_timeout(300)
    check('CL1: con el segundo toque pide la cuenta', pg.evaluate("window.__CALLS.some(c=>c[0]==='resto_qr_avisar'&&c[1].p_tipo==='cuenta')") and 'Cuenta pedida' in pg.inner_text('.acc'))
e=run_pedir(CL1); print('ERR CL1',e)

def CL2(pg):
    enviar_torta(pg)
    pg.reload(); pg.wait_for_timeout(900)
    check('CL2: si el cliente recarga la página retoma el seguimiento de su pedido', pg.locator('.seg').count()==1 and 'Pedido recibido' in pg.inner_text('.seg li.ahora'))
e=run_pedir(CL2); print('ERR CL2',e)

def CL3(pg):
    pg.evaluate("window.__EST='rechazado'; window.__MOT='Se acabó la torta'")
    enviar_torta(pg); pg.wait_for_timeout(4600)
    t=pg.inner_text('#app')
    check('CL3: si la caja rechaza, el cliente ve el motivo y puede volver a pedir', 'No pudimos tomar tu pedido' in t and 'Se acabó la torta' in t and pg.locator('[data-a="otro"]').count()==1)
e=run_pedir(CL3); print('ERR CL3',e)

def CL4(pg):
    check('CL4: con una base sin la migración 032 no se muestran los botones nuevos', 'Llamar al garzón' not in pg.inner_text('#app'))
    enviar_torta(pg)
    check('CL4: y el pedido sigue funcionando con la pantalla simple de antes', '¡Pedido enviado!' in pg.inner_text('#app'))
e=run_pedir(CL4,'window.__VIEJA=true;'); print('ERR CL4',e)


# --- Fotos de la carta y buscador del cliente
import base64
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==')
def FT1(pg):
    pg.evaluate("S.rol='ingeniero'; S.quien='Carlos Oporto'; render()"); pg.wait_for_timeout(300)
    pg.click('[data-act="tab"][data-v="carta"]'); pg.wait_for_timeout(300)
    check('FT1: cada plato tiene su botón de foto', pg.locator('input[data-foto="m1"]').count()==1)
    pg.set_input_files('input[data-foto="m1"]',files=[{'name':'cafe.png','mimeType':'image/png','buffer':PNG}]); pg.wait_for_timeout(1200)
    up=pg.evaluate('window.__UP||[]')
    check('FT1: sube la foto achicada (JPG) a la carpeta del local', len(up)==1 and up[0]['b']=='resto-fotos' and up[0]['path'].startswith('L1/m1-') and up[0]['type']=='image/jpeg')
    check('FT1: guarda la dirección de la foto en el plato', str(pg.evaluate("window.__DB.resto_menu.find(m=>m.id==='m1').foto")).startswith('https://fotos.test/resto-fotos/L1/m1-'))
    check('FT1: la carta muestra la miniatura y "Cambiar foto"', pg.locator('img[src^="https://fotos.test/"]').count()>=1 and 'Cambiar foto' in pg.inner_text('#app'))
    pg.on('dialog',lambda d:d.accept())
    pg.click('[data-act="fotoquitar"][data-id="m1"]'); pg.wait_for_timeout(800)
    check('FT1: "Quitar foto" la borra del plato y del almacenamiento', not pg.evaluate("window.__DB.resto_menu.find(m=>m.id==='m1').foto") and len(pg.evaluate('window.__RM||[]'))>=1)
LS_ING="localStorage.setItem('pr-rol', JSON.stringify({lid:'L1',rol:'ingeniero',quien:'Carlos Oporto',tok:'T',t:Date.now()}));"
e=run({'email':'u','role':'','db':db_roles()},FT1,LS_ADM); print('ERR FT1',e)

def FT2(pg):
    pg.click('[data-act="tab"][data-v="carta"]'); pg.wait_for_timeout(300)
    check('FT2: la administradora VE la foto del plato en su carta', pg.locator('img[src^="https://fotos.test/"]').count()==1)
    check('FT2: pero no tiene botón para subir, cambiar ni quitar fotos', pg.locator('input[data-foto]').count()==0 and pg.locator('[data-act="fotoquitar"]').count()==0 and 'Cambiar foto' not in pg.inner_text('#app'))
d_ft2=db_roles(); d_ft2['resto_menu'][0]['foto']='https://fotos.test/resto-fotos/L1/m1-1.jpg'
e=run({'email':'u','role':'','db':d_ft2},FT2,LS_ADM); print('ERR FT2',e)

MENU_GRANDE = "Array.from({length:30},(_,k)=>({id:'p'+k,n:(k%3==0?'Café ':k%3==1?'Torta ':'Sándwich ')+k,c:(k%3==0?'Bebidas':k%3==1?'Pasteles':'Salados'),p:1000+k,f:(k==1?'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==':''),e:'cocina'}))"
def run_pedir_menu(fn):
    return run_pedir(fn, "window.__MENU="+MENU_GRANDE+";")
def CL5(pg):
    check('CL5: con carta larga aparece la lupa y las categorías', pg.locator('#bus').count()==1 and pg.locator('.chips button').count()==4)
    pg.fill('#bus','sandwich'); pg.wait_for_timeout(200)
    t=pg.inner_text('#lista')
    check('CL5: la lupa encuentra sin importar tildes ni mayúsculas', 'Sándwich 2' in t and 'Torta' not in t and 'Café' not in t)
    pg.fill('#bus','xyz'); pg.wait_for_timeout(200)
    check('CL5: sin resultados avisa amablemente', 'No encontramos nada' in pg.inner_text('#lista'))
    pg.fill('#bus',''); pg.click('.chips button:has-text("Pasteles")'); pg.wait_for_timeout(200)
    check('CL5: tocar una categoría muestra solo esa', 'Torta 1' in pg.inner_text('#lista') and 'Café' not in pg.inner_text('#lista'))
    pg.click('.chips button:has-text("Todo")'); pg.wait_for_timeout(200)
    check('CL5: la foto aparece solo en el producto que la tiene', pg.locator('img.ph').count()==1)
    pg.click('img.ph'); pg.wait_for_timeout(200)
    check('CL5: tocar la foto la amplía con nombre y precio', pg.locator('.zoom img').count()==1 and 'Torta 1' in pg.inner_text('.zoom') and '$1.001' in pg.inner_text('.zoom'))
    pg.click('.zoom button.btn'); pg.wait_for_timeout(200)
    check('CL5: desde la foto se puede agregar al pedido y se cierra', pg.locator('.zoom').count()==0 and 'Ver mi pedido (1)' in pg.inner_text('.bar'))
e=run_pedir_menu(CL5); print('ERR CL5',e)

# --- MV: navegación en celular (barra inferior + "Más")
CEL={'width':390,'height':844}
def MV1(pg):
    check('MV1: en celular la barra de arriba se oculta', not pg.locator('header nav').is_visible())
    check('MV1: aparece la barra inferior con 4 pestañas + Más', pg.locator('.bnav').is_visible() and pg.locator('.bnav .bnav-b').count()==5 and 'Más' in pg.inner_text('.bnav'))
    t=pg.inner_text('.bnav')
    check('MV1: Mesas, Cocina, Caja e Inventario a un toque', all(x in t for x in ['Mesas','Cocina','Caja','Inventario']))
    hh=pg.evaluate("document.querySelector('header').getBoundingClientRect().height")
    check('MV1: el encabezado ocupa una sola fila', hh < 70)
    pg.click('.bnav [data-act="btab"][data-v="cocina"]'); pg.wait_for_timeout(300)
    check('MV1: tocar Cocina abajo cambia de pestaña', pg.locator('.bnav [data-v="cocina"].on').count()==1)
    pg.click('.bnav [data-act="btab"][data-v="inv"]'); pg.wait_for_timeout(300)
    check('MV1: tocar Inventario abajo cambia de pestaña', pg.locator('.bnav [data-v="inv"].on').count()==1)
    pg.click('.bnav [data-act="navmas"]'); pg.wait_for_timeout(300)
    check('MV1: "Más" abre todas las pestañas', pg.locator('.bsheet').is_visible() and pg.locator('.bsheet-b').count()>=10)
    pg.click('.bsheet [data-act="btab"][data-v="garz"]'); pg.wait_for_timeout(300)
    check('MV1: elegir en "Más" cambia de pestaña y cierra la hoja', pg.locator('.bsheet').count()==0 and pg.locator('.bnav [data-v="garz"].on').count()==1)
    pg.click('.bnav [data-act="navmas"]'); pg.wait_for_timeout(200); pg.click('.bsheet-bg', position={'x':20,'y':20}); pg.wait_for_timeout(200)
    check('MV1: tocar fuera cierra "Más"', pg.locator('.bsheet').count()==0)
e=run({'email':'u','role':'','db':db_roles()},MV1,LS_ADM,CEL); print('ERR MV1',e)
def MV2(pg):
    check('MV2: garzón con una sola pestaña no ve barra inferior', pg.locator('.bnav').count()==0)
    check('MV2: el garzón sigue teniendo Cambiar y Salir', pg.locator('[data-act="cambiar"]').is_visible() and pg.locator('[data-act="logout"]').is_visible())
d_mv2=db_roles(); d_mv2['resto_garzones'][0]['caja']=False
e=run({'email':'u','role':'','db':d_mv2},MV2,LS_ANA,CEL); print('ERR MV2',e)
def MV3(pg):
    check('MV3: en PC no hay barra inferior y sí la de arriba', not pg.locator('.bnav').is_visible() and pg.locator('header nav').is_visible())
e=run({'email':'u','role':'','db':db_roles()},MV3,LS_ADM); print('ERR MV3',e)

# ---- RRHH desde Resto (046): "Mi asistencia" del garzón y panel de la administradora ----
def geo(pg, lat, lng, acc=10):
    pg.evaluate("([a,b,c])=>{ navigator.geolocation.watchPosition=(ok)=>{ setTimeout(()=>ok({coords:{latitude:a,longitude:b,accuracy:c}}),20); return 1; }; navigator.geolocation.clearWatch=()=>{}; }", [lat,lng,acc])
ASIS={'ok':True,'nombre':'Ana','cargo':'Garzón','geo':True,'radio':80,'hoy':{'c':'M','n':'Mañana','i':'07:00','f':'15:00'},'semana':[{'dia':'2026-12-18','turno':{'n':'Mañana','i':'07:00','f':'15:00'}},{'dia':'2026-12-19','turno':None}],'marcas':[]}
def RH1(pg):
    pg.evaluate("RRHH_LOCALES.push('L1'); render()"); pg.wait_for_timeout(300)
    check('RH1: el garzón ve la pestaña Mi asistencia', pg.locator('[data-act="tab"][data-v="asis"]').count()==1)
    pg.click('[data-act="tab"][data-v="asis"]'); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('RH1: muestra su turno de hoy y su semana', 'Mañana · 07:00–15:00' in t and 'Mis turnos de la semana' in t)
    geo(pg, -33.68, -71.21); pg.click('[data-act="asis-marcar"][data-t="entrada"]'); pg.wait_for_timeout(700)
    t=pg.inner_text('#app')
    check('RH1: dentro del local marca la entrada', 'Entrada marcada' in t and len(pg.evaluate('window.__DB.rrhh_marcaciones||[]'))==1)
    check('RH1: la marca queda en su día', 'Entrada ' in t)
    geo(pg, -33.70, -71.21); pg.click('[data-act="asis-marcar"][data-t="salida"]'); pg.wait_for_timeout(700)
    check('RH1: lejos del local no deja marcar y dice la distancia', 'Debes estar a menos de 80 m' in pg.inner_text('#app') and len(pg.evaluate('window.__DB.rrhh_marcaciones'))==1)
e=run({'email':'u','role':'','db':db_roles(caja=False),'asis':ASIS},RH1,LS_ANA); print('ERR RH1',e)
def RH2(pg):
    pg.evaluate("RRHH_LOCALES.push('L1'); render()"); pg.wait_for_timeout(300); pg.click('[data-act="tab"][data-v="asis"]'); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('RH2: sin ubicación del local avisa y no muestra botones', 'aún no configuró su ubicación' in t and pg.locator('[data-act="asis-marcar"]').count()==0)
a2=dict(ASIS); a2['geo']=False
e=run({'email':'u','role':'','db':db_roles(caja=False),'asis':a2},RH2,LS_ANA); print('ERR RH2',e)
def RH3(pg):
    pg.evaluate("RRHH_LOCALES.push('L1'); render()"); pg.wait_for_timeout(300); pg.click('[data-act="tab"][data-v="garz"]'); pg.wait_for_timeout(600)
    t=pg.inner_text('#app')
    check('RH3: la administradora ve quién entró tarde', 'Ana' in t and '12 min tarde' in t)
    check('RH3: ve lo que falta para que RRHH funcione', 'ubicación del local' in t and 'sin turnos esta semana' in t and 'sin sueldo' in t)
    check('RH3: la administradora no tiene la pestaña Mi asistencia', pg.locator('[data-act="tab"][data-v="asis"]').count()==0)
PANEL={'ok':True,'activos':2,'hoy':[{'nombre':'Ana','turno':'Mañana','inicio':'07:00','fin':'15:00','entrada':'07:12','salida':None,'atraso':12,'tolerancia':5},{'nombre':'Beto','turno':'Tarde','inicio':'14:00','fin':'22:00','entrada':None,'salida':None,'atraso':None,'tolerancia':5}],'falta':{'ubicacion':True,'sin_rut':['Beto'],'sin_sueldo':['Ana','Beto'],'sin_turno_semana':['Beto']}}
e=run({'email':'u','role':'','db':db_roles(),'panel':PANEL},RH3,LS_ADM); print('ERR RH3',e)

# ---- 047: encargos de torta que deja el asistente de WhatsApp ----
def ws_db():
    d=tt_db(); d['resto_tortas']=[]; d['resto_tortas_abonos']=[]
    d['resto_wa_solicitudes']=[{'id':'W1','local_id':'L1','tipo':'torta','telefono':'56911112222','nombre':'Pía Rojas','descripcion':'Torta de chocolate 15 personas','entrega_at':'2027-01-10T18:00:00Z','nota':'Sin nueces','estado':'nueva','created_at':iso(30)},
                                {'id':'W2','local_id':'L1','tipo':'torta','telefono':'56933334444','nombre':'Juan','descripcion':'Torta tres leches','entrega_at':None,'nota':None,'estado':'nueva','created_at':iso(20)}]
    return d
def WS1(pg):
    pg.click('[data-act="tab"][data-v="tortas"]'); pg.wait_for_timeout(500)
    t=pg.inner_text('#app')
    check('WS1: se ven los encargos pedidos por WhatsApp', 'Encargos pedidos por WhatsApp (2)' in t and 'Pía Rojas' in t and 'Sin nueces' in t)
    pg.click('[data-act="wsol-pasar"][data-id="W1"]'); pg.wait_for_timeout(300)
    check('WS1: "Pasar a encargo" llena el formulario', pg.input_value('#tn')=='Pía Rojas' and pg.input_value('#td')=='Torta de chocolate 15 personas' and pg.input_value('#tt')=='56911112222')
    pg.fill('#tp','30000'); pg.click('[data-act="tqcrear"]'); pg.wait_for_timeout(500)
    db=pg.evaluate('window.__DB')
    check('WS1: al guardar se crea la torta y la solicitud queda atendida', len(db['resto_tortas'])==1 and [s['estado'] for s in db['resto_wa_solicitudes'] if s['id']=='W1']==['atendida'])
    pg.on('dialog',lambda x:x.accept())
    pg.click('[data-act="wsol-desc"][data-id="W2"]'); pg.wait_for_timeout(400)
    db=pg.evaluate('window.__DB')
    check('WS1: descartar no crea torta y saca el pedido de la lista', len(db['resto_tortas'])==1 and [s['estado'] for s in db['resto_wa_solicitudes'] if s['id']=='W2']==['descartada'] and 'Encargos pedidos por WhatsApp' not in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':ws_db()},WS1); print('ERR WS1',e)

# ---- Caja por voz (voz.js + resto-voz) ----
# Micrófono y voz falsos: cada vez que se escucha, el navegador "oye" la siguiente frase de window.__FRASES; hablar termina al tiro.
VOZ_MOCK = """
window.__FRASES=[]; window.__DICHO=[];
class FakeSR{ constructor(){ this.lang=''; } start(){ const t=window.__FRASES.shift(); setTimeout(()=>{ if(t!==undefined&&t!==null&&this.onresult){ const r=[{0:{transcript:t},isFinal:true,length:1}]; this.onresult({resultIndex:0,results:r}); } if(this.onend) this.onend(); },60); } abort(){} stop(){} }
window.SpeechRecognition=FakeSR; window.webkitSpeechRecognition=FakeSR;
const _ss={ speak(u){ window.__DICHO.push(u.text); setTimeout(()=>u.onend&&u.onend(),10); }, cancel(){}, getVoices(){ return []; }, onvoiceschanged:null };
Object.defineProperty(window,'speechSynthesis',{value:_ss,configurable:true});
window.SpeechSynthesisUtterance=function(t){ this.text=t; };
"""
def voz_db():
    d=base_db()
    d['resto_comandas']=[{'id':'v1','local_id':'L1','mesa':3,'items':[{'n':'Café','q':2,'p':2500},{'n':'Torta','q':1,'p':4000}],'nota':'','estado':'entregado','garzon':'Ana','created_at':iso(30),'cerrada':False}]
    return d
VOZ_RESP={
  'cobra la mesa 3 con tarjeta':{'accion':'cobrar','mesa':3,'metodo':'Tarjeta','recibido':None,'sin_propina':False,'aclaracion':''},
  'cobra la 3 en efectivo paga con 20 lucas':{'accion':'cobrar','mesa':3,'metodo':'Efectivo','recibido':20000,'sin_propina':False,'aclaracion':''},
  'cuanto debe la 3':{'accion':'consultar','mesa':3,'metodo':None,'recibido':None,'sin_propina':False,'aclaracion':''},
  'cobra la mesa 3':{'accion':'cobrar','mesa':3,'metodo':None,'recibido':None,'sin_propina':False,'aclaracion':''},
}
def habla(pg,*frases):
    pg.evaluate('f=>{window.__FRASES.push(...f)}',list(frases)); pg.click('#vz-btn'); pg.wait_for_timeout(900)
def nuevas(pg): return [c for c in pg.evaluate('window.__DB')['resto_cuentas'] if c.get('mesa')==3]

def VZ1(pg):
    check('VZ1: aparece el micrófono para quien cobra', pg.locator('#vz-btn').is_visible())
    habla(pg,'cobra la mesa 3 con tarjeta','sí')
    dicho=' '.join(pg.evaluate('window.__DICHO'))
    check('VZ1: confirma en voz alta antes de cobrar', '¿Cobro Mesa 3 por' in dicho and 'con tarjeta' in dicho and 'con propina' in dicho)
    pg.wait_for_timeout(1800)
    cu=nuevas(pg); db=pg.evaluate('window.__DB')
    check('VZ1: con el "sí" queda cobrada con tarjeta por el flujo normal', len(cu)==1 and cu[0]['metodo']=='Tarjeta' and cu[0]['total']==9000 and cu[0]['propina']==900)
    check('VZ1: la mesa queda cerrada y avisa "Listo"', [c['cerrada'] for c in db['resto_comandas'] if c['id']=='v1']==[True] and 'Listo, Mesa 3 cobrada' in ' '.join(pg.evaluate('window.__DICHO')))
    req=VOZ_REQ[-1]['body']
    check('VZ1: a la IA solo se le manda la frase y las mesas abiertas', req.get('texto')=='cobra la mesa 3 con tarjeta' and [m['n'] for m in req.get('mesas',[])]==[3] and req['mesas'][0]['t']==9000)
e=run({'email':'dueno@sp.cl','role':'','db':voz_db(),'voz':VOZ_RESP},VZ1,VOZ_MOCK); print('ERR VZ1',e)

def VZ2(pg):
    habla(pg,'cobra la 3 en efectivo paga con 20 lucas','no, espera')
    dicho=' '.join(pg.evaluate('window.__DICHO'))
    check('VZ2: dice el vuelto en la pregunta', 'Paga con 20.000 pesos, el vuelto es 10.100 pesos' in dicho)
    check('VZ2: con "no" no se cobra nada y el cobro queda en pantalla', len(nuevas(pg))==0 and 'Cerrar cuenta' in pg.inner_text('#app') and 'No cobré nada' in dicho)
    pg.click('[data-vz="cerrar"]'); pg.wait_for_timeout(200)
    habla(pg,'cuanto debe la 3')
    dicho=pg.evaluate('window.__DICHO')[-1]
    check('VZ2: consulta lo que debe la mesa', 'debe 9.000 pesos' in dicho and '2 Café' in dicho and 'Ana' in dicho)
e=run({'email':'dueno@sp.cl','role':'','db':voz_db(),'voz':VOZ_RESP},VZ2,VOZ_MOCK); print('ERR VZ2',e)

def VZ3(pg):
    habla(pg,'cobra la mesa 3','eh no sé')
    dicho=' '.join(pg.evaluate('window.__DICHO'))
    check('VZ3: si no dijo cómo paga, lo pregunta', 'efectivo, tarjeta o transferencia' in dicho and pg.locator('[data-vz="m"]').count()==3)
    pg.click('[data-vz="m"][data-m="Efectivo"]'); pg.wait_for_timeout(500)
    pg.evaluate('window.__FRASES.length=0')
    check('VZ3: tras elegir efectivo pide confirmar con botones', pg.locator('[data-vz="si"]').count()==1 and len(nuevas(pg))==0)
    pg.click('[data-vz="si"]'); pg.wait_for_timeout(900)
    cu=nuevas(pg)
    check('VZ3: el botón "Sí, cobrar" cobra en efectivo', len(cu)==1 and cu[0]['metodo']=='Efectivo')
e=run({'email':'dueno@sp.cl','role':'','db':voz_db(),'voz':VOZ_RESP},VZ3,VOZ_MOCK); print('ERR VZ3',e)

def VZ4(pg):
    check('VZ4: un garzón sin caja no ve el micrófono', not pg.locator('#vz-btn').is_visible())
e=run({'email':'u','role':'','db':db_roles(caja=False)},VZ4,VOZ_MOCK+LS_ANA); print('ERR VZ4',e)
def VZ5(pg):
    pg.click('[data-act="tab"][data-v="cocina"]'); pg.wait_for_timeout(1000)
    check('VZ5: en Cocina no aparece el micrófono', not pg.locator('#vz-btn').is_visible())
e=run({'email':'dueno@sp.cl','role':'','db':voz_db()},VZ5,VOZ_MOCK); print('ERR VZ5',e)
def VZ6(pg):
    pg.wait_for_timeout(1000)
    check('VZ6: sin micrófono compatible en el navegador, no hay botón', pg.locator('#vz-btn').count()==0)
e=run({'email':'dueno@sp.cl','role':'','db':voz_db()},VZ6,"delete window.SpeechRecognition; delete window.webkitSpeechRecognition;"); print('ERR VZ6',e)

# --- TV: pantalla de pedidos listos para la tele del local
def tv_db():
    db=base_db()
    db['resto_comandas']=[
     {'id':'t1','local_id':'L1','mesa':0,'items':[{'n':'Sándwich','q':1,'p':4000,'e':'cocina'}],'nota':'Juan','estado':'listo','garzon':'','created_at':iso(10),'cerrada':False},
     {'id':'t2','local_id':'L1','mesa':5,'items':[{'n':'Lasaña','q':2,'p':6000,'e':'cocina'}],'nota':'','estado':'listo','garzon':'Ana','created_at':iso(12),'cerrada':False},
     {'id':'t3','local_id':'L1','mesa':1003,'items':[{'n':'Torta','q':1,'p':9000,'e':'cocina'}],'nota':'','estado':'preparando','garzon':'','created_at':iso(5),'cerrada':False},
     {'id':'t4','local_id':'L1','mesa':2,'items':[{'n':'Café','q':1,'p':2500,'e':'cafeteria'}],'nota':'','estado':'entregado','garzon':'Ana','created_at':iso(40),'cerrada':False}]
    db['resto_pedidos']=[{'id':'p3','local_id':'L1','num':1003,'tipo':'llevar','cliente':'María','cerrado':False}]
    return db
LS_TV="localStorage.setItem('pr-tv', JSON.stringify({lid:'L1'}));"
def TV(pg):
    pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('TV: muestra la pantalla de pedidos (Mostrador / Mesas)', 'Mostrador' in t and 'Mesas' in t)
    check('TV: mostrador listo con el nombre de la nota', 'Juan' in t)
    check('TV: mesa lista con su garzón', 'Mesa 5' in t and 'Ana' in t and 'Lasaña' in t)
    check('TV: para llevar en preparación con número', 'preparando' in t.lower() and '#3' in t)
    check('TV: una cafetería vieja de mesa no aparece al abrir la pantalla', 'Mesa 2' not in t)
    check('TV: botón para activar sonido', pg.locator('[data-act="tvon"]').count()==1)
    check('TV: sin pestañas ni datos de caja', pg.locator('[data-act="tab"]').count()==0)
    pg.click('[data-act="tvon"]'); pg.wait_for_timeout(200)
    pg.evaluate("(()=>{window.__DB.resto_comandas.push({id:'t9',local_id:'L1',mesa:7,items:[{n:'Pie de limón',q:1,p:3000,e:'cocina'}],nota:'',estado:'pendiente',garzon:'Ana',created_at:new Date().toISOString(),cerrada:false});})()")
    pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('TV: pedido nuevo de mesa avisa "se está preparando"', 'Mesa 7' in t and 'se está preparando' in t.lower())
    pg.evaluate("TVCUR=null; tvSiguiente(); render()"); pg.wait_for_timeout(200)
    check('TV: la mesa queda en la lista Se está preparando', 'Mesa 7' in pg.inner_text('.tv-cols'))
    pg.evaluate("(()=>{const c=window.__DB.resto_comandas.find(x=>x.id==='t3'); c.estado='listo';})()")
    pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(400)
    t=pg.inner_text('#app')
    check('TV: al quedar listo un pedido sale el aviso grande', 'Tu pedido está listo' in t and '#3' in t)
    pg.evaluate("TVQ.length=0; TVCUR=null; render()"); pg.wait_for_timeout(200)
    pg.evaluate("(()=>{window.__DB.resto_comandas.find(x=>x.id==='t2').estado='entregado';})()")
    pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(400)
    check('TV: lo entregado desaparece', 'Lasaña' not in pg.inner_text('#app'))
    pg.evaluate("window.confirm=()=>true"); pg.click('[data-act="tvsalir"]'); pg.wait_for_timeout(300)
    check('TV: Salir vuelve a Resto normal', pg.locator('[data-act="tab"]').count()>0 and pg.evaluate("localStorage.getItem('pr-tv')") is None)
e=run({'email':'dueno@sp.cl','role':'','db':tv_db()},TV,LS_TV,{'width':1280,'height':720}); print('ERR TV',e)
def TV2(pg):
    pg.evaluate("(()=>{window.__DB.resto_comandas=[]; })()"); pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(300)
    check('TV2: sin pedidos muestra la carta y el aviso', 'aparecerá aquí' in pg.inner_text('#app'))
e=run({'email':'dueno@sp.cl','role':'','db':tv_db()},TV2,LS_TV); print('ERR TV2',e)
def TV3(pg):
    t=pg.inner_text('#app')
    check('TV3: con PIN, "¿Quién eres?" ofrece la Pantalla del local', 'Pantalla del local' in t)
    pg.click('[data-act="qsel"][data-k="tv"]'); pg.wait_for_timeout(300)
    check('TV3: entra a la pantalla sin PIN', pg.locator('.tv').count()==1)
e=run({'email':'u','role':'','db':db_roles()},TV3); print('ERR TV3',e)

def TV4(pg):
    r=pg.evaluate("""[ytParse('https://www.youtube.com/watch?v=jfKfPfyJRdk'), ytParse('youtu.be/jfKfPfyJRdk'), ytParse('https://youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG'), ytParse('https://www.youtube.com/live/jfKfPfyJRdk?si=1'), ytParse('https://evil.com/watch?v=jfKfPfyJRdk'), ytParse('hola')]""")
    check('TV4: entiende links de video, youtu.be, lista y live', r[0]['v']=='jfKfPfyJRdk' and r[1]['v']=='jfKfPfyJRdk' and r[2]['l'].startswith('PLx0') and r[3]['v']=='jfKfPfyJRdk')
    check('TV4: rechaza links que no son de YouTube', r[4] is None and r[5] is None)
    pg.click('[data-act="tab"][data-v="carta"]'); pg.wait_for_timeout(300)
    pg.fill('#tvmus-url','https://www.youtube.com/watch?v=jfKfPfyJRdk'); pg.click('[data-act="tvmusguardar"]'); pg.wait_for_timeout(400)
    loc=pg.evaluate("window.__DB.resto_locales[0]")
    check('TV4: la administradora guarda el link de YouTube', loc.get('tv_musica')=='https://www.youtube.com/watch?v=jfKfPfyJRdk')
    pg.fill('#tvmus-url','https://otro.com/x'); pg.click('[data-act="tvmusguardar"]'); pg.wait_for_timeout(300)
    check('TV4: un link que no es de YouTube no se guarda', pg.evaluate("window.__DB.resto_locales[0].tv_musica")=='https://www.youtube.com/watch?v=jfKfPfyJRdk')
e=run({'email':'dueno@sp.cl','role':'','db':base_db()},TV4); print('ERR TV4',e)
def TV5(pg):
    pg.click('[data-act="tvon"]'); pg.wait_for_timeout(3200)
    check('TV5: con link de YouTube aparece el mini reproductor y no el piano', pg.locator('#tv-yt').count()==1 and not pg.evaluate("!!TVM.t"))
    pg.click('[data-act="tvmus"]'); pg.wait_for_timeout(300)
    check('TV5: el botón ♪ apaga la música de YouTube', pg.locator('#tv-yt').count()==0)
db5=tv_db(); db5['resto_locales'][0]['tv_musica']='https://www.youtube.com/watch?v=jfKfPfyJRdk'
e=run({'email':'dueno@sp.cl','role':'','db':db5},TV5,LS_TV); print('ERR TV5',[x for x in e if 'youtube' not in x.lower() and 'ERR_' not in x])

# Reproductor de YouTube simulado: cuenta cuántos reproductores se crean y qué videos se cargan
YT_FAKE="""window.__YTN=0;window.__YTL=[];window.YT={Player:function(id,o){window.__YTN++;var me=this;me.st=-1;me.o=o;
 me.loadVideoById=function(v){window.__YTL.push('v:'+v);me.st=1;};me.loadPlaylist=function(x){window.__YTL.push('l:'+x.list);me.st=1;};
 me.setVolume=function(){};me.setLoop=function(){};me.setShuffle=function(){};me.playVideo=function(){};me.seekTo=function(){};me.nextVideo=function(){window.__YTL.push('next');};
 me.getPlayerState=function(){return me.st;};me.destroy=function(){};window.__YTP=me;setTimeout(function(){o.events.onReady({target:me});},50);}};"""
def TV5b(pg):
    pg.click('[data-act="tvon"]'); pg.wait_for_timeout(3000)
    check('TV5b: se crea un reproductor de YouTube', pg.evaluate("window.__YTN")==1)
    pg.evaluate("window.__DB.resto_locales[0].tv_musica='https://youtu.be/AAAAAAAAAAA'"); pg.evaluate("cargar()"); pg.wait_for_timeout(500)
    check('TV5b: al cambiar la música se reutiliza el mismo reproductor (no queda bloqueado)', pg.evaluate("window.__YTN")==1 and 'v:AAAAAAAAAAA' in pg.evaluate("window.__YTL"))
    pg.evaluate("window.__DB.resto_locales[0].tv_musica='https://youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG'"); pg.evaluate("cargar()"); pg.wait_for_timeout(500)
    check('TV5b: también cambia a una lista sin crear otro reproductor', pg.evaluate("window.__YTN")==1 and any(x.startswith('l:PLx0') for x in pg.evaluate("window.__YTL")))
    pg.evaluate("window.__DB.resto_locales[0].tv_musica='https://youtu.be/BBBBBBBBBBB'"); pg.evaluate("cargar()"); pg.wait_for_timeout(300)
    pg.evaluate("window.__YTP.o.events.onError({data:150})"); pg.wait_for_timeout(300)
    check('TV5b: un video que no se deja poner fuera de YouTube vuelve al piano', pg.locator('#tv-yt').count()==0 and pg.evaluate("!!TVM.t"))
    pg.evaluate("cargar()"); pg.wait_for_timeout(300)
    check('TV5b: no reintenta el video malo cada vez que recarga los datos', pg.locator('#tv-yt').count()==0)
    pg.evaluate("window.__DB.resto_locales[0].tv_musica='https://youtu.be/CCCCCCCCCCC'"); pg.evaluate("cargar()"); pg.wait_for_timeout(400)
    check('TV5b: con un link nuevo vuelve YouTube', pg.locator('#tv-yt').count()==1 and not pg.evaluate("!!TVM.t"))
    pg.evaluate("window.__YTP.st=2; TVY.pide=true; render()"); pg.wait_for_timeout(200)
    check('TV5b: si quedó sin sonar aparece "Presiona OK para que suene la música"', pg.locator('[data-act="tvytok"]').count()==1)
    n=pg.evaluate("window.__YTN"); pg.click('[data-act="tvytok"]'); pg.wait_for_timeout(300)
    check('TV5b: el OK vuelve a crear el reproductor y quita el aviso', pg.evaluate("window.__YTN")==n+1 and pg.locator('[data-act="tvytok"]').count()==0)
e=run({'email':'dueno@sp.cl','role':'','db':db5},TV5b,(LS_TV or '')+';'+YT_FAKE); print('ERR TV5b',[x for x in e if 'youtube' not in x.lower() and 'ERR_' not in x])

LS_ANA_TV=None
def TV6(pg):
    t=pg.inner_text('#app')
    check('TV6: el garzón ve el botón Música de la tele en Mesas', pg.locator('[data-act="tvmusabrir"]').count()==1)
    pg.click('[data-act="tvmusabrir"]'); pg.wait_for_timeout(200)
    pg.fill('#tvmus-g','https://youtu.be/jfKfPfyJRdk'); pg.click('[data-act="tvmusgg"]'); pg.wait_for_timeout(400)
    check('TV6: el garzón guarda la música desde su celular', pg.evaluate("window.__DB.resto_locales[0].tv_musica")=='https://youtu.be/jfKfPfyJRdk' and ['resto_tv_musica_set',{'p_url':'https://youtu.be/jfKfPfyJRdk'}] in pg.evaluate("window.__RPC"))
    pg.click('[data-act="tvmusabrir"]'); pg.wait_for_timeout(200)
    check('TV6: muestra quién la puso', 'que puso Ana' in pg.inner_text('#app'))
db6=db_roles(); db6['resto_locales'][0]['tv_musica']=None
e=run({'email':'u','role':'','db':db6},TV6,LS_ANA,{'width':390,'height':800}); print('ERR TV6',e)
def TV7(pg):
    check('TV7: la cocina no ve el botón de música', pg.locator('[data-act="tvmusabrir"]').count()==0 and 'cocina' in pg.inner_text('#app').lower())
e=run({'email':'u','role':'','db':db6},TV7,"localStorage.setItem('pr-cocina', JSON.stringify({lid:'L1',quien:'Cocina'}));"); print('ERR TV7',e)
def TV8(pg):
    pg.evaluate("window.__HABLA=[]; Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:()=>[{lang:'es-CL'}],speak:u=>window.__HABLA.push(u.text),cancel(){}}}); window.SpeechSynthesisUtterance=function(t){this.text=t;}")
    pg.click('[data-act="tvon"]'); pg.wait_for_timeout(300)
    pg.evaluate("(()=>{['t1','t2'].forEach(id=>{window.__DB.resto_comandas.find(x=>x.id===id).estado='entregado';}); window.__DB.resto_comandas.push({id:'a1',local_id:'L1',mesa:4,items:[{n:'Pie',q:1,p:3000,e:'cocina'}],nota:'',estado:'listo',garzon:'Ana',created_at:new Date().toISOString(),cerrada:false},{id:'a2',local_id:'L1',mesa:6,items:[{n:'Kuchen',q:1,p:3000,e:'cocina'}],nota:'',estado:'listo',garzon:'',created_at:new Date().toISOString(),cerrada:false});})()")
    pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(2200)
    t=pg.inner_text('#app')
    check('TV8: dos mesas listas a la vez: anuncia la primera y deja la otra en fila', ('Mesa 4' in t or 'Mesa 6' in t) and '+1 más' in t)
    pg.evaluate("TVCUR.hasta=0"); pg.wait_for_timeout(3200)
    h=pg.evaluate("window.__HABLA")
    check('TV8: la voz anuncia las dos mesas', any('Mesa 4' in x and 'listo' in x for x in h) and any('Mesa 6' in x for x in h))
    pg.click('[data-act="tvvoz"]'); pg.wait_for_timeout(200)
    check('TV8: botón para apagar la voz', 'Voz: no' in pg.inner_text('.tv-bts'))
e=run({'email':'dueno@sp.cl','role':'','db':tv_db()},TV8,LS_TV,{'width':1280,'height':720}); print('ERR TV8',e)
def TV9(pg):
    pg.evaluate("window.__HABLA=[]; Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{getVoices:()=>[{lang:'es-CL'}],speak:u=>window.__HABLA.push(u.text),cancel(){}}}); window.SpeechSynthesisUtterance=function(t){this.text=t;}")
    pg.click('[data-act="tvon"]'); pg.wait_for_timeout(300)
    mk="(id,mesa,e)=>window.__DB.resto_comandas.push({id,local_id:'L1',mesa,items:[{n:'Café',q:1,p:2500,e}],nota:'',estado:e==='cafeteria'?'entregado':'pendiente',garzon:'Ana',created_at:new Date().toISOString(),cerrada:False})".replace('False','false')
    # 1) mesa pide solo cafetería -> se anuncia
    pg.evaluate("("+mk+")('k1',9,'cafeteria')"); pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(1500)
    t=pg.inner_text('#app')
    check('TV9: una mesa que pide solo cafetería se anuncia', 'Mesa 9' in t and 'se está preparando' in t.lower())
    pg.evaluate("TVCUR.hasta=0"); pg.wait_for_timeout(1500)
    check('TV9: la voz la anuncia', any('Mesa 9' in x for x in pg.evaluate("window.__HABLA")))
    # 2) mostrador solo cafetería -> no se anuncia
    pg.evaluate("("+mk+")('k2',0,'cafeteria')"); pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(1500)
    pg.evaluate("TVCUR=null; tvSiguiente(); render()"); pg.wait_for_timeout(300)
    check('TV9: mostrador con solo cafetería NO se anuncia', len(pg.evaluate("TVQ.concat(TVCUR?[TVCUR]:[]).filter(x=>/mostrador/i.test(x.voz)).map(x=>x.voz)"))==0 and not any('mostrador' in x.lower() for x in pg.evaluate("window.__HABLA")))
    # 3) mostrador con cocina -> sí
    pg.evaluate("("+mk+")('k3',0,'cocina')"); pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(1500)
    check('TV9: mostrador con cosas de cocina sí se anuncia', any('mostrador' in x.lower() and 'preparando' in x for x in pg.evaluate("window.__HABLA")) or 'mostrador' in pg.evaluate("JSON.stringify([TVCUR,TVQ])").lower())
    # 4) para llevar con cafetería -> sí
    pg.evaluate("TVQ.length=0; TVCUR=null"); pg.evaluate("window.__HABLA.length=0")
    pg.evaluate("("+mk+")('k4',1003,'cafeteria')"); pg.evaluate("cargar().then(render)"); pg.wait_for_timeout(1500)
    check('TV9: para llevar con cafetería se anuncia', any('Pedido número 3' in x for x in pg.evaluate("window.__HABLA")) or 'Pedido número 3' in pg.evaluate("JSON.stringify([TVCUR,TVQ])"))
e=run({'email':'dueno@sp.cl','role':'','db':tv_db()},TV9,LS_TV,{'width':1280,'height':720}); print('ERR TV9',e)
# --- MOVIL: nada se sale del ancho, el menú queda fijo abajo y los filtros encuentran mesas y productos
def movil_db():
    d=db_roles(); d['resto_menu'][0].update(nombre='Coca cola zero lata mini 220 ml',codigo='7801610220108')
    d['resto_menu']+=[dict(id='mm%d'%i,local_id='L1',nombre='Producto de prueba largo %d'%i,categoria='Bebidas',precio=1500,activo=True,estacion='cafeteria',stock=None,stock_min=0,codigo='78016102%05d'%i) for i in range(20)]
    d['resto_comandas']=[{'id':'c9','local_id':'L1','mesa':7,'items':[{'n':'Torta','q':1,'p':3000}],'nota':'','estado':'pendiente','garzon':'Ana','created_at':iso(5),'cerrada':False}]
    return d
def MOV(pg):
    W=pg.viewport_size['width']; Hh=pg.viewport_size['height']; malas=[]
    for t in pg.evaluate("misTabs()"):
        pg.evaluate("t=>{S.view=t;S.mesa=null;S.mos=false;render()}",t); pg.wait_for_timeout(60)
        if t=='carta': pg.evaluate("S.rol='ingeniero';render();S.rol='admin'")
        if pg.evaluate("document.getElementById('app').scrollWidth")>W: malas.append(t)
    check(f'MOVIL {W}: ninguna pestaña se sale del ancho {malas}', not malas)
    pg.evaluate("S.view='carta';render()"); fijo=[]
    for y in (0,300,900):
        pg.evaluate("y=>document.getElementById('app').scrollTop=y",y); pg.wait_for_timeout(60)
        fijo.append(pg.evaluate("[document.querySelector('.bnav').getBoundingClientRect().bottom,document.querySelector('header').getBoundingClientRect().top,scrollY]"))
    check(f'MOVIL {W}: menú abajo y encabezado arriba no se mueven al desplazar', all(abs(a-Hh)<1 and abs(b)<1 and c==0 for a,b,c in fijo))
    pg.evaluate("render()"); check(f'MOVIL {W}: al refrescar se conserva la posición', pg.evaluate("document.getElementById('app').scrollTop")==900)
    pg.click('.bnav [data-v="mesas"]'); pg.wait_for_timeout(150)
    check(f'MOVIL {W}: cambiar de pestaña parte desde arriba', pg.evaluate("document.getElementById('app').scrollTop")==0)
    pg.click('[data-act="mfil"][data-v="ocupadas"]'); pg.wait_for_timeout(100)
    check(f'MOVIL {W}: filtro de mesas ocupadas', pg.locator('.gmesas .mesa').count()==1)
    pg.click('[data-act="mfil"][data-v=""]'); pg.fill('#q-mesa','ana'); pg.wait_for_timeout(100)
    check(f'MOVIL {W}: busca mesa por garzón', pg.locator('.gmesas .mesa').count()==1)
    pg.fill('#q-mesa','7'); pg.wait_for_timeout(100); pg.click('.gmesas .mesa'); pg.wait_for_timeout(150)
    pg.click('[data-act="catsel"][data-v="Pasteles"]'); pg.wait_for_timeout(100)
    check(f'MOVIL {W}: categoría deja solo sus productos', pg.locator('[data-act="inc"]').count()==1)
    pg.click('[data-act="inc"]'); pg.wait_for_timeout(100)
    check(f'MOVIL {W}: barra Ver pedido', pg.locator('.irped').is_visible() and '1 producto ' in pg.inner_text('.irped'))
for w in (320,390):
    e=run({'email':'u','role':'','db':movil_db()},MOV,LS_ADM2,{'width':w,'height':760}); print('ERR MOVIL',e)
# ---- Pedidos por voz ----
def vp_db(caja=False):
    d=db_roles(caja=caja)
    M=lambda i,n,e,s=None,on=True: dict(id=i,local_id='L1',nombre=n,categoria='Carta',precio=2000,activo=on,estacion=e,stock=s,stock_min=0,codigo='')
    d['resto_menu']=[M('am','Café americano','cafeteria'),M('bl','Barros luco','cocina'),M('tm','Torta manjar','cocina',1),M('tl','Torta tres leches','cocina')]
    d['resto_comandas']=[{'id':'o1','local_id':'L1','mesa':9,'items':[{'n':'Barros luco','q':1,'p':2000}],'nota':'','estado':'pendiente','garzon':'Beto','created_at':iso(9),'cerrada':False}]
    return d
P=lambda dijo,q,ids,nota='': {'dijo':dijo,'q':q,'ids':ids,'nota':nota}
PED=lambda mesa,*ps: {'accion':'pedir','mesa':mesa,'productos':list(ps),'metodo':None,'recibido':None,'sin_propina':False,'aclaracion':''}
VP_RESP={
 'completo':PED(5,P('cafés',2,['am']),P('barros luco',1,['bl'],'sin tomate')),
 'dudosa':PED(5,P('torta',1,['tm','tl'])),
 'sin mesa':PED(None,P('café',1,['am'])),
 'ajena':PED(9,P('café',1,['am'])),
 'faltan':PED(5,P('café',1,['am']),P('sushi',1,[]),P('torta manjar',3,['tm'])),
 'cobra':{'accion':'cobrar','mesa':9,'metodo':'Tarjeta','recibido':None,'sin_propina':False,'aclaracion':''},
}
VPON="localStorage.setItem('pr-voz-ped','1');"
def coms(pg,m=5): return [c for c in pg.evaluate('window.__DB')['resto_comandas'] if c.get('mesa')==m and c.get('id')!='o1']
def dichos(pg): return ' '.join(pg.evaluate('window.__DICHO'))
def vp(fn,ls=None,db=None):
    e=run({'email':'u','role':'','db':db or vp_db(),'voz':VP_RESP},fn,VOZ_MOCK+(VPON+LS_ANA if ls is None else ls),{'width':390,'height':800}); print('ERR',fn.__name__,e)
def VP1(pg):
    check('VP1: garzón sin caja ve el micrófono en un equipo activado', pg.locator('#vz-btn').is_visible())
    habla(pg,'completo'); pg.wait_for_timeout(500)
    check('VP1: sin confirmar no se envía nada', len(coms(pg))==0 and pg.locator('[data-vz="psi"]').count()==1)
    check('VP1: lee mesa, cantidades y nota', 'Mesa 5: 1 Barros luco, 2 Café americano. Nota: Barros luco: sin tomate. ¿Lo envío?' in dichos(pg))
    pg.click('[data-vz="psi"]'); pg.wait_for_timeout(1200); c=coms(pg)
    check('VP1: al confirmar sale una comanda a cocina y otra a cafetería', sorted((x['items'][0]['e'],x['items'][0]['q'],x['estado']) for x in c)==[('cafeteria',2,'entregado'),('cocina',1,'pendiente')])
    check('VP1: queda a nombre del garzón y con la nota', all(x['garzon']=='Ana' and 'sin tomate' in x['nota'] for x in c))
    b=VOZ_REQ[-1]['body']; check('VP1: pide a la IA en modo pedidos con las mesas del local', b.get('pedidos') is True and any(m['n']==5 for m in b['todas']))
vp(VP1)
def VP2(pg):
    habla(pg,'completo','sí envíalo'); pg.wait_for_timeout(1800); check('VP2: "sí" hablado envía una sola vez', len(coms(pg))==2)
vp(VP2)
def VP3(pg):
    habla(pg,'completo','no'); pg.wait_for_timeout(900)
    check('VP3: con "no" no se envía y queda en pantalla', len(coms(pg))==0 and pg.evaluate('S.cart')=={'am':2,'bl':1} and pg.evaluate('S.mesa')==5)
vp(VP3)
def VP4(pg):
    habla(pg,'dudosa'); pg.wait_for_timeout(300)
    check('VP4: si hay varias tortas pregunta cuál', '¿Cuál torta?' in dichos(pg) and pg.locator('[data-vz="op"]').count()==3)
    pg.click('[data-vz="op"][data-id="tl"]'); pg.wait_for_timeout(700)
    check('VP4: usa la que se tocó', pg.evaluate('S.cart')=={'tl':1})
vp(VP4)
def VP5(pg):
    habla(pg,'dudosa','la de tres leches','sí'); pg.wait_for_timeout(1800); c=coms(pg)
    check('VP5: la duda también se responde hablando', len(c)==1 and c[0]['items'][0]['n']=='Torta tres leches')
vp(VP5)
def VP6(pg):
    habla(pg,'sin mesa','la siete','sí'); pg.wait_for_timeout(1800)
    check('VP6: si falta la mesa la pregunta', '¿Para qué mesa?' in dichos(pg) and len(coms(pg,7))==1)
vp(VP6)
def VP7(pg):
    habla(pg,'ajena'); pg.wait_for_timeout(700)
    check('VP7: no deja pedir en la mesa de otro garzón', len(coms(pg,9))==0 and 'la atiende Beto' in dichos(pg))
    n0=len(pg.evaluate('window.__DB')['resto_cuentas']); habla(pg,'cobra'); check('VP7: garzón sin caja no puede cobrar por voz', 'Tú no puedes cobrar' in dichos(pg) and len(pg.evaluate('window.__DB')['resto_cuentas'])==n0)
vp(VP7)
def VP8(pg):
    habla(pg,'faltan'); pg.wait_for_timeout(500); d=dichos(pg)
    check('VP8: avisa lo que no está en la carta y el stock corto', 'no encontré sushi' in d and 'de Torta manjar solo quedan 1' in d and pg.evaluate('S.cart')=={'am':1,'tm':1})
vp(VP8)
def VP9(pg):
    habla(pg,'completo'); pg.wait_for_timeout(400); pg.evaluate("S.cart.am=5;render()"); pg.click('[data-vz="psi"]'); pg.wait_for_timeout(700)
    check('VP9: si el pedido cambió, vuelve a confirmar antes de enviar', len(coms(pg))==0 and 'Cambió el pedido' in dichos(pg))
vp(VP9)
def VP10(pg): check('VP10: sin activar el equipo, el garzón no ve nada nuevo', not pg.locator('#vz-btn').is_visible())
vp(VP10,LS_ANA)
def VP11(pg):
    pg.evaluate("S.view='garz';render()"); pg.wait_for_timeout(300); check('VP11: la administradora no ve el interruptor de prueba', pg.locator('[data-act="vozped"]').count()==0)
    pg.evaluate("S.rol='ingeniero';render()"); pg.click('[data-act="vozped"]'); pg.wait_for_timeout(100)
    check('VP11: el ingeniero lo activa en el equipo', pg.evaluate("localStorage.getItem('pr-voz-ped')")=='1' and 'Desactivar' in pg.inner_text('[data-act="vozped"]'))
vp(VP11,LS_ADM2)
# --- VC: Ventas de hoy calza (caso real Super Pastel 28/12: tarjeta llevaba las propinas y parecía descuadrada)
def VC(pg):
    def cta(i,total,met,**k): return {**{'id':'z'+str(i),'local_id':'L1','mesa':1,'total':total,'propina':0,'propina_efec':0,'propina_tarj':0,'metodo':met,'garzon':'Ana','items':[{'n':'CORTADO CHICO','q':12}],'turno_id':None,'cobrado_por':'Ana','created_at':iso(0)},**k}
    def ver(cs):
        pg.evaluate("""(cs)=>{const n=Date.now(); L().cuentas=cs.map(r=>({id:r.id,mesa:1,total:r.total,propina:r.propina,pe:r.propina_efec,pq:!!r.propina_efec_caja,pt:r.propina_tarj,pef:r.pago_efec||0,metodo:r.metodo,garzon:'Ana',items:r.items,t:n})); L().abonosT=[{id:'a1',tid:'x',m:39990,met:'Tarjeta',pef:0,por:'Cecilia',t:n}]; S.view='caja'; render();}""",cs); pg.wait_for_timeout(300)
        return pg.inner_text('#app'), [[c.strip() for c in r.split('\t')] for r in pg.inner_text('.fp').split('\n') if r.strip()]
    x,f=ver([cta(1,227130,'Tarjeta',propina_tarj=33500),cta(2,176700,'Efectivo',propina_efec=18900,propina_efec_caja=True),cta(3,3000,'Transferencia')])
    fila=lambda k:next(r for r in f if r[0]==k)
    check('VC1: tarjeta separa venta y propina', fila('Tarjeta')==['Tarjeta','$267.120','$33.500','$300.620'])
    check('VC1: efectivo incluye la propina en efectivo', fila('Efectivo')==['Efectivo','$176.700','$18.900','$195.600'])
    check('VC1: el total calza con las tarjetas de arriba', fila('Total')==['Total','$446.820','$52.400','$499.220'] and x.count('$499.220')==2)
    check('VC1: cada ítem trae su explicación', all(k in x for k in ['No incluye propinas','dinero de los garzones','ventas + propinas','cada pago cuenta como una cuenta','÷ 3 cuentas','más unidades vendidas']))
    if os.environ.get('FOTOS'): pg.screenshot(path='/tmp/v%d.png'%pg.viewport_size['width'],full_page=True)
    x,f=ver([cta(1,10000,'Mixto',propina=1000,propina_tarj=500,pago_efec=4000),cta(2,5000,'Mixto',propina=500,pago_efec=5200),cta(3,2000,'Transferencia',propina=200),cta(4,1000,'Efectivo',propina=100,propina_efec=300)])
    num=lambda v:int(v.replace('$','').replace('.',''))
    fs=[r for r in f[1:]]; cu=[r for r in fs if r[0]!='Total']; to=fila('Total')
    check('VC2: con pago mixto, 10% y propina en mano también calza', all(sum(num(r[c]) for r in cu)==num(to[c]) for c in (1,2,3)) and to==['Total','$57.990','$2.600','$60.590'])
    check('VC2: avisa la propina que el garzón recibió en la mano', '$300 los recibió el garzón en la mano' in x)
for vp_ in (None,{'width':390,'height':844}):
    e=run({'email':'u','role':'','db':tt_db()},VC,LS_ADM,vp_); print('ERR VC',e)
# --- TK: tickets de soporte con valor y pago por Mercado Pago
def tk_db():
    d=tt_db(); d['resto_tickets']=[]
    d['resto_ticket_tipos']=[{'id':'p0','nombre':'Error del sistema','descripcion':'Sin costo.','precio':0,'link':None,'activo':True,'orden':1},{'id':'p1','nombre':'Ajuste simple','descripcion':'Cambio chico.','precio':15000,'link':'https://mpago.la/abc123','activo':True,'orden':2},{'id':'p2','nombre':'Función nueva','descripcion':'Se cotiza.','precio':None,'link':None,'activo':True,'orden':3}]
    return d
def tk_abre(pg): pg.evaluate("S.view='soporte';TK.l=null;render()"); pg.wait_for_timeout(500)
def TK1(pg):
    tk_abre(pg); x=pg.inner_text('#app')
    check('TK1: muestra los tipos con su valor', '$15.000' in x and 'Sin costo' in x and 'Se cotiza' in x)
    check('TK1: la administradora no ve la edición de valores', 'Tipos de trabajo y valores' not in x)
    pg.click('[data-tk="tipo"][data-id="p1"]'); check('TK1: el botón de enviar dice el valor', 'Enviar ticket · $15.000' in pg.inner_text('#app'))
    pg.fill('#tk-tit','Cambiar logo'); pg.fill('#tk-det','<b>nuevo</b>')
    if os.environ.get('FOTOS'): pg.screenshot(path='/tmp/tk1-%d.png'%pg.viewport_size['width'],full_page=True)
    pg.click('[data-tk="crear"]'); pg.wait_for_timeout(500)
    a=pg.locator('a:has-text("con Mercado Pago")')
    check('TK1: queda por pagar con el link de Mercado Pago', a.count()==1 and a.get_attribute('href')=='https://mpago.la/abc123' and 'Por pagar' in pg.inner_text('#app'))
    check('TK1: el texto del cliente no se ejecuta como HTML', '<b>nuevo</b>' in pg.inner_text('#app'))
    if os.environ.get('FOTOS'): pg.screenshot(path='/tmp/tk2-%d.png'%pg.viewport_size['width'],full_page=True)
    pg.fill('[id^="tk-ref"]','987654'); pg.click('[data-tk="pague"]'); pg.wait_for_timeout(500)
    check('TK1: al avisar el pago queda confirmando', 'Confirmando pago' in pg.inner_text('#app') and pg.evaluate("window.__DB.resto_tickets[0].pago_ref")=='987654')
for v_ in (None,CEL):
    e=run({'email':'u','role':'','db':tk_db()},TK1,LS_ADM,v_); print('ERR TK1',e)
def TK2(pg):
    pg.evaluate("S.rol='ingeniero'; S.quien='Carlos Oporto'")
    pg.evaluate("window.__DB.resto_tickets.push({id:'k1',num:1,local_id:'L1',tipo:'Función nueva',titulo:'Tarjeta de puntos',detalle:'x',precio:null,link:'javascript:alert(1)',estado:'por_cotizar',created_at:new Date().toISOString()})")
    tk_abre(pg); check('TK2: el ingeniero ve valores y tickets', 'Tipos de trabajo y valores' in pg.inner_text('#app'))
    pg.click('[data-tk="abrir"]'); pg.select_option('#tk-ek1','por_pagar'); pg.fill('#tk-pk1','80.000'); pg.fill('#tk-lk1','https://mpago.la/zz9'); pg.fill('#tk-rk1','Listo en 3 días')
    if os.environ.get('FOTOS'): pg.screenshot(path='/tmp/tk3.png',full_page=True)
    pg.click('[data-tk="gestionar"]'); pg.wait_for_timeout(500)
    k=pg.evaluate("window.__DB.resto_tickets[0]"); check('TK2: guarda valor con punto de miles, link y estado', k['precio']==80000 and k['estado']=='por_pagar' and k['link']=='https://mpago.la/zz9')
    pg.click('[data-tk="teditar"][data-id="p1"]'); pg.fill('#tt-pp1','20000'); pg.click('[data-tk="tguardar"]'); pg.wait_for_timeout(500)
    check('TK2: cambia el valor de un tipo', pg.evaluate("window.__DB.resto_ticket_tipos[1].precio")==20000 and '$20.000' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':tk_db()},TK2,LS_ADM); print('ERR TK2',e)
def TK3(pg):
    pg.evaluate("window.__DB.resto_tickets=[{id:'k1',num:7,local_id:'L1',tipo:'Ajuste simple',titulo:'Logo',detalle:'',precio:15000,link:null,estado:'por_confirmar',pago_ref:'55',created_at:new Date().toISOString()}]")
    pg.click('[data-sp="sub"][data-v="tickets"]'); pg.wait_for_timeout(500); x=pg.inner_text('#app')
    check('TK3: el portal de soporte ve los tickets con el nombre del local', '#7 · Logo' in x and 'Super Pastel' in x and 'Confirmando pago' in x)
d_tk3=tk_db(); d_tk3['resto_miembros']=[]
e=run({'email':'admin@protech.cl','role':'protech_admin','db':d_tk3},TK3); print('ERR TK3',e)
def TK4(pg): tk_abre(pg); check('TK4: sin la migración avisa que no está activada', 'todavía no está activada' in pg.inner_text('#app'))
e=run({'email':'u','role':'','db':tt_db(),'missing':['resto_tickets','resto_ticket_tipos']},TK4,LS_ADM); print('ERR TK4',e)
bad=[n for n,ok in results if not ok]; print('\nRESULT', len(results)-len(bad),'/',len(results),'OK', 'FALLAS:',bad)
