/**
 * `utils/plugins/clientes/server.ts` — la ruta VIEJA del servidor del plugin de clientes.
 *
 * @deprecated El 11-dic-2026 el plugin pasó a `utils/plugins/clients/`. Este fichero reexporta el
 * servidor (y sus verbos) para que nadie se rompa. Se retira en la Ola 6.
 */
export * from "../clients/server.ts";
