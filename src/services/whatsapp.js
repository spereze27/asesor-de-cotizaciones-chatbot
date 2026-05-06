/**
 * services/whatsapp.js
 *
 * Responsabilidades:
 *   - Conexión de Baileys con reconexión exponencial robusta
 *   - Persistencia de sesión en Google Cloud Storage (elimina re-escaneo de QR en cada deploy)
 *   - Normalización de mensajes entrantes
 *   - Exposición de sockGlobal para enviar mensajes desde cualquier módulo
 *
 * Estrategia de auth en GCS:
 *   Al arrancar, descarga los archivos de credenciales de WA desde un bucket GCS.
 *   Al recibir nuevas credenciales de Baileys, los sube de vuelta.
 *   Así la sesión sobrevive reinicios de Cloud Run.
 */

'use strict';

const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  Browsers,
  DisconnectReason,
  downloadContentFromMessage,
} = require('@whiskeysockets/baileys');

const { Storage }  = require('@google-cloud/storage');
const pino         = require('pino');
const path         = require('path');
const fs           = require('fs');
const { promisify } = require('util');
const stream       = require('stream');

const pipeline = promisify(stream.pipeline);

// ─── Config ────────────────────────────────────────────────────────────────
const AUTH_DIR       = process.env.AUTH_DIR       || '/tmp/baileys_auth';
const GCS_BUCKET     = process.env.GCS_AUTH_BUCKET || '';   // opcional; si vacío, usa solo /tmp
const GCS_AUTH_PREFIX = 'baileys-auth/';

let sockGlobal = null;

// ─── GCS helpers ───────────────────────────────────────────────────────────
const storage = GCS_BUCKET ? new Storage() : null;

async function downloadAuthFromGCS() {
  if (!storage || !GCS_BUCKET) return;
  try {
    const [files] = await storage.bucket(GCS_BUCKET).getFiles({ prefix: GCS_AUTH_PREFIX });
    if (!files.length) { console.log('📂 GCS: No hay sesión previa, se escaneará QR.'); return; }

    fs.mkdirSync(AUTH_DIR, { recursive: true });
    await Promise.all(files.map(async (file) => {
      const localPath = path.join(AUTH_DIR, path.basename(file.name));
      await pipeline(
        file.createReadStream(),
        fs.createWriteStream(localPath)
      );
    }));
    console.log(`✅ GCS: Sesión de WhatsApp restaurada (${files.length} archivos).`);
  } catch (err) {
    console.warn('⚠️ GCS: No se pudo restaurar sesión:', err.message);
  }
}

async function uploadAuthToGCS() {
  if (!storage || !GCS_BUCKET) return;
  try {
    const files = fs.readdirSync(AUTH_DIR);
    await Promise.all(files.map(async (f) => {
      await storage
        .bucket(GCS_BUCKET)
        .upload(path.join(AUTH_DIR, f), { destination: `${GCS_AUTH_PREFIX}${f}` });
    }));
    console.log('☁️ GCS: Sesión de WhatsApp guardada.');
  } catch (err) {
    console.warn('⚠️ GCS: No se pudo guardar sesión:', err.message);
  }
}

// ─── Conexión principal ────────────────────────────────────────────────────
/**
 * @param {Function} onMessage - async ({ numeroUsuario, textoUsuario, pdfBase64 }) => string
 */
async function conectarWhatsApp(onMessage) {
  await downloadAuthFromGCS();
  fs.mkdirSync(AUTH_DIR, { recursive: true });

  await _conectar(onMessage, 0);
}

