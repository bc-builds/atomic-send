import qrcode from 'qrcode-generator';
import type { Envio, Vista } from '../src/tipos';
import { Fuera, guardado, Web, type Situacion } from './puente';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const crear = <K extends keyof HTMLElementTagNameMap>(que: K, clase = '', texto = '') => { const e = document.createElement(que); e.className = clase; e.textContent = texto; return e; };
const pc = window.ordenador;
const peso = (b: number) => { let i = 0; while (b >= 1000 && i < 4) { b /= 1000; i++; } return `${i && b < 100 ? b.toFixed(1).replace('.', ',') : Math.round(b)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`; };

function avisar(...m: string[]) {
  $('aviso').hidden = !m.length;
  $('aviso').replaceChildren(...m.slice(0, 5).map(t => { const p = crear('p'); p.append(crear('span', '', t)); return p; }));
}
const fallo = (e: unknown) => avisar(e instanceof Error && !(e instanceof TypeError) ? e.message : 'No llego al ordenador. ¿Sigue abierto Atomic Send?');

let vista: Vista | null = null;
const apagados = new Set<string>();   // a quién no mandar: los que se conecten nuevos entran marcados
const destinos = () => vista?.aparatos.filter(a => !apagados.has(a.id)).map(a => a.id) ?? [];

// ---- lista de aparatos ----
const chips = new Map<string, HTMLLabelElement>();
function pintarAparatos(v: Vista) {
  for (const [id, c] of chips) if (!v.aparatos.some(a => a.id === id)) { c.remove(); chips.delete(id); }
  for (const a of v.aparatos) {
    let c = chips.get(a.id);
    if (!c) {
      c = crear('label');
      const i = crear('input'); i.type = 'checkbox'; i.checked = !apagados.has(a.id);
      i.onchange = () => { i.checked ? apagados.delete(a.id) : apagados.add(a.id); avisar(); };
      c.append(i, crear('span'));
      chips.set(a.id, c);
      $('aparatos').append(c);
    }
    c.lastElementChild!.textContent = a.nombre + (a.conectado ? '' : ' · en pausa');
  }
  $('nadie').hidden = v.aparatos.length > 0;
}

// ---- casillas ----
interface Casilla { raiz: HTMLElement; pct: HTMLElement; estado: HTMLElement; linea: HTMLElement; grupo: HTMLElement; botones: string }
const casillas = new Map<string, Casilla>();
const boton = (texto: string, f: () => unknown) => { const b = crear('button', 'accion', texto); b.type = 'button'; b.onclick = async () => { try { avisar(); await f(); } catch (e) { fallo(e); } }; return b; };
const quitar = (id: string) => pc ? pc.quitar(id) : web!.quitar(id);

function lectura(e: Envio): { texto: string; parte: number | null; fin: boolean } {
  if (e.subida === 'fallo') return { texto: e.error ?? 'Se ha cortado.', parte: null, fin: true };
  if (e.subida === 'pasando') return { texto: `${peso(e.subido)} de ${peso(e.bytes)}`, parte: e.bytes ? e.subido / e.bytes : 0, fin: false };
  const van = e.entregas.filter(x => x.estado === 'pasando');
  if (van.length) return { texto: `${peso(e.bytes)} · ${e.mio ? 'bajándolo ' + van.map(x => x.nombre).join(', ') : 'guardando'}`, parte: Math.min(...van.map(x => x.bytes / (e.bytes || 1))), fin: false };
  const faltan = e.entregas.filter(x => x.estado !== 'hecho').map(x => x.nombre), fin = !faltan.length;
  if (e.mio) return { texto: `${peso(e.bytes)} · ${fin ? 'entregado a ' + e.entregas.map(x => x.nombre).join(', ') : 'listo, falta que lo guarde ' + faltan.join(', ')}`, parte: null, fin };
  return { texto: `${peso(e.bytes)} · de ${e.de}${fin ? ' · guardado' : ''}`, parte: null, fin };
}

