import { app, BrowserWindow, dialog, ipcMain, Menu, net, Notification, powerSaveBlocker, protocol, shell } from 'electron';
import { abrirEnPlayer, hayPlayer } from './player';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { extname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Aviso, Centro, codigoNuevo, hueco, nombreSeguro, PC } from './centro';
import { novedad } from './novedad';
import { redes } from './red';

const UI = join(__dirname, 'ui');
let ventana: BrowserWindow | null = null;
let centro: Centro;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.commandLine.appendSwitch('disable-component-update');   // Chromium no baja nada por su cuenta
app.setAppUserModelId('app.atomicsend');
if (process.env.ATOMIC_SEND_DATOS) app.setPath('userData', process.env.ATOMIC_SEND_DATOS);
const unica = app.requestSingleInstanceLock();
if (!unica) app.quit();
app.on('second-instance', () => { ventana?.restore(); ventana?.focus(); });

// ---- ajustes ----
interface Ajustes { carpeta?: string; codigo?: string }
const fichero = () => join(app.getPath('userData'), 'ajustes.json');
const ajustes = (): Ajustes => { try { return JSON.parse(readFileSync(fichero(), 'utf8')) ?? {}; } catch { return {}; } };
const apuntar = (a: Ajustes) => writeFileSync(fichero(), JSON.stringify({ ...ajustes(), ...a }));
function carpeta(): string {
  if (process.env.ATOMIC_SEND_CARPETA) return process.env.ATOMIC_SEND_CARPETA;
  const c = ajustes().carpeta;
  return c && existsSync(c) ? c : join(app.getPath('downloads'), 'Atomic Send');
}
/** El código se conserva: así un móvil que ya entró vuelve sin escanear */
function codigo(): string {
  const c = ajustes().codigo;
  if (c && /^[A-Z0-9]{8}$/.test(c)) return c;
  const n = codigoNuevo();
  apuntar({ codigo: n });
  return n;
}
const PREFIJO = 'atomic-send-paso-';
const temporal = () => join(app.getPath('temp'), PREFIJO + process.pid);

