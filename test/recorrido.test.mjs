// Abre la app de verdad y dos móviles simulados. En Linux sin pantalla: xvfb-run npm test
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { _electron, chromium, devices } from 'playwright-core';

const base = mkdtempSync(join(tmpdir(), 'recorrido-')), carpeta = join(base, 'llega'), FOTOS = process.env.FOTOS;
if (FOTOS) mkdirSync(FOTOS, { recursive: true });
// hace de Atomic Player el propio Node: ejecuta lo que le pasen, así que el audio de la prueba apunta su propia ruta
const player = process.execPath, llega = join(base, 'player.txt');
// hace de GitHub: la app tiene que avisar de esta versión
const github = createServer((q, r) => r.end(JSON.stringify({ tag_name: 'v9.0.0', assets: [{ name: 'Atomic-Send-9.0.0.exe', browser_download_url: 'https://github.com/bc-builds/atomic-send/releases/download/v9.0.0/Atomic-Send-9.0.0.exe' }] })));
await new Promise(ok => github.listen(0, '127.0.0.1', ok));
const app = await _electron.launch({ args: ['.', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])], env: { ...process.env, ATOMIC_PLAYER_EXE: player, ATOMIC_SEND_DATOS: join(base, 'datos'), ATOMIC_SEND_CARPETA: carpeta, ATOMIC_SEND_PUERTO: '8790', ATOMIC_SEND_API: `http://127.0.0.1:${github.address().port}` } });
const pc = await app.firstWindow();
const nav = await chromium.launch({ executablePath: process.env.CHROMIUM ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined) });
after(async () => { await nav.close(); await app.close(); github.close(); });
pc.setDefaultTimeout(8000);
const errores = [];
const vigilar = (p, n) => { p.on('pageerror', e => errores.push(n + ': ' + e)); p.on('console', m => m.type() === 'error' && errores.push(n + ': ' + m.text())); };
vigilar(pc, 'pc');
const foto = async (p, n) => { if (FOTOS) { await p.waitForTimeout(500); await p.screenshot({ fullPage: true, path: join(FOTOS, n + '.png') }); } };
const casilla = (p, t) => p.locator('.casilla', { hasText: t });
async function movil(nombre, hash) {
  const p = await (await nav.newContext({ ...devices[nombre], acceptDownloads: true })).newPage();
  p.setDefaultTimeout(8000);
  vigilar(p, nombre);
  await p.goto(`http://127.0.0.1:8790/${hash}`);
  return p;
}
// una imagen de verdad, hecha con el propio navegador
const lienzo = await nav.newPage({ viewport: { width: 1200, height: 800 } });
await lienzo.setContent('<body style="margin:0;height:800px;background:radial-gradient(circle at 70% 35%,#fff 0 12%,#999 13%,#333 60%,#000),linear-gradient(#888,#000)"><div style="position:absolute;bottom:0;width:100%;height:300px;background:#555;clip-path:polygon(0 60%,25% 0,45% 55%,65% 15%,100% 70%,100% 100%,0 100%)">');
const img = join(base, 'montaña.png'), nota = join(base, 'apuntes.pdf');
await lienzo.screenshot({ path: img });
await lienzo.close();
writeFileSync(nota, '%PDF-1.4 de mentira');

let uno, dos;
test('entrar por el QR y a mano', async () => {
  await pc.locator('#qr svg').waitFor();
  await foto(pc, '1-pc-conectar');
  const cod = await pc.locator('#codigoPc').textContent();
  uno = await movil('iPhone 13', '#' + cod.replace('-', ''));
  await uno.locator('#aparatos label').waitFor();
  assert.ok(!uno.url().includes(cod.slice(0, 4)), 'el código no se queda en la barra');
  dos = await movil('Pixel 7', '');
  await foto(dos, '2-movil-codigo');
  await dos.fill('#codigo', 'MALO-MALO'); await dos.click('#entrar .fila button');
  await dos.getByText('Código incorrecto').waitFor();
  await dos.fill('#codigo', cod.toLowerCase()); await dos.click('#entrar .fila button');
  await dos.locator('#aparatos label').nth(1).waitFor();
  await pc.locator('#aparatos label').nth(1).waitFor();
  assert.deepEqual(await pc.locator('#aparatos span').allTextContents(), ['iPhone', 'Android']);
});

test('del móvil solo al ordenador', async () => {
  await uno.locator('#aparatos label', { hasText: 'Android' }).click();
  await uno.setInputFiles('#archivos', img);
  await casilla(uno, 'entregado a').waitFor();
  await casilla(pc, 'de iPhone').locator('.trama').waitFor();
  assert.deepEqual(readFileSync(join(carpeta, 'montaña.png')), readFileSync(img));
  assert.equal(await dos.locator('.casilla').count(), 0);
});

