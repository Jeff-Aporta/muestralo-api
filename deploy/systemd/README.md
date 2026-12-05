---
title: "Despliegue en el VPS (systemd)"
description: "La base no se despliega sola: cada app tiene su propio proceso y su propia unidad systemd, y la instalación no toca los servicios en producción."
---

# Despliegue en el VPS (systemd)

La base **no se despliega sola**: cada app tiene su propio proceso y su propia unidad.

## Qué hay aquí

| Fichero | Qué es |
|---|---|
| `muestralo-api@.service` | La unidad de plantilla. `%i` es el prefijo de la app: `muestralo-api@miapp.service`. |
| `instalar.sh` | El instalador. **Por defecto simula** (imprime el plan y no toca nada). Con `--instalar` aplica. |

## Por qué «un proceso, una app»

El registro de seguridad de DER es global por proceso: si dos APIs vivieran en el mismo proceso, la segunda
heredaría las puertas de la primera y sus sesiones no se reconocerían. Por eso cada app tiene su unidad.

## El reinicio automático

| Pieza | Para qué |
|---|---|
| `Restart=always` + `RestartSec=5` | Si el proceso muere, vuelve a los 5 segundos. |
| `WatchdogSec=60` | Si el proceso se cuelga, el watchdog lo da por muerto y lo reinicia. El proceso late cada 20 s (`src/sdnotify.ts`). |
| `Type=simple` | Arranque rápido; si el arranque falla, el log lo dice (`journalctl`). |

## Simular (no toca nada)

```bash
./instalar.sh --simular --app miapp --puerto 8432
```

## Instalar de verdad (lo hace el orquestador)

```bash
./instalar.sh --instalar --app miapp --puerto 8432
systemctl start 'muestralo-api@miapp.service'
journalctl -u 'muestralo-api@miapp.service' -f
```

## Comprobar que vive

```bash
curl -s http://127.0.0.1:8432/api/salud      | head -c 400
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8432/api/salud/listo   # 200 = listo
systemctl status 'muestralo-api@miapp.service'
```

## Los secretos

Van en el entorno del servicio (`root/secrets.env` de la app, con `EnvironmentFile=-` en la unidad) o en
`root/secrets.json`. **Nunca** en el repo ni en la unidad.

## Lo que este repo NO hace

- No arranca ni para servicios de producción.
- No cambia rutas de servicio en producción: el corte lo hace el orquestador.
- No toca `/opt`.
