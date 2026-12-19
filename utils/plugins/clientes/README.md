---
title: plugins/clientes — RUTA VIEJA (deprecada)
tags: [muestralo-api, utils, deprecated]
aliases: [clientes]
---

# `utils/plugins/clientes/` — la ruta vieja (deprecada)

> **Esta carpeta ya no tiene el plugin: solo deja la ruta vieja funcionando.**
> El 11-dic-2026 el plugin pasó de `clientes/` a [`clients/`](../clients/README.md), con los nombres de
> archivo, carpeta y código en inglés. Como esta ruta se publica por CDN y la consumen otras apps
> (`muestralo-full/apps/db`), **no se rompe**: estos ficheros reexportan el plugin de `clients/`.
>
> - Los identificadores en español (`clientesServer`, `Cliente`, `FichaCliente`…) siguen vivos como alias
>   `@deprecated` dentro de `../clients/`.
> - **Se retira en la Ola 6** (limpieza de alias), con aviso al autor.
> - En código nuevo: importa de `@jeff-aporta/muestralo-api/utils/plugins/clients/`.
