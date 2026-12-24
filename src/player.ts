import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const exe = process.env.ATOMIC_PLAYER_EXE || (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'atomic-player', 'Atomic Player.exe') : '');
/** Si Atomic Player está en este ordenador: su instalador siempre lo deja ahí */
export const hayPlayer = () => !!exe && existsSync(exe);
/** Le pasa vídeos. Si ya estaba abierto, los recoge él */
export const abrirEnPlayer = (...rutas: string[]) => new Promise<void>((ok, mal) => {
  const entorno = { ...process.env };
  delete entorno.ELECTRON_RUN_AS_NODE;
  const p = spawn(exe, rutas, { cwd: dirname(exe), env: entorno, detached: true, stdio: 'ignore' });
  p.on('error', mal);
  p.on('spawn', () => { p.unref(); ok(); });
});