let ultima: { version: string; url: string } | null = null;
const acciones: Record<string, (...d: any[]) => unknown> = {
  situacion: () => ({ carpeta: carpeta(), codigo: centro.codigo, puerto: centro.puerto, redes: redes(), player: hayPlayer() }),
  vista: () => centro.vista(PC),
  version: () => app.getVersion(),
  async novedad() { const n = await novedad(); ultima = n ?? ultima; return n && { version: n.version }; },
  descargar() { if (ultima) void shell.openExternal(ultima.url); },
  enviar: (ruta: string, para: string[]) => centro.enviar(ruta, para),
  async pegado(nombre: string, datos: Uint8Array, para: string[]) {
    const r = await hueco(temporal(), nombreSeguro(nombre || 'pegado.png'));
    await writeFile(r, datos);
    await centro.enviar(r, para);
  },
  quitar: (id: string) => centro.quitar(PC, id),
  async abrir(id: string) {
    if (!centro.vista(PC).envios.find(e => e.id === id)?.abrible) throw new Aviso('Por seguridad, abre este tipo de archivo desde la carpeta.');
    const e = await shell.openPath(centro.ruta(id));
    if (e) throw new Aviso('No se ha podido abrir. Comprueba que el archivo no se ha movido.');
  },
  async enPlayer(id: string) { await abrirEnPlayer(centro.ruta(id)).catch(() => { throw new Aviso('No se ha podido abrir Atomic Player. Comprueba que sigue instalado.'); }); },
  ensenar: (id: string) => shell.showItemInFolder(centro.ruta(id)),
  async cambiarCarpeta() {
    const r = await dialog.showOpenDialog(ventana!, { title: 'Carpeta para los archivos recibidos', defaultPath: carpeta(), properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return null;
    apuntar({ carpeta: r.filePaths[0] });
    return r.filePaths[0];
  },
  cambiarCodigo() { const c = codigoNuevo(); apuntar({ codigo: c }); centro.cambiarCodigo(c); return c; },
};
ipcMain.handle('pedir', async (ev, que: string, ...datos: unknown[]) => {
  if (ev.sender !== ventana?.webContents || !Object.hasOwn(acciones, que)) return { error: 'No permitido' };
  try { return { datos: await acciones[que](...datos) }; } catch (e) {
    if (e instanceof Aviso) return { error: e.message };
    console.error(que, e);
    const c = (e as NodeJS.ErrnoException).code;
    return { error: c === 'ENOSPC' ? 'No hay espacio suficiente en el disco.' : c === 'ENOENT' ? 'El archivo se ha movido o eliminado.' : 'Se ha producido un error.' };
  }
});

/** Mientras pasa algo, el ordenador no se duerme */
let despierto: number | null = null;
function vigilarSueno() {
  if (centro.ocupado) despierto ??= powerSaveBlocker.start('prevent-app-suspension');
  else if (despierto !== null) { powerSaveBlocker.stop(despierto); despierto = null; }
}
/** Un solo aviso por tanda, y solo si no estás mirando */
let llegados: string[] = [], tanda: NodeJS.Timeout | undefined;
function recibido(nombre: string, de: string) {
  llegados.push(nombre);
  clearTimeout(tanda);
  tanda = setTimeout(() => {
    if (!ventana?.isFocused() && Notification.isSupported()) new Notification({ title: `Recibido de ${de}`, body: llegados.length > 1 ? `${llegados.length} archivos` : llegados[0] }).on('click', () => { ventana?.restore(); ventana?.focus(); }).show();
    llegados = [];
  }, 1500);
}

if (unica) void app.whenReady().then(async () => {
  // restos de una vez que se cerró de golpe
  for (const d of readdirSync(app.getPath('temp'))) if (d.startsWith(PREFIJO)) rmSync(join(app.getPath('temp'), d), { recursive: true, force: true });
  protocol.handle('app', pet => {
    const p = decodeURIComponent(new URL(pet.url).pathname), foto = /^\/foto\/([\w-]+)$/.exec(p);
    if (foto) {
      const e = centro.vista(PC).envios.find(x => x.id === foto[1]);
      return e?.foto ? net.fetch(pathToFileURL(centro.ruta(e.id)).href) : new Response(null, { status: 404 });
    }
    const f = join(UI, p);
    return f.startsWith(UI + sep) && extname(f) && existsSync(f) ? net.fetch(pathToFileURL(f).href) : new Response(null, { status: 404 });
  });
  centro = new Centro({ ui: UI, temporal: temporal(), carpeta, nombre: hostname().replace(/\.local$/, '').slice(0, 24) || 'Ordenador',
    alCambiar: v => { ventana?.webContents.send('vista', v); vigilarSueno(); }, alRecibir: recibido }, codigo());
  try { await centro.arrancar(Number(process.env.ATOMIC_SEND_PUERTO) || undefined); } catch (e) { dialog.showErrorBox('Atomic Send', 'No se ha podido iniciar la conexión: ' + (e as Error).message); app.quit(); return; }

  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
  ventana = new BrowserWindow({ width: 1240, height: 860, minWidth: 420, minHeight: 560, backgroundColor: '#000000', title: 'Atomic Send',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#000000', symbolColor: '#ededed', height: 32 },
    icon: join(UI, 'icono.png'), webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } });
  ventana.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ventana.webContents.on('will-navigate', e => e.preventDefault());
  void ventana.loadURL('app://ui/index.html');
  ventana.on('close', e => {
    if (centro.ocupado && dialog.showMessageBoxSync(ventana!, { type: 'warning', message: 'Hay una transferencia en curso. Si cierras la aplicación, se interrumpirá.', buttons: ['Continuar', 'Cerrar de todos modos'], defaultId: 0, cancelId: 0 }) === 0) e.preventDefault();
  });
  ventana.on('closed', () => { ventana = null; app.quit(); });
});
app.on('quit', () => { centro?.parar(); if (unica) rmSync(temporal(), { recursive: true, force: true }); });
