/**
 * EL MODELO (la llamada al DSH que contesta).
 *
 * QUÉ ES: la pieza que le pasa un prompt al perfil de DSH y devuelve lo que contestó. El DSH habla en
 * JSON por líneas (`{"type":"text","text":"…"}`): aquí se recoge el texto y nada más.
 *
 * LAS REGLAS QUE NO SE ROMPEN:
 *  · **La credencial del modelo va en el entorno**: si el DSH se queda sin credencial, se avisa (no
 *    se queda mudo). El fichero de entorno se carga desde `DSH_ENV` (o del que se le pase).
 *  · **Nunca se aprueba una llamada de pago**: `MINIMAX_APROBADO` se borra del entorno del hijo.
 *  · **El prompt va por la entrada estándar**, nunca en la línea de órdenes (así no sale en la lista
 *    de procesos del servidor).
 */
import { log } from "../core/log.ts";

/** El resultado de preguntar al modelo. */
export type ResultadoModelo = {
  /** Si el modelo contestó. */
  ok: boolean;
  /** Lo que contestó (vacío si falló). */
  texto: string;
  /** Por qué falló (si falló). */
  motivo?: string;
  /** El código de salida del proceso. */
  codigo?: number;
  /** El id de la sesión que ha creado el DSH (para continuar la conversación del hilo). */
  sesionId?: string | null;
  /** EL HILO DE PENSAMIENTO del agente (los eventos `thinking` del DSH), tal cual. Vacío si no razonó. */
  pensamiento?: string;
  /** EL MODELO QUE CONTESTÓ (el alias que dice `dsh-modelo` en su stderr: `minimax`, `nemo`…), si se sabe. */
  modelo?: string | null;
};

/** Cómo se llama al modelo. */
export type OpcionesModelo = {
  /** El ejecutable del DSH. */
  bin: string;
  /** La carpeta de trabajo. */
  cwd: string;
  /** El perfil (el que trae las reglas y el modelo). */
  perfil: string;
  /** El fichero de entorno del DSH (la credencial del modelo). */
  envFile?: string;
  /** El id de la sesión (para continuar la conversación del hilo). */
  sesionId?: string | null;
  /** Cuánto se espera (ms). */
  timeoutMs?: number;
  /** La pila de modelos para `dsh-modelo` (`DSH_PILA`): MiniMax primero, el respaldo gratis después. */
  pila?: string;
  /** Se llama cada vez que el agente piensa algo más (el hilo de pensamiento acumulado). */
  alPensar?: (pensamiento: string) => void;
};

/** La instrucción que pide el razonamiento por escrito (para los modelos que no lo mandan aparte). */
export const PIDE_RAZONAMIENTO =
  "Formato obligatorio: primero tu razonamiento breve sobre el mensaje entre <razonamiento> y </razonamiento>, y después solo la respuesta.";

/** Separa el razonamiento escrito (`<razonamiento>…</razonamiento>` o `<think>…</think>`) de la respuesta. */
export function separarRazonamiento(texto: string): { razonamiento: string; texto: string } {
  const re = /<(razonamiento|think(?:ing)?)>([\s\S]*?)<\/\1>/gi;
  const partes = [...String(texto ?? "").matchAll(re)].map((m) => m[2].trim()).filter(Boolean);
  // Un bloque que se abrió y no se cerró (el modelo se cortó): todo lo que sigue es razonamiento.
  let resto = String(texto ?? "").replace(re, "");
  const abierto = /<(razonamiento|think(?:ing)?)>([\s\S]*)$/i.exec(resto);
  if (abierto) {
    partes.push(abierto[2].trim());
    resto = resto.slice(0, abierto.index);
  }
  return { razonamiento: partes.filter(Boolean).join("\n"), texto: resto.trim() };
}

/** El alias que contestó: `dsh-modelo` lo dice en su stderr («[dsh-modelo] respondio <alias>»). */
export function aliasQueRespondio(stderr: string): string | null {
  const m = /\[dsh-modelo\]\s*respondio\s+(\S+)/.exec(String(stderr ?? ""));
  return m ? m[1] : null;
}

/**
 * Lee un fichero de entorno sencillo (`CLAVE=valor`, `#` de comentario).
 *
 * NO se registra lo que sale: son secretos.
 */
export function leerEntorno(ruta: string): Record<string, string> {
  const salida: Record<string, string> = {};
  let texto = "";
  try {
    texto = Deno.readTextFileSync(ruta);
  } catch {
    return salida;
  }
  for (const linea of texto.split(/\r?\n/)) {
    const t = linea.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i <= 0) continue;
    const clave = t.slice(0, i).trim();
    let valor = t.slice(i + 1).trim();
    if ((valor.startsWith('"') && valor.endsWith('"')) || (valor.startsWith("'") && valor.endsWith("'"))) {
      valor = valor.slice(1, -1);
    }
    if (clave) salida[clave] = valor;
  }
  return salida;
}

