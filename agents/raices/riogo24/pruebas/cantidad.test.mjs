// La cotización NO inventa cantidades: lo que el cliente pide es lo que se cuenta.
//
//   deno task test   (desde la raíz de Riogo; equivalent: deno test -A pruebas/)
//
// El caso que abrió el encargo: «bueno, ¿cuánto vale la burger doble carne?» salió como «2 x Burger Doble
// Carne… $61.800». Las herramientas SI contaban 1 (la palabra «doble» es del NOMBRE del producto, no una
// cantidad); lo que las dobló fue el modelo al redactar, y el bot no lo corrigió. Aquí se fija el comportamiento
// de las herramientas: la cantidad es la EXPLÍCITA o 1.
//
// Las herramientas se corren como lo hace el BOT (el mismo runtime y los mismos argumentos).
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Corre `turno.mjs` como lo hace el bot y devuelve su JSON. */
async function turno(mensaje, extra = {}) {
  const args = ['run', '-A', '--quiet', join(RAIZ, 'herramientas', 'turno.mjs'), '--mensaje', mensaje];
  for (const [k, v] of Object.entries(extra)) args.push(k, v);
  const salida = await new Deno.Command(Deno.execPath(), { args, cwd: RAIZ, stdout: 'piped', stderr: 'piped' }).output();
  if (!salida.success) throw new Error(`turno.mjs falló: ${new TextDecoder().decode(salida.stderr).slice(-400)}`);
  return JSON.parse(new TextDecoder().decode(salida.stdout));
}

/** Las líneas confirmadas de la cotización: [{ codigo, cantidad, producto }]. */
const lineas = (t) => t.cotizacion.lineas.map((l) => ({ codigo: l.codigo, cantidad: l.cantidad, producto: l.producto }));

Deno.test('el caso del encargo: «¿cuánto vale la burger doble carne?» es 1, no 2', async () => {
  const t = await turno('bueno, ¿cuánto vale la burger doble carne?');
  assert.deepEqual(lineas(t), [{ codigo: '100000628', cantidad: 1, producto: 'Burger Doble Carne' }]);
  assert.equal(t.cotizacion.total_texto, '$30.900');
  assert.equal(t.cotizacion.marca, '[[cotizacion: 1 #100000628]]');
});

Deno.test('«doble» y «triple» son del NOMBRE del producto: nunca cuentan unidades', async () => {
  const t = await turno('¿cuánto vale la burger triple carne?');
  assert.deepEqual(lineas(t), [{ codigo: '112700018', cantidad: 1, producto: 'Burger Triple Carne' }]);
  assert.equal(t.cotizacion.total, 33900);
});

Deno.test('la cantidad es la EXPLÍCITA (números o palabras) y, si no hay, 1', async () => {
  assert.equal((await turno('quiero 2 burger doble carne')).cotizacion.lineas[0].cantidad, 2);
  assert.equal((await turno('quiero dos burger doble carne')).cotizacion.lineas[0].cantidad, 2);
  assert.equal((await turno('quiero una burger doble carne')).cotizacion.lineas[0].cantidad, 1);
  assert.equal((await turno('burger doble carne')).cotizacion.lineas[0].cantidad, 1);
});

Deno.test('un número que es parte del NOMBRE del producto no cuenta unidades', async () => {
  // «Manzana 3 L» es un producto del menú: el 3 va con el nombre, no son 3 manzanas.
  const t = await turno('quiero la manzana 3 l');
  assert.deepEqual(lineas(t), [{ codigo: '100000733', cantidad: 1, producto: 'Manzana 3 L' }]);
  // …pero si el cliente dice el nombre entero con un número delante, sí son 3 unidades.
  assert.equal((await turno('quiero 3 manzana 3 l')).cotizacion.lineas[0].cantidad, 3);
  // Y el «2» de «Coca Cola 2.5l» tampoco es cantidad: es parte del nombre.
  assert.deepEqual(lineas(await turno('quiero la coca cola 2.5l')), [{ codigo: '100000989', cantidad: 1, producto: 'Coca Cola 2.5l' }]);
  // Con un número delante, el del cliente sí cuenta.
  assert.equal((await turno('quiero 2 coca cola 2.5l')).cotizacion.lineas[0].cantidad, 2);
});

Deno.test('la «x» de un nombre («Nuggets X10») no se pierde ni se come', async () => {
  assert.deepEqual(lineas(await turno('quiero nuggets x10')), [{ codigo: '112500012', cantidad: 1, producto: 'Nuggets X10' }]);
  assert.deepEqual(lineas(await turno('quiero x10 nuggets')), [{ codigo: '112500012', cantidad: 1, producto: 'Nuggets X10' }]);
  assert.equal((await turno('quiero 2 nuggets x10')).cotizacion.lineas[0].cantidad, 2);
});

Deno.test('el mismo pedido dos veces es UNA línea con la cantidad sumada', async () => {
  const t = await turno('quiero burger doble carne y burger doble carne');
  assert.equal(t.cotizacion.lineas.length, 1);
  assert.equal(t.cotizacion.lineas[0].cantidad, 2);
  assert.equal(t.cotizacion.total, 61800);
});

Deno.test('las cantidades de otro idioma las pasa quien llama (--cantidades): sin listas de palabras', async () => {
  const t = await turno('two burgers please', { '--cantidades': JSON.stringify([{ texto: 'two burgers', cantidad: 2 }]) });
  assert.deepEqual(lineas(t), [{ codigo: '100000628', cantidad: 2, producto: 'Burger Doble Carne' }]);
  // Sin esa cantidad, y sin números ni palabras de número, es 1 (nunca se inventa).
  assert.equal((await turno('two burgers please')).cotizacion.lineas[0]?.cantidad ?? 1, 1);
});

Deno.test('la raíz dice qué textos no pudo leer: quien llama puede pedir las cantidades a un modelo', async () => {
  // «two burgers» se casó por SIGNIFICADO (está en otro idioma) y no trae cantidad escrita: hay que leerla.
  const t = await turno('two burgers please');
  assert.deepEqual(t.necesita_cantidades, [{ texto: 'two burgers please', producto: 'Burger Doble Carne' }]);
  // En español «burger doble carne» casa con las palabras del menú: no hay nada que leer.
  assert.deepEqual((await turno('burger doble carne')).necesita_cantidades, []);
});

Deno.test('la cantidad que pasa quien llama solo cuenta si su texto está en el mensaje', async () => {
  // El texto del lector tiene que estar ESCRITO en el mensaje: si el modelo lo tradujo, no cuenta (queda 1).
  const cambiado = await turno('deux pizzas', { '--cantidades': JSON.stringify([{ texto: 'dos', cantidad: 2 }]) });
  assert.equal(cambiado.cotizacion.lineas[0]?.cantidad ?? 1, 1);
  // …pero el que sí está escrito, cuenta.
  const leido = await turno('two burgers please', { '--cantidades': JSON.stringify([{ texto: 'two', cantidad: 2 }]) });
  assert.equal(leido.cotizacion.lineas[0].cantidad, 2);
});

Deno.test('una palabra del NOMBRE del producto nunca cuenta unidades, ni si la leyó alguien', async () => {
  // «doble» es del nombre de «Burger Doble Carne»: leerla como cantidad no cuenta.
  const t = await turno('burger doble carne', { '--cantidades': JSON.stringify([{ texto: 'doble', cantidad: 2 }]) });
  assert.equal(t.cotizacion.lineas[0].cantidad, 1);
  assert.equal(t.cotizacion.total, 30900);
});
