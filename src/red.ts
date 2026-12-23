import { networkInterfaces } from 'node:os';
import type { Red } from './tipos';

const VIRTUAL = /vethernet|virtualbox|vmware|vmnet|wsl|docker|^br-|^veth|hamachi|tailscale|zerotier|vpn|tap|^tun|^utun|loopback/i;
const nota = (r: Red) => (VIRTUAL.test(r.nombre) ? 10 : 0) + (r.ip.startsWith('192.168.') ? 0 : r.ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(r.ip) ? 2 : 5);

/** Las direcciones de este ordenador, primero la que seguramente es la wifi de casa */
export function redes(): Red[] {
  return Object.entries(networkInterfaces())
    .flatMap(([nombre, ds]) => (ds ?? []).filter(d => d.family === 'IPv4' && !d.internal && !d.address.startsWith('169.254.')).map(d => ({ nombre, ip: d.address })))
    .sort((a, b) => nota(a) - nota(b));
}
