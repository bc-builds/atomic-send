// Lo que la interfaz le pide al aparato. En el ordenador responde Electron (src/preload.ts); en el móvil, el centro por la wifi.
import type { Vista, Red } from '../src/tipos';

export interface Situacion { carpeta: string; codigo: string; puerto: number; redes: Red[]; /** Está Atomic Player */ player: boolean }
export interface Ordenador {
  situacion(): Promise<Situacion>;
  alCambiar(f: (v: Vista) => void): void;
  enviar(f: File, para: string[]): Promise<void>;
  version(): Promise<string>;
  novedad(): Promise<{ version: string } | null>;
  descargar(): Promise<void>;
  quitar(id: string): Promise<void>;
  abrir(id: string): Promise<void>;
  enPlayer(id: string): Promise<void>;
  ensenar(id: string): Promise<void>;
  cambiarCarpeta(): Promise<string | null>;
  cambiarCodigo(): Promise<string>;
}
declare global { interface Window { ordenador?: Ordenador } }

/** Hay que volver a pedir el código */
export class Fuera extends Error {}

const guardar = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* navegación privada */ } };
const leer = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const hex = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
function modelo(): string {
  const u = navigator.userAgent;
  return /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(u) ? (/Mobile/.test(u) ? 'Android' : 'Tableta')
    : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : 'Aparato';
}

/** Lo que tienen en común el navegador y la app de Android */
export interface Cliente { quitar(id: string): Promise<void>; llamarse(nombre: string): Promise<void>; foto(id: string): string }

/** El cliente web: lo usa cualquier aparato que abra la dirección del ordenador */
export class Web implements Cliente {
  private ficha = leer('ficha') || hex();
  private canal: EventSource | null = null;
  constructor(private alCambiar: (v: Vista) => void, private alConectar: (si: boolean) => void, private alSalir: (motivo: string) => void) {
    guardar('ficha', this.ficha);
    // al volver a la página tras apagar la pantalla, sin esperar al reintento
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.dentro && this.canal?.readyState !== EventSource.OPEN) void this.volver(); });
  }
  private dentro = false;
  get codigo() { return leer('codigo'); }
  url(ruta: string, mas = '') { return `/${ruta}?t=${this.ficha}${mas}`; }
  private async pedir(url: string, cuerpo?: string) {
    const r = await fetch(url, { method: 'POST', body: cuerpo }), d = await r.json().catch(() => ({}));
    if (!r.ok) throw r.status === 401 || r.status === 403 ? new Fuera(d.error) : Error(d.error ?? 'Se ha producido un error.');
  }
  async entrar(codigo: string) {
    await this.pedir('/entrar', JSON.stringify({ codigo, ficha: this.ficha, nombre: leer('nombre') || modelo() }));
    guardar('codigo', codigo);
    this.dentro = true;
    this.escuchar();
  }
  private escuchar() {
    this.canal?.close();
    const c = this.canal = new EventSource(this.url('eventos'));
    c.onopen = () => this.alConectar(true);
    c.onmessage = e => this.alCambiar(JSON.parse(e.data));
    c.addEventListener('fuera', () => this.salir('El código de acceso ha cambiado. Consulta el nuevo en el ordenador.'));
    c.onerror = () => { this.alConectar(false); c.close(); if (this.canal === c) setTimeout(() => { if (this.canal === c) void this.volver(); }, 2000); };
  }
  private salir(m: string) { this.dentro = false; this.canal?.close(); this.canal = null; guardar('codigo', ''); this.alSalir(m); }
  /** Si el ordenador se ha reiniciado ya no nos conoce: se entra otra vez con el mismo código */
  private async volver() {
    try { await this.entrar(this.codigo); } catch (e) {
      if (e instanceof Fuera) this.salir(e.message); else { this.alConectar(false); setTimeout(() => { if (this.dentro && this.canal?.readyState === EventSource.CLOSED) void this.volver(); }, 3000); }
    }
  }
  async llamarse(nombre: string) { guardar('nombre', nombre); await this.pedir(this.url('nombre', '&nombre=' + encodeURIComponent(nombre))); }
  foto(id: string) { return this.url('archivo/' + id, '&ver'); }
  private cancelado = false;
  async quitar(id: string, subiendo = false) { this.cancelado = subiendo; await this.pedir(this.url('quitar/' + id)); }
  subir(f: File, para: string[]): Promise<void> {
    this.cancelado = false;
    return new Promise((ok, mal) => {
      const x = new XMLHttpRequest();
      x.open('POST', this.url('subir', `&nombre=${encodeURIComponent(f.name)}&para=${para.join(',')}`));
      x.onload = () => { let m = ''; try { m = JSON.parse(x.responseText).error ?? ''; } catch { /* sin cuerpo */ } x.status === 200 ? ok() : mal(Error(`${f.name}: ${m || 'no se ha podido enviar.'}`)); };
      x.onerror = () => this.cancelado ? ok() : mal(Error(`${f.name}: transferencia interrumpida. Vuelve a enviarlo.`));
      x.send(f);
    });
  }
}

// ---- la app de Android: responde Kotlin (MainActivity.kt) y quien habla con el ordenador es Enlace.kt ----
export interface Pendiente { nombre: string; bytes: number }
export interface EstadoApp { version: string; player: boolean; host: string; dentro: boolean; conectado: boolean; solo: boolean; nombre: string; vista: Vista | null; guardados: string[]; pendientes: Pendiente[] }
interface Kotlin { pedir(n: number, que: string, datos: string): void }
declare global { interface Window { Nativo?: Kotlin; responder?: unknown; recibir?: unknown } }
export class App implements Cliente {
  private esperan = new Map<number, { ok: (x: never) => void; mal: (e: Error) => void }>();
  private turno = 0;
  constructor(private k: Kotlin, recibir: (que: string, datos: any) => void) {
    window.recibir = recibir;
    window.responder = (n: number, r: { datos?: never; error?: string }) => {
      const p = this.esperan.get(n);
      this.esperan.delete(n);
      if (r.error) p?.mal(Error(r.error)); else p?.ok(r.datos as never);
    };
  }
  pedir<T = void>(que: string, datos: object = {}): Promise<T> {
    return new Promise((ok, mal) => { this.esperan.set(++this.turno, { ok: ok as never, mal }); this.k.pedir(this.turno, que, JSON.stringify(datos)); });
  }
  quitar(id: string) { return this.pedir('quitar', { id }); }
  llamarse(nombre: string) { return this.pedir('llamarse', { nombre }); }
  foto(id: string) { return '/foto/' + id; }
}
export const guardado = { leer, guardar };
