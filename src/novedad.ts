import { app, net } from 'electron';
import { Aviso } from './centro';
import { REPO } from './tipos';

const API = process.env.ATOMIC_SEND_API ?? 'https://api.github.com';
const DESCARGAS = `https://github.com/${REPO}/releases/download/`;

export function esMasNueva(a: string, b: string): boolean {
  const n = (v: string) => v.split('.').map(x => Number.parseInt(x, 10) || 0), x = n(a), y = n(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0; }
  return false;
}
/** Mira en GitHub si hay una versión más nueva. Un portátil no se actualiza solo: se avisa y se abre la descarga */
export async function novedad(): Promise<{ version: string; url: string } | null> {
  let r: Response;
  try { r = await net.fetch(`${API}/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) }); }
  catch { throw new Aviso('No se ha podido comprobar. Revisa la conexión a internet.'); }
  if (r.status === 404) throw new Aviso('No hay ninguna versión publicada.');   // también si el repositorio es privado
  try {
    if (!r.ok) throw r.status;
    const u = await r.json() as { tag_name: string; assets: { name: string; browser_download_url: string }[] };
    const version = u.tag_name.replace(/^v/, ''), exe = u.assets.find(a => a.name.endsWith('.exe'));
    return exe?.browser_download_url.startsWith(DESCARGAS) && esMasNueva(version, app.getVersion()) ? { version, url: exe.browser_download_url } : null;
  } catch { throw new Aviso('No se ha podido comprobar. Inténtalo más tarde.'); }
}
