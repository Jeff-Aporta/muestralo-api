---
title: Los scripts (las herramientas)
description: "Los scripts que ejecutan los agentes: el verificador del pin de DER y los que usan los runbooks de este repo."
Estado: vigente
Autor: Jeff Aporta
tags: [agents, scripts]
aliases: [scripts]
---

# Los scripts (las herramientas)

Los **scripts** son las herramientas: escaneos, verificadores y pins. Con `--ayuda`, salida JSON y códigos 0/1/2.

> El estándar completo: `dsh-agentes/agents/ESTANDAR-AGENTES.md` (§3: qué va en cada carpeta).

## Los scripts de esta API

| Script | Para qué sirve |
|---|---|
| [verificar-pin-der.mjs](verificar-pin-der.mjs) | El gate del pin de DER: comprueba que **todos** los `deno.json` del repo (el del repo y el de cada raíz) declaren el mismo SHA de 40 hex. Rojo (código 1) si hay dos SHA distintos, si el pin no es un SHA o si alguna raíz no declara pin. Se corre con `deno task pin:der`. |