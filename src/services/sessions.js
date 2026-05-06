/**
 * services/sessions.js
 * Gestión de sesiones en memoria con TTL.
 *
 * El estado de sesión es independiente del estado del grafo LangGraph.
 * La sesión guarda metadata de usuario (identificación, historial de mensajes).
 * El grafo LangGraph mantiene su propio estado de flujo en cada invocación.
 *
 * Para escalar horizontalmente (múltiples instancias Cloud Run), reemplazar
 * el Map por Redis o Firestore. El contrato de la API no cambia.
 */

'use strict';

const TTL_MS = 2 * 60 * 60 * 1000; // 2 horas

/** @type {Map<string, Session>} */
const sesiones = new Map();

/**
 * @typedef {Object} Session
 * @property {string}   numeroWA         - JID de WhatsApp
 * @property {string|null} usuarioId     - ID de usuario en el sistema de negocio (opcional)
 * @property {string|null} nombreUsuario - Nombre del usuario identificado
 * @property {Array}    historial        - Historial de mensajes para el LLM [{role, content}]
 * @property {string}   dominioActivo    - Último dominio de negocio activo ('hvac', 'electrico', etc.)
 * @property {Object}   contextoNegocio  - Datos específicos del dominio activo (parámetros, cálculos)
 * @property {number}   ultimaActividad  - Timestamp ms
 * @property {boolean}  presentado       - Si el bot ya se presentó
 */

/**
 * Obtiene o crea una sesión para el número dado.
 * @param {string} numero - JID de WhatsApp
 * @returns {Session}
 */
function obtenerSesion(numero) {
  const ahora  = Date.now();
  const sesion = sesiones.get(numero);

  if (sesion && (ahora - sesion.ultimaActividad) < TTL_MS) {
    sesion.ultimaActividad = ahora;
    return sesion;
  }

  // Sesión expirada o nueva
  const nueva = _crearSesion(numero, ahora);
  sesiones.set(numero, nueva);
  return nueva;
}

/**
 * Actualiza campos de una sesión existente.
 * @param {string} numero
 * @param {Partial<Session>} datos
 */
function guardarSesion(numero, datos) {
  const sesion = sesiones.get(numero) ?? _crearSesion(numero, Date.now());
  Object.assign(sesion, datos, { ultimaActividad: Date.now() });
  sesiones.set(numero, sesion);
}

/**
 * Agrega un turno al historial de conversación.
 * Limita el historial a los últimos 20 turnos para no crecer indefinidamente.
 * @param {string} numero
 * @param {'user'|'assistant'} role
 * @param {string} content
 */
function agregarAlHistorial(numero, role, content) {
  const sesion = obtenerSesion(numero);
  sesion.historial.push({ role, content });

  const MAX_TURNOS = 20;
  if (sesion.historial.length > MAX_TURNOS) {
    sesion.historial = sesion.historial.slice(-MAX_TURNOS);
  }
  sesiones.set(numero, sesion);
}

/**
 * Limpia sesiones expiradas. Llamar periódicamente para liberar memoria.
 */
function limpiarSesionesExpiradas() {
  const ahora = Date.now();
  let count = 0;
  for (const [key, sesion] of sesiones.entries()) {
    if ((ahora - sesion.ultimaActividad) >= TTL_MS) {
      sesiones.delete(key);
      count++;
    }
  }
  if (count > 0) console.log(`🧹 Sesiones expiradas eliminadas: ${count}`);
}

// Limpiar sesiones expiradas cada 30 minutos
setInterval(limpiarSesionesExpiradas, 30 * 60 * 1000);

// ─── Privado ───────────────────────────────────────────────────────────────
function _crearSesion(numero, ahora) {
  return {
    numeroWA:        numero,
    usuarioId:       null,
    nombreUsuario:   null,
    historial:       [],
    dominioActivo:   null,
    contextoNegocio: {},
    ultimaActividad: ahora,
    presentado:      false,
  };
}

module.exports = { obtenerSesion, guardarSesion, agregarAlHistorial };
