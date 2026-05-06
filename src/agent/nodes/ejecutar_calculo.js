/**
 * agent/nodes/ejecutar_calculo.js — Nodo 3: Ejecución de herramienta determinista
 *
 * Despacha la ejecución a la herramienta correcta según el dominio.
 * El LLM NO realiza los cálculos — solo las funciones JS puras en /tools.
 * Esto garantiza reproducibilidad y auditabilidad de los resultados.
 */

'use strict';

const { obtenerHerramienta } = require('../../tools/registry');

/**
 * @param {import('../graph').GraphState} state
 * @returns {Partial<import('../graph').GraphState>}
 */
async function nodoEjecutarCalculo(state) {
  const { dominio, parametros } = state;

  const herramienta = obtenerHerramienta(dominio);

  if (!herramienta) {
    console.warn(`⚠️ No hay herramienta registrada para dominio "${dominio}"`);
    return {
      resultadoCalculo: null,
      error: `No tengo una herramienta de cálculo configurada para el dominio "${dominio}".`,
    };
  }

  try {
    console.log(`🔧 Ejecutando herramienta: ${dominio} con parámetros:`, parametros);
    const resultado = await herramienta.ejecutar(parametros);
    console.log(`✅ Resultado del cálculo:`, resultado);

    return { resultadoCalculo: resultado, error: null };

  } catch (err) {
    console.error(`❌ Error en herramienta ${dominio}:`, err.message);
    return {
      resultadoCalculo: null,
      error: `Error al calcular: ${err.message}`,
    };
  }
}

module.exports = { nodoEjecutarCalculo };
