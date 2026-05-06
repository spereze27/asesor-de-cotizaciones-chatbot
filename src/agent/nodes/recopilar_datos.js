/**
 * agent/nodes/recopilar_datos.js — Nodo 2: Recopilación de datos
 *
 * Usa el LLM con un system prompt específico por dominio para:
 *   a) Extraer parámetros que el usuario ya proporcionó
 *   b) Identificar qué parámetros faltan
 *   c) Si faltan datos → generar pregunta clara para el usuario (datosCompletos = false)
 *   d) Si están todos → pasar al nodo de cálculo (datosCompletos = true)
 *
 * Los schemas de parámetros requeridos por dominio están en SCHEMAS_DOMINIO.
 * Para agregar un nuevo dominio: agregar su schema aquí.
 */

'use strict';

const { llamarLLM } = require('../../services/llm');

/**
 * Define qué parámetros necesita cada dominio para invocar su herramienta.
 * Los campos marcados como required=true bloquean el cálculo hasta que se obtengan.
 */
const SCHEMAS_DOMINIO = {
  hvac: {
    descripcion: 'Cálculo de carga térmica y dimensionamiento de A/C',
    parametros: [
      { key: 'area_m2',           label: 'Área del espacio (m²)',                         tipo: 'number',  required: true  },
      { key: 'exposicion_solar',  label: 'Nivel de exposición solar (alta/media/baja)',    tipo: 'string',  required: true  },
      { key: 'num_ocupantes',     label: 'Número de ocupantes habituales',                 tipo: 'number',  required: true  },
      { key: 'num_equipos',       label: 'Cantidad de equipos electrónicos/fuentes calor', tipo: 'number',  required: false },
      { key: 'tipo_uso',          label: 'Uso del espacio (residencial/comercial/industrial)', tipo: 'string', required: false },
    ],
  },
  electrico: {
    descripcion: 'Cálculos eléctricos generales',
    parametros: [
      { key: 'tipo_calculo',    label: 'Tipo de cálculo (potencia/corriente/calibre/proteccion)', tipo: 'string', required: true },
      { key: 'voltaje_v',       label: 'Voltaje del sistema (V)',                                  tipo: 'number', required: true },
      { key: 'potencia_w',      label: 'Potencia total (W)',                                       tipo: 'number', required: false },
      { key: 'corriente_a',     label: 'Corriente (A)',                                            tipo: 'number', required: false },
      { key: 'distancia_m',     label: 'Distancia del circuito (m)',                               tipo: 'number', required: false },
      { key: 'factor_potencia', label: 'Factor de potencia (0.8-1.0)',                             tipo: 'number', required: false },
    ],
  },
  estructural: {
    descripcion: 'Análisis de cargas estructurales',
    parametros: [
      { key: 'tipo_elemento',   label: 'Tipo de elemento (viga/columna/losa)',        tipo: 'string', required: true },
      { key: 'longitud_m',      label: 'Longitud o dimensión principal (m)',           tipo: 'number', required: true },
      { key: 'carga_kg',        label: 'Carga aplicada (kg)',                          tipo: 'number', required: true },
      { key: 'material',        label: 'Material (acero/concreto/madera)',             tipo: 'string', required: true },
      { key: 'norma',           label: 'Norma de diseño (NSR-10/ACI318/AISC)',        tipo: 'string', required: false },
    ],
  },
  hidraulico: {
    descripcion: 'Diseño de sistemas hidráulicos',
    parametros: [
      { key: 'caudal_lps',      label: 'Caudal requerido (L/s)',                      tipo: 'number', required: true },
      { key: 'longitud_m',      label: 'Longitud de tubería (m)',                     tipo: 'number', required: true },
      { key: 'desnivel_m',      label: 'Desnivel o altura manométrica (m)',           tipo: 'number', required: false },
      { key: 'material_tubo',   label: 'Material de tubería (PVC/HG/CPVC/PE)',        tipo: 'string', required: false },
    ],
  },
  presupuesto_general: {
    descripcion: 'Cotización general de obra o materiales',
    parametros: [
      { key: 'descripcion_obra', label: 'Descripción de la obra o servicio requerido', tipo: 'string', required: true },
      { key: 'area_m2',          label: 'Área aproximada (m²)',                        tipo: 'number', required: false },
      { key: 'ciudad',           label: 'Ciudad o departamento',                       tipo: 'string', required: false },
    ],
  },
  general: {
    descripcion: 'Consulta general — no requiere parámetros técnicos',
    parametros: [],
  },
};

/**
 * @param {import('../graph').GraphState} state
 * @returns {Partial<import('../graph').GraphState>}
 */
async function nodoRecopilarDatos(state) {
  const { dominio, mensajeUsuario, historial, parametros: parametrosPrevios } = state;

  const schema = SCHEMAS_DOMINIO[dominio] ?? SCHEMAS_DOMINIO.general;

  // Dominio sin parámetros requeridos → continuar directamente
  if (schema.parametros.length === 0) {
    return { datosCompletos: true };
  }

  const listaParametros = schema.parametros
    .map(p => `- ${p.key} (${p.label}) [${p.required ? 'REQUERIDO' : 'opcional'}]`)
    .join('\n');

  const parametrosYaObtenidos = JSON.stringify(parametrosPrevios, null, 2);

  const promptSistema = `
Eres un asistente técnico experto en ${schema.descripcion}.
Tu tarea es extraer parámetros de la conversación para proceder con el cálculo.

PARÁMETROS NECESARIOS:
${listaParametros}

REGLAS:
1. Extrae todos los parámetros que puedas inferir del mensaje y el historial.
2. Convierte unidades si es necesario (pies→metros, etc.) y acláraselo al usuario.
3. Si faltan parámetros REQUERIDOS, formula UNA SOLA pregunta clara y amigable para obtenerlos todos.
4. Responde ÚNICAMENTE con JSON en este formato:
{
  "parametros_extraidos": { "<key>": <valor>, ... },
  "parametros_faltantes": ["<key>", ...],
  "pregunta_usuario": "<string o null si están todos los requeridos>",
  "datos_completos": <true|false>
}
`.trim();

  const historialResumido = historial.slice(-6)
    .map(h => `${h.role}: ${h.content}`)
    .join('\n');

  const promptUsuario = `
Historial reciente:
${historialResumido || '(ninguno)'}

Parámetros ya obtenidos:
${parametrosYaObtenidos}

Nuevo mensaje del usuario: "${mensajeUsuario}"

Extrae los parámetros.
`.trim();

  try {
    const respuestaRaw = await llamarLLM({
      systemPrompt: promptSistema,
      userPrompt:   promptUsuario,
      maxTokens:    500,
      temperatura:  0.1,
    });

    const parsed = JSON.parse(respuestaRaw.trim());

    const nuevosParametros = {
      ...parametrosPrevios,
      ...parsed.parametros_extraidos,
    };

    if (!parsed.datos_completos) {
      return {
        parametros:     nuevosParametros,
        datosCompletos: false,
        respuestaFinal: parsed.pregunta_usuario,
      };
    }

    return {
      parametros:     nuevosParametros,
      datosCompletos: true,
    };

  } catch (err) {
    console.error('❌ recopilar_datos error:', err.message);
    return {
      datosCompletos: false,
      respuestaFinal: 'Necesito algunos datos para continuar. ¿Podrías describir con más detalle lo que necesitas calcular?',
    };
  }
}

module.exports = { nodoRecopilarDatos, SCHEMAS_DOMINIO };
