/**
 * migrar-bus.ts - LA MIGRACIÓN DE LAS BASES (F4/F5 de la spec del sistema central).
 *
 * QUÉ HACE: hoy el bot tiene UNA base para todas sus apps (`datos/whatsapp.sqlite`, las tablas `whatsapp_*`).
 * El destino es UNA base por app, en el repo de la app (`apps/<slug>/db/<slug>.sqlite`), con el ESQUEMA
 * ESTÁNDAR del bus (`hilos` + `com_mensajes` + `whatsapp_mensajes`), y la conversación CON EL AUTOR en la base
 * del PERFIL (`<perfil>/datos/sistema.sqlite`, la app `inbox`).
 *
 * CÓMO:
 *   1. COPIA DE SEGURIDAD ANTES de tocar nada (una copia CONSISTENTE: `VACUUM INTO`, con lo que está en el WAL).
 *   2. Recorre la base del origen (SOLO LECTURA) y reparte las conversaciones por app: la app de la
 *      conversación (la que atiende el número; si no hay, la genérica) y, si la conversación es con el autor,
 *      la app `inbox` (la base del perfil).
 *   3. Escribe con las MISMAS primitivas que el bus (`<perfil>/mensaje/db.mjs`): el hilo, el `com_mensajes` y
 *      su companion `whatsapp_mensajes` (con el `wamid` y el `hash` de idempotencia).
 *   4. Imprime los CONTEOS de antes y después, y dice si cuadran.
 *
 * IDEMPOTENTE: el `hash` del mensaje es el mismo en cada corrida (`wamid:<wamid>` o `msg:<id>`), y el índice
 * ÚNICO del `hash` en la companion hace que la segunda pasada NO escriba nada. Se puede repetir mil veces.
 *
 * LA BASE ORIGINAL NO SE BORRA: al terminar se dice si los conteos cuadran; con `--archivar` (y solo si
 * cuadran) se RENOMBRA (no se borra: nada de `rm`, nada de `DROP`).
 *
 *   deno task migrar-bus [--origen <ruta>] [--raiz <ruta>] [--perfil <ruta>] [--archivar] [--sin-eventos]
 */
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "@std/path";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { rutaBaseDeApp } from "../src/core/central.ts";
import { cargarConfig, cargarSecretos } from "../src/core/config.ts";
import { log, logError } from "../src/core/log.ts";

/** El canal del bus: aquí solo hay WhatsApp. */
const CANAL = "wpp";

/** Las primitivas del bus (el perfil instalado): el esquema y la idempotencia son los suyos. */
type PrimitivasBus = {
  abrirBase: (ruta: string) => { db: unknown; ruta: string };
  abrirHilo: (
    db: unknown,
    o: { appid: string; canal: string; destino: string; hilo?: string | null; nombre?: string },
  ) => string;
  registrarMensaje: (
    db: unknown,
    o: {
      appid: string;
      canal: string;
      clave: string;
      direccion: string;
      texto: string;
      tipo: string;
      iusuario?: string | null;
      hash: string;
      idExterno?: string | null;
    },
  ) => { id: number; imensaje: string; hash: string; clave: string };
  actualizarEstado: (
    db: unknown,
    canal: string,
    id: number,
    estado: string,
    idExterno?: string | null,
    error?: string | null,
  ) => void;
  porHash: (db: unknown, canal: string, hash: string) => { companion: unknown; mensaje: unknown } | null;
  hashMensaje: (o: {
    appid: string;
    canal: string;
    destino: string;
    ref: string | null;
    texto?: string;
    ahora?: string;
  }) => string;
  evento: (db: unknown, tipo: string, detalle?: string | null, meta?: unknown) => void;
};

