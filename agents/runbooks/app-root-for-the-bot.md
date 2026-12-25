---
name: raiz-de-app-para-el-bot
description: "Montar, refrescar y desplegar la raiz de una app (la carpeta que el bot de WhatsApp monta en solo lectura): actualizar el catalogo desde la API, precalentar los vectores, apuntar la tabla de raices al sitio nuevo, instalar la copia de solo lectura y comprobar que el bot responde."
disparadores:
  - "montar la raiz en el bot"
  - "la raiz no responde"
  - "el bot no ve el catalogo"
  - "actualizar el catalogo de la raiz"
  - "precalentar los vectores"
  - "WA_RAICES"
  - "la raiz cambio de sitio"
  - "los precios no salen"
perfil: dsh-chat-assistant
---

# RUNBOOK: la raíz de una app, montada en el bot

> Encargo repetible: dejar la raíz de una app lista para el bot (precio, catálogo y herramientas) y comprobar que
> el agente contesta con los datos verificados.
>
> La raíz vive en el **repo de la API privada de la app** (su `root/`), no en la base: la base guarda el contrato y
> este procedimiento, no los datos ni las herramientas de ninguna app. El bot la monta en solo lectura.
>
> Lo que el agente hace con el catálogo (exportar, calentar, buscar, cotizar) está en
> [`root-catalog.md`](root-catalog.md).

## Rutas por equipo

| Qué | PC | VPS |
|---|---|---|
| Este repo (la API, la base) | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/root/work/transversales/muestralo-full/base/muestralo-api` |
| La raíz de la app | `<repo de la API privada de la app>/root` | lo mismo (el repo se despliega) |
| El repo del bot | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/opt/muestralo-wpp` |
| Copia de solo lectura (la que usa el bot) | — | `/var/lib/wa-dsh/raices/<slug>` |
| Tabla de raíces | `datos/raices.json` del bot | `/var/lib/whatsapp-bot/raices.json` |
| Variables del bot | `env/local.env` | `/etc/whatsapp-bot/whatsapp.env` (se lee, no se copia) |
| API de la app (de donde sale el catálogo) | `http://127.0.0.1:8431/api` | la misma |
| Embebedor (vectores por significado) | `http://127.0.0.1:8087/embeber` | la misma |

## Reglas que no se rompen

1. **El contrato con el bot no cambia**: mismos nombres de fichero, mismo JSON, mismas claves.
2. **El runtime lo declara la raíz** (`deno.json` presente → Deno). El bot no lo decide.
3. **El catálogo se abre en solo lectura**; la raíz nunca escribe en la base.
4. **El pin de DER es el mismo en todo el repo**: `deno task pin:der` en verde.
5. **El gate no se salta**: `deno task test:all` en verde antes de desplegar.
6. **Nada de secretos** en la raíz ni en sus datos.

## Pasos

### 1. El gate del repo

```bash
cd D:/VPS/transversales/muestralo-full/base/muestralo-api
deno task test:all
```

**Verifica:** `check`, `lint`, `test` y `pin:der` en verde.

**Si falla:** se para. No se despliega con el gate en rojo.

### 2. Actualizar el catálogo (la copia que lee la raíz)

La copia vive en la raíz (`datos/catalogo.sqlite`) y la deja la herramienta de exportación desde la API de la app.

```bash
deno run -A <ruta-de-la-raiz>/herramientas/exportar.ts   # usa WA_CRM_API (o http://127.0.0.1:8431/api) y el token del entorno
```

**Verifica:** `datos/catalogo.sqlite` cambia de fecha y la herramienta de búsqueda lista las categorías del
menú.

**Si falla:** se comprueba `WA_CRM_API` y `WA_CRM_TOKEN` (el token va en el entorno, nunca en la raíz) y que la API
de la app esté viva. Sin API no hay copia nueva: la raíz sigue con la copia anterior y eso **no** es motivo para
subirla.

### 3. Precalentar los vectores (el emparejamiento por significado)

