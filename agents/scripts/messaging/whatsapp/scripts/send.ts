/**
 * EMISOR DEL REPO: manda un mensaje por el BUS de mensajería (no por una llamada directa al servicio).
 *
 *   deno task enviar -- <numero> <texto>
 *
 * POR QUÉ POR EL BUS: el sistema central tiene UN camino de salida. Los emisores externos (este repo, el CRM,
 * el gestor de agentes) llaman al bus (`mensaje enviar`); el bus registra el mensaje en la base de la app,
 * lleva el hilo y llama al TRANSPORTE (que, en WhatsApp, es el servicio de este bot: `POST /enviar`). El bus
 * nunca habla con Meta: la llave de Meta está solo en el servicio.
 *
 * EL NÚMERO DE SALIDA NO SE DEDUCE: hay que decir la app (`WA_APP`, el `appid` del bus) o el número
 * (`WA_PHONE_ID`). Sin app ni número, el servicio no deduce nada y el envío se rechaza.
 *
 * EL BUS NECESITA (si no, no hay canal `wpp`): `WA_SERVICIO_URL` (la URL del servicio de este bot) y
 * `WA_ADMIN_TOKEN` (la cabecera `x-admin-token`). Son las del TRANSPORTE del bus, no una llamada de este
 * script al servicio.
 *
 * `--simular` (o `WA_BUS_SIMULAR=1`) NO sale a la red: el bus solo registra el mensaje en la base de la app.
 */
import { sendPorBus, summaryBus } from "../src/core/bus.ts";
import type { RunnerBus, ResponseBus } from "../src/core/bus.ts";

/**
 * Lo que hace el script (se exporta para que las pruebas lo comprueben sin ejecutar el binario).
 *
 * `corredor` permite cambiar cómo se llama al bus (en las pruebas: uno de mentira).
 */
export async function sendWithBus(
  args: string[],
  op: { env?: Record<string, string | undefined>; corredor?: RunnerBus } = {},
): Promise<ResponseBus> {
  const env = op.env ?? Deno.env.toObject();
  const flags = args.filter((a) => a.startsWith("--"));
  const posicionales = args.filter((a) => !a.startsWith("--"));
  if (posicionales.length < 2) {
    return {
      ok: false,
      codigo: 2,
      salida: null,
      error: "uso: deno task enviar -- <numero> <texto> [--app=<id>] [--ref=<clave>] [--simular]",
    };
  }
  const [target, ...resto] = posicionales;
  const text = resto.join(" ");
  /** El appid de la app que manda (el bus registra el mensaje en la base de ESA app). */
  const app = flags.find((b) => b.startsWith("--app="))?.slice("--app=".length) ||
    env["WA_APP"] || env["WA_APPID"] || "chat-assistant";
  /** El número explícito (si se dice, el servicio lo usa; si no, el de la app). */
  const phoneId = (env["WA_PHONE_ID"] ?? "").trim();
  /** La clave de idempotencia: con ella, un segundo envío con la misma clave no manda nada. */
  const ref = flags.find((b) => b.startsWith("--ref="))?.slice("--ref=".length) || env["WA_BUS_REF"] || undefined;
  /** Sin red: el bus solo registra (para pruebas). */
  const simular = flags.includes("--simular") || env["WA_BUS_SIMULAR"] === "1";

  return await sendPorBus(
    {
      canal: "wpp",
      appid: app,
      a: target,
      texto: text,
      ref,
      simular,
      ...(phoneId ? { extra: { phoneId } } : {}),
    },
    op.corredor,
  );
}

if (import.meta.main) {
  const r = await sendWithBus(Deno.args);
  console.log(JSON.stringify(r.salida ?? { ok: r.ok, error: r.error, codigo: r.codigo }));
  if (!r.ok) console.error(`el bus no envió: ${summaryBus(r)}`);
  Deno.exit(r.ok ? 0 : r.codigo || 1);
}