function pintarEnvio(e: Envio): HTMLElement {
  let c = casillas.get(e.id);
  if (!c) {
    const raiz = crear('article', 'casilla'), pct = crear('p', 'pct'), estado = crear('p', 'estado'), linea = crear('i', 'linea'), grupo = crear('div', 'grupo'), titulo = crear('h3'), t = crear('span', 'banda', e.nombre);
    titulo.append(t);
    estado.append(crear('span', 'banda'));
    raiz.append(titulo, pct, estado, grupo, linea);
    casillas.set(e.id, c = { raiz, pct, estado, linea, grupo, botones: '' });
  }
  if (e.foto && !c.raiz.querySelector('.trama')) {
    const m = crear('div', 'trama'), i = crear('img');
    i.loading = 'lazy'; i.decoding = 'async'; i.alt = '';
    i.onerror = () => m.remove();
    i.src = pc ? '/foto/' + e.id : web!.url('archivo/' + e.id, '&ver');
    m.append(i);
    c.raiz.prepend(m);
  }
  const l = lectura(e);
  c.pct.hidden = c.linea.hidden = l.parte === null;
  if (l.parte !== null) { const p = Math.min(100, Math.floor(l.parte * 100)) + '%'; c.pct.textContent = p; c.linea.style.width = p; }
  c.estado.firstElementChild!.textContent = l.texto;

  const listo = e.subida === 'lista', baja = !pc && !e.mio && listo;
  const clave = [listo, baja, l.fin, e.visible, e.abrible, e.subida].join();
  if (clave !== c.botones) {   // no se tocan mientras nada cambia: así no se pierde el foco
    c.botones = clave;
    const b: HTMLElement[] = [];
    if (baja) {
      const a = crear('a', 'boton accion' + (l.fin ? '' : ' inversa'), l.fin ? 'Otra vez' : 'Guardar ↓');
      a.href = web!.url('archivo/' + e.id); a.download = e.nombre;
      b.push(a);
      if (e.visible) b.push(boton('Ver', () => ver(e)));
    }
    if (pc && listo) {
      if (e.abrible) b.push(boton('Abrir', () => pc.abrir(e.id)));
      b.push(boton('Ver en carpeta', () => pc.ensenar(e.id)));
    }
    b.push(boton(e.subida === 'pasando' ? 'Cancelar' : 'Quitar', () => quitar(e.id)));
    c.grupo.replaceChildren(...b);
  }
  return c.raiz;
}

function pintar(v: Vista) {
  vista = v;
  pintarAparatos(v);
  for (const [id, c] of casillas) if (!v.envios.some(e => e.id === id)) { c.raiz.remove(); casillas.delete(id); }
  // solo se mueve lo que no está en su sitio: si no, parpadean las fotos
  const zona = $('envios');
  v.envios.forEach((e, i) => { const r = pintarEnvio(e); if (zona.children[i] !== r) zona.insertBefore(r, zona.children[i] ?? null); });
  const pendientes = pc ? [] : v.envios.filter(e => !e.mio && e.entregas.some(x => x.estado === 'esperando'));
  $('todo').hidden = pendientes.length < 2;
  $('todo').textContent = `Guardar los ${pendientes.length} en un zip ↓`;
  $('limpiar').hidden = !v.envios.some(e => lectura(e).fin);
  $('barra').hidden = $('todo').hidden && $('limpiar').hidden;
  if (!pc) $('mio').querySelector('summary')!.textContent = `Este aparato se llama ${v.yo.nombre}`;
  if (pc && v.aparatos.length && !conocidos) { conocidos = true; $<HTMLDetailsElement>('conectar').open = false; }
  if (!v.aparatos.length) conocidos = false;
}
let conocidos = false;
$('limpiar').onclick = () => { for (const e of vista?.envios ?? []) if (lectura(e).fin) quitar(e.id).catch(fallo); };

// ---- ver ----
const visor = $<HTMLDialogElement>('visor');
function ver(e: Envio) {
  const video = /\.(mp4|m4v|mov|webm|mkv|3gp|mp3|m4a|wav|ogg|opus|flac|aac)$/i.test(e.nombre), m = crear(video ? 'video' : 'img');
  if (m instanceof HTMLVideoElement) { m.controls = true; m.playsInline = true; m.autoplay = true; }
  m.onerror = () => { visor.close(); avisar('Este navegador no sabe enseñarlo. Guárdalo y ábrelo con otra app.'); };
  m.src = web!.url('archivo/' + e.id, '&ver');
  visor.querySelector('div')!.replaceChildren(m);
  visor.querySelector('p')!.textContent = e.nombre + (video ? '' : '. Mantén pulsada la foto para guardarla en tu galería.');
  visor.showModal();
}
visor.querySelector('button')!.onclick = () => visor.close();
visor.onclose = () => { const m = visor.querySelector('video'); if (m) { m.onerror = null; m.src = ''; } visor.querySelector('div')!.replaceChildren(); };