test('los vídeos y audios se abren en Atomic Player', async () => {
  assert.equal(await casilla(pc, 'montaña').getByText('en Player').count(), 0);
  writeFileSync(join(base, 'peli.mkv'), 'x'); writeFileSync(join(base, 'tema.mp3'), `require('fs').writeFileSync(${JSON.stringify(llega)}, process.argv[1])`);
  await uno.setInputFiles('#archivos', [join(base, 'peli.mkv'), join(base, 'tema.mp3')]);
  await casilla(pc, 'peli').getByText('Ver en Player').waitFor();
  await casilla(pc, 'tema').getByText('Oír en Player').click();
  for (let i = 0; i < 100 && !existsSync(llega); i++) await new Promise(r => setTimeout(r, 100));
  await new Promise(r => setTimeout(r, 200));
  assert.equal(readFileSync(llega, 'utf8'), join(carpeta, 'tema.mp3'));
  for (const n of ['peli', 'tema']) await casilla(pc, n).getByText('Quitar').click();
});

test('del ordenador a los dos', async () => {
  await pc.setInputFiles('#archivos', [img, nota]);
  await casilla(uno, 'apuntes.pdf').waitFor();
  await foto(uno, '3-movil-recibe');
  await casilla(dos, 'montaña').getByText('Ver', { exact: true }).click();
  await dos.waitForFunction(() => document.querySelector('#visor img')?.naturalWidth === 1200);
  await foto(dos, '4-movil-ver');
  await dos.click('#visor button');
  const [baja] = await Promise.all([dos.waitForEvent('download'), casilla(dos, 'montaña').getByText('Guardar').click()]);
  assert.equal(baja.suggestedFilename(), 'montaña.png');
  assert.deepEqual(readFileSync(await baja.path()), readFileSync(img));
  await casilla(pc, 'pendiente de guardar en iPhone').first().waitFor();
  const [zip] = await Promise.all([uno.waitForEvent('download'), uno.click('#todo')]);
  assert.match(zip.suggestedFilename(), /^Atomic Send .*\.zip$/);
  await casilla(pc, 'entregado a iPhone, Android').waitFor();
  await foto(pc, '5-pc-casillas');
  await foto(dos, '6-movil-guardado');
});

test('entre móviles, renombrar, volver y echar', async () => {
  await dos.locator('#aparatos label').first().click();   // quita el ordenador
  await dos.setInputFiles('#archivos', { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') });
  await casilla(uno, 'nota.txt').waitFor();
  assert.equal(await casilla(pc, 'nota.txt').count(), 0);
  await uno.click('#mio summary'); await uno.fill('#nombre', 'El mío'); await uno.click('#mio button');
  await pc.locator('#aparatos', { hasText: 'El mío' }).waitFor();
  await uno.reload();
  await casilla(uno, 'nota.txt').waitFor();
  assert.equal(await pc.locator('#aparatos label').count(), 2, 'al volver es el mismo aparato');
  await pc.click('#conectar summary'); await pc.click('#cambiarCodigo');
  await uno.getByText('El código de acceso ha cambiado').waitFor();
  assert.ok(await uno.locator('#entrar').isVisible());
  await pc.locator('#nadie').waitFor();
});

test('avisa de la versión nueva y abre su descarga', async () => {
  await pc.getByText('Versión 9.0.0 disponible').waitFor();
  await app.evaluate(({ shell }) => { shell.openExternal = async u => { globalThis.abierto = u; }; });
  await pc.click('#buscar');
  await pc.getByText('La versión 9.0.0 está disponible.').waitFor();
  github.removeAllListeners('request').on('request', (q, r) => r.end(JSON.stringify({ tag_name: 'v0.0.1', assets: [] })));
  await pc.click('#buscar');
  await pc.getByText('Tienes la última versión.').waitFor();
  github.removeAllListeners('request').on('request', (q, r) => { r.statusCode = 404; r.end('{}'); });
  await pc.click('#buscar');
  await pc.getByText('No hay ninguna versión publicada.').waitFor();
  await pc.screenshot({ path: `${process.env.FOTOS ?? 'salida'}/7-actualizar.png`, fullPage: true });
  await pc.click('#novedad button');
  await pc.waitForTimeout(300);
  assert.equal(await app.evaluate(() => globalThis.abierto), 'https://github.com/bc-builds/atomic-send/releases/download/v9.0.0/Atomic-Send-9.0.0.exe');
  assert.ok(await uno.isHidden('#novedad'), 'en el navegador del móvil no sale');
});

test('sin errores en la consola', () => assert.deepEqual(errores.filter(e => !/403/.test(e)), []));
