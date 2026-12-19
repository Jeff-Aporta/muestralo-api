/**
 * EL ADAPTADOR DEL REGISTRO GENERAL (SOLO LECTURA).
 *
 * QUÉ ES: la fuente de verdad de QUÉ APP EXISTE y QUÉ NÚMERO ATIENDE CADA CANAL. Vive en el meta repo
 * `muestralo-full` (su `registro/registro.sqlite`) y lo consultan los bots COMPARTIDOS (este bot y el de
 * Telegram). Las apps NO se copian aquí: se ENLAZAN por el registro (número → app).
 *
 * QUÉ GARANTIZA (lo observable):
 * - La base se abre en SOLO LECTURA: este bot nunca escribe en el registro general (quien escribe ahí es el
 *   meta repo, con su propio script).
 * - Si el flag está apagado (o no hay ruta), el servicio NO EXISTE: el bot se comporta exactamente igual que
 *   antes de existir este adaptador (cero consultas, cero cambios).
 * - Si el registro no está, no está bien o falla: el bot NO SE QUEDA MUDO. La consulta devuelve "nada" y el
 *   número cae al asistente genérico (como siempre).
 * - Una app que el registro dice que está `pausada` o `retirada` NO atiende: su número cae al genérico.
 * - El número se busca por su valor EXACTO y también por sus solo dígitos (así da igual si el registro guardó
 *   el Phone Number ID con o sin formato).
 *
 * POR QUÉ `node:sqlite` Y NO DER: el registro general es una base de OTRO repo, con un esquema SQL suyo (no de
 * entidades DER). Se lee con el motor nativo y en SOLO LECTURA: así el bot no depende de nada extra y, sobre
 * todo, no puede escribir en una base que no es suya (DER la abre para leer y escribir). El esquema canónico
 * está en `muestralo-full/registro/esquema.sql`: el bot no lo cambia ni lo copia.
 */
import { DatabaseSync } from "node:sqlite";
import { logFailure } from "./log.ts";

/** Una app del registro general (lo mínimo que el bot necesita de ella). */
export type AppRegistro = {
  /** El prefijo de la app (único, en minúsculas): da nombre a sus repos. */
  prefijo: string;
  /** El nombre de la app (lo que se muestra). */
  nombre: string;
  /** `activa`, `pausada` o `retirada`. Solo `activa` atiende números. */
  estado: string;
};

/** Un número del registro general con la app que lo atiende. */
export type VinculoRegistro = {
  /** El canal (`whatsapp`, `telegram`). */
  canal: string;
  /** El valor del número (en WhatsApp, el Phone Number ID: el mismo `iphone` que usa el bot). */
  valor: string;
  /** Una nota legible del número (`principal`, `soporte`…). */
  etiqueta: string | null;
  /** El prefijo de la app que atiende el número. */
  prefijo: string;
  /** El nombre de esa app. */
  nombre: string;
  /** El estado de esa app. */
  estado: string;
  /** El rol del vínculo (`principal`, `secundario`, `pruebas`). */
  rol: string;
};

/** El servicio de lectura del registro general. */
export type ServiceRegistro = {
  /** Si el flag de lectura está ENCENDIDO (no dice nada de si la base se pudo abrir). */
  activo: boolean;
  /** La ruta de la base (la que se pidió; vacía si no hay). */
  ruta: string;
  /** Si la base se pudo abrir y leer. */
  disponible: boolean;
  /** Las apps del registro (con su estado). */
  apps(): AppRegistro[];
  /** Los vínculos (número → app) de un canal (por defecto, `whatsapp`). */
  vinculos(canal?: string): VinculoRegistro[];
  /**
   * La app que atiende un número, según el registro general (`null` si el registro no lo conoce, si la app
   * no está activa o si el registro no está disponible).
   *
   * `valores` puede traer más de un candidato (el Phone Number ID y el teléfono visible): el registro
   * guarda el número como lo metió el meta repo, así que se busca por cualquiera de los dos.
   */
  appDeNumero(values: string | string[]): VinculoRegistro | null;
  /** Cierra la base (el bot la cierra al apagar). */
  cerrar(): void;
};

/** Cuánto tiempo se cachea la lectura del registro (ms): el registro cambia poco y el bot no lo martillea. */
const TTL_MS = 30_000;

/** Los dígitos de un valor (para comparar el mismo número con formatos distintos). */
const onlyDigits = (v: string): string => String(v ?? "").replace(/\D/g, "");

