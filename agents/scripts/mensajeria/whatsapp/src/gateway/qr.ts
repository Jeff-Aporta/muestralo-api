/**
 * EL QR DEL COBRO: convierte el QR en SVG que da la API (api-crm) en un PNG que WhatsApp sí acepta.
 *
 * POR QUÉ: la pasarela (Wompi de la empresa) devuelve el QR como `qr_svg`, pero WhatsApp NO admite SVG:
 * solo imágenes raster (PNG/JPEG). Antes el bot mandaba el link y el cliente tenía que abrirlo en el
 * navegador para escanearlo. Aquí se pinta el QR a píxeles y se manda como imagen, para que el cliente
 * lo escanee desde la app de su banco (Nequi, Daviplata, Bancolombia…) sin salir de WhatsApp.
 *
 * CÓMO (sin librerías de dibujo: Deno no trae ninguna):
 *   1. se lee el SVG del API (el `viewBox` y las formas oscuras: `<path>` y `<rect>`);
 *   2. los trazados se parsean a polígonos y se rasterizan con la regla de relleno «nonzero»;
 *   3. el PNG se escribe a mano (IHDR/IDAT/IEND con su CRC32) comprimiendo con `CompressionStream("deflate")`,
 *      que es el zlib (RFC 1950) que pide el PNG.
 *
 * El PNG sale a `pxPorModulo` píxeles por módulo (8 por defecto): el SVG del API viene a 256 px para un QR
 * de 41 módulos (6 px por módulo), y a 8 px por módulo el código se escanea de sobra en cualquier pantalla.
 */
import { log } from "../core/log.ts";

/** Un punto del SVG (en unidades del `viewBox`). */
type Punto = { x: number; y: number };

/** Un polígono (un subpath del `path`). */
type Poligono = Punto[];

/** El lienzo del SVG: su tamaño (en unidades del `viewBox`) y las formas que se pintan. */
export type LienzoSvg = { ancho: number; alto: number; formas: Poligono[] };

/** Los atributos de una etiqueta (`fill`, `d`, `x`…). */
function atributos(texto: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of texto.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*"([^"]*)"/g)) out[m[1]!.toLowerCase()] = m[2]!;
  return out;
}

/**
 * ¿La forma se pinta de oscuro?
 * El fondo del QR es un `<rect>` blanco: se ignora (el PNG se pinta de blanco por debajo).
 */
function esOscuro(fill: string | undefined): boolean {
  const f = (fill ?? "#000000").trim().toLowerCase();
  if (f === "none" || f === "transparent") return false;
  if (f === "#fff" || f === "#ffffff" || f === "white" || f === "rgb(255,255,255)") return false;
  return true;
}

/**
 * Convierte el `d` de un `<path>` en polígonos (un subpath por polígono).
 *
 * Se entienden los comandos de línea (M/m, L/l, H/h, V/v, Z/z) y, por si el SVG no es de un QR, las curvas
 * (C/c, Q/q) se aplanan y el arco (A/a) se toma como una recta: el QR del API solo usa líneas.
 */
export function parsearPath(d: string): Poligono[] {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:[eE][-+]?\d+)?/g) ?? [];
  const poligonos: Poligono[] = [];
  let actual: Poligono = [];
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let i = 0;
  const esNumero = (): boolean => i < tokens.length && /[-+\d.]/.test(tokens[i]![0]!);
  const num = (): number => Number(tokens[i++] ?? "0");
  const cerrar = (): void => {
    if (actual.length > 1) poligonos.push(actual);
    actual = [];
  };
  while (i < tokens.length) {
    const letra = tokens[i++]!;
    const cmd = letra.toUpperCase();
    const rel = letra !== cmd;
    switch (cmd) {
      case "M": {
        const nx = num();
        const ny = num();
        x = rel ? x + nx : nx;
        y = rel ? y + ny : ny;
        sx = x;
        sy = y;
        cerrar();
        actual = [{ x, y }];
        // Las parejas que siguen a un M son lineas implicitas.
        while (esNumero()) {
          const ax = num();
          const ay = num();
          x = rel ? x + ax : ax;
          y = rel ? y + ay : ay;
          actual.push({ x, y });
        }
        break;
      }
      case "L": {
        const nx = num();
        const ny = num();
        x = rel ? x + nx : nx;
        y = rel ? y + ny : ny;
        actual.push({ x, y });
        break;
      }
      case "H": {
        const nx = num();
        x = rel ? x + nx : nx;
        actual.push({ x, y });
        break;
      }
      case "V": {
        const ny = num();
        y = rel ? y + ny : ny;
        actual.push({ x, y });
        break;
      }
      case "C": {
        const c1x = rel ? x + num() : num();
        const c1y = rel ? y + num() : num();
        const c2x = rel ? x + num() : num();
        const c2y = rel ? y + num() : num();
        const ex = rel ? x + num() : num();
        const ey = rel ? y + num() : num();
        for (let t = 1; t <= 8; t++) {
          const u = t / 8;
          const v = 1 - u;
          actual.push({
            x: v * v * v * x + 3 * v * v * u * c1x + 3 * v * u * u * c2x + u * u * u * ex,
            y: v * v * v * y + 3 * v * v * u * c1y + 3 * v * u * u * c2y + u * u * u * ey,
          });
        }
        x = ex;
        y = ey;
        break;
      }
      case "Q": {
        const cx = rel ? x + num() : num();
        const cy = rel ? y + num() : num();
        const ex = rel ? x + num() : num();
        const ey = rel ? y + num() : num();
        for (let t = 1; t <= 4; t++) {
          const u = t / 4;
          const v = 1 - u;
          actual.push({
            x: v * v * x + 2 * v * u * cx + u * u * ex,
            y: v * v * y + 2 * v * u * cy + u * u * ey,
          });
        }
        x = ex;
        y = ey;
        break;
      }
      case "A": {
        // El arco se toma como una recta al punto final (no lo usa el QR del API).
        num();
        num();
        num();
        num();
        num();
        const ex = rel ? x + num() : num();
        const ey = rel ? y + num() : num();
        actual.push({ x: ex, y: ey });
        x = ex;
        y = ey;
        break;
      }
      case "Z": {
        if (actual.length) actual.push({ x: sx, y: sy });
        cerrar();
        x = sx;
        y = sy;
        break;
      }
      default:
        // Comando desconocido: se ignota (no rompe el resto del trazado).
        break;
    }
  }
  cerrar();
  return poligonos;
}

