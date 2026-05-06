/**
 * agent/nodes/generar_respuesta.js — Nodo 5: Generación de respuesta final
 *
 * Consolida todos los datos del estado (cálculo + productos + historial)
 * y genera un mensaje formateado para WhatsApp usando el LLM.
 *
 * En modo 'general' (sin cálculo), actúa como asistente conversacional.
 */

'use strict';

const { llamarLLM } = require('../../services/llm');

/**
 * @param {import('../graph').GraphState} state
 * @returns {Partial<import('../graph').GraphState>}
 */
async function nodoGenerarRespuesta(state) {
  const {
    dominio,
    mensajeUsuario,
    historial,
    parametros,
    resultadoCalculo,
    productosEncontrados,
    error,
    sesion,
    // Si un nodo previo ya llenó respuestaFinal (ej: pregunta de recopilación), respetar eso
    respuestaFinal: respuestaPendiente,
  } = state;

  // Si ya hay una respuesta pendiente de un nodo anterior (ej: pregunta al usuario), usarla
  if (respuestaPendiente) {
    return { respuestaFinal: respuestaPendiente };
  }

  const nombre = sesion?.nombreUsuario ? sesion.nombreUsuario.split(' ')[0] : null;

  // ── Modo general: respuesta conversacional libre ─────────────────────────
  if (dominio === 'general' || !resultadoCalculo) {
    const respuesta = await _respuestaGeneral({
      mensajeUsuario,
      historial,
      nombre,
      error,
    });
    return { respuestaFinal: respuesta };
  }

  // ── Modo técnico: cotización/resultado con datos estructurados ───────────
  const respuesta = await _respuestaTecnica({
    dominio,
    parametros,
    resultadoCalculo,
    productosEncontrados,
    nombre,
    historial,
    mensajeUsuario,
  });

  return { respuestaFinal: respuesta };
}

// ─── Respuesta conversacional general ────────────────────────────────────
async function _respuestaGeneral({ mensajeUsuario, historial, nombre, error }) {
  const promptSistema = `
Eres un asistente experto en ingeniería, construcción y cotizaciones técnicas.
Puedes responder consultas generales, explicar conceptos técnicos, y orientar al usuario
sobre los tipos de cálculos que puedes realizar (HVAC, eléctrico, estructural, hidráulico, presupuestos).

Si el usuario saluda o pregunta qué puedes hacer, preséntate brevemente y lista las capacidades.
Usa formato WhatsApp: *negrita*, _cursiva_, listas con •.
Sé conciso, cálido y profesional.
${nombre ? `El nombre del usuario es ${nombre}.` : ''}
${error ? `Nota interna: hubo un error técnico, discúlpate brevemente sin dar detalles técnicos.` : ''}
`.trim();

  const historialFormateado = historial.slice(-6)
    .map(h => `${h.role === 'user' ? 'Usuario' : 'Asistente'}: ${h.content}`)
    .join('\n');

  const promptUsuario = `
Historial:
${historialFormateado || '(ninguno)'}

Usuario: ${mensajeUsuario}
`.trim();

  try {
    return await llamarLLM({
      systemPrompt: promptSistema,
      userPrompt:   promptUsuario,
      maxTokens:    600,
      temperatura:  0.7,
    });
  } catch (err) {
    console.error('❌ generar_respuesta general error:', err.message);
    return '⚠️ No pude procesar tu consulta. Por favor intenta de nuevo.';
  }
}

// ─── Respuesta técnica con cotización ────────────────────────────────────
async function _respuestaTecnica({
  dominio, parametros, resultadoCalculo, productosEncontrados, nombre, historial, mensajeUsuario,
}) {
  // Calcular totales si hay productos
  const totales = _calcularTotales(productosEncontrados, resultadoCalculo, dominio);

  const promptSistema = `
Eres un asesor técnico experto. Tu tarea es generar una cotización/resultado técnico
claro, profesional y completo para enviar por WhatsApp.

FORMATO REQUERIDO:
- Usa *negrita* para títulos y datos clave
- Usa emojis relevantes de forma moderada
- Separa secciones con líneas en blanco
- Si hay precios, presenta subtotales y total
- Cierra con una invitación a continuar

DOMINIO: ${dominio}
${nombre ? `CLIENTE: ${nombre}` : ''}

Estructura sugerida:
1. Encabezado con dominio y resumen
2. Parámetros analizados
3. Resultado del cálculo
4. Productos/materiales recomendados (con precios si disponibles)
5. Total estimado
6. Notas importantes / próximos pasos
`.trim();

  const promptUsuario = `
PARÁMETROS INGRESADOS:
${JSON.stringify(parametros, null, 2)}

RESULTADO DEL CÁLCULO:
${JSON.stringify(resultadoCalculo, null, 2)}

PRODUCTOS ENCONTRADOS (${productosEncontrados.length}):
${JSON.stringify(productosEncontrados.slice(0, 10), null, 2)}

TOTALES ESTIMADOS:
${JSON.stringify(totales, null, 2)}

Genera la cotización/resultado completo para WhatsApp.
`.trim();

  try {
    return await llamarLLM({
      systemPrompt: promptSistema,
      userPrompt:   promptUsuario,
      maxTokens:    1200,
      temperatura:  0.4,
    });
  } catch (err) {
    console.error('❌ generar_respuesta técnica error:', err.message);
    return `⚠️ Calculé los datos pero no pude formatear la respuesta. Resultado: ${JSON.stringify(resultadoCalculo)}`;
  }
}

// ─── Cálculo de totales ────────────────────────────────────────────────────
function _calcularTotales(productos, calculo, dominio) {
  if (!productos?.length) return null;

  const equipos     = productos.filter(p => p.tipo === 'equipo_ac');
  const materiales  = productos.filter(p => p.tipo !== 'equipo_ac');

  const sumarPrecios = (items) =>
    items.reduce((sum, p) => sum + (parseFloat(p.precio_unitario) || 0), 0);

  const costoEquipos    = sumarPrecios(equipos.slice(0, 1));  // equipo más económico
  const costoMateriales = sumarPrecios(materiales);

  // Mano de obra estimada: 35% del costo de equipos + materiales (heurística general)
  const subtotal     = costoEquipos + costoMateriales;
  const manoDeObra   = Math.round(subtotal * 0.35);
  const total        = subtotal + manoDeObra;

  const moneda = productos[0]?.moneda ?? 'COP';

  return {
    costo_equipos:    costoEquipos,
    costo_materiales: costoMateriales,
    mano_de_obra:     manoDeObra,
    total_estimado:   total,
    moneda,
    nota: 'Mano de obra estimada al 35%. Precio final sujeto a visita técnica.',
  };
}

module.exports = { nodoGenerarRespuesta };
