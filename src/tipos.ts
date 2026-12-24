// Lo que el centro le cuenta a cada aparato. Lo comparten src/ y ui/
/** De dónde salen las versiones nuevas */
export const REPO = 'bc-builds/atomic-send';
export type Estado = 'esperando' | 'pasando' | 'hecho' | 'fallo';
export interface Aparato { id: string; nombre: string; conectado: boolean }
export interface Entrega { nombre: string; bytes: number; estado: Estado }
export interface Envio {
  id: string; nombre: string; bytes: number;
  /** Lo he mandado yo */
  mio: boolean;
  de: string;
  /** Lo que ya ha llegado al ordenador */
  subido: number;
  subida: 'pasando' | 'lista' | 'fallo';
  /** Motivo, si ha fallado */
  error?: string;
  foto: boolean;
  /** El navegador sabe enseñarlo */
  visible: boolean;
  /** Se puede abrir sin riesgo desde el ordenador */
  abrible: boolean;
  /** Si es mío, todos los destinos; si no, solo la mía */
  entregas: Entrega[];
}
export interface Vista { yo: Aparato; aparatos: Aparato[]; envios: Envio[] }
export interface Red { nombre: string; ip: string }
