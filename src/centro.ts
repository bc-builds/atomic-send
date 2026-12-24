// El centro: un servidor en el ordenador por el que pasan todos los archivos. No sabe nada de Electron.
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { copyFile, mkdir, open, rename, rm, stat, unlink } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, extname, join, relative } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';
import type { Entrega, Envio, Vista } from './tipos';

/** Un fallo que se le cuenta tal cual a quien usa la app */
export class Aviso extends Error { constructor(m: string, readonly codigo = 400) { super(m); } }

export const PC = 'pc';
const MIMES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac',
};
const ESTATICOS: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', ttf: 'font/ttf' };
const ext = (n: string) => extname(n).slice(1).toLowerCase();
const mime = (n: string) => MIMES[ext(n)];
const FOTOS = /^(jpe?g|png|gif|webp|avif)$/, SIN_RIESGO = /^(pdf|txt|csv|docx|xlsx|pptx|odt|ods|odp|epub)$/;
const TOPE_MINIATURA = 20e6;

const limpio = (n: string) => n.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '_$1');
/** Recorta por el principio, para no perder la extensión */
export const nombreSeguro = (n: string) => { const l = limpio(n), e = extname(l).slice(0, 20); return l.length > 150 ? l.slice(0, 150 - e.length) + e : l || 'archivo'; };

/** Reserva un nombre libre, para no pisar nunca nada: foto.jpg, foto (2).jpg… */
export async function hueco(dir: string, nombre: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const e = /\.tar\.gz$/i.test(nombre) ? nombre.slice(-7) : extname(nombre), base = nombre.slice(0, nombre.length - e.length);
  for (let i = 1; ; i++) {
    const r = join(dir, i === 1 ? nombre : `${base} (${i})${e}`);
    try { await (await open(r, 'wx')).close(); return r; } catch (x) { if ((x as NodeJS.ErrnoException).code !== 'EEXIST') throw x; }
  }
}

interface Socio { id: string; nombre: string; ficha: string; canal: ServerResponse | null }
interface Paso extends Omit<Entrega, 'nombre'> { oculto?: boolean }
interface Guardado {
  id: string; nombre: string; bytes: number; de: string; deNombre: string;
  ruta: string | null; subido: number; subida: Envio['subida']; error?: string; oculto?: boolean;
  corta?: () => void;
  destinos: Map<string, Paso>;
}
/** Un archivo dentro de una descarga: desde qué byte y hasta cuál */
interface Parte { e: Guardado; d: Paso; a: number; total: number }
interface Opciones { ui: string; temporal: string; carpeta: () => string; nombre: string; alCambiar?: (v: Vista) => void; alRecibir?: (nombre: string, de: string) => void }

const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // sin las que se confunden
export const codigoNuevo = () => Array.from({ length: 8 }, () => LETRAS[randomInt(LETRAS.length)]).join('');
const normal = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
const huella = (s: string) => createHash('sha256').update(s).digest();

export class Centro {
  private socios = new Map<string, Socio>();      // por ficha
  private nombres = new Map<string, string>();    // por id; no se borran: los envíos viejos los siguen usando
  private envios = new Map<string, Guardado>();
  private fallos = new Map<string, { n: number; hasta: number }>();
  private estaticos = new Map<string, { tipo: string; datos: Buffer }>();
  private servidor: Server;
  private reloj: NodeJS.Timeout | null = null;
  private latido: NodeJS.Timeout;
  puerto = 0;

  constructor(private op: Opciones, public codigo: string) {
    this.nombres.set(PC, op.nombre);
    const mirar = (d: string) => { for (const f of readdirSync(d, { withFileTypes: true })) {
      const r = join(d, f.name);
      if (f.isDirectory()) mirar(r);
      else if (ESTATICOS[ext(f.name)]) this.estaticos.set('/' + relative(op.ui, r).replace(/\\/g, '/'), { tipo: ESTATICOS[ext(f.name)], datos: readFileSync(r) });
    } };
    mirar(op.ui);
    this.estaticos.set('/', this.estaticos.get('/index.html')!);
    this.servidor = createServer((q, r) => void this.atender(q, r));
    this.servidor.requestTimeout = 0;   // un vídeo largo tarda lo que tarde
    this.latido = setInterval(() => { for (const s of this.socios.values()) s.canal?.write(':\n\n'); }, 15000);
    this.latido.unref();
  }

