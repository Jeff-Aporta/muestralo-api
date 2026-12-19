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
import { logFailure } from "../core/log.ts";

/** Un código vivo. */
export type CodeOtp = { para: string; proposito: string; codigo: string; expira: string; intentos: number; usado: boolean };

/** El almacén de códigos. */
export type StorageOtp = {
  /** Crea un código para `para` y lo devuelve (queda vivo 10 min). */
  crear: (target: string, proposito: string) => Promise<{ codigo: string; expira_en: string }>;
  /** Valida un código (un solo uso; si falla muchas veces, se anula). */
  verificar: (target: string, code: string, proposito: string) => Promise<{ ok: boolean; motivo: string }>;
  /** Los códigos vivos (para depurar). */
  vivos: () => Promise<CodeOtp[]>;
};

const VIDA_MIN = 10;
const MAX_ATTEMPTS = 5;

/** Genera un código de 6 dígitos. */
export function generarCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
  return String(100000 + (n % 900000));
}

/** Normaliza un teléfono (solo dígitos). */
export function normalizaPhone(t: string): string {
  return String(t ?? "").replace(/\D/g, "");
}

type Fichero = { codigos: CodeOtp[] };

async function read(route: string): Promise<Fichero> {
  try {
    const bruto = JSON.parse(await Deno.readTextFile(route));
    return { codigos: Array.isArray(bruto?.codigos) ? bruto.codigos : [] };
  } catch {
    return { codigos: [] };
  }
}

async function write(route: string, f: Fichero): Promise<void> {
  try {
    const folder = route.replace(/[\\/][^\\/]*$/, "");
    if (folder) await Deno.mkdir(folder, { recursive: true }).catch(() => {});
    await Deno.writeTextFile(route, JSON.stringify(f, null, 2));
  } catch (e) {
    logFailure("otp_guardar", e, { ruta: route });
  }
}

/** Crea el almacén de códigos. */
export function createStorageOtp(route: string): StorageOtp {
  return {
    async crear(target, proposito) {
      const f = await read(route);
      const tel = normalizaPhone(target);
      const now = Date.now();
      // se limpian los caducados y los usados
      f.codigos = f.codigos.filter((c) => !c.usado && new Date(c.expira).getTime() > now);
      // uno vivo por (telefono, propósito): el nuevo invalida el anterior
      for (const c of f.codigos) {
        if (c.para === tel && c.proposito === proposito) c.usado = true;
      }
      const code = generarCode();
      const expira = new Date(now + VIDA_MIN * 60_000).toISOString();
      f.codigos.push({ para: tel, proposito, codigo: code, expira, intentos: 0, usado: false });
      await write(route, f);
      return { codigo: code, expira_en: `${VIDA_MIN} min` };
    },
    async verificar(target, code, proposito) {
      const f = await read(route);
      const tel = normalizaPhone(target);
      const c = f.codigos.find((x) => x.para === tel && x.proposito === proposito && !x.usado);
      if (!c) return { ok: false, motivo: "no hay ningun codigo vivo para ese numero" };
      if (new Date(c.expira).getTime() <= Date.now()) {
        c.usado = true;
        await write(route, f);
        return { ok: false, motivo: "el codigo expiro" };
      }
      if (String(c.codigo) !== String(code).trim()) {
        c.intentos++;
        if (c.intentos >= MAX_ATTEMPTS) c.usado = true;
        await write(route, f);
        return { ok: false, motivo: "el codigo no es correcto" };
      }
      c.usado = true;
      await write(route, f);
      return { ok: true, motivo: "" };
    },
    async vivos() {
      const f = await read(route);
      return f.codigos.filter((c) => !c.usado && new Date(c.expira).getTime() > Date.now());
    },
  };
}
