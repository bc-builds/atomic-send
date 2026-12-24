// En un emulador con la app de depuración ya instalada: hace de ordenador y le manda y recibe archivos de verdad
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _android } from 'playwright-core';
const { Centro, PC } = createRequire(import.meta.url)('../dist/centro.js');

const APP = 'app.atomicsend', M = mkdtempSync(join(tmpdir(), 'android-')), FOTOS = process.env.FOTOS;
if (FOTOS) mkdirSync(FOTOS, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1e8 });
const espera = ms => new Promise(r => setTimeout(r, ms));
const hasta = async (que, f, s = 60) => { for (let i = 0; i < s * 5; i++) { try { const r = await f(); if (r) { console.log('✓', que); return r; } } catch { /* aún no */ } await espera(200); } throw Error('No llega: ' + que); };
const centro = new Centro({ ui: 'dist/ui', temporal: join(M, 'paso'), carpeta: () => join(M, 'llega'), nombre: 'Mi PC' }, 'ABCD2345');
await centro.arrancar(8770);
const iguales = (a, b, que) => assert.ok(a.equals(b), que ?? 'no son idénticos');   // deepEqual con 30 MB distintos agota la memoria
// hace de GitHub: la app tiene que avisar de esta versión
createServer((q, r) => r.end(q.url === '/repos/bc-builds/atomic-send/releases/latest' ? JSON.stringify({ tag_name: 'v9.0.0', assets: [{ name: 'Atomic-Send-9.0.0.apk', browser_download_url: 'https://github.com/bc-builds/atomic-send/releases/download/v9.0.0/Atomic-Send-9.0.0.apk' }] }) : '{}')).listen(8124);
const v = () => centro.vista(PC);

adb('shell', `pm clear ${APP}; rm -rf "/sdcard/Download/Atomic Send" "/sdcard/Pictures/Atomic Send"`);   // lo que dejase otra prueba
adb('shell', `pm grant ${APP} android.permission.POST_NOTIFICATIONS`);
adb('shell', `am start -W -n ${APP}/.MainActivity`);
const [movil] = await _android.devices();
movil.setDefaultTimeout(240000);
const p = await (await movil.webView({ pkg: APP })).page();
p.setDefaultTimeout(120000);
const errores = [];
p.on('console', m => m.type() === 'error' && errores.push(m.text()));
p.on('pageerror', e => errores.push(String(e)));
const captura = async n => { if (FOTOS) { await espera(1500); writeFileSync(join(FOTOS, n + '.png'), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 })); } };

await p.waitForSelector('#escanear:visible');
await p.getByText('Versión 9.0.0 disponible').waitFor();
await p.click('#buscar');
await p.getByText('La versión 9.0.0 está disponible.').waitFor();
await captura('a1-entrar');
await p.fill('#direccionPc', 'hola'); await p.fill('#codigo', 'abcd-2345'); await p.click('#entrar .fila button');
await p.getByText('Dirección no válida').waitFor();
await p.fill('#direccionPc', `10.0.2.2:${centro.puerto}`); await p.fill('#codigo', 'MALO2345'); await p.click('#entrar .fila button');
await p.getByText('Código incorrecto').waitFor();
// lo mismo que hace la cámara al leer el QR
await p.evaluate(x => recibir('qr', x), `http://10.0.2.2:${centro.puerto}/#ABCD2345`);
await hasta('conectado', () => v().aparatos[0]?.conectado);
const yo = v().aparatos[0].id;

// del ordenador al móvil: se guarda solo
const png = readFileSync('ui/icono.png'), gordo = randomBytes(3e7);
writeFileSync(join(M, 'logo ñ.png'), png); writeFileSync(join(M, 'copia.bin'), gordo); writeFileSync(join(M, 'nota.txt'), 'Otoño\n');
for (const n of ['logo ñ.png', 'copia.bin', 'nota.txt']) await centro.enviar(join(M, n), [yo]);
await hasta('guardado solo', () => v().envios.length === 3 && v().envios.every(e => e.entregas[0].estado === 'hecho'));
await p.getByText('Abrir', { exact: true }).nth(2).waitFor();
await p.waitForFunction(() => document.querySelector('.trama img')?.naturalWidth === 512);
await captura('a2-recibido');
const saca = (de, a) => { adb('pull', de, join(M, a)); return readFileSync(join(M, a)); };
iguales(saca('/sdcard/Pictures/Atomic Send/logo ñ.png', 'x1'), png, 'la foto, en la galería');
iguales(saca('/sdcard/Download/Atomic Send/copia.bin', 'x2'), gordo);
assert.equal(saca('/sdcard/Download/Atomic Send/nota.txt', 'x3').toString(), 'Otoño\n');

