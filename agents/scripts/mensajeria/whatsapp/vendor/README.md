# VENDOR: los módulos COMPARTIDOS de `Jeff-Aporta/deno-utils`

`deno-utils/ia-gratis/` y `deno-utils/reintentos/` son **copias** de los módulos COMPARTIDOS del repo público
`Jeff-Aporta/deno-utils`, con el **pin por SHA** declarado en `deno-utils/vendor.json`. No son
reimplementaciones: son los mismos módulos que usan el bot de Telegram y el resto del ecosistema (una sola
implementación, no una por bot).

## Qué es y de dónde sale

| Qué | Dónde |
|---|---|
| Módulos canónicos (repo público) | `Jeff-Aporta/deno-utils` → `ia-gratis/` (`transcribirGratis`, `completarGratis`, `parsearEnv`) y `reintentos/` (`reintentar`) |
| Pin de esta copia | `vendor/deno-utils/vendor.json` → `repo` + `sha` + `modulos` + `actualizado` |
| Copia de este repo | `vendor/deno-utils/ia-gratis/` y `vendor/deno-utils/reintentos/` |
| Adaptadores del bot | `src/stt.ts` (STT), `src/entorno.ts` (parser del entorno), `src/graph.ts` (reintento) |
| Runbook del pin (los consumidores) | `deno-utils` → `agents/runbooks/actualizar-pin.md` |
| Runbook del bot (el STT) | `runbooks/stt.md` |

## Qué usa el bot de cada módulo (y qué NO)

| Módulo | Lo que usa el bot | Lo que se queda en el bot |
|---|---|---|
| `ia-gratis` | `transcribirGratis` (la nota de voz) y `parsearEnv` (las variables del fichero de entorno) | qué fichero de entorno se lee, qué variables se usan y la regla de «una variable sin valor no cuenta» |
| `reintentos` | `reintentar()` (la espera creciente con azar y el `Retry-After`) | la REGLA de qué errores de Meta se reintentan (`decidir()` en `src/graph.ts`) |

## Cómo actualizar el pin

```bash
# 1) el SHA nuevo del repo público
git -C ~/.dsh/repos/deno-utils log --oneline -n 1

# 2) copiar los módulos y escribir el manifiesto con el pin (repo + sha + módulos)
node ~/.dsh/repos/deno-utils/agents/scripts/vendorizar.mjs <carpeta-de-este-repo> <sha40> ia-gratis,reintentos

# 3) ver el pin de cada consumidor (los bots tienen que usar el MISMO SHA)
node ~/.dsh/repos/deno-utils/agents/scripts/pin.mjs --consumidores <carpeta-bot-whatsapp> <carpeta-bot-telegram>
```

## Qué hace cada módulo (lo que usa el bot)

### `ia-gratis` (STT, lenguaje gratis y parser del entorno)

- `transcribirGratis(bytes, { nombre, idioma, tipo, llaves, archivos, estado, fetch })` → `{ texto, _modelo, _llave }`.
  Groq Whisper, **rotando las llaves** (el estado es el que reparte la carga y enfría la que falla). Si no puede
  transcribir, **lanza** (quien llama lo convierte en un resultado con el motivo).
- `completarGratis(messages, { json, maxTokens, … })` → una completación gratis (Groq + OpenRouter `:free`).
- `parsearEnv(texto)` → las variables `CLAVE=valor` de un fichero de entorno (admite `export` y comillas).
- Las llaves salen del **entorno** (`GROQ_API_KEY`, `GROQ_API_KEYS`, `OPENROUTER_API_KEY`…) y de los
  **ficheros** que le pase el consumidor (`archivos`, o la variable `IA_GRATIS_ARCHIVOS`).
- CLI: `node ia-gratis/cli.mjs transcribir <archivo> [--idioma es]`.

### `reintentos` (la espera entre intentos)

- `reintentar(accion, { intentos, esperaInicial, factor, esperaMaxima, azar, respetarRetryAfter, espera })` →
  ejecuta la acción hasta que funcione (la acción lanza cuando se puede reintentar), esperando cada vez de
  forma creciente (con un poco de azar) y respetando el `Retry-After` de la respuesta.
- `esperarHasta(condicion, { intentos, espera })` → espera a que una condición sea cierta.
- NO decide **qué** se reintenta: eso es regla de cada producto (en el bot, `decidir()` en `src/graph.ts`).
