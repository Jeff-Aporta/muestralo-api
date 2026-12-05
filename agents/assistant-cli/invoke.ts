/**
 * 
 * se debe verificar el role del usr y el jwt para saber que tipo de atención hay que darle al usuario y restringir lo que se 
 * debe responder, si es  un usuario logueado o sin loguear las reglas deben ser diferentes
 * 
 * ambos deben usar el profile de chat asistnant de dsh pero amarrado a que actue unicamente dentro de la app ien definida
 */

export function invoke_wpp(){
    /**
     * usar el perfil de * usar el perfil de D:\VPS\transversales\muestralo-full\base\muestralo-api\agents\assistant-cli\assistant.md y 
     * concatenarlo con D:\VPS\transversales\muestralo-full\base\muestralo-api\agents\assistant-cli\assistant-wpp.md para poner todas 
     * las reglas del asistente y asi entonces desde el inicio invocar el asistente bien claro para que de atención con la app
     * 
     * se debe quemas el modelo a usar, preferiblemente minimax m3 effort low     
     * 
     * ejecutar el comando de dsh con todas las reglas correspodnientes, pasarle el contexto de los datos de usuario
     * para que al hacer consultas no haya posibilidad de que las consultas queden mal hechas
     */
}

// una app de wpp siempre debe ir enlazada a un grupo, desde ahi se le da mantenimiento, nunca debe ir directo por inbox
export function invoke_tg(){
    // similar al de wpp pero adaptado a tg, modelo M3.1 flash, effort low y además si se piden trabajos de dev se pueden encolar 
    // en el sistema dee colas de 4399, para que eventualmente se puedan completar los desarrollos, hacer push y avisar siempre por notificación

    //por api se va a crear un bot independiente, no se va a compartir un mismo bot para todas, sera uno completamente ndependiente por api
    // con su canal correspondeinte para que otros usuarios interactuen desde el canal, el bot solo debe responder a mi, el admin y a los 
    // otros usuarios debe indicarles un bloqueo de permisos
}