/** Una fila del origen (la base del bot). */
type FilaConversacion = { id: string; icontacto: string; iphone: string; app: string; fhventana: string | null };
type FilaMensaje = {
  id: string;
  wamid: string | null;
  iconversacion: string;
  direccion: string;
  tipo: string;
  texto: string | null;
  estado: string;
  error: string | null;
  fhcre: string;
};
type FilaEvento = { id: string; campo: string; jpayload: unknown; fhcre: string };

/** El resultado de la migración para una app. */
export type ResultadoApp = {
  appid: string;
  base: string;
  /** Los mensajes del origen que pertenecen a esta app. */
  antes: number;
  /** Cuántos de esos están (ya) en la base central. */
  despues: number;
  /** Cuántos se escribieron en esta corrida. */
  nuevos: number;
  /** Las filas que hay en total en `com_mensajes` de la base (puede haber más: las del bot en vivo). */
  filas: number;
  /** Los hilos (conversaciones) migrados. */
  hilos: number;
  /** Los eventos crudos llevados a `eventos` (la trazabilidad). */
  eventos: number;
};

/** El resultado de la migración entera. */
export type ResultadoMigracion = {
  origen: string;
  respaldo: string | null;
  apps: ResultadoApp[];
  /** Si los conteos cuadran (antes = después en todas las apps). */
  cuadra: boolean;
  /** Si la base original sigue intacta (la migración NO la borra). */
  origenIntacto: boolean;
};

/** El directorio del perfil instalado (donde vive el bus). */
function dirPerfil(): string {
  const propio = Deno.env.get("SISTEMA_PERFIL_DIR")?.trim();
  if (propio) return propio;
  const casa = Deno.env.get("HOME") ?? ".";
  return join(casa, ".dsh", "profiles", "dsh-chat-assistant");
}

/** Las primitivas del bus. Si el perfil no está, no hay migración (se dice y se sale). */
async function primitivas(): Promise<PrimitivasBus | null> {
  try {
    const dir = dirPerfil();
    const db = await import(pathToFileURL(join(dir, "mensaje", "db.mjs")).href);
    const bus = await import(pathToFileURL(join(dir, "mensaje", "bus.mjs")).href);
    return {
      abrirBase: db.abrirBase,
      abrirHilo: db.abrirHilo,
      registrarMensaje: db.registrarMensaje,
      actualizarEstado: db.actualizarEstado,
      porHash: db.porHash,
      hashMensaje: bus.hashMensaje,
      evento: db.evento,
    } as unknown as PrimitivasBus;
  } catch (e) {
    logError("bus_no_disponible", e, { perfil: dirPerfil() });
    return null;
  }
}

/** ¿Existe la tabla? (las bases viejas pueden no tenerla). */
function tieneTabla(db: DatabaseSync, tabla: string): boolean {
  try {
    return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(tabla);
  } catch {
    return false;
  }
}

/**
 * LA COPIA DE SEGURIDAD (consistente: `VACUUM INTO` incluye lo que está en el WAL).
 * Va a una carpeta FECHA antes de tocar nada. Devuelve la ruta del fichero copiado.
 */
export function copiaDeSeguridad(origen: string, carpeta: string): string | null {
  try {
    Deno.mkdirSync(carpeta, { recursive: true });
    const destino = join(carpeta, "whatsapp.sqlite");
    if (existsSync(destino)) return destino;
    const db = new DatabaseSync(origen, { readOnly: true });
    try {
      db.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
    } finally {
      db.close();
    }
    return destino;
  } catch (e) {
    logError("respaldo_fallo", e, { origen, carpeta });
    return null;
  }
}

/** La marca de tiempo de las copias (para la carpeta fechada). */
function marca(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
}

