---
name: public-controllers
description: "El API sirve por un solo endpoint (GET /api/public-controllers) los controllers de cliente de DER como módulos ES: el manifiesto, el núcleo (core.<hash>.js) y un módulo por plugin y por las entidades de la app. El front los carga desde el API (sin vendor de DER) y el detector de vendor va en su gate."
disparadores:
  - "public-controllers"
  - "sin vendor de DER"
  - "el front consume los controllers del API"
  - "controllers servidos"
  - "detectar-vendor-controllers"
perfil: dsh-der
---

# RUNBOOK: los controllers de cliente los sirve el API (sin vendor de DER)

> Encargo repetible: que un front deje de traerse su copia (vendor) del lado cliente de DER y lo consuma del API.
> En esta base el plugin ya está montado: `GET /api/public-controllers` responde el manifiesto y los módulos.
> Este runbook explica **cómo se comprueba**, **cómo lo consume un front** y **qué se rompe si algo falla**.

## Rutas por equipo

| Qué | PC | VPS |
|---|---|---|
| Esta base (el API) | `D:/VPS/transversales/muestralo-full/base/muestralo-api` | `/root/work/transversales/muestralo-full/base/muestralo-api` |
| El montaje del plugin | `src/public-controllers.ts` | el mismo |
| La hoja de DER (el diseño) | `D:/VPS/transversales/der/docs/050-Plugins/270-Public-controllers.md` | `/root/work/transversales/der/docs/050-Plugins/270-Public-controllers.md` |
| La skill de DER | `D:/VPS/transversales/der/agents/skills/public-controllers.md` | `/root/work/transversales/der/agents/skills/public-controllers.md` |
| El detector (en DER) | `D:/VPS/transversales/der/tools/detectar-vendor-controllers.ts` | `/root/work/transversales/der/tools/detectar-vendor-controllers.ts` |

## Las reglas que no se rompen

1. **El API es la fuente de verdad**: el front NO lleva copia (vendor) del lado cliente de DER ni importa `@Jeff-Aporta/DER`.
2. **La URL del módulo ES la versión**: el hash va en el nombre (`immutable` + ETag + 304). Los pines del front son
   SOLO para tipar; en runtime el front usa la URL que dice el manifiesto.
3. **El token lo pone el front** (`crear({ baseUrl, token })`): el módulo no lleva sesión.
4. **El núcleo no se versiona en el API**: se baja del pin de DER que declara el `deno.json` (por HTTP) y se guarda en
   memoria. No hay dos copias que puedan desincronizarse.
5. **El detector va en el gate del front** (script + paso del gate), no en un documento.
6. **El gate de los repos en verde**; nada de pruebas en cuarentena; commits sin `Co-Authored-By`.

## Pasos

### 1. Comprobar que el API sirve el manifiesto

```bash
# el API montado, en memoria (lo mismo que hace la prueba)
deno task test    # la prueba es tests/public-controllers.test.ts
```

- **Verificación**: `GET /api/public-controllers` responde 200 con `content-type: application/json` y `x-der-origen`
  (`generado`: esta API es solo Deno, no hay artefacto; DER resuelve el manifiesto una vez por router y lo cachea).
  El manifiesto trae `version`, `core.url` (`core.<hash>.js`) y `modulos[]` (cada uno con su `url` a un `.js`).
- **Si falla**: 403 = la ruta no es pública (este repo no tiene lista blanca: la seguridad la declara el propio
  plugin); 500 = el núcleo no se pudo bajar del pin (mira la red y que el `deno.json` declare un SHA de 40 hex).

### 2. Comprobar que un módulo se sirve como módulo ES

```bash
# el núcleo y un módulo (las URL salen del manifiesto: llevan el hash)
curl -sI "http://127.0.0.1:<puerto>/api/public-controllers/core.<hash>.js"
curl -sI "http://127.0.0.1:<puerto>/api/public-controllers/app.<hash>.js"
```

- **Verificación**: 200, `content-type: text/javascript`, `cache-control: public, max-age=31536000, immutable` y
  `x-typescript-types: ./<modulo>.<hash>.d.ts` en los `.js`.
- **Si falla**: `404` = el hash del módulo es viejo (el manifiesto cambió: se revalida con su ETag).

### 3. En el front: cargar lo servido (sin copia)

```ts
const api = "https://api.ejemplo.com/api";
const m = await (await fetch(`${api}/public-controllers`)).json();
const { crear } = await import(`${api}/${m.modulos.find((x) => x.nombre === "app").url}`);
const app = crear({ baseUrl: api, token });
```

- **Verificación**: `deno task check` en verde **con los `.d.ts` servidos** (los pines del `deno.json` son las URLs de
  los `.d.ts` que publica el API).
- **Si falla**: los pines son solo para tipar: si el `.d.ts` pinado no existe, el typecheck falla aunque el runtime vaya
  bien (el hash del módulo cambia con cada versión).

### 4. En el front: quitar lo que se duplicaba y poner el detector en el gate

```bash
# el detector de DER (por CDN, con el pin del front)
deno run -A --import-map=scripts/gate/detector-import-map.json \
  https://cdn.jsdelivr.net/gh/Jeff-Aporta/DER@<pin40>/tools/detectar-vendor-controllers.ts --front src
```

- **Verificación**: el detector imprime `detectar-vendor-controllers: limpio` (sale con código 1 si hay `vendor-der`,
  `vendor-cliente`, `import-der` o `schemas-duplicados`).
- **Si falla**: el detector casa literales en comentarios: un `ajuste` en un comentario es un `schemas-duplicados`
  igual que un literal.

### 5. Publicar

- **Verificación**: el gate del API y del front en verde, commit selectivo (nunca `git add -A`), push a `main` de cada
  repo y `gh run list` en verde.

## Trampas

- **El hash del módulo ES la versión**: un pin viejo da 404 y la app se queda a medias.
- **Los pines NO son lo que se importa en runtime**: el front pide el manifiesto y usa su URL.
- **El núcleo se baja del pin**: si el API subiera de pin de DER, el núcleo cambia con él (no hay copia en el repo).
- **La huella de lo montado incluye el código de las acciones**: si el artefacto se construyera desde otro bundle, el
  runtime lo deemía viejo y regeneraría en cada despliegue (los módulos cambiarían de hash).

## Informe (formato fijo)

- RESULTADO: `verde` | `rojo` | `parcial` — y por qué, en una línea.
- Ficheros tocados y el commit del merge en `main`.
- Salida del detector ANTES y DESPUÉS (el texto literal).
- `deno check` / tests ANTES y DESPUÉS (cuántas y cuántas en verde).
- Hashes: el SHA de DER pineado, el SHA de cada commit publicado, la `version` del manifiesto que sirve el API.
- Qué NO se tocó.
