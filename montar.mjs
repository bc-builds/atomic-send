import { build } from 'esbuild';
import { cpSync, rmSync } from 'node:fs';

const comun = { bundle: true, logLevel: 'warning', target: 'es2022', minify: true, legalComments: 'none' };
rmSync('dist', { recursive: true, force: true });
await Promise.all([
  // centro.js suelto es solo para las pruebas: la app ya lo lleva dentro de main.js
  build({ ...comun, platform: 'node', format: 'cjs', external: ['electron'], outdir: 'dist', entryPoints: ['src/main.ts', 'src/preload.ts', 'src/centro.ts'] }),
  // la misma interfaz se abre en móviles que pueden tener unos años
  build({ ...comun, platform: 'browser', format: 'iife', target: ['chrome90', 'safari15.4', 'firefox98'], outdir: 'dist/ui', entryPoints: ['ui/app.ts'] }),
]);
cpSync('ui', 'dist/ui', { recursive: true, filter: f => !/\.ts$/.test(f) });
