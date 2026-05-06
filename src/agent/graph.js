/**
 * agent/graph.js — Orquestador LangGraph.js
 *
 * StateGraph con los siguientes nodos:
 *   1. router          → Detecta el dominio de negocio y decide el flujo
 *   2. recopilar_datos → Extrae parámetros necesarios para el dominio
 *   3. ejecutar_calculo → Invoca la herramienta determinista correcta
 *   4. consultar_catalogo → BigQuery según dominio y resultado del cálculo
 *   5. generar_respuesta → Formatea respuesta final para WhatsApp
 *
 * El diseño es EXTENSIBLE: agregar un nuevo dominio = agregar un entry
 * en DOMINIOS_REGISTRADOS + su herramienta en /tools.
 */

'use strict';

const { StateGraph, END } = require('@langchain/langgraph');
const { nodoRouter }           = require('./nodes/router');
const { nodoRecopilarDatos }   = require('./nodes/recopilar_datos');
const { nodoEjecutarCalculo }  = require('./nodes/ejecutar_calculo');
const { nodoConsultarCatalogo }= require('./nodes/consultar_catalogo');
const { nodoGenerarRespuesta } = require('./nodes/generar_respuesta');

// ─── Definición del estado del grafo ──────────────────────────────────────
/**
 * @typedef {Object} GraphState
 *
 * Mensajes
 * @property {string}         mensajeUsuario     - Mensaje raw del usuario
 * @property {string|null}    pdfBase64          - PDF adjunto (opcional)
 * @property {Array}          historial          - Historial de conversación [{role, content}]
 *
 * Identidad y sesión
 * @property {string}         numeroWA           - JID del usuario
 * @property {Object}         sesion             - Sesión completa del usuario
 *
 * Flujo del grafo
 * @property {string|null}    dominio            - 'hvac' | 'electrico' | 'presupuesto' | 'general' | null
 * @property {boolean}        datosCompletos     - true cuando el nodo recopilar_datos tiene todo
 * @property {Object}         parametros         - Parámetros extraídos por el nodo de recopilación
 * @property {Object|null}    resultadoCalculo   - Output de la herramienta determinista
 * @property {Array}          productosEncontrados - Filas de BigQuery
 * @property {string|null}    respuestaFinal     - Texto listo para enviar por WA
 * @property {string|null}    error              - Mensaje de error si algo falla
 */
const stateChannels = {
  // Entrada
  mensajeUsuario:      { value: (x, y) => y ?? x, default: () => '' },
  pdfBase64:           { value: (x, y) => y ?? x, default: () => null },
  historial:           { value: (x, y) => y ?? x, default: () => [] },
  numeroWA:            { value: (x, y) => y ?? x, default: () => '' },
  sesion:              { value: (x, y) => y ?? x, default: () => ({}) },

  // Flujo
  dominio:             { value: (x, y) => y ?? x, default: () => null },
  datosCompletos:      { value: (x, y) => y ?? x, default: () => false },
  parametros:          { value: (x, y) => ({ ...(x ?? {}), ...(y ?? {}) }), default: () => ({}) },
  resultadoCalculo:    { value: (x, y) => y ?? x, default: () => null },
  productosEncontrados:{ value: (x, y) => y ?? x, default: () => [] },
  respuestaFinal:      { value: (x, y) => y ?? x, default: () => null },
  error:               { value: (x, y) => y ?? x, default: () => null },
};

// ─── Construcción del grafo ────────────────────────────────────────────────
function construirGrafo() {
  const grafo = new StateGraph({ channels: stateChannels });

  // Registrar nodos
  grafo.addNode('router',            nodoRouter);
  grafo.addNode('recopilar_datos',   nodoRecopilarDatos);
  grafo.addNode('ejecutar_calculo',  nodoEjecutarCalculo);
  grafo.addNode('consultar_catalogo',nodoConsultarCatalogo);
  grafo.addNode('generar_respuesta', nodoGenerarRespuesta);

  // Punto de entrada
  grafo.setEntryPoint('router');

  // ── Aristas condicionales desde router ──────────────────────────────────
  grafo.addConditionalEdges('router', (state) => {
    if (state.error)   return 'generar_respuesta'; // error de routing → respuesta de fallback
    if (state.dominio === 'general') return 'generar_respuesta'; // consulta libre sin cálculo
    return 'recopilar_datos';
  });

  // ── Desde recopilar_datos ────────────────────────────────────────────────
  grafo.addConditionalEdges('recopilar_datos', (state) => {
    if (!state.datosCompletos) return 'generar_respuesta'; // falta info → preguntar al usuario
    return 'ejecutar_calculo';
  });

  // ── Desde ejecutar_calculo ───────────────────────────────────────────────
  grafo.addConditionalEdges('ejecutar_calculo', (state) => {
    if (state.error) return 'generar_respuesta';
    // Algunos dominios no requieren consulta de catálogo (ej: cálculo estructural puro)
    const dominiosSinCatalogo = ['estructural_puro', 'conversion_unidades'];
    if (dominiosSinCatalogo.includes(state.dominio)) return 'generar_respuesta';
    return 'consultar_catalogo';
  });

  // ── Desde consultar_catalogo ────────────────────────────────────────────
  grafo.addEdge('consultar_catalogo', 'generar_respuesta');

  // ── Fin del grafo ────────────────────────────────────────────────────────
  grafo.addEdge('generar_respuesta', END);

  return grafo.compile();
}

// Compilar el grafo una sola vez al arrancar
const grafoCompilado = construirGrafo();

/**
 * Punto de entrada principal para cada mensaje.
 *
 * @param {Object} params
 * @param {string} params.mensajeUsuario
 * @param {string|null} params.pdfBase64
 * @param {Object} params.sesion
 * @returns {Promise<{respuesta: string, sesionActualizada: Object}>}
 */
async function ejecutarAgente({ mensajeUsuario, pdfBase64 = null, sesion }) {
  const estadoInicial = {
    mensajeUsuario,
    pdfBase64,
    historial:  sesion.historial ?? [],
    numeroWA:   sesion.numeroWA,
    sesion,
    // Preservar dominio activo de la sesión para conversaciones multi-turno
    dominio:    sesion.dominioActivo ?? null,
    parametros: sesion.contextoNegocio ?? {},
  };

  const estadoFinal = await grafoCompilado.invoke(estadoInicial);

  // Actualizar sesión con el estado resultante del grafo
  const sesionActualizada = {
    ...sesion,
    dominioActivo:   estadoFinal.dominio,
    contextoNegocio: estadoFinal.parametros,
    historial: [
      ...(sesion.historial ?? []),
      { role: 'user',      content: mensajeUsuario },
      { role: 'assistant', content: estadoFinal.respuestaFinal ?? '' },
    ].slice(-20), // mantener últimos 20 turnos
  };

  return {
    respuesta:        estadoFinal.respuestaFinal ?? '⚠️ No pude generar una respuesta.',
    sesionActualizada,
  };
}

module.exports = { ejecutarAgente };
