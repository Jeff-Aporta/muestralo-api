/**
 * CÓDIGOS DE UN SOLO USO (OTP): el servicio de WhatsApp es el que los manda y el que los valida.
 *
 * El CRM (api-crm) pide el código por HTTP a este gateway (`POST /otp`) y luego lo valida contra él
 * (`POST /otp/verificar`): el código NUNCA sale de aquí y nunca se manda por otro canal. Como en la
 * ventana de 24 h no se usan plantillas, si el cliente está fuera de la ventana no se manda nada: se
 * responde 409 y el CRM lo traduce ("no hay ventana de 24 horas con el bot").
 *
 * Se guarda en un fichero JSON (sobrevive a un reinicio) y caduca a los 10 minutos.
 */
import { logError } from "../core/log.ts";

/** Un código vivo. */
export type CodigoOtp = { para: string; proposito: string; codigo: string; expira: string; intentos: number; usado: boolean };

/** El almacén de códigos. */
export type AlmacenOtp = {
  /** Crea un código para `para` y lo devuelve (queda vivo 10 min). */
  crear: (para: string, proposito: string) => Promise<{ codigo: string; expira_en: string }>;
  /** Valida un código (un solo uso; si falla muchas veces, se anula). */
  verificar: (para: string, codigo: string, proposito: string) => Promise<{ ok: boolean; motivo: string }>;
  /** Los códigos vivos (para depurar). */
  vivos: () => Promise<CodigoOtp[]>;
};

const VIDA_MIN = 10;
const MAX_INTENTOS = 5;

/** Genera un código de 6 dígitos. */
export function generarCodigo(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
  return String(100000 + (n % 900000));
}

/** Normaliza un teléfono (solo dígitos). */
export function normalizaTelefono(t: string): string {
  return String(t ?? "").replace(/\D/g, "");
}

type Fichero = { codigos: CodigoOtp[] };

async function leer(ruta: string): Promise<Fichero> {
  try {
    const bruto = JSON.parse(await Deno.readTextFile(ruta));
    return { codigos: Array.isArray(bruto?.codigos) ? bruto.codigos : [] };
  } catch {
    return { codigos: [] };
  }
}

async function escribir(ruta: string, f: Fichero): Promise<void> {
  try {
    const carpeta = ruta.replace(/[\\/][^\\/]*$/, "");
    if (carpeta) await Deno.mkdir(carpeta, { recursive: true }).catch(() => {});
    await Deno.writeTextFile(ruta, JSON.stringify(f, null, 2));
  } catch (e) {
    logError("otp_guardar", e, { ruta });
  }
}

/** Crea el almacén de códigos. */
export function crearAlmacenOtp(ruta: string): AlmacenOtp {
  return {
    async crear(para, proposito) {
      const f = await leer(ruta);
      const tel = normalizaTelefono(para);
      const ahora = Date.now();
      // se limpian los caducados y los usados
      f.codigos = f.codigos.filter((c) => !c.usado && new Date(c.expira).getTime() > ahora);
      // uno vivo por (telefono, propósito): el nuevo invalida el anterior
      for (const c of f.codigos) {
        if (c.para === tel && c.proposito === proposito) c.usado = true;
      }
      const codigo = generarCodigo();
      const expira = new Date(ahora + VIDA_MIN * 60_000).toISOString();
      f.codigos.push({ para: tel, proposito, codigo, expira, intentos: 0, usado: false });
      await escribir(ruta, f);
      return { codigo, expira_en: `${VIDA_MIN} min` };
    },
    async verificar(para, codigo, proposito) {
      const f = await leer(ruta);
      const tel = normalizaTelefono(para);
      const c = f.codigos.find((x) => x.para === tel && x.proposito === proposito && !x.usado);
      if (!c) return { ok: false, motivo: "no hay ningun codigo vivo para ese numero" };
      if (new Date(c.expira).getTime() <= Date.now()) {
        c.usado = true;
        await escribir(ruta, f);
        return { ok: false, motivo: "el codigo expiro" };
      }
      if (String(c.codigo) !== String(codigo).trim()) {
        c.intentos++;
        if (c.intentos >= MAX_INTENTOS) c.usado = true;
        await escribir(ruta, f);
        return { ok: false, motivo: "el codigo no es correcto" };
      }
      c.usado = true;
      await escribir(ruta, f);
      return { ok: true, motivo: "" };
    },
    async vivos() {
      const f = await leer(ruta);
      return f.codigos.filter((c) => !c.usado && new Date(c.expira).getTime() > Date.now());
    },
  };
}