/**
 * Lee el SVG del API: el lienzo (viewBox) y las formas oscuras.
 * Devuelve null si el SVG no se puede leer (el bot manda solo el link).
 */
export function leerSvg(svg: string): LienzoSvg | null {
  if (!svg || !svg.includes("<svg")) return null;
  const vb = /viewBox\s*=\s*"([^"]+)"/i.exec(svg)?.[1]?.trim().split(/[\s,]+/).map(Number) ?? [];
  let ancho = vb.length === 4 ? Number(vb[2]) : 0;
  let alto = vb.length === 4 ? Number(vb[3]) : 0;
  if (!ancho || !alto) {
    ancho = Number(/width\s*=\s*"([\d.]+)/i.exec(svg)?.[1] ?? 0);
    alto = Number(/height\s*=\s*"([\d.]+)/i.exec(svg)?.[1] ?? 0);
  }
  if (!ancho || !alto) return null;
  const formas: Poligono[] = [];
  for (const m of svg.matchAll(/<(rect|path|polygon)\b([^>]*?)\/?>/gi)) {
    const attrs = atributos(m[2] ?? "");
    if (!esOscuro(attrs["fill"])) continue;
    const tipo = m[1]!.toLowerCase();
    if (tipo === "rect") {
      const x = Number(attrs["x"] ?? 0);
      const y = Number(attrs["y"] ?? 0);
      const w = Number(attrs["width"] ?? 0);
      const h = Number(attrs["height"] ?? 0);
      if (w > 0 && h > 0) formas.push([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]);
    } else if (tipo === "polygon") {
      const nums = (attrs["points"] ?? "").trim().split(/[\s,]+/).map(Number);
      const poly: Poligono = [];
      for (let i = 0; i + 1 < nums.length; i += 2) poly.push({ x: nums[i]!, y: nums[i + 1]! });
      if (poly.length > 2) formas.push(poly);
    } else {
      formas.push(...parsearPath(attrs["d"] ?? ""));
    }
  }
  if (!formas.length) return null;
  return { ancho, alto, formas };
}

/**
 * El tamaño del módulo (en unidades del viewBox): el menor salto entre coordenadas.
 * El SVG del API dibuja cada módulo como un cuadrado de 1x1, así que sale 1.
 */
function moduloUsuario(formas: Poligono[]): number {
  const xs = new Set<number>();
  const ys = new Set<number>();
  for (const f of formas) for (const p of f) {
    xs.add(p.x);
    ys.add(p.y);
  }
  const salto = (vals: number[]): number => {
    const s = [...vals].sort((a, b) => a - b);
    let min = Infinity;
    for (let i = 1; i < s.length; i++) {
      const d = s[i]! - s[i - 1]!;
      if (d > 1e-9 && d < min) min = d;
    }
    return min;
  };
  const m = Math.min(salto([...xs]), salto([...ys]));
  return Number.isFinite(m) && m > 0 ? m : 1;
}

/**
 * Rasteriza el lienzo (regla «nonzero») a píxeles: 0 = negro, 255 = blanco.
 * `escala` son los píxeles por unidad del viewBox.
 */
export function rasterizar(lienzo: LienzoSvg, escala: number): { ancho: number; alto: number; pixeles: Uint8Array<ArrayBuffer> } {
  const ancho = Math.max(1, Math.round(lienzo.ancho * escala));
  const alto = Math.max(1, Math.round(lienzo.alto * escala));
  const pixeles = new Uint8Array(ancho * alto).fill(255);
  type Borde = { x1: number; y1: number; x2: number; y2: number };
  const bordes: Borde[] = [];
  for (const f of lienzo.formas) {
    for (let i = 0; i < f.length; i++) {
      const a = f[i]!;
      const b = f[(i + 1) % f.length]!;
      if (a.y === b.y) continue; // los bordes horizontales no cruzan ninguna fila
      bordes.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
  }
  for (let j = 0; j < alto; j++) {
    const y = (j + 0.5) / escala;
    const cruces: { x: number; dir: number }[] = [];
    for (const b of bordes) {
      if ((b.y1 <= y && b.y2 > y) || (b.y2 <= y && b.y1 > y)) {
        const t = (y - b.y1) / (b.y2 - b.y1);
        cruces.push({ x: b.x1 + t * (b.x2 - b.x1), dir: b.y2 > b.y1 ? 1 : -1 });
      }
    }
    if (cruces.length < 2) continue;
    cruces.sort((a, b) => a.x - b.x);
    let giro = 0;
    for (let k = 0; k < cruces.length - 1; k++) {
      giro += cruces[k]!.dir;
      if (giro === 0) continue;
      const desde = Math.max(0, Math.round(cruces[k]!.x * escala));
      const hasta = Math.min(ancho - 1, Math.round(cruces[k + 1]!.x * escala) - 1);
      for (let x = desde; x <= hasta; x++) pixeles[j * ancho + x] = 0;
    }
  }
  return { ancho, alto, pixeles };
}

/** El CRC32 (el que pide el PNG). */
function crc32(datos: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of datos) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Un trozo del PNG (longitud + tipo + datos + CRC). */
function trozo(tipo: string, datos: Uint8Array): Uint8Array {
  // Longitud (4) + tipo (4) + datos + CRC (4).
  const cuerpo = new Uint8Array(8 + tipo.length + datos.length);
  const vista = new DataView(cuerpo.buffer);
  vista.setUint32(0, datos.length);
  for (let i = 0; i < tipo.length; i++) cuerpo[4 + i] = tipo.charCodeAt(i);
  cuerpo.set(datos, 8);
  const crc = crc32(cuerpo.subarray(4, 8 + datos.length));
  vista.setUint32(8 + datos.length, crc);
  return cuerpo;
}

/** Comprime con zlib (lo que quiere el PNG): `CompressionStream("deflate")` es el zlib de RFC 1950. */
async function comprimir(datos: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const flujo = new CompressionStream("deflate");
  const escritor = flujo.writable.getWriter();
  const escrito = escritor.write(datos);
  const cerrado = escritor.close();
  const partes: Uint8Array[] = [];
  const lector = flujo.readable.getReader();
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    if (value) partes.push(value);
  }
  await escrito;
  await cerrado;
  const total = partes.reduce((n, p) => n + p.length, 0);
  const salida = new Uint8Array(total);
  let offset = 0;
  for (const p of partes) {
    salida.set(p, offset);
    offset += p.length;
  }
  return salida;
}

/** Escribe el PNG (gris de 8 bits, sin entrelazado). */
export async function pngGris(ancho: number, alto: number, pixeles: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  // Cada fila lleva delante su byte de filtro (0 = «None»): el PNG no usa filtros complexes.
  const crudo = new Uint8Array((ancho + 1) * alto);
  for (let j = 0; j < alto; j++) {
    crudo[j * (ancho + 1)] = 0;
    crudo.set(pixeles.subarray(j * ancho, (j + 1) * ancho), j * (ancho + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const vista = new DataView(ihdr.buffer);
  vista.setUint32(0, ancho);
  vista.setUint32(4, alto);
  ihdr[8] = 8; // profundidad de bits
  ihdr[9] = 0; // gris
  ihdr[10] = 0; // compresión (deflate)
  ihdr[11] = 0; // filtro
  ihdr[12] = 0; // sin entrelazado
  const partes = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    trozo("IHDR", ihdr),
    trozo("IDAT", await comprimir(crudo)),
    trozo("IEND", new Uint8Array(0)),
  ];
  const total = partes.reduce((n, p) => n + p.length, 0);
  const salida = new Uint8Array(total);
  let offset = 0;
  for (const p of partes) {
    salida.set(p, offset);
    offset += p.length;
  }
  return salida;
}

/**
 * El PNG del QR que devuelve la API (`qr_svg`), o null si el SVG no se pudo leer.
 *
 * @param svg El QR en SVG (el `qr_svg` de `crear_link_pago`).
 * @param pxPorModulo Píxeles por módulo (8 por defecto: se escanea bien en cualquier pantalla).
 */
export async function svgAPng(svg: string, pxPorModulo = 8): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const lienzo = leerSvg(svg);
    if (!lienzo) return null;
    const escala = pxPorModulo / moduloUsuario(lienzo.formas);
    const r = rasterizar(lienzo, escala);
    const bytes = await pngGris(r.ancho, r.alto, r.pixeles);
    log("qr_png_generado", { ancho: r.ancho, alto: r.alto, bytes: bytes.length });
    return bytes;
  } catch (e) {
    // El QR es un extra: si falla, el bot sigue mandando el link (nunca se rompe el cobro por el QR).
    log("qr_png_error", { motivo: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
