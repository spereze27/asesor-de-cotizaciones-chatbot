/**
 * agent/nodes/router.js — Nodo 1: Router de dominio
 *
 * Usa el LLM para clasificar la intención del usuario y asignar
 * el dominio de negocio correcto. El dominio determina qué herramienta
 * de cálculo y qué sistema prompt se usará en los nodos siguientes.
 *
 * Para agregar un nuevo dominio:
 *   1. Agregar la key a DOMINIOS con su descripción
 *   2. Crear la herramienta en /tools/<dominio>.js
 *   3. Registrar la herramienta en tools/registry.js
 */

'use strict';

const { llamarLLM } = require('../../services/llm');

/**
 * Catálogo de dominios soportados.
 * Key = identificador interno, value = descripción para el LLM.
 */
const DOMINIOS = {
  hvac:                 'Cálculo de carga térmica, dimensionamiento de aires acondicionados, BTUs, climatización.',
  electrico:            'Cálculos eléctricos: potencia, corriente, calibre de cable, protecciones, tableros.',
  estructural:          'Carga estructural, vigas, columnas, losas, análisis de resistencia de materiales.',
  hidraulico:           'Tuberías, caudal, presión, bombas, sistemas hidráulicos.',
  presupuesto_general:  'Cotizaciones o presupuestos de obra civil sin cálculo técnico específico.',
  general:              'Consulta de información, preguntas generales, saludo, o intención poco clara.',
};

const DOMINIOS_JSON = JSON.stringify(DOMINIOS, null, 2);

/**
 * @param {import('../graph').GraphState} state
 * @returns {Partial<import('../graph').GraphState>}
 */
async function nodoRouter(state) {
  const { mensajeUsuario, historial, dominio: dominioActual } = state;

  const promptSistema = `
Eres un clasificador de intenciones para un asistente de ingeniería y negocios.
Tu única tarea es identificar el dominio al que pertenece el mensaje del usuario.

DOMINIOS DISPONIBLES:
${DOMINIOS_JSON}

REGLAS:
- Si el usuario continúa una conversación previa (hay historial), considera el contexto.
- Si hay ambigüedad, elige 'general'.
- Responde ÚNICAMENTE con un objeto JSON: {"dominio": "<key>", "confianza": <0.0-1.0>, "razon": "<breve>"}.
- No agregues texto fuera del JSON.
`.trim();

  const historialResumido = historial.slice(-4)
    .map(h => `${h.role}: ${h.content}`)
    .join('\n');

  const promptUsuario = `
Contexto reciente:
${historialResumido || '(ninguno)'}

Dominio activo previo: ${dominioActual ?? 'ninguno'}

Mensaje nuevo del usuario: "${mensajeUsuario}"

Clasifica el dominio.
`.trim();

  try {
    const respuestaRaw = await llamarLLM({
      systemPrompt: promptSistema,
      userPrompt:   promptUsuario,
      maxTokens:    200,
      temperatura:  0.1, // clasificación → temperatura baja
    });

    const parsed = JSON.parse(respuestaRaw.trim());
    const dominio = DOMINIOS[parsed.dominio] ? parsed.dominio : 'general';

    console.log(`🔀 Router → dominio: "${dominio}" (confianza: ${parsed.confianza})`);

    return { dominio };

  } catch (err) {
    console.error('❌ Router error:', err.message);
    // Fallback a 'general' en lugar de romper el flujo
    return { dominio: 'general', error: null };
  }
}

module.exports = { nodoRouter, DOMINIOS };
