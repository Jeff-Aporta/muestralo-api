---
title: Los límites de la base (muestralo-api/agents/specs/limits.md)
description: "Qué NO trae la base muestralo-api y de dónde sale lo que sí trae: la lógica de la app, sus datos y su raíz."
tags: [muestralo-api, specs, limites]
aliases: [limites, limits.md]
---

# Los límites de la base

> Lo que **manda**: la base es lo que es igual en todas las apps. Lo que es de una app concreta (sus catálogos, sus
> textos, sus precios, sus flujos, sus reglas) **no entra aquí**: vive en la API privada de esa app, y si esa app
> todavía no existe, se anota en `muestralo-full/agents/specs/PENDIENTES-NEGOCIO.md` del meta repo.

## 1. Lo que SÍ brought (y de dónde)

La base se armó con lo **genérico** que había en el API de CRM (`api-crm`), no con el API entero.

| Lo que se trajo                                                                                                      | De dónde                                             | Por qué es genérico                                      |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| La FORMA de componer: plugins de DER + router + semilla + tareas                                                     | `api-crm/src/app.ts` (la forma, no el contenido)     | Es la misma en cualquier app.                            |
| La lista de plugins transversales (identidad, permisos, tiquetes, mensajes, archivos, notificaciones, URLs, errores) | `api-crm/src/app.ts` (el inventario)                 | Los usa cualquier app y son iguales en todas.            |
| El patrón de salud y de vigías                                                                                       | `api-crm/src/monitor.ts` (la idea)                   | Vigilar el propio servicio es de la base, no de una app. |
| El almacén de archivos en disco con caducidad                                                                        | `api-crm/src/adjuntos.ts` (el uso)                   | Lo resuelve el plugin `dat-archivos` de DER.             |
| La semilla del usuario administrador y el endurecimiento del login                                                   | `api-crm/src/seed.ts`, `api-crm/src/penalizacion.ts` | El acceso es igual en todas las apps.                    |

Todo lo demás seresolved con los plugins de DER por CDN (SHA fijo en `deno.json`), no con código copiado.

## 2. Lo que NO se trajo (y por qué)

Esto es lo que se dejó fuera a propósito. Cada punto dice **de dónde** sale, para que quien lo necesite lo vaya a buscar
(o lo suba a su app).