/** Un servicio que no hace nada (sin flag o sin base): el bot se comporta como si el registro no existiera. */
function serviceEmpty(route: string, active: boolean): ServiceRegistro {
  return {
    activo: active,
    ruta: route,
    disponible: false,
    apps: () => [],
    vinculos: () => [],
    appDeNumero: () => null,
    cerrar: () => {},
  };
}

/**
 * Crea el adaptador del registro general.
 *
 * `activo` es el FLAG: apagado, el servicio no abre nada y el bot no cambia de comportamiento. `ruta` es la
 * ruta de la base (la del meta repo); vacía = sin registro.
 */
export function createRegistry(op: { ruta: string; activo: boolean }): ServiceRegistro {
  const route = String(op.ruta ?? "").trim();
  if (!op.activo || !route) return serviceEmpty(route, op.activo);

  let db: DatabaseSync | null = null;
  try {
    // SOLO LECTURA: si la ruta está mal, esto falla (y NO crea una base nueva).
    db = new DatabaseSync(route, { readOnly: true });
  } catch (e) {
    logFailure("registro_no_abre", e, { ruta: route });
    return serviceEmpty(route, true);
  }

  let cache: { t: number; apps: AppRegistro[]; vinculos: VinculoRegistro[] } | null = null;

  /** Lee (con caché) las dos cosas del registro que el bot necesita: las apps y los vínculos. */
  const read = (): { apps: AppRegistro[]; vinculos: VinculoRegistro[] } => {
    const now = Date.now();
    if (cache && now - cache.t < TTL_MS) return cache;
    const apps: AppRegistro[] = [];
    const vinculos: VinculoRegistro[] = [];
    try {
      for (const row of db!.prepare("SELECT prefijo, nombre, estado FROM apps ORDER BY prefijo").all() as any[]) {
        apps.push({ prefijo: String(row.prefijo ?? ""), nombre: String(row.nombre ?? ""), estado: String(row.estado ?? "") });
      }
      for (
        const row of db!.prepare(
          `SELECT n.canal AS canal, n.valor AS valor, n.etiqueta AS etiqueta,
                  a.prefijo AS prefijo, a.nombre AS nombre, a.estado AS estado, v.rol AS rol
             FROM numeros n
             JOIN vinculos v ON v.numero_id = n.id
             JOIN apps a ON a.id = v.app_id
            ORDER BY n.canal, n.valor, a.prefijo`,
        ).all() as any[]
      ) {
        vinculos.push({
          canal: String(row.canal ?? ""),
          valor: String(row.valor ?? ""),
          etiqueta: row.etiqueta === null || row.etiqueta === undefined ? null : String(row.etiqueta),
          prefijo: String(row.prefijo ?? ""),
          nombre: String(row.nombre ?? ""),
          estado: String(row.estado ?? ""),
          rol: String(row.rol ?? ""),
        });
      }
    } catch (e) {
      // EL REGISTRO CAMBIÓ O ESTÁ MAL: no se tumba el bot (queda lo que ya se sabía, si algo).
      logFailure("registro_consulta", e, { ruta: route });
      return cache ?? { apps, vinculos };
    }
    cache = { t: now, apps, vinculos };
    return cache;
  };

  return {
    activo: true,
    ruta: route,
    disponible: true,
    apps: () => read().apps,
    vinculos: (canal = "whatsapp") => read().vinculos.filter((v) => v.canal === canal),
    appDeNumero(values: string | string[]): VinculoRegistro | null {
      const candidatos = (Array.isArray(values) ? values : [values]).map((v) => String(v ?? "").trim()).filter(Boolean);
      if (!candidatos.length) return null;
      const digits = candidatos.map(onlyDigits);
      for (const v of read().vinculos) {
        if (v.canal !== "whatsapp") continue;
        const coincide = candidatos.some((c) => v.valor === c) ||
          digits.some((d) => d.length > 0 && onlyDigits(v.valor) === d);
        if (coincide) {
          // UNA APP QUE NO ESTÁ ACTIVA NO ATIENDE (su número cae al genérico).
          return v.estado === "activa" ? v : null;
        }
      }
      return null;
    },
    cerrar() {
      try {
        db?.close();
      } catch (e) {
        logFailure("registro_cierra", e, { ruta: route });
      }
      db = null;
    },
  };
}