Con el embebedor local, el primer mensaje de un cliente tardaría un par de minutos en casar productos en otro
idioma. Se calcula antes.

```bash
deno run -A <ruta-de-la-raiz>/herramientas/calentar.ts   # deja datos/catalogo-vectores.json al día (no se versiona)
```

**Verifica:** el archivo `datos/catalogo-vectores.json` existe en la raíz (o el instalador del bot lo calcula al
instalar).

**Si falla:** no es bloqueante: sin vectores, la raíz casa por palabras y **no inventa** nada. Se anota.

### 4. La tabla de raíces del bot

El bot solo monta lo que dice su tabla (`WA_RAICES`). La raíz vive en la API, así que la tabla apunta ahí.

```bash
# en el repo del bot: el instalador copia cada raíz en solo lectura a /var/lib/wa-dsh/raices/<slug>
cd D:/VPS/transversales/muestralo-full/base/muestralo-api
RAICES="<slug>=<ruta-de-la-raiz>" bash infra/install-public-dsh.sh
```

**Verifica:** `/var/lib/wa-dsh/raices/<slug>/AGENTS.md` existe y la tabla `/var/lib/whatsapp-bot/raices.json`
apunta a la carpeta montada.

**Si falla:** el instalador se para si a la raíz le falta `AGENTS.md` (es el contrato). Se revisa el origen de la
tabla antes de seguir.

### 5. La prueba de humo del bot

```bash
systemctl restart whatsapp-bot
curl -s 127.0.0.1:8787/salud
echo '¿cuánto vale la hamburguesa doble?' | deno run -A scripts/trial.ts --app <slug> --guion docs/ensayos/guion.json
```

**Verifica:** la salud responde y el ensayo trae **DATOS VERIFICADOS DE LA RAÍZ** (producto, precio y total del
catálogo, no del modelo).

**Si falla:** si el bot no ve la raíz, se comprueba la tabla `WA_RAICES`; si la ve pero no trae datos, la copia del
catálogo (paso 2) o el runtime de la raíz (paso 1).

### 6. Commit, push y aviso al VPS

La raíz es de la app: el commit va en el **repo de la API privada de la app**, no en la base.

```bash
cd <repo-de-la-api-de-la-app> && git add root/ && git commit -m "raiz: <que cambio>" && git push
gh run list -w notify-vps.yml -R Jeff-Aporta/muestralo-api -L 3
```

**Verifica:** el run del aviso al VPS sale verde y el VPS hace pull al momento.

## Qué hacer si falla

| Síntoma | Causa | Qué hacer |
|---|---|---|
| El bot no ve la raíz | la tabla `WA_RAICES` no apunta a la carpeta de la API | corregir la tabla y reinstalar las raíces (paso 4) |
| la herramienta de turno no corre | la raíz no declara su runtime | la raíz tiene `deno.json`; si no, sus herramientas son de Node |
| El catálogo sale viejo | el paso 2 no pudo hablar con la API | revisar `WA_CRM_API`/`WA_CRM_TOKEN`; la raíz sigue con la copia anterior |
| El pin de DER falla | hay dos SHA distintos | `deno task pin:der` dice cuáles; se deja **un** SHA en todos los `deno.json` |
| El bot inventa cantidades | el modelo no vio los datos verificados | el paso 5 debe traer el bloque de datos verificados; si no, se revisa el runtime |

## Informe

Se responde SOLO este bloque, sin texto antes ni después:

```
RUNBOOK: raiz-de-app-para-el-bot
NODO: <PC|VPS>
RAIZ: <ruta> (<slug>)
GATE: <check|lint|test|pin:der> (verde|ROJO)
CATALOGO: <fecha de la copia | sin cambio>
VECTORES: <listos|sin embebedor>
TABLA: <ruta de la raíz en WA_RAICES>
BOT: <salud + ensayo con datos verificados | FALLO (error)>
FICHEROS: <lista de rutas>
PASOS: <n ok>/<n total>
RESULTADO: <OK|FALLO>
DETALLE: <una línea por paso>
```