| #  | Lo que se quedó fuera                                                                                                                                    | De dónde sale                                                                                                        | Por qué no es de la base                                                                                  |
| -- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1  | El plugin del CRM (empresas, miembros, contactos, chat interno)                                                                                          | `api-crm/src/plugins/crm/`                                                                                           | Es el negocio de una app, no un transversal.                                                              |
| 2  | El catálogo de productos (precios, stocks, categorías)                                                                                                   | `api-crm/src/plugins/catalogo/`                                                                                      | Catálogo y precios son de cada app.                                                                       |
| 3  | La versión propia de tiquetes con catálogo por empresa                                                                                                   | `api-crm/src/plugins/tiquetes/`                                                                                      | La base usa el tiquete transversal de DER (`ops-tks`), no el de una app.                                  |
| 4  | El cliente final y su flujo (front del CRM)                                                                                                              | `api-crm/src/plugins/cliente.ts`                                                                                     | Es de una app.                                                                                            |
| 5  | El ciclo de vida de las «apps» (alta, ciclo, clientes, pedidos, contratos, datos, chat, calificaciones, rutas, avisos, recomendaciones, semilla, estado) | `api-crm/src/apps-*.ts`                                                                                              | El modelo de «apps» es de una app (y del meta repo).                                                      |
| 6  | El pago con una pasarela concreta (llaves por empresa, firma de integridad, comisión, webhook)                                                           | `api-crm/src/pagos-*.ts`, `api-crm/src/wompi-cliente.ts`                                                             | Cada app (y cada país) tiene su pasarela. La base solo deja el plugin de pagos de DER como opción.        |
| 7  | Los cobros recurrentes y el cobro de suscripciones                                                                                                       | `api-crm/src/suscripciones.ts`                                                                                       | Modelo de negocio.                                                                                        |
| 8  | La entrega real por un canal de mensajería concreto                                                                                                      | `api-crm/src/whatsapp.ts`                                                                                            | El canal es de cada app (y de la familia).                                                                |
| 9  | La transcripción de voz y la síntesis con un motor concreto                                                                                              | `api-crm/src/transcribir.ts`, `api-crm/src/motor-voz.ts`                                                             | El motor es del entorno, no de la base.                                                                   |
| 10 | El proveedor de embeddings y el asistente con sus herramientas                                                                                           | `api-crm/src/embeddings.ts`, `api-crm/src/ia.ts`, `api-crm/src/asistente-herramientas.ts`, `api-crm/src/bot-*.ts`    | Cada app tiene su IA y sus herramientas.                                                                  |
| 11 | El RAG compartido de la familia (índice, base propia, búsqueda)                                                                                          | `api-crm/src/rag.ts`                                                                                                 | Es un servicio con su base, no un transversal de la base. La app puede añadir el plugin `dat-rag` de DER. |
| 12 | El registro del sistema (usuarios del sistema, roles, apps con sus rutas, identidades, accesos temporales)                                               | `api-crm/src/sistopic-filter.ts`, `api-crm/src/rutas-sistopic-filter.ts`                                                             | Es el meta repo (`muestralo-full/registro/`), no la base de una app.                                      |
| 13 | La encuesta de satisfacción, las quejas y el destino de cada una                                                                                         | `api-crm/src/csat.ts`, `api-crm/src/calidad.ts`, `api-crm/src/enlaces.ts`                                            | Reglas de calidad de una app.                                                                             |
| 14 | La agenda de prospectos y el mapa automático de contactos                                                                                                | `api-crm/src/prospectos.ts`, `api-crm/src/contactos-auto.ts`                                                         | Modelo de negocio.                                                                                        |
| 15 | Las políticas de retención, las purgas y los modos de operación concretos                                                                                | `api-crm/src/retention.ts`, `api-crm/src/errores-ciclo.ts`, `api-crm/src/salientes.ts`, `api-crm/src/modo-manual.ts` | Cada app decide cuánto guarda.                                                                            |
| 16 | Los borradores y la itinerancia del chat                                                                                                                 | `api-crm/src/escritura.ts`                                                                                           | Detalle de una app.                                                                                       |
| 17 | La derivación a un agente y el perfil del bot                                                                                                            | `api-crm/src/agentes.ts`, `api-crm/src/bot-rol.ts`, `api-crm/src/bot-profile.ts`                                      | Perfil de agente de cada app.                                                                             |
| 18 | Las carpetas que el API publicaba por CDN                                                                                                                | `api-crm/src/cdn.ts`                                                                                                 | Las carpetas son de cada app.                                                                             |
| 19 | El acceso por enlace de un solo uso y el acceso heredado                                                                                                 | `api-crm/src/acceso-enlace.ts`, `api-crm/src/access.ts`                                                              | Dependen del modelo de usuarios de esa app.                                                               |
| 20 | Los scripts de datos (copia consistente de la base, migraciones de embeddings, CLI de pagos, registro)                                                   | `api-crm/scripts/`                                                                                                   | Scripts de una app (la base trae los suyos en `agents/scripts/` y `src/`).                                |
| 21 | Las semillas, fuentes e imágenes de apps concretas                                                                                                       | `api-crm/apps/<prefijo-de-la-app>/`                                                                                  | De cada app.                                                                                              |

> Los puntos 1–21 son la lista que va a `muestralo-full/agents/specs/PENDIENTES-NEGOCIO.md` cuando la app correspondiente
> todavía no exista. Si la app existe, lo que hay que hacer es **moverlo** a su API privada, no copiarlo aquí.

## 3. Las tres reglas del límite

1. **Nada de una app en la base.** Ni un nombre, ni un texto, ni un precio, ni un ejemplo «que solo es un ejemplo».
2. **Nada de la base en una app.** Si dos apps lo necesitan, es transversal y sube (a DER o a esta base).
3. **Nada de una app en DER.** DER es lo que es igual en todas; lo de una app vive en su repo.

## 4. Cómo se comprueba

```bash
# el grep de apps concretas tiene que salir vacío
grep -riE "<nombres-de-apps>" . --exclude-dir=.git
```

Y el gate:

```bash
deno task check && deno task test
```
