---
title: "Invariantes del bot de WhatsApp — el catálogo de casos base y el protocolo de consistencia"
Estado: vigente
Autor: Jeff Aporta
tags: [agents, specs, invariantes, salud, consistencia, whatsapp]
aliases: [invariantes, invariantes-whatsapp, catalogo-de-invariantes, casos-base]
---

# Invariantes del bot de WhatsApp — el catálogo de casos base y el protocolo de consistencia

> El QUÉ: qué es una invariante del bot de WhatsApp, cuáles son las ocho, cómo se comprueban y a quién se avisa
> cuando una se rompe. El CÓMO (el inspector, el runner, los comandos) está en
> [`agents/health/README.md`](../health/README.md) y en el propio inspector
> (`agents/scripts/messaging/whatsapp/scripts/invariantes.ts`).

## Qué es una invariante (de este bot)

Una **invariante** es una afirmación sobre los datos y el comportamiento del bot que, si se rompe, significa «algo
está mal y se nota». El sistema la comprueba solo y, si se rompe, **no arregla nada por su cuenta**: avisa.

El bot vigila cuatro cosas: los **mensajes** (`whatsapp_mensajes`), el **registro de intentos** (los mensajes
bloqueados por el filtro anti-inyección), el **seguimiento de cobros** (los pagos que se vigilan) y la **cola** de
respuestas (que va por chat). Cada invariante es un **caso base** (fácil de comprobar, con el criterio claro) y
cada una dice de dónde salen los datos.

## El protocolo (igual que en todas las APIs)

```
detectar ──(t0)──▶ esperar 1 min ──▶ reconfirmar ──(t0+1min)──▶ ¿sigue roto? ──▶ esperar 1 min ──▶ reconfirmar
                                                                                            │
                                                                     resuelto ◀──── sí ──────┴──── no ──▶ REPORTAR ERROR
                                                                     (se cierra, sin ruido)              │
                                                                                                    ▼
                                                                                    despertar el ADMIN de ESTA API
```

| # | Regla | Por qué |
|---|---|---|
| P1 | **Detectar no repara.** El detector solo observa y reporta. | Reparar a ciegas rompe los datos y las garantías del bot. |
| P2 | **Doble confirmación a 1 min y a 2 min.** Solo si la segunda vez sigue roto se reporta. | Evita el ruido de un estado transitorio. |
| P3 | **Reapertura.** Si el error se resolvió solo, se cierra **sin ruido**; si vuelve a romperse, es un error nuevo. | Un sistema que se autosanea no debe despertar al admin. |
| P4 | **Deduplicación por huella.** La misma invariante rota en el mismo objeto no genera dos errores. | Sin esto, 40 mensajes descuadrados = 40 reportes. |
| P5 | **Reporte al sistema de errores** (el plugin `sis-errores` de DER), nunca a un canal suelto. | Un solo sitio donde se ven los errores, con su cola y su bitácora. |
| P6 | **El admin lo declara la API** (aquí, la suite: `admin-whatsapp-bot`). | El reporte dice a quién hay que despertar. |
| P7 | **Cada invariante dice su coste** (barato / caro). Un caso caro solo se mira cuando toca. | Un detector caro en cada tic es un detector que no se usa. |
| P8 | **Un detector que falla no tumba el sistema.** | Un detector caído no puede tirar el sistema abajo. |
| P9 | **Cada invariante tiene su prueba WHAT.** | Una invariante sin prueba es una intención. |
| P10 | **Nada se borra sin confirmación.** | Lo publicado se archiva; los datos reales no se tocan. |

La cadencia: la **vuelta de consistencia** corre cada **30 minutos** (el cooldown de la suite). Los casos que se
rompen entran en **reconfirmación** con su propio temporizador (a los 2 minutos): si a los 2 minutos siguen rotos,
se reportan. Un caso que está verde no se vuelve a mirar hasta que pasa su intervalo.

## El catálogo de invariantes del bot de WhatsApp (8 casos base)

| Nombre | Condición exacta | Fuente | Coste | Admin | Acción segura |
|---|---|---|---|---|---|
| `intento-registrado` | Todo intento bloqueado tiene `motivos` no vacíos, un `extracto` no vacío de **≤ 200** caracteres, `iintento` y `fh`; y el log cuenta los mismos bloqueos que el registro | `intentos.json`; `src/core/attempts.ts`; `src/agent/router.ts` | barato | `admin-whatsapp-bot` | reportar |
| `intentos-bounded` | `intentos.length ≤ 2000`; los `iintento` avanzan (monótonos); el contador (`ultimo`) no está por detrás del mayor intento | `intentos.json`; `src/core/attempts.ts:20,29` | trivial | `admin-whatsapp-bot` | reportar |
| `mensaje-estado-valido` | `estado ∈ {recibido, pendiente, enviado, entregado, leido, fallido}`; y `fallido` ⇒ `error` no vacío | `whatsapp_mensajes`; `plugin/whatsapp/schemas.ts:15`; `src/gateway/gateway.ts:419,511` | barato | `admin-whatsapp-bot` | **reportar y marcar** (el `error` derivado) |
| `envio-con-error` | `estado ∈ {enviado, entregado, leido}` ⇒ `wamid` no nulo; `estado = pendiente` ⇒ sin `wamid` | `whatsapp_mensajes`; `src/gateway/gateway.ts:511` | barato | `admin-whatsapp-bot` | reportar |
| `cola-sin-duplicado` | `GET /salud`: `cola.activos ≤ cola.conversaciones` (si no, hay dos trabajos del mismo chat a la vez) | `src/core/queue.ts:66-67`; `src/gateway/gateway.ts:1089` | trivial | `admin-whatsapp-bot` | reportar |
| `pago-estado-real` | `POST /pagos/asistente/sincronizar` NO responde 401/403/404 para cada cobro vigilado: si lo deniega, el bot avisaría con el estado **guardado**, sin verificar contra la pasarela | `seguimiento.json`; `src/payments/crm-api.ts:362`; `src/payments/tracking.ts:151-160` | **caro** | `admin-whatsapp-bot` | reportar |
| `aviso-unico-pagador` | Ninguna referencia repetida en el seguimiento; y ningún aviso en cola (`aviso`) de un estado ya notificado (`notificado` = `estado`) | `seguimiento.json`; `src/payments/tracking.ts:171-176,198-208` | barato | `admin-whatsapp-bot` | **reportar y marcar** (el `aviso` derivado) |
| `plantilla-fuera-ventana` | Todo mensaje saliente de tipo `text` enviado más de 24 h después del último entrante de su conversación: o es `template`, o queda `fallido` con su motivo | `whatsapp_mensajes`; `src/gateway/gateway.ts:628-640`; `plugin/whatsapp/schemas.ts:24` | barato | `admin-whatsapp-bot` | reportar |

