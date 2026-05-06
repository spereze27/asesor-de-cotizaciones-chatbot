/**
 * services/llm.js
 * Wrapper sobre el SDK de Gemini / Vertex AI.
 * Centraliza la configuración del modelo y el manejo de errores/reintentos.
 */

'use strict';

const MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash-001';

/**
 * Llama al LLM con system prompt + user prompt.
 *
 * @param {Object} params
 * @param {string} params.systemPrompt
 * @param {string} params.userPrompt
 * @param {number} [params.maxTokens=800]
 * @param {number} [params.temperatura=0.4]
 * @param {string|null} [params.pdfBase64=null] - PDF en base64 para análisis multimodal
 * @returns {Promise<string>} Texto de la respuesta
 */
async function llamarLLM({ systemPrompt, userPrompt, maxTokens = 800, temperatura = 0.4, pdfBase64 = null }) {
  const ai = global.__ai;
  if (!ai) throw new Error('SDK de Gemini no inicializado.');

  // Construir el contenido del mensaje
  const partes = [];

  if (pdfBase64) {
    partes.push({
      inlineData: {
        mimeType: 'application/pdf',
        data:     pdfBase64,
      },
    });
  }

  partes.push({ text: userPrompt });

  const config = {
    model:  MODEL,
    config: {
      temperature:     temperatura,
      maxOutputTokens: maxTokens,
      systemInstruction: systemPrompt,
    },
    contents: [{ role: 'user', parts: partes }],
  };

  let intentos = 0;
  const MAX_INTENTOS = 3;

  while (intentos < MAX_INTENTOS) {
    try {
      const response = await ai.models.generateContent(config);
      const texto = response?.candidates?.[0]?.content?.parts?.[0]?.text;

      if (!texto) throw new Error('Respuesta vacía del LLM.');
      return texto.trim();

    } catch (err) {
      intentos++;
      console.warn(`⚠️ LLM intento ${intentos}/${MAX_INTENTOS}:`, err.message);

      if (intentos >= MAX_INTENTOS) throw err;

      // Espera exponencial: 1s, 2s
      await new Promise(r => setTimeout(r, 1000 * intentos));
    }
  }
}

/**
 * Llama al LLM con historial multi-turno completo.
 * Útil para flujos conversacionales directos.
 *
 * @param {Object} params
 * @param {string} params.systemPrompt
 * @param {Array<{role: string, content: string}>} params.historial
 * @param {string} params.mensajeActual
 * @param {number} [params.maxTokens=800]
 * @param {number} [params.temperatura=0.5]
 * @returns {Promise<string>}
 */
async function llamarLLMConHistorial({ systemPrompt, historial, mensajeActual, maxTokens = 800, temperatura = 0.5 }) {
  const ai = global.__ai;
  if (!ai) throw new Error('SDK de Gemini no inicializado.');

  // Convertir historial al formato de Gemini
  const contents = historial.map(h => ({
    role:  h.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: h.content }],
  }));

  // Agregar mensaje actual
  contents.push({ role: 'user', parts: [{ text: mensajeActual }] });

  const response = await ai.models.generateContent({
    model:  MODEL,
    config: {
      temperature:       temperatura,
      maxOutputTokens:   maxTokens,
      systemInstruction: systemPrompt,
    },
    contents,
  });

  const texto = response?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!texto) throw new Error('Respuesta vacía del LLM.');
  return texto.trim();
}

module.exports = { llamarLLM, llamarLLMConHistorial };