  async arrancar(preferido = 8770, direccion?: string): Promise<number> {
    for (const p of [...Array.from({ length: 10 }, (_, i) => preferido + i), 0]) {
      const ok = await new Promise<boolean>((si, no) => {
        const mal = (e: NodeJS.ErrnoException) => ['EADDRINUSE', 'EACCES'].includes(e.code ?? '') ? si(false) : no(e);
        this.servidor.once('error', mal);
        this.servidor.listen(p, direccion ?? '0.0.0.0', () => { this.servidor.off('error', mal); si(true); });
      });
      if (ok) return this.puerto = (this.servidor.address() as AddressInfo).port;
    }
    throw new Aviso('No hay ningún puerto disponible.');
  }
  parar() { clearInterval(this.latido); this.servidor.close(); this.servidor.closeAllConnections(); }
  get ocupado() { return [...this.envios.values()].some(e => e.subida === 'pasando' || [...e.destinos.values()].some(d => d.estado === 'pasando')); }

  /** Echa a todos los aparatos: tendrán que entrar con el código nuevo */
  cambiarCodigo(c: string) {
    this.codigo = c;
    for (const s of this.socios.values()) { s.canal?.write('event: fuera\ndata: 1\n\n'); s.canal?.end(); }
    this.socios.clear();
    this.cambio();
  }

  // ---- lo que ve cada uno ----
  vista(id: string): Vista {
    const todos = [{ id: PC, nombre: this.nombres.get(PC)!, conectado: true }, ...[...this.socios.values()].map(s => ({ id: s.id, nombre: s.nombre, conectado: !!s.canal }))];
    const envios: Envio[] = [];
    for (const e of this.envios.values()) {
      const mio = e.de === id, mia = e.destinos.get(id);
      if (mio ? e.oculto : !mia || mia.oculto) continue;
      if (!mio && id !== PC && e.subida !== 'lista') continue;   // los móviles solo ven lo que ya se puede bajar
      const listo = e.subida === 'lista';
      envios.push({ id: e.id, nombre: e.nombre, bytes: e.bytes, mio, de: e.deNombre, subido: e.subido, subida: e.subida, error: e.error,
        foto: listo && FOTOS.test(ext(e.nombre)) && e.bytes < TOPE_MINIATURA, visible: listo && !!mime(e.nombre),
        abrible: listo && (!!mime(e.nombre) || SIN_RIESGO.test(ext(e.nombre))),
        entregas: (mio ? [...e.destinos] : [[id, mia!] as const]).map(([d, p]) => ({ nombre: this.nombres.get(d) ?? '', bytes: p.bytes, estado: p.estado })) });
    }
    return { yo: todos.find(a => a.id === id)!, aparatos: todos.filter(a => a.id !== id), envios: envios.reverse() };
  }
  private cambio() {
    this.reloj ??= setTimeout(() => {
      this.reloj = null;
      this.op.alCambiar?.(this.vista(PC));
      for (const s of this.socios.values()) this.contar(s);
    }, 200);
  }
  private contar(s: Socio) { s.canal?.write(`data: ${JSON.stringify(this.vista(s.id))}\n\n`); }

