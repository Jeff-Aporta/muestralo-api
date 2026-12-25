# La cascada de respuesta con dsh

> El CÓMO: cómo se mide un modelo para que entre en la cascada y cómo se cablea la cascada en un consumidor.
>
> El QUÉ está en [`../specs/cascada-respuesta-dsh.md`](../specs/cascada-respuesta-dsh.md).

## 1. Medir los modelos (la prueba de entrada)

Un modelo solo entra en la cascada si pasa las tres conversaciones de estudio enteras.

### PC

```bash
cd D:/VPS/transversales/muestralo-full/base/muestralo-api/agents/scripts/messaging/whatsapp
deno run -A --config=deno.json scripts/prueba-entrada.ts
```

### VPS

```bash
cd /root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/messaging/whatsapp
deno run -A --config=deno.json scripts/prueba-entrada.ts
```

- **Verificación**: el script imprime una línea por modelo (`modelo: 3/3 (1234 ms)`) y termina con
  `aprobados: N`. El fichero `config/modelos-aprobados.json` queda con los que pasaron.
- **Si falla**: el script dice qué conversación y qué comprobación falló (`pedido con suma (hola buenas):
  greets, names`). Si el modelo devuelve algo que no es JSON, sale `la respuesta no es un JSON`: el modelo no
  sabe el formato y hay que mirar la instrucción del prompt (no la prueba).
- **La llave**: la elige `minimax-elegir` (la del nodo, con más cupo). El script no la imprime ni la escribe.

## 2. Cablear la cascada en un consumidor

El consumidor hace tres cosas: crear el cliente, crear la cascada y llamar a `respond`.

```ts
import { createAcpClient } from "./agent/acp.ts";
import { approvedTargets, createCascade, sharedCoolState } from "./agent/cascade.ts";
import { MINIMAX_MODEL_ORDER } from "./agent/schemas.ts";

const client = createAcpClient({ minimaxElegir: "minimax-elegir", timeoutMs: 12000 });
const cascade = createCascade({
  client,
  targets: [
    ...MINIMAX_MODEL_ORDER.map((model) => ({ id: `minimax:${model}`, provider: "minimax" as const, model })),
    ...approvedTargets("config/modelos-aprobados.json"),
  ],
  state: sharedCoolState("/var/lib/whatsapp-bot/cascada-estado.json"),
  ladder: [30000, 120000, 600000],
  timeoutMs: 12000,
  bin: "dsh",
  openrouterProfile: "dsh-openrouter",
  cwd: "/var/lib/whatsapp-bot",
  env: {},
});

const result = await cascade.respond(conversationId, { prompt, history });
```

- **Verificación**: `result.target.model` dice quién contestó; `result.skips` dice por qué se saltó cada uno.
- **Si no hay modelo**: salta `NoTargetFailure` (con `skips`). El consumidor avisa a quien llama (no es un
  fallo del sistema: es que no hay modelo ahora mismo).

## 3. Comprobar el módulo (sin red ni cuota)

Las pruebas del repo usan un `dsh` de mentira (`tests/fixtures/acp/fake-dsh.ts`): no hay red, no hay cuota y
no hay secretos.

```bash
cd /root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/messaging/whatsapp
deno task check
deno task test
```

- **Verificación**: todo en verde y 0 saltadas. La prueba del corte por tiempo tarda 12 s (es el corte del
  plan, a propósito).
- **Si falla**: mira el log del dsh de mentira (`FAKE_LOG`): apunta cada `prompt`, cada `set_config_option` y
  cada `die`. Los fallos más comunes son: el modelo que se elige mal (el `set_config_option` no llega) y el
  turno que se mezcla con otro (el servidor no dice de qué sesión es cada trozo).

## 4. El gate del repo

```bash
cd /root/work/transversales/muestralo-full/base/muestralo-api
deno task test:all
```

- **Verificación**: verde. `check:messaging` incluye el bot (el módulo nuevo está en su `deno.json`).
- **Si falla por la red**: el módulo compartido (`deno-utils`) se baja por CDN con su pin; mira la red antes
  de tocar el código.

## 5. Lo que no se toca

- `/opt/crm`, `/var/lib/crm` y los servicios en marcha: el corte lo hace el orquestador.
- El perfil que usa el bot en marcha: la cascada usa `dsh-acp` (un proceso propio) y `dsh-openrouter` (otro).
- Los secretos: la llave de MiniMax la elige `minimax-elegir` y no se escribe en ningún log.

## Informe

- **RESULTADO**: `verde` | `rojo` — y por qué, en una línea.
- **Modelos medidos**: los que pasaron (3/3) y los que no, con el fallo.
- **Fichero**: `config/modelos-aprobados.json` (cuántos modelos aprobó).
- **Cascada**: quién contestó en la última llamada y por qué se saltaron los demás.
- **Gate**: verde/rojo.
