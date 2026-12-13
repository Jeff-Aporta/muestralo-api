---
name: admin-muestralo-api
description: "El turno del administrador de una app sobre esta base: mirar la salud, vaciar la bandeja de errores (la tabla que se llena sola), escribir el handoff y dormir cuando no hay nada."
disparadores:
  - "turno del admin de la app"
  - "la bandeja de errores tiene algo"
  - "el vigilante pide un turno"
  - "cerrar el turno del admin"
  - "handoff del admin"
  - "la app no responde"
perfil: dsh-agente-cola
---

# RUNBOOK: el turno del administrador de una app (salud, bandeja, handoff, dormir)

> **Lo primero que hay que leer**: [`OBJETIVO-COMUN-ADMINS.md`](../OBJETIVO-COMUN-ADMINS.md) — el **contrato de los
> administradores** de esta app (el objetivo común y las reglas no negociables). Ningún turno se empieza sin él.
>
> Encargo repetible: el turno de quien administra una app sobre esta base. **La tabla de errores es un BUZÓN, no un
> botón**: se llena sola y NO invoca a nadie. Quien viene aquí es el que la consulta (el vigilante, o el
> admin al que el vigilante le dejó un turno con su evidencia).
>
> Lo que NO hace este runbook: **no despierta a nadie**. Si algo falla, se acumula y se ve en el siguiente turno.

## Rutas por equipo

| Qué | PC | VPS |
|---|---|---|
| Esta base (la API) | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/root/work/transversales/muestralo-full/base/muestralo-api` |
| La API de la app (donde vive su `root/`) | `<repo de la API de la app>` | el mismo repo, desplegado |
| La base de datos de la app | `<repo de la API de la app>/root/db/app.sqlite` | la misma |
| La cola 4399 (la que avisa de los turnos) | `C:/Users/jeffr/.dsh/repos/dsh-agentes` | `/root/.dsh/repos/dsh-agentes` |
| El handoff del turno | `<DIR de la 4399>/handoff/<clave>.md` | la misma |
| La API viva de la app | `http://127.0.0.1:8431/api` | la misma |

## Reglas que no se rompen

1. **La bandeja no invoca a nadie**: ni un admin, ni un agente, ni un trigger. Se consulta, se atiende, se sigue.
2. **Los 4xx no son errores del servidor**: un `404` es de quien llama. Solo los ≥ 500 entran en la bandeja.
3. **Consultar es de solo lectura**: mirar la bandeja no escribe ni borra nada (borrar es «atendido»).
4. **No hay nada que hacer es una respuesta válida**: si la bandeja está vacía, el turno se cierra y se duerme.
5. **El turno deja handoff**: lo que se hizo y lo que falta, en el fichero, no en la conversación.
6. **El handoff manda**: la sesión nueva empieza por el handoff, no por la memoria de la anterior.

## Pasos

### 1. Mirar la salud de la app

```bash
curl -s http://127.0.0.1:8431/api/salud | head -c 400
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8431/api/salud/listo
```

**Verifica:** `/api/salud` responde 200 con `ok: true` y `/api/salud/listo` responde **200** (503 = todavía no está
listo: no se trabaja contra un API que no ha sembrado).

**Si falla:** si `/api/salud` no responde, el servicio no está vivo: se mira el estado del servicio
(`systemctl status 'muestralo-api@<prefijo>.service'`) y su log (`journalctl -u 'muestralo-api@<prefijo>.service' -n 50`)
ANTES de tocar la bandeja: si el proceso no está, no hay bandeja que vaciar.

### 2. Ver la bandeja por el controller del servidor (con sesión)

La bandeja se consulta por la API viva (el plugin de errores de DER): lo tomable, **más viejo primero**, sin el HTML.

```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:8431/api/usuarios/login \
  -H 'content-type: application/json' \
  -d '{"usuario":"root","password":"<ADMIN_PASSWORD>"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')
curl -s http://127.0.0.1:8431/api/errores/cola -H "authorization: Bearer $TOKEN" | head -c 2000
```

**Verifica:** responde 200 con un arreglo (vacío si no hay nada). Un 401/403 es que la sesión no tiene el papel:
entra el usuario administrador de la app (o el rol `auditor` si la app lo declara).

