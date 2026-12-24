// La interfaz tal como la abre la app de Android, con un sustituto de MainActivity.kt
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { chromium, devices } from 'playwright-core';

const FOTOS = process.env.FOTOS;
if (FOTOS) mkdirSync(FOTOS, { recursive: true });
const TIPOS = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', ttf: 'font/ttf', png: 'image/png' };
const web = createServer((q, r) => {
  const f = q.url === '/' ? 'index.html' : q.url.startsWith('/foto/') ? 'icono.png' : q.url.slice(1);
  try { const d = readFileSync(join('dist/ui', f)); r.writeHead(200, { 'Content-Type': TIPOS[f.split('.').pop()] }); r.end(d); } catch { r.writeHead(404); r.end(); }
}).listen(0);
const nav = await chromium.launch({ executablePath: process.env.CHROMIUM ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
after(async () => { await nav.close(); web.close(); });

const envio = (id, nombre, estado, mas = {}) => ({ id, nombre, bytes: 2400000, mio: false, de: 'Mi PC', subido: 2400000, subida: 'lista', foto: /png/.test(nombre), visible: false, abrible: false, entregas: [{ nombre: 'Pixel', bytes: 0, estado }], ...mas });
const PC = { id: 'pc', nombre: 'Mi PC', conectado: true }, TAB = { id: 'tab', nombre: 'Tableta', conectado: true };
const vista = (aparatos, envios = []) => ({ yo: { id: 'yo', nombre: 'Pixel', conectado: true }, aparatos, envios });
const errores = [];
async function abrir(estado) {
  const p = await (await nav.newContext(devices['Pixel 7'])).newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => errores.push(String(e))); p.on('console', m => m.type() === 'error' && errores.push(m.text()));
  await p.addInitScript(e => {
    window.pedidos = [];
    window.contesta = {};
    window.Nativo = { pedir(n, que, d) { d = JSON.parse(d); if (!/^(estado|novedad)$/.test(que)) pedidos.push([que, d]); setTimeout(() => responder(n, que === 'estado' ? { datos: e } : contesta[que] ?? { datos: null })); } };
  }, { version: '0.2.0', host: '', dentro: false, conectado: false, solo: true, nombre: 'Pixel', vista: null, guardados: [], pendientes: [], ...estado });
  await p.goto(`http://127.0.0.1:${web.address().port}/`);
  return p;
}
const recibir = (p, ...a) => p.evaluate(a => window.recibir(...a), a);
const pedidos = p => p.evaluate(() => pedidos.splice(0));
const foto = async (p, n) => { if (FOTOS) { await p.waitForTimeout(400); await p.screenshot({ fullPage: true, path: join(FOTOS, n + '.png') }); } };

test('entrar con el QR o a mano', async () => {
  const p = await abrir({});
  await p.waitForSelector('#escanear:visible');
  await foto(p, 'a1-entrar');
  await p.click('#escanear');
  assert.deepEqual(await pedidos(p), [['escanear', {}]]);
  await p.evaluate(() => { contesta.entrar = { error: 'Código incorrecto. Míralo en el ordenador.' }; });
  await p.fill('#direccionPc', '192.168.1.5:8770'); await p.fill('#codigo', 'malo'); await p.click('#entrar .fila button');
  await p.getByText('Código incorrecto').waitFor();
  assert.ok(await p.isVisible('#entrar'));
  await p.evaluate(() => { contesta = {}; });
  await pedidos(p);
  await recibir(p, 'qr', 'http://192.168.1.5:8770/#ABCD2345');
  await p.waitForSelector('#dentro:visible');
  assert.deepEqual(await pedidos(p), [['entrar', { direccion: 'http://192.168.1.5:8770/#ABCD2345', codigo: '' }]]);
  assert.ok(await p.isHidden('#aviso'));
});

test('con Atomic Player, un botón para abrirlo ahí', async () => {
  const datos = { dentro: true, conectado: true, vista: vista([PC], [envio('1', 'peli.mp4', 'hecho'), envio('2', 'foto.png', 'hecho')]), guardados: ['1', '2'] };
  const sin = await abrir(datos);
  await sin.locator('.casilla', { hasText: 'peli' }).getByText('Abrir').waitFor();
  assert.equal(await sin.getByText('Ver en Player').count(), 0);
  const p = await abrir({ ...datos, player: true });
  await p.getByText('Ver en Player').click();   // solo uno: la foto no lo lleva
  assert.deepEqual(await pedidos(p), [['enPlayer', { id: '1' }]]);
});

test('recibir, guardar y abrir', async () => {
  const p = await abrir({ dentro: true, conectado: true, vista: vista([PC], [envio('1', 'playa.png', 'hecho'), envio('2', 'apuntes.pdf', 'esperando')]), guardados: ['1'] });
  await p.locator('.casilla', { hasText: 'playa' }).getByText('Abrir').click();
  await p.locator('.casilla', { hasText: 'apuntes' }).getByText('Guardar ↓').click();
  assert.deepEqual(await pedidos(p), [['abrir', { id: '1' }], ['guardar', { id: '2' }]]);
  await recibir(p, 'vista', vista([PC], [envio('1', 'playa.png', 'hecho'), envio('2', 'apuntes.pdf', 'hecho')]));
  await recibir(p, 'guardados', ['1', '2']);
  await p.locator('.casilla', { hasText: 'apuntes' }).getByText('Abrir').waitFor();
  assert.ok(await p.isHidden('#todo'), 'el zip es solo para el navegador');
  await foto(p, 'a2-recibido');
  await p.click('#solo');
  assert.deepEqual(await pedidos(p), [['solo', { si: false }]]);
  await recibir(p, 'conexion', false);
  await p.getByText('Sin conexión').waitFor();
  await recibir(p, 'conexion', true);
  await p.waitForSelector('#aviso', { state: 'hidden' });
  await recibir(p, 'fuera', 'El código de acceso ha cambiado. Míralo en el ordenador.');
  await p.waitForSelector('#escanear:visible');
  assert.equal(await p.locator('.casilla').count(), 0);
});

test('compartir desde otra app', async () => {
  const uno = [{ nombre: 'gato.jpg', bytes: 10 }], dos = [...uno, { nombre: 'clip.mp4', bytes: 20 }];
  // un solo aparato: directo, también si aún no había conectado
  let p = await abrir({ dentro: true, pendientes: uno });
  await recibir(p, 'vista', vista([PC]));
  await p.waitForFunction(() => pedidos.length);
  assert.deepEqual(await pedidos(p), [['mandar', { para: ['pc'] }]]);
  // varios: pregunta
  await recibir(p, 'vista', vista([PC, TAB]));
  await recibir(p, 'pendientes', dos);
  await p.waitForSelector('#pendientes:visible');
  await foto(p, 'a3-compartir');
  await p.locator('#aparatos label', { hasText: 'Mi PC' }).click();
  await p.click('#mandarPendientes');
  assert.deepEqual(await pedidos(p), [['mandar', { para: ['tab'] }]]);
  assert.ok(await p.isHidden('#pendientes'));
  // elegidos desde la propia app: van a lo marcado sin preguntar
  await p.click('#elegir');
  await recibir(p, 'elegidos', dos);
  assert.deepEqual(await pedidos(p), [['elegir', {}], ['mandar', { para: ['tab'] }]]);
  // sin conectar: espera, y sale al entrar
  p = await abrir({ pendientes: uno });
  await p.getByText('Conéctate al ordenador para enviar').waitFor();
  await recibir(p, 'qr', 'http://192.168.1.5:8770/#ABCD2345');
  await p.waitForSelector('#dentro:visible');
  await recibir(p, 'vista', vista([PC]));
  assert.deepEqual((await pedidos(p)).at(-1), ['mandar', { para: ['pc'] }]);
});

test('buscar actualizaciones contesta siempre', async () => {
  const p = await abrir({});
  await p.getByText('Atomic Send 0.2.0').waitFor();
  await p.click('#buscar');
  await p.getByText('Tienes la última versión.').waitFor();
  assert.ok(await p.isHidden('#novedad'));
});

test('sin errores en la consola', () => assert.deepEqual(errores, []));