  // ---- envíos ----
  private nuevo(de: string, para: string[], nombre: string, bytes: number, ruta: string | null): Guardado {
    const hay = new Set([PC, ...[...this.socios.values()].map(s => s.id)]);
    const destinos = [...new Set(para)].filter(p => p !== de && hay.has(p));
    if (!destinos.length) throw new Aviso('Selecciona al menos un dispositivo de destino.');
    const e: Guardado = { id: randomUUID(), nombre: nombreSeguro(nombre), bytes, de, deNombre: this.nombres.get(de)!, ruta, subido: ruta ? bytes : 0, subida: ruta ? 'lista' : 'pasando',
      destinos: new Map(destinos.map(d => [d, { bytes: 0, estado: 'esperando' }])) };
    this.envios.set(e.id, e);
    this.cambio();
    return e;
  }
  /** Desde el ordenador no se copia nada: los demás lo leen de donde está */
  async enviar(ruta: string, para: string[]) {
    const s = await stat(ruta);
    if (!s.isFile()) throw new Aviso('No se pueden enviar carpetas. Selecciona los archivos que contiene.');
    this.nuevo(PC, para, basename(ruta), s.size, ruta);
  }
  ruta(id: string): string {
    const r = this.envios.get(id)?.ruta;
    if (!r) throw new Aviso('El archivo ya no está disponible.', 404);
    return r;
  }
  quitar(quien: string, id: string) {
    const e = this.envios.get(id);
    if (!e) return;
    if (e.de === quien) {
      e.oculto = true;
      e.corta?.();
    } else {
      const d = e.destinos.get(quien);
      if (d) d.oculto = true;
      if (quien === PC && e.destinos.size === 1) e.corta?.();
    }
    this.barrer(e);
    this.cambio();
  }
  /** Lo que ha quitado quien lo mandó se les retira también a los demás móviles, en cuanto no lo estén bajando. Lo que ya está en el ordenador se queda */
  private barrer(e: Guardado) {
    if (!e.oculto) return;
    for (const [a, d] of e.destinos) if (d.estado === 'esperando' || (d.estado === 'hecho' && a !== PC)) d.oculto = true;
    if (![...e.destinos.values()].every(d => d.oculto)) return;
    this.envios.delete(e.id);
    // solo se borra la copia de paso: ni lo recibido ni lo que mandas desde el ordenador se toca nunca
    if (e.ruta?.startsWith(this.op.temporal)) void rm(e.ruta, { force: true }).catch(() => {});
  }

  // ---- web ----
  private async atender(q: IncomingMessage, r: ServerResponse) {
    r.setHeader('X-Content-Type-Options', 'nosniff');
    r.setHeader('Referrer-Policy', 'no-referrer');
    r.setHeader('Cache-Control', 'no-store');
    try {
      const u = new URL(q.url ?? '/', 'http://centro');
      if (q.method === 'GET') {
        const f = this.estaticos.get(u.pathname);
        if (f) { r.writeHead(200, { 'Content-Type': f.tipo, 'Content-Length': f.datos.length }); r.end(f.datos); return; }
      }
      if (q.method === 'POST' && u.pathname === '/entrar') return await this.entrar(q, r);
      const socio = this.socios.get(u.searchParams.get('t') ?? '');
      if (!socio) throw new Aviso('Vuelve a introducir el código.', 401);
      const [, que, id] = u.pathname.split('/');
      if (q.method === 'GET' && que === 'eventos') return this.eventos(socio, r);
      if (q.method === 'GET' && que === 'archivo') return await this.servir(socio, id, u.searchParams.has('ver'), q, r);
      if (q.method === 'GET' && que === 'todo') return await this.zip(socio, r);
      if (q.method === 'POST' && que === 'subir') return await this.subir(socio, u.searchParams, q, r);
      if (q.method === 'POST' && que === 'quitar') { this.quitar(socio.id, id); return this.json(r, {}); }
      if (q.method === 'POST' && que === 'nombre') { this.nombrar(socio, u.searchParams.get('nombre') ?? ''); return this.json(r, {}); }
      throw new Aviso('Página no encontrada.', 404);
    } catch (x) {
      if (r.headersSent) { r.destroy(); return; }
      if (!(x instanceof Aviso)) console.error(x);
      const [m, c] = x instanceof Aviso ? [x.message, x.codigo] : (x as NodeJS.ErrnoException).code === 'ENOENT' ? ['Ese archivo ya no está donde estaba.', 404] : ['Algo ha fallado.', 500];
      r.setHeader('Connection', 'close');
      this.json(r, { error: m }, c);
      q.resume();
    }
  }
  private json(r: ServerResponse, d: unknown, codigo = 200) { r.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8' }); r.end(JSON.stringify(d)); }

  private async entrar(q: IncomingMessage, r: ServerResponse) {
    const ip = q.socket.remoteAddress ?? '', f = this.fallos.get(ip);
    if (f && f.n >= 8 && f.hasta > Date.now()) throw new Aviso('Demasiados intentos. Vuelve a probar en un minuto.', 429);
    let texto = '';
    for await (const t of q) { texto += t; if (texto.length > 2000) throw new Aviso('La petición es demasiado grande.', 413); }
    let d: { codigo?: unknown; ficha?: unknown; nombre?: unknown };
    try { d = JSON.parse(texto) ?? {}; } catch { throw new Aviso('Petición no válida.'); }
    if (!timingSafeEqual(huella(normal(String(d.codigo ?? ''))), huella(this.codigo))) {
      const antes = f && f.hasta > Date.now() ? f.n : 0;
      this.fallos.set(ip, { n: antes + 1, hasta: Date.now() + 60000 });
      throw new Aviso('Código incorrecto. Consúltalo en el ordenador.', 403);
    }
    this.fallos.delete(ip);
    const ficha = String(d.ficha ?? '');
    if (!/^[0-9a-f]{32}$/.test(ficha)) throw new Aviso('Petición no válida.');
    let s = this.socios.get(ficha);
    if (!s) {
      // el id sale de la ficha: si vuelve más tarde, sigue siendo el mismo aparato
      s = { id: huella(ficha).toString('hex').slice(0, 16), nombre: '', ficha, canal: null };
      this.socios.set(ficha, s);
      this.nombrar(s, String(d.nombre ?? ''));
    }
    this.json(r, {});
  }
  private nombrar(s: Socio, n: string) {
    const base = n.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24) || 'Aparato';
    const otros = new Set([this.nombres.get(PC), ...[...this.socios.values()].filter(o => o !== s).map(o => o.nombre)]);
    let final = base;
    for (let i = 2; otros.has(final); i++) final = `${base} ${i}`;
    s.nombre = final;
    this.nombres.set(s.id, final);
    this.cambio();
  }
  private eventos(s: Socio, r: ServerResponse) {
    r.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    s.canal?.end();
    s.canal = r;
    r.on('close', () => { if (s.canal === r) { s.canal = null; this.cambio(); } });
    this.contar(s);
    this.cambio();
  }