/** `datetime('now')` de SQLite (UTC sin zona) → ISO. */
function isoDe(v: unknown): string {
  if (!v) return new Date().toISOString();
  const s = String(v);
  const t = Date.parse(/T|Z$/.test(s) ? s : `${s.replace(" ", "T")}Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
}

/**
 * Pone la fecha ORIGINAL del mensaje (la del bot): el hilo tiene que quedar en su orden real, no en el de
 * la migración. El bus pone la fecha de AHORA al registrar, así que se corrige después.
 */
function fechaOriginal(db: unknown, id: number, clave: string, imensaje: string, fh: string, contenido: string): void {
  const d = db as { prepare: (s: string) => { run: (...p: unknown[]) => unknown } };
  d.prepare("UPDATE com_mensajes SET fhcre = ?, jcontenido = ? WHERE id = ?")
    .run(fh, JSON.stringify([{ contenido, fhcre: fh, adjuntos: [] }]), id);
  d.prepare("UPDATE whatsapp_mensajes SET ts = ? WHERE clave = ? AND imensaje = ?").run(fh, clave, imensaje);
}

/** La fila de `com_mensajes` de una app (para el conteo de filas). */
function filasDeApp(db: unknown, appid: string): number {
  try {
    const d = db as { prepare: (s: string) => { get: (p?: unknown) => unknown } };
    const fila = d.prepare("SELECT COUNT(*) AS n FROM com_mensajes WHERE tdespacio = ?").get(appid) as { n?: number } | undefined;
    return Number(fila?.n ?? 0);
  } catch {
    return 0;
  }
}

/**
 * MIGRACIÓN (idempotente).
 *
 * `origen`: la base del bot (`datos/whatsapp.sqlite`).
 * `raiz`: la raíz del repo (donde viven `apps/<slug>/db/<slug>.sqlite`).
 */
export async function migrarBases(op: {
  origen: string;
  raiz: string;
  appGenerica: string;
  roots: string[];
  /** La carpeta del respaldo (vacía = no se hace copia). */
  carpetaRespaldo?: string;
  /** Si se llevan los eventos crudos a la tabla `eventos` (la trazabilidad). */
  eventos?: boolean;
}): Promise<ResultadoMigracion> {
  const origen = op.origen;
  if (!existsSync(origen)) {
    return { origen, respaldo: null, apps: [], cuadra: true, origenIntacto: true };
  }
  const p = await primitivas();
  if (!p) throw new Error("el bus no está instalado: no se puede migrar con su esquema");

  // 1) LA COPIA DE SEGURIDAD, ANTES de tocar nada.
  const carpeta = op.carpetaRespaldo ?? join(dirname(origen), `respaldo-${marca()}`);
  const respaldo = copiaDeSeguridad(origen, carpeta);

  // 2) EL ORIGEN (solo lectura).
  const src = new DatabaseSync(origen, { readOnly: true });
  const contactos = new Map<string, { waid: string; nombre: string | null }>();
  if (tieneTabla(src, "whatsapp_contactos")) {
    for (const c of src.prepare("SELECT id, waid, nombre FROM whatsapp_contactos").all() as Record<string, any>[]) {
      contactos.set(String(c.id), { waid: String(c.waid ?? ""), nombre: c.nombre ?? null });
    }
  }
  const convs = new Map<string, FilaConversacion>();
  if (tieneTabla(src, "whatsapp_conversaciones")) {
    for (const v of src.prepare("SELECT * FROM whatsapp_conversaciones").all() as Record<string, any>[]) {
      convs.set(String(v.id), {
        id: String(v.id),
        icontacto: String(v.icontacto ?? ""),
        iphone: String(v.iphone ?? ""),
        app: String(v.app ?? ""),
        fhventana: v.fhventana ?? null,
      });
    }
  }
  const mensajes = (tieneTabla(src, "whatsapp_mensajes")
    ? src.prepare("SELECT * FROM whatsapp_mensajes ORDER BY fhcre, id").all() as Record<string, any>[]
    : []) as FilaMensaje[];
  const eventos = (tieneTabla(src, "whatsapp_eventos")
    ? src.prepare("SELECT * FROM whatsapp_eventos ORDER BY fhcre, id").all() as Record<string, any>[]
    : []) as FilaEvento[];
  src.close();

  /** El appid de una conversación: la app que atiende el número; la del autor, `inbox`. */
  const appidDe = (conv: FilaConversacion): string => {
    const contacto = contactos.get(conv.icontacto);
    const numero = String(contacto?.waid ?? "").replace(/\D/g, "");
    if (numero && op.roots.some((r) => r.replace(/\D/g, "") === numero)) return "inbox";
    return conv.app.trim() || op.appGenerica;
  };

  /** El destino de un mensaje: el teléfono de quien habla (el hilo es por él). */
  const destinoDe = (conv: FilaConversacion): string => {
    const contacto = contactos.get(conv.icontacto);
    return String(contacto?.waid ?? conv.iphone ?? "");
  };

  // 3) AGRUPAR POR APP.
  const porApp = new Map<string, { convs: FilaConversacion[]; mensajes: FilaMensaje[] }>();
  const meter = (appid: string) => {
    let g = porApp.get(appid);
    if (!g) {
      g = { convs: [], mensajes: [] };
      porApp.set(appid, g);
    }
    return g;
  };
  for (const c of convs.values()) meter(appidDe(c)).convs.push(c);
  for (const m of mensajes) {
    const conv = convs.get(m.iconversacion);
    if (!conv) continue;
    meter(appidDe(conv)).mensajes.push(m);
  }

  // 4) ESCRIBIR (con las primitivas del bus: el esquema y el hash son los suyos).
  const resultados: ResultadoApp[] = [];
  for (const [appid, grupo] of [...porApp.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const base = rutaBaseDeApp(appid, op.raiz);
    const abierta = p.abrirBase(base);
    const db = abierta.db;
    let nuevos = 0;
    let hilos = 0;
    let despues = 0;
    try {
      // Los hilos (uno por conversación).
      for (const conv of grupo.convs) {
        const destino = destinoDe(conv);
        if (!destino) continue;
        p.abrirHilo(db, { appid, canal: CANAL, destino, hilo: null, nombre: contactos.get(conv.icontacto)?.nombre ?? "" });
        hilos++;
      }
      // Los mensajes (idempotentes por `hash`).
      for (const m of grupo.mensajes) {
        const conv = convs.get(m.iconversacion);
        if (!conv) continue;
        const destino = destinoDe(conv);
        if (!destino) continue;
        const ref = m.wamid ? `wamid:${m.wamid}` : `msg:${m.id}`;
        const hash = p.hashMensaje({
          appid,
          canal: CANAL,
          destino,
          ref,
          texto: m.texto ?? "",
          ahora: m.fhcre,
        });
        const previo = p.porHash(db, CANAL, hash);
        if (previo?.mensaje) {
          despues++;
          continue;
        }
        const clave = p.abrirHilo(db, { appid, canal: CANAL, destino, hilo: null, nombre: contactos.get(conv.icontacto)?.nombre ?? "" });
        const registro = p.registrarMensaje(db, {
          appid,
          canal: CANAL,
          clave,
          direccion: m.direccion === "saliente" ? "out" : "in",
          texto: m.texto ?? "",
          tipo: m.tipo || "texto",
          hash,
        });
        p.actualizarEstado(db, CANAL, registro.id, m.estado || (m.direccion === "saliente" ? "enviado" : "recibido"), m.wamid, m.error);
        // La fecha ORIGINAL (el bus pone la de ahora): el hilo queda en su orden real.
        fechaOriginal(db, registro.id, clave, registro.imensaje, isoDe(m.fhcre), m.texto ?? "");
        nuevos++;
        despues++;
      }
      // Los eventos crudos (la trazabilidad): la marca en `meta_json` los hace idempotentes.
      let eventosMigrados = 0;
      if (op.eventos !== false) {
        for (const e of eventos) {
          const meta = { origen: "migrar-bus", id: e.id };
          const marca = JSON.stringify(meta);
          const existe = (db as { prepare: (s: string) => { get: (p?: unknown) => unknown } })
            .prepare("SELECT id FROM eventos WHERE meta_json = ?").get(marca);
          if (existe) {
            eventosMigrados++;
            continue;
          }
          p.evento(db, e.campo || "desconocido", typeof e.jpayload === "string" ? e.jpayload : JSON.stringify(e.jpayload ?? null), meta);
          eventosMigrados++;
        }
      }
      resultados.push({
        appid,
        base,
        antes: grupo.mensajes.length,
        despues,
        nuevos,
        filas: filasDeApp(db, appid),
        hilos,
        eventos: eventosMigrados,
      });
    } finally {
      (db as { close?: () => void }).close?.();
    }
  }
  const cuadra = resultados.every((r) => r.antes === r.despues);
  return { origen, respaldo, apps: resultados, cuadra, origenIntacto: existsSync(origen) };
}

/** El texto del resumen (la tabla de conteos). */
export function resumenMigracion(r: ResultadoMigracion): string {
  const lineas: string[] = [];
  lineas.push(`ORIGEN:    ${r.origen}`);
  lineas.push(`RESPALDO:  ${r.respaldo ?? "(sin copia)"}`);
  lineas.push("");
  lineas.push("app              base                                        antes  despues  nuevos  filas  hilos");
  for (const a of r.apps) {
    lineas.push(
      `${a.appid.padEnd(16)}  ${a.base.padEnd(42)}  ${String(a.antes).padStart(5)}  ${String(a.despues).padStart(7)}  ${String(a.nuevos).padStart(6)}  ${String(a.filas).padStart(5)}  ${String(a.hilos).padStart(5)}`,
    );
  }
  const antes = r.apps.reduce((n, a) => n + a.antes, 0);
  const despues = r.apps.reduce((n, a) => n + a.despues, 0);
  lineas.push("");
  lineas.push(`TOTAL: ${antes} mensajes en el origen, ${despues} en las bases de las apps.`);
  lineas.push(`CUADRA: ${r.cuadra ? "sí" : "NO (no se archiva nada: revisa los conteos)"}`);
  lineas.push(`LA BASE ORIGINAL SIGUE INTACTA: ${r.origenIntacto ? "sí" : "NO"}`);
  return lineas.join("\n");
}

if (import.meta.main) {
  const bandera = (k: string, def = ""): string => {
    const i = Deno.args.indexOf(k);
    if (i >= 0) return Deno.args[i + 1] ?? def;
    const con = Deno.args.find((a) => a.startsWith(`${k}=`));
    return con ? con.slice(k.length + 1) : def;
  };
  const cfg = cargarConfig(cargarSecretos());
  const raizRepo = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const origen = bandera("--origen", cfg.db);
  const raiz = bandera("--raiz", raizRepo);
  const r = await migrarBases({
    origen,
    raiz,
    appGenerica: cfg.appGenerica,
    roots: cfg.roots,
    carpetaRespaldo: bandera("--respaldo", "") || undefined,
    eventos: !Deno.args.includes("--sin-eventos"),
  });
  console.log(resumenMigracion(r));
  log("migracion_bases", {
    origen: r.origen,
    respaldo: r.respaldo,
    apps: r.apps.map((a) => ({ appid: a.appid, antes: a.antes, despues: a.despues, nuevos: a.nuevos })),
    cuadra: r.cuadra,
  });
  if (Deno.args.includes("--archivar")) {
    if (!r.cuadra) {
      console.error("NO se archiva la base original: los conteos no cuadran.");
      Deno.exit(1);
    }
    const destino = `${r.origen}.migrado-${marca()}`;
    try {
      Deno.renameSync(r.origen, destino);
      console.log(`La base original se RENOMBRÓ (no se borró): ${destino}`);
    } catch (e) {
      console.error(`No se pudo renombrar la base original: ${e}`);
      Deno.exit(1);
    }
  }
  Deno.exit(r.cuadra ? 0 : 1);
}
