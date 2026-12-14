#!/usr/bin/env -S deno run -A
/**
 * EL CLI DEL MÓDULO COMPARTIDO `ia-gratis` (la voz), tal y como lo usaba el bot.
 *
 * POR QUÉ ESTE ENVOLTORIO: el CLI del módulo compartido (`deno-utils/ia-gratis/cli.mjs`) es un fichero
 * pensado para Node y Deno, pero solo se ejecuta a sí mismo cuando su ruta acaba en `cli.mjs` (guarda de
 * Node). Al consumirlo por CDN (pin por SHA, alias `@jeff-aporta/deno-utils/` del `deno.json`), Deno lo
 * carga desde una URL temporal y esa guarda no se cumple: el CLI no haría nada. Este script lo llama
 * explícitamente, así que el bot sigue teniendo su tarea de voz (`deno task stt`).
 *
 * Uso:
 *   deno task stt                                  # sin argumentos: el CLI avisa de su uso
 *   deno task stt transcribir <audio> [--idioma es]
 */
import { main } from "@jeff-aporta/deno-utils/ia-gratis/cli.mjs";

/** El código de salida del CLI (0 bien, 2 uso incorrecto). */
const codigo = await main(Deno.args);
Deno.exit(codigo);
