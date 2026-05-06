/**
 * app.js — Entry point
 * Responsabilidades:
 *   1. Levantar servidor Express (healthcheck para Cloud Run)
 *   2. Inicializar SDKs globales (Gemini, BigQuery)
 *   3. Arrancar la conexión de Baileys con reconexión robusta
 *   4. Enrutar mensajes entrantes → ejecutarAgente()
 */

'use strict';

console.log('🚀 [1/5] Arrancando agente...');

// ─── Servidor Express (Cloud Run requiere puerto activo) ───────────────────
const express = require('express');
const server  = express();
const PORT    = process.env.PORT || 8080;

server.use(express.json());
server.get('/',        (_req, res) => res.send('🤖 Agente activo'));
server.get('/health',  (_req, res) => res.json({ status: 'ok', ts: Date.now() }));

server.listen(PORT, '0.0.0.0', () =>
  console.log(`🌐 [2/5] HTTP en 0.0.0.0:${PORT}`)
);

// ─── Dependencias ──────────────────────────────────────────────────────────
const { initSDKs }         = require('./config/sdks');
const { conectarWhatsApp } = require('./services/whatsapp');
const { ejecutarAgente }   = require('./agent/graph');
const { obtenerSesion, guardarSesion } = require('./services/sessions');

// ─── Inicializar SDKs (Gemini + BigQuery) ─────────────────────────────────
const { ai, bigquery } = initSDKs();
console.log('🧠 [3/5] SDKs inicializados.');

// ─── Exponer globalmente para que los módulos profundos los importen ───────
global.__ai       = ai;
global.__bigquery = bigquery;

// ─── Arrancar WhatsApp ────────────────────────────────────────────────────
console.log('📱 [4/5] Conectando WhatsApp...');

/**
 * onMessage: handler inyectado en whatsapp.js.
 * Recibe el mensaje ya normalizado y lo pasa al grafo LangGraph.
 */
async function onMessage({ numeroUsuario, textoUsuario, pdfBase64 }) {
  const sesion = obtenerSesion(numeroUsuario);

  try {
    const { respuesta, sesionActualizada } = await ejecutarAgente({
      mensajeUsuario: textoUsuario,
      pdfBase64,
      sesion,
    });

    guardarSesion(numeroUsuario, sesionActualizada);
    return respuesta;

  } catch (err) {
    console.error('❌ Error en agente:', err);
    return '⚠️ Estoy teniendo dificultades técnicas. Por favor intenta de nuevo.';
  }
}

conectarWhatsApp(onMessage).catch(err => {
  console.error('💥 ERROR CRÍTICO en WhatsApp:', err);
  process.exit(1);
});

console.log('✅ [5/5] Bootstrap completo.');

// ─── Manejo global de rechazos no capturados ──────────────────────────────
process.on('unhandledRejection', (reason) => {
  console.error('⚠️ UnhandledRejection (no fatal):', reason?.message ?? reason);
});
process.on('uncaughtException', (err) => {
  console.error('💥 UncaughtException:', err);
  // No hacer process.exit aquí; dejar que Cloud Run reinicie si es necesario
});
