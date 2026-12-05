// calentar.mjs — deja los vectores del catálogo LISTOS antes del primer mensaje de un cliente.
//
//   deno run -A herramientas/calentar.mjs [app]
//
// El emparejamiento por SIGNIFICADO (el texto del cliente en otro idioma) compara el embedding del texto con el de
// cada producto: eso son los vectores del catálogo (datos/catalogo-vectores.json, que no se versiona). Si se calcularan
// en el primer mensaje, el cliente esperaría un par de minutos; se calculan al instalar la raíz.
//
// Lo corre el instalador del bot (o el despliegue), nunca el agente.
import { abrir, productoPorSignificado } from './comun.mjs';

const app = process.argv[2] || 'la raíz';
const r = await productoPorSignificado(abrir(), 'pizza');
console.log(`vectores del catálogo de ${app}: ${r ? 'listos' : 'sin embebedor'}`);
