/**
 * EL QR DEL COBRO: el SVG que da el API (api-crm) se convierte en un PNG que WhatsApp sí acepta.
 *
 * Se prueba de punta a punta lo que importa: que el PNG sea un PNG de verdad, del tamaño justo y con
 * los MÓDULOS del QR en su sitio (si un módulo se pierde, el cliente no puede escanearlo).
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { leerSvg } from "../../src/gateway/qr.ts";
import { parsearPath } from "../../src/gateway/qr.ts";
import { svgAPng } from "../../src/gateway/qr.ts";

/** Un QR de mentira en SVG (como el del API): 9x9 unidades = 5x5 módulos con 2 de margen. */
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
  '<rect width="9" height="9" fill="#ffffff"/>' +
  '<path fill="#000000" d="M2 2h1v1h-1zM3 2h1v1h-1zM5 2h1v1h-1zM2 3h1v1h-1zM4 3h1v1h-1zM6 3h1v1h-1zM2 5h1v1h-1zM4 5h1v1h-1zM6 5h1v1h-1z"/>' +
  "</svg>";

/** Los módulos del SVG de arriba (lo que el PNG tiene que reproducir). */
const MODULOS = [
  [0, 0],
  [1, 0],
  [3, 0],
  [0, 1],
  [2, 1],
  [4, 1],
  [0, 3],
  [2, 3],
  [4, 3],
];

/** Descomprime el zlib (el IDAT del PNG). */
async function inflar(datos: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const flujo = new DecompressionStream("deflate");
  const escritor = flujo.writable.getWriter();
  const partes: Uint8Array[] = [];
  const lector = flujo.readable.getReader();
  const leyendo = (async () => {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      if (value) partes.push(value);
    }
  })();
  await escritor.write(datos);
  await escritor.close();
  await leyendo;
  const salida = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of partes) {
    salida.set(p, offset);
    offset += p.length;
  }
  return salida;
}

/** Los píxeles (gris) de un PNG: lee el IHDR y descomprime el IDAT. */
async function pixelesDelPng(png: Uint8Array): Promise<{ ancho: number; alto: number; pixeles: Uint8Array }> {
  const vista = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let ancho = 0;
  let alto = 0;
  const idat: Uint8Array[] = [];
  while (offset < png.length) {
    const largo = vista.getUint32(offset);
    const tipo = String.fromCharCode(...png.slice(offset + 4, offset + 8));
    if (tipo === "IHDR") {
      ancho = vista.getUint32(offset + 8);
      alto = vista.getUint32(offset + 12);
    }
    if (tipo === "IDAT") idat.push(png.slice(offset + 8, offset + 8 + largo));
    offset += 12 + largo;
  }
  const comprimido = new Uint8Array(idat.reduce((n, p) => n + p.length, 0)) as Uint8Array<ArrayBuffer>;
  let o = 0;
  for (const p of idat) {
    comprimido.set(p, o);
    o += p.length;
  }
  const crudo = await inflar(comprimido);
  const pixeles = new Uint8Array(ancho * alto);
  for (let j = 0; j < alto; j++) pixeles.set(crudo.subarray(j * (ancho + 1) + 1, j * (ancho + 1) + 1 + ancho), j * ancho);
  return { ancho, alto, pixeles };
}

Deno.test("qr: el SVG del API se lee (el viewBox y los módulos)", () => {
  const lienzo = leerSvg(SVG);
  assert(lienzo, "el SVG se lee");
  assertEquals([lienzo!.ancho, lienzo!.alto], [9, 9]);
  assertEquals(lienzo!.formas.length, MODULOS.length, "un módulo = una forma");
  // El fondo blanco NO se pinta: el PNG sale con fondo blanco por debajo.
  assertEquals(lienzo!.formas[0], [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 2 }]);
});

Deno.test("qr: el trazado se parsea a polígonos (M/h/v/z)", () => {
  const poligonos = parsearPath("M2 2h1v1h-1z");
  assertEquals(poligonos.length, 1);
  assertEquals(poligonos[0], [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 2 }]);
});

Deno.test("qr: el SVG se convierte en un PNG con los módulos en su sitio", async () => {
  const png = await svgAPng(SVG, 8);
  assert(png, "sale un PNG");
  assertEquals([...png!.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "firma PNG");
  const { ancho, alto, pixeles } = await pixelesDelPng(png!);
  assertEquals([ancho, alto], [72, 72], "9 unidades x 8 píxeles por módulo");
  const px = 8;
  for (const [x, y] of MODULOS) {
    assertEquals(pixeles[(y + 2) * px * ancho + (x + 2) * px] < 128, true, `el módulo (${x},${y}) es negro`);
  }
  // El margen (zona quieta) es blanco: sin él el móvil no lee el código.
  assertEquals(pixeles[0] > 128, true, "la zona quieta es blanca");
  assertEquals(pixeles[(5 * px) * ancho + (6 * px)] < 128, true, "el módulo (4,3) es negro");
  assertEquals(pixeles[(5 * px) * ancho + (5 * px)] > 128, true, "donde no hay módulo, el cuadro es blanco");
});

Deno.test("qr: un SVG que no se puede leer devuelve null (el bot manda solo el link)", async () => {
  assertEquals(await svgAPng(""), null);
  assertEquals(await svgAPng("<html><body>no es un svg</body></html>"), null);
});
