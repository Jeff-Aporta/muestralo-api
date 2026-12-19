/**
 * Formatos compartidos (los importan el enrutador y el seguimiento).
 *
 * POR QUÉ UN ARCHIVO PROPIO: el importe en pesos lo usan dos sitios (el resumen del cobro y el aviso
 * del resultado del pago) y no puede vivir en uno de ellos: el seguimiento no puede importar el
 * enrutador (que lo usa) sin crear un ciclo.
 */

/** El importe en pesos (56.000): el separador de miles, sin depender del idioma del proceso. */
export function weights(n: number): string {
  return `$${Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}
