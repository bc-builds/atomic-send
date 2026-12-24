import { contextBridge, ipcRenderer, webUtils } from 'electron';

const pedir = async (que: string, ...datos: unknown[]) => {
  const r = await ipcRenderer.invoke('pedir', que, ...datos);   // los errores vuelven como dato: así llega el mensaje limpio
  if (r.error) throw Error(r.error);
  return r.datos;
};
contextBridge.exposeInMainWorld('ordenador', {
  situacion: () => pedir('situacion'),
  alCambiar: (f: (v: unknown) => void) => { ipcRenderer.on('vista', (_e, v) => f(v)); void pedir('vista').then(f); },
  enviar: async (f: File, para: string[]) => {
    const ruta = webUtils.getPathForFile(f);
    return ruta ? pedir('enviar', ruta, para) : pedir('pegado', f.name, new Uint8Array(await f.arrayBuffer()), para);   // pegado: no está en disco
  },
  version: () => pedir('version'),
  novedad: () => pedir('novedad'),
  descargar: () => pedir('descargar'),
  quitar: (id: string) => pedir('quitar', id),
  abrir: (id: string) => pedir('abrir', id),
  enPlayer: (id: string) => pedir('enPlayer', id),
  ensenar: (id: string) => pedir('ensenar', id),
  cambiarCarpeta: () => pedir('cambiarCarpeta'),
  cambiarCodigo: () => pedir('cambiarCodigo'),
});
