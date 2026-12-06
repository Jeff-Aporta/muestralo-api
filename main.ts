#!/usr/bin/env -S deno run -A
/**
 * main.ts — EL PROCESO (el worker que no se cae).
 *
 * Arranca el API de una app y lo mantiene vivo:
 *
 * 1. Lee el archivo de app (y su extensión) del entorno (`MUESTRALO_APP_DIR` o `--app-dir`).
 * 2. Arma el API (plugins genéricos + la extensión de la app) y siembra las tablas.
 * 3. Arranca el worker (las tareas programadas de la base y de la app).
 * 4. Sirve por HTTP y late al watchdog de systemd.
 *
 * Lo que NUNCA hace este proceso: caerse por su cuenta. Una tarea que falla se anota y se sigue; si el proceso se
 * cuelga, el watchdog del sistema lo mata y lo vuelve a levantar; si muere del todo, systemd lo levanta también.
 */

import { construirApi } from "./src/api.ts";
import { cargarApp, carpetaDeApp, configModoBase, hayArchivoDeApp } from "./src/config.ts";
import { falloDeSistema, registrarFallo } from "./src/errores.ts";
import type { AppCargada } from "./src/schemas.ts";
import { arrancarLatido, crearNotificador } from "./src/servicio.ts";

/** Qué app se sirve: la del entorno, la de este directorio o la base pelada. */
async function appDelProceso(): Promise<AppCargada> {
  const dir = carpetaDeApp();
  if (dir) return await cargarApp(dir);
  const aqui = Deno.cwd();
  if (await hayArchivoDeApp(aqui)) return await cargarApp(aqui);
  return { config: configModoBase(), extension: {}, dir: aqui, modoBase: true };
}

/** El proceso. */
async function principal(): Promise<void> {
  const app = await appDelProceso();
  const api = await construirApi({ config: app.config, extension: app.extension, base: app.dir });
  await api.seed();
  api.supervisor.iniciar();

  const notificador = crearNotificador();
  notificador.avisar("READY");
  notificador.avisar("STATUS", `${app.config.nombre} lista`);
  const pararLatido = arrancarLatido(20, notificador.avisar);

  // Una promesa suelta sin capturar se anota (y Deno termina el proceso: systemd lo vuelve a levantar).
  // Además queda en la tabla de errores: el fallo no se pierde en silencio (la bandeja no invoca a nadie).
  globalThis.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const mensaje = e.reason instanceof Error ? e.reason.message : String(e.reason);
    console.error(JSON.stringify({
      evento: "promesa_sin_capturar",
      app: app.config.prefijo,
      mensaje,
    }));
    void registrarFallo(
      api.plugins,
      falloDeSistema("proceso", mensaje, app.config.prefijo, { ruta: "promesa_sin_capturar" }),
    );
  });
  globalThis.addEventListener(
    "error",
    ((e: Event) => {
      const error = (e as ErrorEvent).error;
      const mensaje = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({
        evento: "excepcion_sin_capturar",
        app: app.config.prefijo,
        mensaje,
      }));
      void registrarFallo(
        api.plugins,
        falloDeSistema("proceso", mensaje, app.config.prefijo, { ruta: "excepcion_sin_capturar" }),
      );
    }) as EventListener,
  );

  const host = Deno.env.get("HOST") ?? "127.0.0.1";
  const puerto = Number(Deno.env.get("PUERTO") ?? app.config.puerto);
  const servidor = Deno.serve({ hostname: host, port: puerto }, (req) => api.router.fetch(req));

  console.log(JSON.stringify({
    evento: "arranque",
    app: app.config.nombre,
    prefijo: app.config.prefijo,
    modo: app.modoBase ? "base" : "app",
    url: `http://${host}:${puerto}/api/info`,
    salud: `http://${host}:${puerto}/api/salud`,
    watchdog: notificador.activo,
  }));

  const apagar = () => {
    pararLatido();
    notificador.avisar("STOPPING");
    notificador.cerrar();
    api.supervisor.detener();
    void servidor.shutdown();
  };
  try {
    Deno.addSignalListener("SIGTERM", apagar);
    Deno.addSignalListener("SIGINT", apagar);
  } catch {
    // si este runtime no avisa de señales, el apagado por defecto del sistema sirve igual
  }
}

if (import.meta.main) {
  try {
    await principal();
  } catch (e) {
    // Un arranque fallido tiene que decir POR QUÉ y dejar código de salida ≠ 0 (así systemd lo sabe).
    console.error(JSON.stringify({
      evento: "arranque_fallido",
      mensaje: e instanceof Error ? e.message : String(e),
    }));
    Deno.exit(1);
  }
}