**Si falla:** si responde 401, se repite con la sesión del administrador; si 500, se mira el log del servicio (puede
ser el propio `onError` del router registrando el fallo: eso ya está en la bandeja).

### 3. Ver la bandeja por el script (sin sesión, sin red)

El script abre la base de la app **en solo lectura** y dice qué hay pendiente, agrupado por `huella`:

```bash
deno run -A agents/scripts/verificar-errores.ts --app.sqlite <repo de la API de la app>/root/db/app.sqlite
```

**Verifica:** imprime un JSON con `errores: []` si no hay nada, o la lista de pendientes con su `tipo`, `severidad`,
`ruta`, `titulo`, `repeticiones` y `fhcre`. La base **no cambia** (el mtime es el mismo antes y después).

**Si falla:** si dice que la tabla no existe, la app todavía no ha sembrado (o no se ha sembrado nunca): no hay nada
que atender. Si dice que no puede abrir la base, el proceso la tiene abierta con otro permiso: se comprueba la ruta.

### 4. Atender cada error según su tipo

El `tipo` dice de dónde viene el fallo:

| `tipo` | Qué es | Qué se hace |
|---|---|---|
| `sistema` | Lo capturó un controller (un fallo ≥ 500 del server) | Causa raíz en el código: se reproduce, se arregla y se deja la prueba que lo cubre. |
| `reportado` | Lo reportó una persona (el `POST /api/errores/reportar`) | Se confirma con quien lo reportó (el detalle está en `GET /api/error/{id}/detalle`) y se arregla o se explica por qué no. |
| `test` | Lo registró una prueba | No es un fallo de la app: es una prueba que falla. Se mira la prueba, no el servidor. |

**De dónde sale un `sistema`** (la fila dice `ruta`): un fallo ≥ 500 de un controller (`/api/...`), una tarea programada que
falló (`app:rota`), el reloj del supervisor (`supervisor:revisar`: las tareas ya no corren) o una promesa o excepción sin
capturar en el proceso. Todos son fallos del servidor: la causa raíz está en el código.

```bash
curl -s http://127.0.0.1:8431/api/error/12/detalle -H "authorization: Bearer $TOKEN" | head -c 2000
```

**Verifica:** cada error atendido queda con su avance escrito (`POST /api/error/{id}/avance`) y, cuando está
resuelto, se marca atendido (`POST /api/error/{id}/atendido`) — **borrar la fila ES diligenciar el reporte**.

**Si falla:** si un error está tomado por otro (`409`), se deja: lo tiene otro. Si no se puede resolver, se suelta
(`POST /api/error/{id}/soltar`) con la nota de por qué, y sigue pendiente.

### 5. Registrar a mano un fallo que no salió de un controller

Un agente (o una persona) puede dejar en la bandeja un fallo que vio y que no pasó por un endpoint:

```ts
// en el código de la app (TypeScript, con los controllers de DER)
await errores.registrarFallo({ metodo: "TAREA", ruta: "mi-tarea", status: 500, mensaje: "lo que falló" });
```

o por HTTP, con la sesión del administrador (la ruta real de los reportes es `POST /api/errores/reportar`; con
sesión no hace falta llave):

```bash
curl -s -X POST http://127.0.0.1:8431/api/errores/reportar \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"titulo":"lo que falló","descripcion":"el detalle","tipo":"sistema","severidad":"alta"}'
```

**Verifica:** el error aparece en la bandeja con su `tipo`, su `huella` y `repeticiones: 1`.

**Si falla:** si el registro no aparece, se mira el log: el registro de un fallo nunca debe dejar al proceso sin
respuesta (si el plugin de errores no está montado, avisa por log y sigue).

### 6. Si no hay nada que hacer: dormir

Si la bandeja está vacía (o no hay nada que se pueda resolver), **el turno se cierra**: no se busca trabajo, no se
toca el código, no se avisa a nadie. La bandeja no es una alarma.

**Verifica:** no hay nada pendiente en la bandeja y no hay peticiones nuevas en el buzón de turnos.

**Si falla:** si parece que hay algo y no se ve, se repite el paso 3 (el script): el controller solo muestra lo
tomable; el script muestra todo lo pendiente.

