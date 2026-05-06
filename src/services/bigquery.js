/**
 * services/bigquery.js
 * Wrapper sobre el SDK de BigQuery.
 * Centraliza ejecución de queries y manejo de errores.
 */

'use strict';

/**
 * Ejecuta una query en BigQuery y retorna las filas.
 *
 * @param {string} query - SQL query
 * @param {Object} [opciones]
 * @param {boolean} [opciones.useLegacySql=false]
 * @returns {Promise<{exito: boolean, filas: Array, error: string|null}>}
 */
async function ejecutarQueryBigQuery(query, opciones = {}) {
  const bq = global.__bigquery;
  if (!bq) return { exito: false, filas: [], error: 'BigQuery no inicializado.' };

  try {
    const [filas] = await bq.query({
      query,
      useLegacySql: opciones.useLegacySql ?? false,
      location:     process.env.BQ_LOCATION || 'US',
    });

    return { exito: true, filas: filas ?? [], error: null };

  } catch (err) {
    console.error('❌ BigQuery error:', err.message);
    return { exito: false, filas: [], error: err.message };
  }
}

module.exports = { ejecutarQueryBigQuery };
