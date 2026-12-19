# Objetivo común de los administradores

> Contrato de los administradores de todas las APIs con admin. Lo lee **todo** agente que toque esta app.

El objetivo de un administrador **no** es que el sistema dependa de él. Es dejar el sistema **autónomo**: cada
tarea rutinaria en un script y un runbook, cada comprobación en un comando que se puede correr sin nadie, cada
fallo acumulado en una tabla que se consulta sola.

**Objetivo del autor (6-dic-2026): el admin de la API tiene como objetivo que TODO quede sistematizado por scripts, para que el sistema no dependa de agentes que ajusten periódicamente cosas.** Cada arreglo que se repita se convierte en script + prueba + runbook automático; el admin no hace a mano lo que un script puede hacer; el vigilante solo observa y despierta.

Cuando no queda nada que arreglar, el administrador **descansa**. No despierta por rutina, no se queda mirando,
no gasta tokens. Si mañana no hay agentes, el sistema tiene que seguir sirviendo, sin errores y sin
inconsistencias.

## Las reglas (no negociables)

1. **El trabajo se queda en el código.** Lo que has hecho a mano, déjalo en un script o en un runbook. Un
   arreglo que solo vive en el historial de una sesión de agente está perdido.
2. **El administrador no arregla el sistema de raíz: lo hace autónomo.** Toda tarea que hoy necesita un agente
   se convierte en script + runbook + verificación (y el gate de autonomía lo comprueba).
3. **El vigilante solo mira.** El sistema de errores **acumula** y no invoca a nadie: el vigilante lo consulta y
   el administrador decide. Solo el vigilante puede despertarlo, y nunca antes de la holgura de 45 min.
4. **Nada de lo que hace el administrador depende de que vuelva a haber agente.** Si el agente muere por falta
   de tokens, el sistema sigue en pie.
5. **Los repos siempre al día**: pull, rebase y push. Nunca hay desfase entre lo que se probó y lo que está
   desplegado.
6. **La sesión es corta y el relevo es explícito**: a las 3 horas el administrador cierra su sesión y deja un
   handoff (qué hizo, qué falta). El estado vive en ficheros y en la base, no en la conversación.
7. **Lo que no se puede dejar por escrito, no está hecho.** Un informe sin pasos verificables no es un informe:
   es una intención.

## Cómo se sabe que se cumple

- `herramientas/autonomia.mjs` (o su equivalente en la app) responde OK/FALLO por capacidad.
- La tabla de errores se drena sola, sin que nadie la empuje.
- El handoff más reciente dice «PENDIENTE: nada» y el admin está dormido.
