/**
 * config/sdks.js
 * Inicialización centralizada de Gemini y BigQuery.
 * Se llama UNA SOLA VEZ desde app.js; el resultado se expone en global.
 */

'use strict';

const { GoogleGenAI } = require('@google/genai');
const { BigQuery }    = require('@google-cloud/bigquery');

const PROJECT_ID = process.env.PROJECT_ID;
const LOCATION   = process.env.GCP_LOCATION || 'us-central1';

if (!PROJECT_ID) {
  throw new Error('PROJECT_ID no está definido en las variables de entorno.');
}

function initSDKs() {
  const ai = new GoogleGenAI({
    vertexai: true,
    project:  PROJECT_ID,
    location: LOCATION,
  });

  const bigquery = new BigQuery({ projectId: PROJECT_ID });

  return { ai, bigquery };
}

module.exports = { initSDKs, PROJECT_ID, LOCATION };