async function _conectar(onMessage, intento) {
  const MAX_DELAY_MS = 60_000;
  const delay = Math.min(1000 * 2 ** intento, MAX_DELAY_MS);

  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version }          = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
      version,
      auth:    state,
      logger:  pino({ level: 'silent' }),
      browser: Browsers.ubuntu('Chrome'),
      printQRInTerminal: true,            // el QR solo aparece si no hay sesión guardada
      connectTimeoutMs:  30_000,
      keepAliveIntervalMs: 25_000,
      retryRequestDelayMs: 2_000,
    });

    sockGlobal = sock;

    // Guardar credenciales cada vez que cambien + sincronizar a GCS
    sock.ev.on('creds.update', async () => {
      await saveCreds();
      await uploadAuthToGCS();
    });

    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        console.log('📲 Escanea el QR de arriba con WhatsApp.');
        if (GCS_BUCKET) {
          console.log('💡 Tip: Una vez escaneado, la sesión quedará en GCS y no necesitarás escanear de nuevo.');
        }
      }

      if (connection === 'open') {
        console.log('✅ WhatsApp conectado.');
        intento = 0; // resetear contador de reintentos
      }

      if (connection === 'close') {
        const code   = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.message ?? 'desconocido';
        console.warn(`⚠️ WA desconectado (${code}): ${reason}`);

        const debeReconectar = code !== DisconnectReason.loggedOut;

        if (debeReconectar) {
          console.log(`🔄 Reconectando en ${delay / 1000}s (intento ${intento + 1})...`);
          setTimeout(() => _conectar(onMessage, intento + 1), delay);
        } else {
          console.error('🚫 Sesión cerrada (loggedOut). Limpiando auth y esperando re-escaneo.');
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          if (storage && GCS_BUCKET) {
            const [files] = await storage.bucket(GCS_BUCKET).getFiles({ prefix: GCS_AUTH_PREFIX });
            await Promise.all(files.map(f => f.delete()));
          }
          setTimeout(() => _conectar(onMessage, 0), 3000);
        }
      }
    });

    // ─── Mensajes entrantes ──────────────────────────────────────────────
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      for (const msg of messages) {
        if (msg.key.fromMe) continue;
        if (!msg.message)   continue;

        const numeroUsuario = msg.key.remoteJid;

        // Extraer texto del mensaje (texto plano, extended, botón, lista, etc.)
        const textoUsuario = _extraerTexto(msg);

        // Extraer PDF si viene adjunto
        let pdfBase64 = null;
        if (msg.message?.documentMessage?.mimetype === 'application/pdf') {
          try {
            const stream = await downloadContentFromMessage(
              msg.message.documentMessage, 'document'
            );
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            pdfBase64 = Buffer.concat(chunks).toString('base64');
          } catch (e) {
            console.warn('⚠️ No se pudo descargar PDF:', e.message);
          }
        }

        if (!textoUsuario && !pdfBase64) continue;

        // Indicador "escribiendo..."
        await sock.sendPresenceUpdate('composing', numeroUsuario).catch(() => {});

        try {
          const respuesta = await onMessage({ numeroUsuario, textoUsuario: textoUsuario ?? '', pdfBase64 });
          await sock.sendMessage(numeroUsuario, { text: respuesta });
        } catch (err) {
          console.error('❌ Error procesando mensaje:', err);
          await sock.sendMessage(numeroUsuario, {
            text: '⚠️ Error interno. Por favor intenta de nuevo.',
          }).catch(() => {});
        }

        await sock.sendPresenceUpdate('paused', numeroUsuario).catch(() => {});
      }
    });

  } catch (err) {
    console.error(`❌ Error al conectar (intento ${intento}):`, err.message);
    console.log(`🔄 Reintentando en ${delay / 1000}s...`);
    setTimeout(() => _conectar(onMessage, intento + 1), delay);
  }
}

// ─── Helper: extrae texto de cualquier tipo de mensaje Baileys ─────────────
function _extraerTexto(msg) {
  const m = msg.message;
  return (
    m?.conversation                                              ||
    m?.extendedTextMessage?.text                                 ||
    m?.buttonsResponseMessage?.selectedButtonId                  ||
    m?.listResponseMessage?.singleSelectReply?.selectedRowId     ||
    m?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson ||
    null
  );
}

// ─── API pública ───────────────────────────────────────────────────────────
/**
 * Enviar mensaje proactivo (ej: notificaciones, alertas).
 */
async function enviarMensaje(numeroWA, texto) {
  if (!sockGlobal) throw new Error('WhatsApp no conectado aún.');
  return sockGlobal.sendMessage(numeroWA, { text: texto });
}

module.exports = { conectarWhatsApp, enviarMensaje };
