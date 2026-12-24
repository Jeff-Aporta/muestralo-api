---
name: catalogo-de-la-raiz
description: "El catalogo de una app en la raiz que monta el bot: exportarlo desde la API, leerlo con los controllers de DER en solo lectura, Preheat los vectores y cotizar un pedido sin que el modelo calcule nada."
disparadores:
  - "el bot no ve el catalogo"
  - "los precios no salen"
  - "actualizar el catalogo de la raiz"
  - "cotizar un pedido"
  - "precalentar los vectores"
  - "cuenta un pedido"
  - "la raiz no responde"
perfil: dsh-chat-assistant
---

# RUNBOOK: el catálogo de la raíz (buscar, cotizar, exportar, calentar)

> Encargo repetible: dejar el catálogo de una app al día en su raíz, y cotizar un pedido con los datos
> verificados (nunca con los del modelo).
>
> Antes esto eran scripts sueltos en la raíz (`herramientas/*.mjs`). **Ya no hay código suelto en `agents/`**: las
> herramientas de una raíz son **TypeScript** y se apoyan en los **controllers de DER del servidor** (el punto de
> acceso único es `src/index.ts`). Este runbook es el CÓMO; el contrato, en
> [`agents/specs/app-root.md`](../specs/app-root.md).

## Rutas por equipo

| Qué | PC | VPS |
|---|---|---|
| Este repo (la API, sin raíces dentro) | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/root/work/transversales/muestralo-full/base/muestralo-api` |
| La raíz de la app (la que monta el bot) | `<repo de la API privada de la app>/root` | lo mismo (se despliega) |
| Copia de solo lectura (la que usa el bot) | — | `/var/lib/wa-dsh/raices/<slug>` |
| API de la app (de donde sale el catálogo) | `http://127.0.0.1:8431/api` | la misma |
| Embebedor (vectores por significado) | `http://127.0.0.1:8087/embeber` | la misma |

## Reglas que no se rompen

1. **El total nunca lo calcula el modelo**: lo calcula la herramienta de cotización, con el catálogo.
2. **La raíz no escribe en la base**: la copia del catálogo la deja la exportación desde la API de la app.
3. **Las herramientas son TypeScript y controllers de DER**: nada de `.mjs` sueltos ni de SQL a mano.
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

### 2. Exportar el catálogo (la copia que lee la raíz)

La copia vive en la raíz (`datos/catalogo.sqlite`) y la deja la herramienta de exportación desde la API de la app
(la declara la app en su `extension.ts`; el servidor la expone desde `src/index.ts`).

```bash
deno run -A <ruta-de-la-raiz>/herramientas/exportar.ts   # usa WA_CRM_API (o http://127.0.0.1:8431/api) y el token del entorno
```

**Verifica:** `datos/catalogo.sqlite` cambia de fecha y la herramienta de búsqueda lista las categorías del menú.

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

### 4. Buscar un producto (el precio sale del catálogo, no de la memoria)

```bash
deno run -A <ruta-de-la-raiz>/herramientas/buscar.ts --categorias
deno run -A <ruta-de-la-raiz>/herramientas/buscar.ts "el producto que pidio el cliente"
```

**Verifica:** la salida es JSON con las filas del catálogo (código, nombre, precio) y el precio coincide con el de
`datos/catalogo.sqlite`.

**Si falla:** si la salida viene vacía, se mira el paso 2 (la copia está vieja) y el runtime de la raíz (paso 1).

### 5. Cotizar un pedido (las cantidades las cuenta la herramienta)

```bash
deno run -A <ruta-de-la-raiz>/herramientas/cotizar.ts "2 <producto>; 1 <producto>"
```

**Verifica:** la salida trae `lineas` (lo que existe, con su precio), `no_existen`, `dudosas`, `total`, `total_texto`
y `marca`.

**Si falla:** si el total no cuadra con las líneas, se avisa: el bot **reemplaza** el mensaje del agente por la cuenta
exacta. No se corrige a mano.

### 6. La prueba de humo (el bot responde con datos verificados)

```bash
systemctl restart whatsapp-bot
curl -s 127.0.0.1:8787/salud
echo '¿cuánto vale el producto?' | deno run -A scripts/trial.ts --app <slug> --guion docs/ensayos/guion.json
```

**Verifica:** la salud responde y el ensayo trae **DATOS VERIFICADOS DE LA RAÍZ** (producto, precio y total del
catálogo, no del modelo).

**Si falla:** si el bot no ve la raíz, se comprueba la tabla `WA_RAICES`; si la ve pero no trae datos, la copia del
catálogo (paso 2) o el runtime de la raíz (paso 1).

## Qué hacer si falla

| Síntoma | Causa | Qué hacer |
|---|---|---|
| El bot no ve la raíz | la tabla `WA_RAICES` no apunta a la carpeta de la raíz | corregir la tabla y reinstalar las raíces (runbook `raiz-de-app-para-el-bot`) |
| La herramienta no corre | la raíz no declara su runtime | la raíz tiene `deno.json`; si no, sus herramientas son de Node |
| El catálogo sale viejo | el paso 2 no pudo hablar con la API | revisar `WA_CRM_API`/`WA_CRM_TOKEN`; la raíz sigue con la copia anterior |
| El pin de DER falla | hay dos SHA distintos | `deno task pin:der` dice cuáles; se deja **un** SHA en todos los `deno.json` |
| El bot inventa cantidades | el modelo no vio los datos verificados | el paso 6 debe traer el bloque de datos verificados |

## Informe

Se responde SOLO este bloque, sin texto antes ni después:

```
RUNBOOK: catalogo-de-la-raiz
NODO: <PC|VPS>
RAIZ: <ruta> (<slug>)
GATE: <check|lint|test|pin:der> (verde|ROJO)
CATALOGO: <fecha de la copia | sin cambio>
VECTORES: <listos|sin embebedor>
BUSQUEDA: <producto> → <precio> | sin filas
COTIZACION: <total> | sin líneas
BOT: <salud + ensayo con datos verificados | FALLO (error)>
FICHEROS: <lista de rutas>
PASOS: <n ok>/<n total>
RESULTADO: <OK|FALLO>
DETALLE: <una línea por paso>
```
