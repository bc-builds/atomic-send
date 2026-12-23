// La parte nativa de Android, en un emulador o móvil con las dos apk de depuración instaladas (assembleDebug y assembleDebugAndroidTest)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { Centro, PC } = createRequire(import.meta.url)('../dist/centro.js');

const M = mkdtempSync(join(tmpdir(), 'enlace-')), adb = (...a) => execFileSync('adb', a, { encoding: 'utf8' });
const png = readFileSync('ui/icono.png'), gordo = randomBytes(3e7);
writeFileSync(join(M, 'logo ñ.png'), png); writeFileSync(join(M, 'copia.bin'), gordo); writeFileSync(join(M, 'nota.txt'), 'Otoño\n');
let yo = '', fase = 0;
const centro = new Centro({ ui: 'dist/ui', temporal: join(M, 'paso'), carpeta: () => join(M, 'llega'), nombre: 'Mi PC', alCambiar: v => {
  const a = v.aparatos[0];
  if (!a) return;
  yo = a.id;
  if (fase === 0) { fase = 1; for (const n of ['copia.bin', 'nota.txt', 'logo ñ.png']) void centro.enviar(join(M, n), [yo]); }
  if (fase === 1 && a.nombre === 'Listo') { fase = 2; void centro.enviar(join(M, 'nota.txt'), [yo]); }
  if (fase === 2 && a.nombre === 'Fin') { fase = 3; centro.cambiarCodigo('NUEVO234'); }
} }, 'ABCD2345');
await centro.arrancar(8770);
adb('shell', 'pm clear app.atomicsend; rm -rf "/sdcard/Download/Atomic Send" "/sdcard/Pictures/Atomic Send"');
let dicho = '';
await new Promise(ok => {
  const p = spawn('adb', ['shell', 'am', 'instrument', '-w', '-r', '-e', 'direccion', `10.0.2.2:${centro.puerto}`, 'app.atomicsend.test/app.atomicsend.Prueba']);
  p.stdout.on('data', d => { dicho += d; process.stdout.write(d); });
  p.on('close', ok);
});
assert.match(dicho, /TODO BIEN/);
const saca = (de, a) => { adb('pull', de, join(M, a)); return readFileSync(join(M, a)); };
assert.ok(saca('/sdcard/Pictures/Atomic Send/logo ñ.png', 'x1').equals(png), 'la foto, en la galería');
assert.ok(saca('/sdcard/Download/Atomic Send/copia.bin', 'x2').equals(gordo));
for (const n of ['nota.txt', 'nota (1).txt']) assert.equal(saca('/sdcard/Download/Atomic Send/' + n, 'x3').toString(), 'Otoño\n');
const subido = readFileSync(join(M, 'llega', 'de móvil.png'));
assert.equal(subido.length, png.length + 2e7);
assert.deepEqual(subido.subarray(0, png.length), png);
assert.ok(centro.vista(PC).envios.filter(e => e.mio).every(e => e.entregas[0].estado === 'hecho'));
console.log('ARCHIVOS IDÉNTICOS');
process.exit(0);