// ---- mandar ----
let cola: Promise<unknown> = Promise.resolve(), enCola = 0;
function mandar(fs: File[]) {
  if (!fs.length) return;
  const para = destinos();
  if (!para.length) return avisar(vista?.aparatos.length ? 'Marca a qué aparato lo mandas.' : 'Conecta antes un aparato.');
  avisar();
  const males: string[] = [];
  enCola += fs.length;
  for (const f of fs) cola = cola.then(async () => {   // de uno en uno: así no se atasca la wifi
    try { await (pc ? pc.enviar(f, para) : web!.subir(f, para)); } catch (e) { males.push(e instanceof Error ? e.message : 'Algo ha fallado.'); avisar(...males); } finally { enCola--; }
  });
}
const campo = $<HTMLInputElement>('archivos');
$('elegir').onclick = () => campo.click();
campo.onchange = () => { mandar([...campo.files!]); campo.value = ''; };
addEventListener('beforeunload', e => { if (!pc && enCola) e.preventDefault(); });
let dentro = 0;
const hayArchivos = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files') && !$('dentro').hidden;
addEventListener('dragenter', e => { if (hayArchivos(e)) { dentro++; $('soltar').hidden = false; } });
addEventListener('dragleave', e => { if (hayArchivos(e) && --dentro <= 0) { dentro = 0; $('soltar').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dentro = 0; $('soltar').hidden = true; if (hayArchivos(e)) mandar([...e.dataTransfer!.files]); });
addEventListener('paste', e => { const fs = [...e.clipboardData?.files ?? []]; if (fs.length && !$('dentro').hidden) { e.preventDefault(); mandar(fs); } });

// ---- en el ordenador ----
let sitio: Situacion | null = null;
const conGuion = (c: string) => c.slice(0, 4) + '-' + c.slice(4);
function pintarSitio(s: Situacion) {
  if (JSON.stringify(s) === JSON.stringify(sitio)) return;
  sitio = s;
  $('carpeta').hidden = false;
  $('carpeta').firstElementChild!.textContent = 'Lo que te manden se guarda en ' + s.carpeta;
  const red = $<HTMLSelectElement>('red'), antes = red.value;
  red.replaceChildren(...s.redes.map(r => { const o = crear('option', '', `${r.nombre} · ${r.ip}`); o.value = r.ip; return o; }));
  if (s.redes.some(r => r.ip === antes)) red.value = antes;
  red.hidden = $('etiquetaRed').hidden = s.redes.length < 2;
  pintarQr();
}
function pintarQr() {
  const ip = $<HTMLSelectElement>('red').value, s = sitio!;
  $('codigoPc').textContent = conGuion(s.codigo);
  if (!ip) { $('direccion').textContent = 'Este ordenador no está en ninguna red.'; $('qr').replaceChildren(); return; }
  $('direccion').textContent = `http://${ip}:${s.puerto}`;
  const q = qrcode(0, 'M');
  q.addData(`http://${ip}:${s.puerto}/#${s.codigo}`);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  $('qr').innerHTML = `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${d}"/></svg>`;
}

// ---- en los demás ----
let web: Web | null = null;
function pedirCodigo(motivo = '') {
  $('entrar').hidden = false; $('dentro').hidden = $('mio').hidden = $('barra').hidden = true;
  $('envios').replaceChildren(); casillas.clear();
  avisar(...motivo ? [motivo] : []);
}
async function entrar(codigo: string) {
  try {
    await web!.entrar(codigo);
    avisar();
    $('entrar').hidden = true; $('dentro').hidden = $('mio').hidden = false;
    $<HTMLAnchorElement>('todo').href = web!.url('todo');
  } catch (e) { if (e instanceof Fuera) pedirCodigo(e.message); else { pedirCodigo(); fallo(e); } }
}

if (pc) {
  $('tirador').hidden = $('conectar').hidden = $('dentro').hidden = false;
  $('intro').textContent = 'Fotos, vídeos y lo que sea entre todos tus aparatos. Va por tu wifi: no se sube nada a internet.';
  pc.alCambiar(pintar);
  const mirar = () => pc.situacion().then(pintarSitio, fallo);
  void mirar();
  setInterval(mirar, 5000);   // por si cambias de wifi
  $('red').onchange = pintarQr;
  $('cambiar').onclick = async () => { if (await pc.cambiarCarpeta()) void mirar(); };
  $('cambiarCodigo').onclick = async () => { await pc.cambiarCodigo(); void mirar(); };
} else {
  $('intro').textContent = 'Fotos, vídeos y lo que sea entre todos tus aparatos. Deja esta página abierta mientras pasan.';
  let corte = 0;
  web = new Web(pintar, si => {
    clearTimeout(corte);
    if (si) avisar(); else corte = window.setTimeout(() => avisar('Sin conexión con el ordenador. Reintentando…'), 2500);
  }, pedirCodigo);
  $('entrar').onsubmit = e => { e.preventDefault(); void entrar($<HTMLInputElement>('codigo').value.toUpperCase().replace(/[^A-Z0-9]/g, '')); };
  $('mio').querySelector('form')!.onsubmit = e => {
    e.preventDefault();
    web!.llamarse($<HTMLInputElement>('nombre').value.trim()).then(() => { $<HTMLDetailsElement>('mio').open = false; }, fallo);
  };
  $<HTMLInputElement>('nombre').value = guardado.leer('nombre');
  const deQr = location.hash.slice(1);
  if (deQr) history.replaceState(null, '', '/');   // que el código no se quede a la vista en la barra
  const codigo = deQr || web.codigo;
  if (codigo) void entrar(codigo); else pedirCodigo();
}
