---
title: "plugins/admin-agents-view — la vista protegida del agente administrador"
description: "La vista protegida del agente administrador de una app y su endpoint de datos, con politica de roles global y por app, validacion Zod y rechazo de datos de otra app."
tags: [muestralo-api, utils, plugins, der, admin]
aliases: [admin-agents-view, vista-admin-agentes]
---

# admin-agents-view

Componente transversal: la vista protegida del agente administrador de UNA app (`GET /views/admin-agentes?app=<app>`,
plantilla de iswc-ui-kit fijada por SHA) y su EP de datos (`GET <basePath>/admin.json?app=<app>`).

- **Política**: rol global `root` O rol `admn_main` en la app pedida (configurable con `rolesGlobales` / `rolesApp`).
  Sin sesión 401 (página de login) · sin rol 403 · con rol 200.
- **Datos**: `fuente(app)` (p. ej. `fuenteHttp("http://127.0.0.1:4399")`, el monitor de la cola). La respuesta se valida
  con Zod (`ZAdminJson`, mismo contrato que `iswc-ui-kit/views/schemas.ts`), se descarta `apps` (nunca se listan otros
  administradores) y se rechazan datos de otra app (502). Sin fuente: 503.

```ts
const admin = montarAdminAgentes({ db, enriquecer: (s) => roles["conRoles"](s), fuente: fuenteHttp(url) });
createRouter(ctrls, { basePath: "/api", plugins: [auth, roles, admin.vistas], routes: [admin.ruta] });
```

Requiere identidad con sesión (Bearer o cookie `cfg.cookie`) y `id-roles` montados en el mismo router. El root inicial y
el catálogo de roles van en la config de la app que lo monta, nunca aquí.

## Seguridad declarativa de DER (d08418b / 8cd0ff1)

DER main infiere `security: { action }` ⇒ `permissions` ⇒ `protected` con el plugin de permisos (RBAC por acción en el
ámbito `iempresa` del contexto). La política de esta vista es otra: rol GLOBAL `root` O `admn_main` EN LA APP que
llega por `?app=` (id-roles, `politicaPorRoles`). No encaja todavía en `{ action }` sin un puente de id-roles a la
capacidad de permisos con el ámbito sacado de la query, así que la ruta `admin.json` NO declara `security` (forma
mínima: nada que contradecir) y comprueba sesión + política dentro del handler, igual que `sis-vistas` con su
`politica`. Cuando exista ese puente, se migra a declarativo.
