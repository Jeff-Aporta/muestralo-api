---
title: "Perfil del negocio: el CRM contra el bot (y ya no 502)"
description: "Las dos rutas que el CRM usa para ver y cambiar el perfil de un numero de WhatsApp, y como se comprueban sin tocar Meta."
Estado: vigente
Autor: Jeff Aporta
tags: [agents, runbooks, whatsapp, crm]
aliases: [perfil-negocio, perfil del negocio]
---

# Perfil del negocio: el CRM contra el bot

El CRM (`api-crm`) no tiene el token de Meta: el que lo tiene es el bot de WhatsApp. Por eso el CRM pide el perfil
del numero de la empresa al bot y no a la Graph API:

| Ruta del CRM | Ruta del bot | Que hace |
| --- | --- | --- |
| `GET /api/empresa/perfil` | `GET /perfil-negocio?phoneId=<id>` | devuelve el perfil del negocio y los datos del numero |
| `PUT /api/empresa/perfil` | `POST /perfil-negocio` | cambia el perfil (los campos y la foto) y devuelve como quedo |

Las dos rutas del bot piden la cabecera `x-admin-token` (la misma puerta que las demas rutas de administracion).
Si el bot no las tenia, el CRM recibia un 404 y lo traducía a un **502** en `GET /api/empresa/perfil`.

## 1. Donde vive

- El servicio (que habla con la Graph API): `agents/scripts/messaging/whatsapp/src/gateway/business-profile.ts`.
- La puerta del gateway (las dos rutas): `agents/scripts/messaging/whatsapp/src/gateway/gateway.ts`.
- Los tipos y los limites (los de Meta): `agents/scripts/messaging/whatsapp/src/core/schemas.ts`.
- El cableado (el token de cada numero): `agents/scripts/messaging/whatsapp/src/core/index.ts`.

## 2. Los errores (lo que el CRM traduce)

| Situacion | El bot contesta | El CRM ve |
| --- | --- | --- |
| numero que no es de este servicio | `400` con el motivo | `400` (es del usuario) |
| campo que no vale (limites de Meta) | `400` con el motivo | `400` (es del usuario) |
| Meta contesta con error o se cae | `502` con el motivo (sin el token) | `502` |
| falta el `x-admin-token` | `401` | `502` |

## 3. Comprobarlo sin tocar Meta de verdad

```bash
cd <repo>/agents/scripts/messaging/whatsapp
deno test -A --config=deno.json tests/gateway/business-profile.test.ts
```

La prueba levanta un **doble local de la Graph API** (un servidor en `127.0.0.1`): lee el perfil, cambia el perfil,
comprueba el 401 sin token, el 400 del numero desconocido, el 400 del campo invalido y el 502 con Meta caida.

## 4. Comprobarlo contra el bot vivo (VPS)

```bash
curl -sS -H "x-admin-token: $WA_ADMIN_TOKEN" "http://127.0.0.1:8787/perfil-negocio?phoneId=$WA_PHONE_ID"
```

Que hay que ver: `200` con `perfil` y `numero`. Un `401` significa que el token de administracion no es el del servicio;
un `400` con "ese phoneId no es un numero de este servicio" significa que el numero no esta en los secretos del bot.

## 5. Si algo falla

| Lo que pasa | Que hacer |
| --- | --- |
| el CRM sigue viendo 502 | el bot no tiene las rutas: comprobar la version desplegada (`systemctl status whatsapp-bot`) |
| el bot contesta 400 con "no tiene token de Meta" | el `secrets.json` del bot no tiene token para ese numero (`whatsapp.tokens[]` / `numeros[]`) |
| el bot contesta 502 con el motivo de Meta | es Meta (permisos del token, o la categoria rechazada): el motivo viaja tal cual |

## 6. Rutas por equipo

| Que | PC | VPS |
| --- | --- | --- |
| el repo | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/root/work/transversales/muestralo-full/base/muestralo-api` |
| el bot | `agents/scripts/messaging/whatsapp/` | el mismo (la unidad `whatsapp-bot.service`) |
| el CRM | el repo `api-crm` (solo lectura para este caso) | `/opt/crm/api-crm` |

## 7. Informe fijo

```
Encargo: <id>
Ruta del bot: GET|POST /perfil-negocio
Contrato: {ok, phoneId, perfil, numero} / {error}
Errores: 400 (usuario) · 502 (Meta) · 401 (sin token de administracion)
Pruebas: deno test -A --config=deno.json tests/gateway/business-profile.test.ts
```