// sin guardar solo, espera a que se lo pidas; y si se repite el nombre no lo pisa
await p.locator('#solo').click();
await centro.enviar(join(M, 'nota.txt'), [yo]);
await p.getByText('Guardar ↓').waitFor();
await espera(1000);
assert.equal(v().envios[0].entregas[0].estado, 'esperando');
await p.getByText('Guardar ↓').click();
await hasta('guardado a mano', () => v().envios[0].entregas[0].estado === 'hecho');
await hasta('sin pisar', () => adb('shell', 'ls "/sdcard/Download/Atomic Send"').includes('nota (1).txt'));

// Compartir desde otra app
adb('push', join(M, 'x1'), '/sdcard/Download/galeria.png'); adb('push', join(M, 'x2'), '/sdcard/Download/video.mp4');
adb('shell', 'content call --uri content://media --method scan_volume --arg external_primary');
const ids = Object.fromEntries([...adb('shell', 'content query --uri content://media/external/file --projection _id:_display_name').matchAll(/_id=(\d+), _display_name=(.+)/g)].map(m => [m[2].trim(), m[1]]));
const compartir = (n, tipo) => { const u = 'content://media/external/file/' + ids[n]; adb('shell', `am start -W -n ${APP}/.MainActivity -a android.intent.action.SEND -d ${u} -t ${tipo} --eu android.intent.extra.STREAM ${u} --grant-read-uri-permission`); };
compartir('galeria.png', 'image/png');
await hasta('compartido, directo al ordenador', () => v().envios[0].nombre === 'galeria.png' && v().envios[0].subida === 'lista');
iguales(readFileSync(join(M, 'llega', 'galeria.png')), png);

// con la app en segundo plano sigue
compartir('video.mp4', 'video/mp4');
adb('shell', 'input keyevent KEYCODE_HOME');
await hasta('en segundo plano', () => v().envios[0].nombre === 'video.mp4' && v().envios[0].subida === 'lista');
iguales(readFileSync(join(M, 'llega', 'video.mp4')), gordo);
await hasta('al rato cuelga', () => !v().aparatos[0].conectado, 60);
assert.ok(!adb('shell', `dumpsys activity services ${APP}`).includes('isForeground=true'), 'el servicio se ha parado');
adb('shell', `am start -W -n ${APP}/.MainActivity`);
await hasta('vuelve solo', () => v().aparatos[0].conectado);

// con dos aparatos pregunta a quién
const otro = 'b'.repeat(32);
await fetch(`http://127.0.0.1:${centro.puerto}/entrar`, { method: 'POST', body: JSON.stringify({ codigo: 'ABCD2345', ficha: otro, nombre: 'Tableta' }) });
await p.locator('#aparatos', { hasText: 'Tableta' }).waitFor();
compartir('galeria.png', 'image/png');
await p.waitForSelector('#pendientes:visible');
await captura('a3-compartir');
await p.locator('#aparatos label', { hasText: 'Mi PC' }).click();
await p.click('#mandarPendientes');
await hasta('solo a la tableta', () => centro.vista([...v().aparatos].find(a => a.nombre === 'Tableta').id).envios.length === 1);

centro.cambiarCodigo('NUEVO234');
await p.getByText('El código de acceso ha cambiado').waitFor();
assert.equal(await p.evaluate(() => fetch('https://github.com/').then(() => 'red', () => 'sin red')), 'sin red', 'la interfaz no sale a la red');
assert.deepEqual(errores.filter(e => !/github/.test(e)), []);
assert.ok(!adb('logcat', '-d', '-b', 'crash').includes(APP), 'sin cierres');
console.log('TODO BIEN');
await movil.close(); centro.parar();
process.exit(0);
