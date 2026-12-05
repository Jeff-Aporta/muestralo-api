---
title: La convención root/ (muestralo-api/agents/specs/root.md)
description: "La convención root/: dónde vive cada cosa de una app (datos, contexto, scripts, runbooks y agentes) y qué se monta en el bot."
tags: [muestralo-api, specs, root]
aliases: [root, root.md]
---

# La convención `root/`

> Lo que **manda**: la app tiene su `root/`, y dentro de `root/` vive todo lo que es de la app: sus datos, su contexto,
> sus scripts, sus runbooks y sus agentes. La base no guarda nada de la app.

## 1. El árbol

La API de una app (su repo privado `muestralo-<prefijo>-api`) tiene esta forma:

```
muestralo-<prefijo>-api/
  app.json                el archivo de app (nombre, prefijo, root, extensión…)
  extension.ts            el punto de extensión (opcional)
  root/
    db/                   las bases SQLite de la app
    md/                   el contexto en markdown
    rag/                  el índice de recuperación de la app
    scripts/              scripts de la app
    runbooks/             runbooks de la app
    agentes/              instrucciones y perfiles de agentes de la app
```

## 2. Las reglas

| #      | Regla                                                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `R-01` | La `root/` está **en la raíz del repo de la API de la app**. La base la resuelve a partir de `root` del archivo de app, relativa a ese repo.                                    |
| `R-02` | La base de datos de la app vive en `root/db/`. La principal se llama `app.sqlite`.                                                                                              |
| `R-03` | La base crea `root/` y sus seis subcarpetas si no existen, y **no borra ni sobrescribe** lo que ya está.                                                                        |
| `R-04` | `root/` es **privada**: lo que hay dentro no se versiona si tiene datos de clientes o secretos.                                                                                 |
| `R-05` | Los secretos de la app, si no vienen del entorno, están en `root/secrets.json` (ignorado por git).                                                                              |
| `R-06` | La base **no escribe** en `root/md`, `root/rag`, `root/scripts`, `root/runbooks` ni `root/agentes`: solo los prepara.                                                           |
| `R-07` | Un archivo de app puede apuntar a una `root/` **absoluta**: en un VPS es normal que la `root/` viva fuera del repo (en el disco de datos), y el repo solo guarda el `app.json`. |

## 3. Dónde está cada cosa

| Carpeta          | Qué va dentro                                                                              | Quién la usa                                  |
| ---------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `root/db/`       | `app.sqlite` (los datos de la app) y, si hacen falta, las bases auxiliares (índices, RAG). | La app y la base (la base abre `app.sqlite`). |
| `root/md/`       | El contexto de la app en markdown: lo que leen sus agentes y sus scripts.                  | La app.                                       |
| `root/rag/`      | El índice de recuperación (RAG) de la app.                                                 | La app.                                       |
| `root/scripts/`  | Migraciones, sembrados y mantenimiento de la app.                                          | La app y sus agentes.                         |
| `root/runbooks/` | Los procedimientos repetibles de la app.                                                   | La app y sus agentes.                         |
| `root/agentes/`  | Las instrucciones y los perfiles de los agentes de la app.                                 | La app.                                       |

## 4. El caso de «¿dónde pongo esto?»

| Es…                                                 | Va en…                                                                             |
| --------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Un dato de la app (un cliente, un pedido, un texto) | `root/db/` (en la base) o el `extension.ts` de la app.                             |
| El contexto que la app necesita leer                | `root/md/`.                                                                        |
| Un script que se repite                             | `root/scripts/`, y su procedimiento en `root/runbooks/`.                           |
| Una tabla de la app                                 | Su entidad en el `extension.ts` de la app (la base la publica por el CRUD de DER). |
| Algo que es igual en **todas** las apps             | La base (un plugin de DER, o `src/` de este repo).                                 |

## 5. Lo que la base garantiza

- Al arrancar, `root/` y sus seis subcarpetas existen.
- La base de datos de la app se abre en `root/db/app.sqlite` y se siembra (las tablas, y la semilla de la app si la
  registró).
- Si la `root/` no es escribible, el proceso **no se cae**: avisa por log y sigue (quedará sin persistencia).

## 6. Secretos

| Secreto          | De dónde sale                                       | Si falta                                                                        |
| ---------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| `JWT_SECRET`     | Entorno, o `jwt_secret` en `root/secrets.json`.     | Se genera uno **efímero** y se avisa: las sesiones no sobreviven a un reinicio. |
| `ADMIN_PASSWORD` | Entorno, o `admin_password` en `root/secrets.json`. | El API arranca **sin** usuario administrador (la app puede crearlo).            |

El valor de un secreto nunca aparece en el log: el log dice **qué** falta.