/** El entorno del proceso del DSH: el del bot + el del fichero de entorno, sin `MINIMAX_APROBADO`. */
export function entornoDelModelo(envFile?: string, pila?: string): Record<string, string> {
  const entorno: Record<string, string> = {};
  for (const [k, v] of Object.entries(Deno.env.toObject())) {
    if (v !== undefined) entorno[k] = v;
  }
  if (envFile) {
    for (const [k, v] of Object.entries(leerEntorno(envFile))) entorno[k] = v;
  }
  // La clave que lee el perfil: si solo hay una, se copia a la que lee el perfil.
  if (!entorno.MINIMAX_2_API_KEY && entorno.MINIMAX_API_KEY) entorno.MINIMAX_2_API_KEY = entorno.MINIMAX_API_KEY;
  // NUNCA se aprueba una llamada de pago: si está, se quita.
  delete entorno.MINIMAX_APROBADO;
  // LA PILA (solo la lee `dsh-modelo`): MiniMax primero; el respaldo gratis solo si no hay cupo.
  if (pila) entorno.DSH_PILA = pila;
  return entorno;
}

/**
 * Le pregunta al modelo (al perfil de DSH) y devuelve lo que contestó.
 *
 * Si el DSH no está, falla o se queda sin credencial, devuelve `ok: false` con el motivo: quien
 * llama decide qué hacer (normally, avisar al autor).
 */
export async function preguntarDsh(prompt: string, op: OpcionesModelo): Promise<ResultadoModelo> {
  const args = ["--profile", op.perfil, "--json"];
  if (op.sesionId) args.push("--session-id", String(op.sesionId));

  let proc: Deno.ChildProcess;
  try {
    proc = new Deno.Command(op.bin, {
      args,
      cwd: op.cwd,
      env: entornoDelModelo(op.envFile, op.pila),
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
  } catch (e) {
    return {
      ok: false,
      texto: "",
      motivo: `no se pudo arrancar el DSH (${op.bin}): ${e instanceof Error ? e.message : e}`,
    };
  }

  // El prompt va por la entrada estándar (nunca en la línea de órdenes).
  try {
    const writer = proc.stdin.getWriter();
    await writer.write(new TextEncoder().encode(prompt));
    await writer.close();
  } catch {
    // Si no se puede escribir el prompt, el proceso puede seguir (o no): se sigue leyendo.
  }

  // El stderr se lee A LA VEZ (si se lee al final y se llena el búfer, el proceso se queda colgado).
  const stderrP = new Response(proc.stderr).text().catch(() => "");
  // EL CORTE: si el modelo no termina a tiempo, se mata (el bot no se queda esperando para siempre).
  const reloj = setTimeout(() => {
    try {
      proc.kill("SIGKILL");
    } catch { /* ya terminó */ }
  }, op.timeoutMs ?? 180_000);

  // Los eventos del DSH: JSON por líneas. Se recoge el texto y el hilo de pensamiento.
  let texto = "";
  let pensamiento = "";
  let sesionId: string | null = null;
  let pendientes = "";
  const Decoder = new TextDecoder();
  try {
    for await (const trozo of proc.stdout) {
      pendientes += Decoder.decode(trozo, { stream: true });
      let i: number;
      while ((i = pendientes.indexOf("\n")) >= 0) {
        const linea = pendientes.slice(0, i).trim();
        pendientes = pendientes.slice(i + 1);
        if (!linea.startsWith("{")) continue;
        let evento: { type?: string; text?: string; sessionId?: string };
        try {
          evento = JSON.parse(linea);
        } catch {
          continue;
        }
        if (evento.type === "text" && typeof evento.text === "string" && evento.text.trim()) {
          texto += evento.text;
        }
        // EL HILO DE PENSAMIENTO: se acumula y se avisa (el bot lo muestra mientras el agente piensa).
        if (evento.type === "thinking" && typeof evento.text === "string" && evento.text.trim()) {
          pensamiento += (pensamiento ? "\n" : "") + evento.text.trim();
          try {
            op.alPensar?.(pensamiento);
          } catch { /* mostrarlo es una ayuda, no una condición */ }
        }
        // El DSH dice qué sesión ha creado: así el hilo continúa donde lo dejó.
        if (evento.type === "session" && typeof evento.sessionId === "string" && evento.sessionId) {
          sesionId = evento.sessionId;
        }
      }
    }
  } catch {
    // Si la salida se corta, se usa lo que se haya leído.
  }

  const codigo = await proc.status;
  clearTimeout(reloj);
  const stderr = await stderrP;
  const modelo = aliasQueRespondio(stderr);
  // Lo que el modelo escribió dentro de <razonamiento>…</razonamiento> (o <think>) también es pensamiento, no
  // respuesta: así razona y se ve también el respaldo gratis, que no manda eventos `thinking`.
  const separado = separarRazonamiento(texto);
  if (separado.razonamiento) pensamiento = [pensamiento, separado.razonamiento].filter(Boolean).join("\n");
  texto = separado.texto;
  if (!texto.trim()) {
    const motivo = codigo.success
      ? "el modelo no contestó nada"
      : `el modelo terminó con error (código ${codigo.code})${stderr ? `: ${stderr.slice(0, 300)}` : ""}`;
    log.aviso("modelo: " + motivo);
    return { ok: false, texto: "", motivo, codigo: codigo.code, sesionId, pensamiento, modelo };
  }
  return { ok: true, texto: texto.trim(), codigo: codigo.code, sesionId, pensamiento, modelo };
}