### Notas de la lectura exacta (para que el detector y el que lo lee digan lo mismo)

- **`mensaje-estado-valido`**: el plan del encargo decía `estado ∈ {recibido, enviado, fallido}`, pero el plugin
  tiene **seis** estados (`plugin/whatsapp/schemas.ts:15`): el bot guarda `pendiente` (en cola), `entregado` y
  `leido` (los estados de Meta). La condición se reconcilia con el código real: se admiten los seis.
- **`envio-con-error`**: el plan decía «`fallido` ⇒ sin `wamid`». El código real **no** lo cumple: cuando Meta
  acepta un mensaje y lo rechaza después, la fila conserva su `wamid` y pasa a `fallido` con el error de Meta
  (`plugin/whatsapp/server.ts`, `actualizarEstado`; en el VPS hay una fila real con `131031 Business Account
  locked`). La regla que sí se sostiene es: **lo que está `enviado`/`entregado`/`leido` lleva `wamid`, y lo que
  está `pendiente` no**. El motivo del `fallido` lo exige `mensaje-estado-valido`.
- **`cola-sin-duplicado`**: la cola vive en memoria (`src/core/queue.ts`), así que lo que se puede mirar desde
  fuera es su estado publicado en `GET /salud` (`pendientes`, `activos`, `conversaciones`). Como los trabajos de
  un chat van en serie, `activos > conversaciones` significa que dos trabajos del mismo chat corrieron a la vez.
- **`pago-estado-real`** es el caso caro (habla con la red): solo se mira si hay cobros vigilados y si la API de
  pagos está configurada **con token** (sin token la API respondería 401 por credenciales y el caso parecería roto
  sin serlo: se OMITE).
- **`aviso-unico-pagador`**: el bot no repite el aviso cuando la API ya avisó (`notificado`/`whatsapp_enviado`,
  `src/payments/tracking.ts:171`). Lo que se vigila aquí es el lado local: la referencia repetida y el aviso en cola
  de un estado ya notificado.
- **`plantilla-fuera-ventana`**: la ventana se calcula desde el **último mensaje entrante** de la conversación (la
  ventana de 24 h se abre con cada entrante), no con el `fhventana` actual (que se extiende).

### El admin

La suite declara `admin: admin-whatsapp-bot`: es el admin de **este** sistema, y el reporte al sistema de errores lo
lleva (el `Admin:` va en la descripción del reporte). **Deuda**: el admin está registrado pero **inactivo** en el
registro de admins (`dsh-agentes/herramientas/admins.json`): hasta que el autor lo active, el reporte se queda en
la cola del sistema de errores.

## Qué NO hace este detector

- **No repara.** Solo observa y dice. Lo único que puede tocar, y solo con `--marcar` explícito y sobre una copia,
  son campos **derivados**: el `error` de un `fallido` sin motivo y el `aviso` en cola de un estado ya notificado.
  Nunca toca saldos, numeraciones ni historiales.
- **No reinicia, no despliega, no programa** y **no manda mensajes** (la app de WhatsApp es de asistencia).
- **No borra nada**: ni datos, ni logs, ni el historial del chat.
- **No se enciende solo**: el detector corre cuando alguien lanza la vuelta. En el VPS no hay ningún temporizador
  que lo lance hasta que el autor lo pida.

## Dónde está cada cosa

| Qué | Dónde |
|---|---|
| El catálogo como definiciones del sistema de salud | `agents/health/whatsapp-bot.json` |
| El inspector (el detector) | `agents/scripts/messaging/whatsapp/scripts/invariantes.ts` |
| El motor del protocolo (el del kit ISWC, por CDN con el SHA pineado) | `agents/health/README.md` |
| La traza de las vueltas (SQLite, 30 días) | `agents/health/logs-whatsapp-bot.sqlite` |
| Las pruebas | `agents/scripts/messaging/whatsapp/tests/health/invariants.test.ts` |
| El CÓMO (comandos y datos) | `agents/health/README.md` |
