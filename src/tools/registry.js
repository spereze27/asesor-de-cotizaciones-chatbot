/**
 * tools/registry.js
 * Registro central de herramientas de cálculo por dominio.
 *
 * Para agregar un nuevo dominio:
 *   1. Crear el archivo tools/<dominio>.js con la función ejecutar()
 *   2. Importarlo aquí y registrarlo en HERRAMIENTAS
 *
 * Cada herramienta debe exportar:
 *   {
 *     nombre: string,
 *     descripcion: string,
 *     ejecutar: async (parametros: Object) => Object
 *   }
 */

'use strict';

const hvacTool        = require('./hvac');
const electricoTool   = require('./electrico');
const estructuralTool = require('./estructural');
const hidraulicoTool  = require('./hidraulico');

/** @type {Map<string, {nombre: string, descripcion: string, ejecutar: Function}>} */
const HERRAMIENTAS = new Map([
  ['hvac',               hvacTool],
  ['electrico',          electricoTool],
  ['estructural',        estructuralTool],
  ['hidraulico',         hidraulicoTool],
  // Dominio sin cálculo propio — no registrar presupuesto_general ni general
]);

/**
 * @param {string} dominio
 * @returns {Object|null}
 */
function obtenerHerramienta(dominio) {
  return HERRAMIENTAS.get(dominio) ?? null;
}

/**
 * Lista todos los dominios con herramienta disponible.
 * @returns {string[]}
 */
function listarDominios() {
  return [...HERRAMIENTAS.keys()];
}

module.exports = { obtenerHerramienta, listarDominios };