  private async subir(s: Socio, p: URLSearchParams, q: IncomingMessage, r: ServerResponse) {
    const bytes = Number(q.headers['content-length']);
    if (!Number.isSafeInteger(bytes)) throw new Aviso('Falta el tamaño del archivo.', 411);
    const e = this.nuevo(s.id, (p.get('para') ?? '').split(','), p.get('nombre') ?? '', bytes, null);
    const alPc = e.destinos.get(PC);
    const medio = join(this.op.temporal, e.id);   // a medias nunca aparece en la carpeta
    e.corta = () => q.destroy();
    if (alPc) alPc.estado = 'pasando';
    try {
      await mkdir(this.op.temporal, { recursive: true });
      const cuenta = new Transform({ transform: (t: Buffer, _c, sigue) => { e.subido += t.length; if (alPc) alPc.bytes = e.subido; this.cambio(); sigue(null, t); } });
      await pipeline(q, cuenta, createWriteStream(medio));
      if (e.subido !== bytes) throw new Aviso('Transferencia interrumpida.');
      if (alPc) {
        const fin = await hueco(this.op.carpeta(), e.nombre);
        try { await rename(medio, fin).catch(() => copyFile(medio, fin)); } catch (x) { await unlink(fin).catch(() => {}); throw x; }   // en otro disco no se puede mover
        await rm(medio, { force: true });
        e.ruta = fin;
        alPc.estado = 'hecho';
      } else e.ruta = medio;
      e.subida = 'lista';
      if (alPc) this.op.alRecibir?.(e.nombre, e.deNombre);
      this.json(r, {});
    } catch (x) {
      await rm(medio, { force: true }).catch(() => {});
      const c = (x as NodeJS.ErrnoException).code;
      e.subida = 'fallo';
      e.error = c === 'ENOSPC' ? 'No hay espacio suficiente en el ordenador.' : ['EACCES', 'EPERM'].includes(c ?? '') ? 'El ordenador no tiene permiso para escribir en la carpeta de destino.' : 'Transferencia interrumpida.';
      if (alPc) alPc.estado = 'fallo';
      if (e.oculto) this.envios.delete(e.id);
      throw new Aviso(e.error, c === 'ENOSPC' ? 507 : 400);
    } finally { e.corta = undefined; this.barrer(e); this.cambio(); }
  }