### 7. Escribir el handoff (el relevo del turno)

El turno vive en un fichero, no en la conversación. El handoff lo escribe el runner de turnos
(`herramientas/handoff.mjs` de la cola 4399) con este formato exacto:

```markdown
# HANDOFF · <app> · <ISO>
ESTADO: <hecho | pendiente>
HECHO:
- <qué se hizo, una línea por cosa>
PENDIENTE:
- <qué falta, una línea por cosa>
EVIDENCIAS ATENDIDAS: <n>
```

**Verifica:** el fichero del handoff existe y su sección `PENDIENTE:` dice lo que falta (o `PENDIENTE: nada`).

**Si falla:** si el handoff no se pudo escribir, se anota en el log del turno y se deja el estado en la bandeja
(atendida o pendiente), que es donde lo encuentra el siguiente turno.

## Informe

```
RUNBOOK: admin-muestralo-api
NODO: <PC|VPS>
APP: <prefijo de la app>
TURNO: <hecho | pendiente>
SALUD: <ok | el servicio no responde>
BANDEJA: <n errores pendientes (n de sistema, n reportados, n de test)>
ATENDIDOS: <n> · PENDIENTES: <n>
HANDOFF: <ruta del handoff | none>
RESULTADO: <OK|FALLO>
DETALLE: <una linea por paso>
```

## Vista protegida del agente administrador (`admin-agentes`)

- `GET /views/admin-agentes?app=<app>` y `GET /api/admin.json?app=<app>` (componente `vista-admin-agentes` de
  muestralo-api-utils). Entran: rol GLOBAL `root` o rol `admn_main` EN ESA app (`id-roles`). Sin sesión 401 (login),
  sin rol 403.
- Sesión: JWT de 48 h, cookie HttpOnly `der_sesion`, `POST /api/usuario/renovar` la extiende.
- Catálogo de roles: el de la config de muestralo (`CATALOGO_ROLES_POR_DEFECTO`; el archivo de app puede traer «roles»).
- Root inicial: `ROOT_INICIAL` + `ROOT_PASSWORD` (entorno) o `root_inicial` + `root_password` en `root/secrets.json` de
  la app. Nunca en el código.
- Fuente de datos: HTTP al monitor de la cola (`ADMIN_AGENTES_FUENTE` / `admin_agentes_fuente`, token opcional
  `ADMIN_AGENTES_TOKEN`). El estado de los admins vive en el nodo de la cola y la API corre con `ProtectHome`, por eso
  no se lee de disco. Sin fuente: el EP responde 503 y la vista lo muestra.
- Nombres visibles: «appsAdmin» { id: nombre } en el archivo de app.
- **Trampa del pepper (sistematizada):** el hash de las contraseñas usa `pepper` o, si falta, el JWT secret. Si la app
  siembra usuarios con contraseña (`ADMIN_PASSWORD` / `ROOT_PASSWORD`) y no hay `JWT_SECRET` / `jwt_secret` ni
  `PEPPER` / `pepper` (≥ 32), el API NO arranca (`ErrorConfigApp` claro, antes de sembrar). Pon el secreto ANTES del
  primer arranque; si se cambia después, los usuarios sembrados hay que re-sembrarlos.

## Verificar admin-agentes en vivo (seguridad declarativa)

`admin.json` usa `security: { action: "admin-agentes.ver" }`; decide id-roles (`cfg.politicas`) con la app de `?app=`.
- Sin credenciales (lo hace cualquier agente): `GET /api/salud` → 200; `GET /api/admin.json?app=<app>` y `GET /views/admin-agentes?app=<app>` sin sesión o con token falso → 401.
- 403: con un usuario de prueba SIN rol (créalo con el admin de la app; no hay registro público) → 403.
- 200 (solo el dueño, nunca un agente leyendo secretos): login con su usuario root → `GET /api/admin.json?app=<app>` con `Authorization: Bearer` → 200 (o 503 si falta `ADMIN_AGENTES_FUENTE`).
- Si responde 500 «Falta la política admin-agentes.ver»: id-roles no recibió `politicasAdminAgentes()`.
