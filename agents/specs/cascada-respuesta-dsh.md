# La cascada de respuesta (con dsh)

> El QUÉ: cómo se redacta una respuesta con un modelo, qué modelos hay y qué pasa cuando uno falla.
>
> Es la sección «Respuesta» (§4 y §5) del plan del mensaje universal, que vive en el repo del CRM
> (`agents/specs/PLAN-MENSAJE-UNIVERSAL.md`).

## 1. Qué es

Un módulo (`agents/scripts/messaging/whatsapp/src/agent/`) que le pide a un modelo la propuesta de respuesta
y, si ese modelo no puede, prueba el siguiente. El mismo módulo lo usa el bot y lo usará el CRM: quien
llama solo recibe **una propuesta** o **el aviso de que no queda ningún modelo**.

- El proceso es UNO: `dsh --profile dsh-acp`, compartido por todas las conversaciones.
- Cada conversación tiene SU sesión. La sesión vive **10 minutos desde el último movimiento** y, cuando se
  cierra, la siguiente pregunta **se retoma con el historial**.
- El modelo **no lo decide el perfil**: se elige con `session/set_config_option` (el perfil solo trae el suyo).
- El proceso no da herramientas al agente: solo lee.

## 2. La cascada

| # | Objetivo | Cómo se llama |
| --- | --- | --- |
| 1 | MiniMax, en el orden del plan (§5): `M2.7-highspeed`, `M3.1-Flash low`, `M2.5`, `M2.7` | el proceso ACP compartido |
| 2 | OpenRouter gratis (`dsh-openrouter`), **solo los modelos que pasaron la prueba de entrada** | un proceso de dsh por llamada |

MiniMax no se apaga: su mínimo es `low` (`M3.1-Flash low`).

## 3. Cuándo se cambia de modelo

Se cambia al siguiente cuando:

- **Cuota**: 429 o 402.
- **Error**: el modelo falla.
- **Tiempo**: 12 s sin respuesta.
- **Formato**: el JSON no cumple el contrato. En este caso **se le devuelve el error al modelo una vez**
  antes de cambiar.

El que falla **se enfría**: 30 s, 2 min, 10 min. El que contesta bien **vuelve a su sitio** (su enfriamiento
se borra y el siguiente fallo vuelve a empezar por 30 s). El enfriamiento es el del módulo compartido
`deno-utils/free-ai` (el de las llaves gratis), con su fichero en el nodo.

Cuando no queda ninguno, **se avisa a quien llama**: la cascada lanza `NoTargetFailure`, que dice cuántos se
saltaron y por qué.

## 4. La prueba de entrada

Un modelo solo entra en la cascada si pasa **las tres conversaciones de estudio, las tres enteras** (3 de 3).
La prueba se repite cada semana y cuando cambia la lista de modelos.

- El script que la hace: [`agents/scripts/messaging/whatsapp/scripts/prueba-entrada.ts`](../scripts/messaging/whatsapp/scripts/prueba-entrada.ts).
- Lo que escribe: [`config/modelos-aprobados.json`](../scripts/messaging/whatsapp/config/modelos-aprobados.json) (los
  modelos de OpenRouter que pasaron). Los de MiniMax no están en el fichero: su orden es fijo (§2).
- **Hoy no pasa ninguno** de OpenRouter (el plan, §5): la lista está vacía y el paso 2 de la cascada no se
  usa hasta que un modelo la pase.

## 5. Lo que queda registrado

Cada respuesta deja: **qué modelo contestó**, **cuánto tardó** y **por qué se saltó cada uno** (con su
enfriamiento). El que llama lo puede guardar en su bandeja de errores o en el log del bot.

## 6. Lo que NO está aquí

- El contrato de la propuesta (`ZPropuesta`): lo publica DER (encargo `der-mensaje-universal`). Hasta entonces,
  el módulo valida con su propio Zod (`text`, `options`, `reason`).
- El cableado del CRM (encargo `crm-respuesta-dsh`): este módulo solo responde.
- La IA rápida sin dsh (el tercer paso de la cascada del plan): la pone el consumidor que ya la tiene.

## 7. Dónde está el código

| Qué | Dónde |
| --- | --- |
| El cliente ACP (el proceso compartido, las sesiones, el modelo) | `agents/scripts/messaging/whatsapp/src/agent/acp.ts` |
| La cascada (el orden, el enfriamiento, el aviso) | `agents/scripts/messaging/whatsapp/src/agent/cascade.ts` |
| Los tipos (los Zod) | `agents/scripts/messaging/whatsapp/src/agent/schemas.ts` |
| La prueba de entrada | `agents/scripts/messaging/whatsapp/scripts/prueba-entrada.ts` |
| Las pruebas (con un `dsh` de mentira) | `agents/scripts/messaging/whatsapp/tests/agent/cascade.test.ts` |