  /** Solo se sirve lo que uno ha mandado o le han mandado */
  private suyo(s: Socio, id: string) {
    const e = this.envios.get(id), d = e?.destinos.get(s.id);
    if (!e?.ruta || e.subida !== 'lista' || (e.de !== s.id && (!d || d.oculto))) throw new Aviso('El archivo ya no está disponible.', 404);
    return { e, d, ruta: e.ruta };
  }
  private async servir(s: Socio, id: string, ver: boolean, q: IncomingMessage, r: ServerResponse) {
    const { e, d, ruta } = this.suyo(s, id), total = (await stat(ruta)).size, tipo = mime(e.nombre);
    // nada de lo que llega se ejecuta como página: o es foto, vídeo o audio, o se descarga
    const dentro = ver && !!tipo;
    r.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    r.setHeader('Content-Type', dentro ? tipo : 'application/octet-stream');
    r.setHeader('Content-Disposition', `${dentro ? 'inline' : 'attachment'}; filename="${e.nombre.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(e.nombre).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`);
    r.setHeader('Accept-Ranges', 'bytes');
    let a = 0, b = total - 1;
    const m = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range ?? '');
    if (m && (m[1] || m[2])) {
      if (m[1]) { a = Number(m[1]); if (m[2]) b = Math.min(b, Number(m[2])); } else a = Math.max(0, total - Number(m[2]));
      if (a > b) { r.writeHead(416, { 'Content-Range': `bytes */${total}` }); r.end(); return; }
      r.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${total}`, 'Content-Length': b - a + 1 });
    } else r.writeHead(200, { 'Content-Length': total });
    if (!total) { r.end(); if (d && !ver) { d.estado = 'hecho'; this.cambio(); } return; }
    await this.mandar(createReadStream(ruta, { start: a, end: b }), r, ver || !d ? [] : [{ e, d, a, total }]);
  }
  /** Todo lo pendiente en un zip sin comprimir, para no ir de uno en uno */
  private async zip(s: Socio, r: ServerResponse) {
    const lista = [...this.envios.values()].filter(e => { const d = e.destinos.get(s.id); return e.ruta && e.subida === 'lista' && d && !d.oculto && d.estado !== 'hecho'; });
    const z = new ZipFile(), usados = new Set<string>(), dentro: Parte[] = [];
    for (const e of lista) {
      let bytes: number;
      try { bytes = statSync(e.ruta!).size; } catch { continue; }   // lo han movido
      const x = extname(e.nombre), base = e.nombre.slice(0, e.nombre.length - x.length);
      let n = e.nombre;
      for (let i = 2; usados.has(n.toLowerCase()); i++) n = `${base} (${i})${x}`;
      usados.add(n.toLowerCase());
      z.addFile(e.ruta!, n, { compress: false });
      dentro.push({ e, d: e.destinos.get(s.id)!, a: 0, total: bytes });
    }
    if (!dentro.length) throw new Aviso('No hay archivos pendientes.', 404);
    const total = await new Promise<number>(ok => z.end({ forceZip64Format: false, comment: '' }, ((n: number) => ok(n)) as () => void));
    const f = new Date(), dos = (n: number) => String(n).padStart(2, '0');
    r.writeHead(200, { 'Content-Type': 'application/zip', ...(total > 0 && { 'Content-Length': total }),
      'Content-Disposition': `attachment; filename="Atomic Send ${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())} ${dos(f.getHours())}.${dos(f.getMinutes())}.zip"` });
    z.on('error', () => r.destroy());
    await this.mandar(z.outputStream as NodeJS.ReadableStream, r, dentro);
  }
  private async mandar(de: NodeJS.ReadableStream, r: ServerResponse, a: Parte[]) {
    // en un zip van en fila: lo que pasa se le apunta al primero sin acabar
    let i = 0;
    for (const x of a) { x.d.estado = 'pasando'; x.d.bytes = x.a; }
    const cuenta = new Transform({ transform: (t: Buffer, _c, sigue) => {
      let n = t.length;
      while (n && i < a.length) { const x = a[i], cabe = Math.min(n, x.total - x.d.bytes); x.d.bytes += cabe; n -= cabe; if (x.d.bytes >= x.total) i++; else break; }
      if (a.length) this.cambio();
      sigue(null, t);
    } });
    try {
      await pipeline(de, cuenta, r);
      for (const x of a) x.d.estado = x.d.bytes >= x.total ? 'hecho' : 'esperando';
    } catch {   // ha cerrado o cancelado: puede volver a bajarlo
      for (const x of a) { x.d.estado = 'esperando'; x.d.bytes = 0; }
    } finally { for (const x of a) this.barrer(x.e); if (a.length) this.cambio(); }
  }
}
