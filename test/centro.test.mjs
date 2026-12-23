// El centro solo, sin ventana: node --test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
const { Centro, PC, nombreSeguro } = createRequire(import.meta.url)('../dist/centro.js');

const base = mkdtempSync(join(tmpdir(), 'centro-')), carpeta = join(base, 'llega'), temporal = join(base, 'paso');
const c = new Centro({ ui: 'dist/ui', temporal, carpeta: () => carpeta, nombre: 'Mi PC' }, 'ABCD2345');
await c.arrancar(0, '127.0.0.1');
const url = `http://127.0.0.1:${c.puerto}`;
after(() => c.parar());
const espera = ms => new Promise(r => setTimeout(r, ms));
const hasta = async f => { for (let i = 0; i < 100 && !f(); i++) await espera(30); assert.ok(f(), String(f)); };
const post = (r, body) => fetch(url + r, { method: 'POST', body });
async function socio(nombre) {
  const t = randomBytes(16).toString('hex');
  assert.equal((await post('/entrar', JSON.stringify({ codigo: 'abcd-2345', ficha: t, nombre }))).status, 200);
  const s = { t, id: c.vista(PC).aparatos.at(-1).id, ve: () => c.vista(s.id).envios };
  s.sube = (n, d, ...para) => post(`/subir?t=${t}&nombre=${encodeURIComponent(n)}&para=${para.join(',')}`, d);
  s.baja = (id, mas = '', h = {}) => fetch(`${url}/archivo/${id}?t=${t}${mas}`, { headers: h });
  return s;
}
const a = await socio('Móvil'), b = await socio('Móvil');

test('dos aparatos iguales no se confunden', () => assert.deepEqual(c.vista(PC).aparatos.map(x => x.nombre), ['Móvil', 'Móvil 2']));

test('del móvil al ordenador, sin pisar nada', async () => {
  const d = randomBytes(3e6);
  for (const _ of [1, 2]) assert.equal((await a.sube('foto ñ.jpg', d, PC)).status, 200);
  assert.deepEqual(readdirSync(carpeta).sort(), ['foto ñ (2).jpg', 'foto ñ.jpg']);
  assert.deepEqual(readFileSync(join(carpeta, 'foto ñ.jpg')), d);
  assert.equal(c.vista(PC).envios[0].entregas[0].estado, 'hecho');
  assert.equal(b.ve().length, 0, 'un tercero no lo ve');
  assert.equal((await b.baja(c.vista(PC).envios[0].id)).status, 404, 'ni lo baja');
});

test('un nombre con ruta no se sale de la carpeta', async () => {
  assert.equal((await a.sube('../../fuera.txt', 'x', PC)).status, 200);
  assert.ok(!existsSync(join(base, 'fuera.txt')) && existsSync(join(carpeta, '.._.._fuera.txt')));
  assert.equal(nombreSeguro('CON.txt'), '_CON.txt');
  assert.ok(nombreSeguro('x'.repeat(400) + '.jpeg').endsWith('.jpeg'));
});

test('del ordenador a dos móviles, con trozos y zip', async () => {
  const d = randomBytes(2e6), r1 = join(base, 'v.mp4'), r2 = join(base, 'nota.html');
  writeFileSync(r1, d); writeFileSync(r2, '<script>alert(1)</script>');
  mkdirSync(join(base, 'otra')); writeFileSync(join(base, 'otra', 'v.mp4'), 'otro');
  for (const r of [r1, r2, join(base, 'otra', 'v.mp4')]) await c.enviar(r, [a.id, b.id]);
  const v = a.ve().find(e => e.bytes === 2e6), h = a.ve().find(e => e.nombre === 'nota.html');
  const p = await a.baja(v.id, '&ver', { Range: 'bytes=100-199' });
  assert.equal(p.status, 206);
  assert.deepEqual(Buffer.from(await p.arrayBuffer()), d.subarray(100, 200));
  assert.equal(a.ve().find(e => e.id === v.id).entregas[0].estado, 'esperando', 'mirarlo no cuenta como guardado');
  const pag = await a.baja(h.id, '&ver');
  assert.match(pag.headers.get('content-disposition'), /^attachment/, 'una página ajena nunca se abre dentro');
  assert.deepEqual(Buffer.from(await (await a.baja(v.id)).arrayBuffer()), d);
  const estados = () => c.vista(PC).envios.find(e => e.id === v.id).entregas.map(x => x.estado).join();
  await hasta(() => estados() === 'hecho,esperando');
  const z = await fetch(`${url}/todo?t=${b.t}`), bytes = Buffer.from(await z.arrayBuffer());
  assert.equal(Number(z.headers.get('content-length')), bytes.length);
  writeFileSync(join(base, 't.zip'), bytes);
  const lista = execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(sorted(z.namelist()))', join(base, 't.zip')], { encoding: 'utf8' });
  assert.equal(lista.trim(), "['nota.html', 'v (2).mp4', 'v.mp4']");
  await hasta(() => b.ve().every(e => e.entregas[0].estado === 'hecho'));
});

test('de móvil a móvil, y al quitarlo se borra la copia pero no el original', async () => {
  await a.sube('m.txt', 'hola', b.id);
  const e = b.ve()[0];
  assert.equal(await (await b.baja(e.id)).text(), 'hola');
  assert.equal(readdirSync(temporal).length, 1);
  c.quitar(a.id, e.id);
  await hasta(() => !readdirSync(temporal).length);
  for (const x of c.vista(PC).envios) c.quitar(PC, x.id);
  assert.ok(existsSync(join(base, 'v.mp4')) && existsSync(join(carpeta, 'foto ñ.jpg')));
});

test('quitarlo mientras se baja no lo corta, y luego se limpia', async () => {
  const d = randomBytes(2e7);
  await a.sube('g.bin', d, b.id);
  const e = b.ve()[0], r = await b.baja(e.id);
  c.quitar(a.id, e.id);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), d);
  await hasta(() => !b.ve().some(x => x.id === e.id) && !readdirSync(temporal).length);
});

test('si se corta la subida no queda nada a medias', async () => {
  const antes = readdirSync(carpeta).length;
  await new Promise(ok => {
    const q = request(`${url}/subir?t=${a.t}&nombre=corte.bin&para=pc`, { method: 'POST', headers: { 'Content-Length': 1e7 } });
    q.on('error', ok); q.write(randomBytes(1e6)); setTimeout(() => q.destroy(), 100); q.on('close', ok);
  });
  await hasta(() => c.vista(PC).envios[0].subida === 'fallo');
  assert.equal(readdirSync(carpeta).length, antes);
  assert.equal(readdirSync(temporal).length, 0);
});

test('sin código no se entra, y no se puede ir probando', async () => {
  assert.equal((await fetch(url + '/eventos?t=nada')).status, 401);
  assert.equal((await post('/subir?nombre=x&para=pc', 'x')).status, 401);
  const r = [];
  for (let i = 0; i < 10; i++) r.push((await post('/entrar', JSON.stringify({ codigo: 'ZZZZ' + i }))).status);
  assert.deepEqual([r[0], r.at(-1)], [403, 429]);
  c.cambiarCodigo('NUEVO234');
  assert.equal((await post('/subir?t=' + a.t + '&nombre=x&para=pc', 'x')).status, 401, 'el código nuevo echa a los de antes');
});
