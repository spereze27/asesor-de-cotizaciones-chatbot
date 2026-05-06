/**
 * services/whatsapp.js
 *
 * Estrategia de autenticación:
 *
 *   PRODUCCIÓN (Cloud Run):
 *     Usa `linkWithCode` — Baileys genera un código de 8 dígitos que ingresas en
 *     WhatsApp → Dispositivos vinculados → Vincular con número de teléfono.
 *     El código aparece en los logs de Cloud Run como texto plano, perfectamente legible.
 *     Requiere: WA_PHONE_NUMBER_ID = número sin + ni espacios (ej: 573001234567)
 *
 *   DESARROLLO LOCAL (cuando no hay WA_PHONE_NUMBER_ID):
 *     Muestra el QR en terminal con qrcode-terminal como fallback.
 *
 *   SESIÓN PERSISTENTE (GCS):
 *     Una vez vinculado, las credenciales se guardan en GCS.
 *     Los siguientes deploys restauran la sesión — no necesitas volver a ingresar el código.
 */

'use strict';

const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  Browsers,
  DisconnectReason,
  downloadContentFromMessage,
  makeCacheableSignalKeyStore,
} = require('@whiskeysockets/baileys');

const { Storage }   = require('@google-cloud/storage');
const pino          = require('pino');
const path          = require('path');
const fs            = require('fs');
const { promisify } = require('util');
const stream        = require('stream');

const pipeline = promisify(stream.pipeline);

// ─── Configuración ────────────────────────────────────────────────────────────
const AUTH_DIR        = process.env.AUTH_DIR         || '/tmp/baileys_auth';
const GCS_BUCKET      = process.env.GCS_AUTH_BUCKET  || '';
const GCS_PREFIX      = 'baileys-auth/';

// Número de teléfono del bot — REQUERIDO para pairing code en Cloud Run
// Formato: solo dígitos, sin +, sin espacios. Ej: "573001234567"
const WA_PHONE_NUMBER = (process.env.WA_PHONE_NUMBER_ID || '').replace(/\D/g, '');

// true = usar pairing code (Cloud Run); false = usar QR (local sin número configurado)
const USAR_PAIRING_CODE = WA_PHONE_NUMBER.length > 0;

let sockGlobal = null;

// ─── GCS: descarga sesión existente ──────────────────────────────────────────
const storage = GCS_BUCKET ? new Storage() : null;

async function downloadAuthFromGCS() {
  if (!storage) return false;
  try {
    const [files] = await storage.bucket(GCS_BUCKET).getFiles({ prefix: GCS_PREFIX });
    if (!files.length) {
      console.log('📂 GCS: Sin sesión previa. Se iniciará vinculación.');
      return false;
    }
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    await Promise.all(files.map(async (file) => {
      const localPath = path.join(AUTH_DIR, path.basename(file.name));
      await pipeline(file.createReadStream(), fs.createWriteStream(localPath));
    }));
    console.log(`✅ GCS: Sesión restaurada (${files.length} archivos).`);
    return true;
  } catch (err) {
    console.warn('⚠️ GCS: Error restaurando sesión:', err.message);
    return false;
  }
}

async function uploadAuthToGCS() {
  if (!storage) return;
  try {
    const files = fs.readdirSync(AUTH_DIR).filter(f => !f.startsWith('.'));
    await Promise.all(files.map(f =>
      storage.bucket(GCS_BUCKET).upload(
        path.join(AUTH_DIR, f),
        { destination: `${GCS_PREFIX}${f}` }
      )
    ));
    console.log(`☁️ GCS: Sesión guardada (${files.length} archivos).`);
  } catch (err) {
    console.warn('⚠️ GCS: Error guardando sesión:', err.message);
  }
}

async function clearGCSAuth() {
  if (!storage) return;
  try {
    const [files] = await storage.bucket(GCS_BUCKET).getFiles({ prefix: GCS_PREFIX });
    await Promise.all(files.map(f => f.delete()));
    console.log('🗑️ GCS: Sesión eliminada (logged out).');
  } catch (err) {
    console.warn('⚠️ GCS: Error eliminando sesión:', err.message);
  }
}

// ─── Conexión principal ───────────────────────────────────────────────────────
async function conectarWhatsApp(onMessage) {
  if (USAR_PAIRING_CODE) {
    console.log(`📱 Modo: PAIRING CODE (número: ${WA_PHONE_NUMBER})`);
  } else {
    console.log('📱 Modo: QR en terminal (solo desarrollo local)');
    console.log('   ⚠️  Para Cloud Run, define WA_PHONE_NUMBER_ID en los secrets.');
  }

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

    const logger = pino({ level: 'silent' });

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys:  makeCacheableSignalKeyStore(state.keys, logger),
      },
      logger,
      browser:             Browsers.ubuntu('Chrome'),
      printQRInTerminal:   !USAR_PAIRING_CODE,  // QR solo en modo local
      connectTimeoutMs:    60_000,
      keepAliveIntervalMs: 25_000,
      retryRequestDelayMs: 2_000,
      // Necesario para que linkWithCode funcione
      mobile: false,
    });

    sockGlobal = sock;

    // Persistir credenciales en cada cambio
    sock.ev.on('creds.update', async () => {
      await saveCreds();
      await uploadAuthToGCS();
    });

    // ── Manejo de conexión ──────────────────────────────────────────────────
    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, isNewLogin } = update;

      // ── Solicitar pairing code una vez que el socket está listo ────────────
      if (
        USAR_PAIRING_CODE &&
        !sock.authState.creds.registered &&   // solo si NO tiene sesión guardada
        update.qr === undefined               // y Baileys no envió QR (lo esperamos nosotros)
      ) {
        // Baileys emite connection.update con isNewLogin=false antes de estar listo.
        // Esperamos al evento específico de "not registered" para solicitar el código.
        await _solicitarPairingCode(sock);
      }

      if (connection === 'open') {
        console.log('');
        console.log('✅ ═══════════════════════════════════════');
        console.log('✅  WhatsApp CONECTADO y listo.');
        console.log('✅ ═══════════════════════════════════════');
        intento = 0;
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reason     = lastDisconnect?.error?.message ?? 'desconocido';

        console.warn(`⚠️ Conexión cerrada. Código: ${statusCode} | Razón: ${reason}`);

        const esLogout = statusCode === DisconnectReason.loggedOut;

        if (esLogout) {
          console.error('🚫 Sesión cerrada (loggedOut). Limpiando credenciales...');
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          await clearGCSAuth();
          console.log('🔄 Reconectando para nueva vinculación...');
          setTimeout(() => _conectar(onMessage, 0), 3_000);
        } else {
          console.log(`🔄 Reconectando en ${delay / 1000}s (intento ${intento + 1})...`);
          setTimeout(() => _conectar(onMessage, intento + 1), delay);
        }
      }
    });

    // ── Mensajes entrantes ──────────────────────────────────────────────────
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      for (const msg of messages) {
        if (msg.key.fromMe) continue;
        if (!msg.message)   continue;

        const numeroUsuario = msg.key.remoteJid;
        const textoUsuario  = _extraerTexto(msg);

        // Extraer PDF adjunto si existe
        let pdfBase64 = null;
        const docMsg  = msg.message?.documentMessage;
        if (docMsg?.mimetype === 'application/pdf') {
          try {
            const dlStream = await downloadContentFromMessage(docMsg, 'document');
            const chunks   = [];
            for await (const chunk of dlStream) chunks.push(chunk);
            pdfBase64 = Buffer.concat(chunks).toString('base64');
          } catch (e) {
            console.warn('⚠️ PDF no descargado:', e.message);
          }
        }

        if (!textoUsuario && !pdfBase64) continue;

        await sock.sendPresenceUpdate('composing', numeroUsuario).catch(() => {});

        try {
          const respuesta = await onMessage({
            numeroUsuario,
            textoUsuario: textoUsuario ?? '',
            pdfBase64,
          });
          await sock.sendMessage(numeroUsuario, { text: respuesta });
        } catch (err) {
          console.error('❌ Error procesando mensaje:', err.message);
          await sock.sendMessage(numeroUsuario, {
            text: '⚠️ Error interno. Por favor intenta de nuevo.',
          }).catch(() => {});
        }

        await sock.sendPresenceUpdate('paused', numeroUsuario).catch(() => {});
      }
    });

  } catch (err) {
    console.error(`❌ Error al conectar (intento ${intento}):`, err.message);
    setTimeout(() => _conectar(onMessage, intento + 1), delay);
  }
}

// ─── Solicitar pairing code con reintentos ────────────────────────────────────
async function _solicitarPairingCode(sock) {
  // Dar tiempo a Baileys para inicializar el estado de señal
  await new Promise(r => setTimeout(r, 3_000));

  // Verificar de nuevo que realmente no está registrado
  if (sock.authState.creds.registered) {
    console.log('ℹ️ Sesión ya registrada — no se requiere pairing code.');
    return;
  }

  const MAX_INTENTOS = 3;
  for (let i = 1; i <= MAX_INTENTOS; i++) {
    try {
      const code = await sock.requestPairingCode(WA_PHONE_NUMBER);

      // Formatear como XXXX-XXXX para facilitar la lectura en logs
      const codeFormateado = code.match(/.{1,4}/g)?.join('-') ?? code;

      console.log('');
      console.log('╔══════════════════════════════════════════════════════╗');
      console.log('║         VINCULACIÓN DE WHATSAPP REQUERIDA            ║');
      console.log('╠══════════════════════════════════════════════════════╣');
      console.log(`║  Número: ${WA_PHONE_NUMBER.padEnd(43)}║`);
      console.log('║                                                      ║');
      console.log(`║  CÓDIGO DE VINCULACIÓN:                              ║`);
      console.log(`║                                                      ║`);
      console.log(`║         👉  ${codeFormateado.padEnd(39)}║`);
      console.log(`║                                                      ║`);
      console.log('╠══════════════════════════════════════════════════════╣');
      console.log('║  PASOS:                                              ║');
      console.log('║  1. Abre WhatsApp en tu teléfono                     ║');
      console.log('║  2. Menú (⋮) → Dispositivos vinculados              ║');
      console.log('║  3. Vincular con número de teléfono                  ║');
      console.log('║  4. Ingresa el código de arriba                      ║');
      console.log('║                                                      ║');
      console.log('║  ⏳ El código expira en ~60 segundos                 ║');
      console.log('╚══════════════════════════════════════════════════════╝');
      console.log('');

      return; // éxito — salir del loop

    } catch (err) {
      console.error(`❌ Error solicitando pairing code (intento ${i}/${MAX_INTENTOS}):`, err.message);
      if (i < MAX_INTENTOS) {
        console.log(`🔄 Reintentando en 5s...`);
        await new Promise(r => setTimeout(r, 5_000));
      } else {
        console.error('💥 No se pudo obtener el código. El contenedor se reiniciará.');
        // Cloud Run reiniciará el contenedor automáticamente con min-instances=1
        process.exit(1);
      }
    }
  }
}

// ─── Extractor de texto de mensajes Baileys ───────────────────────────────────
function _extraerTexto(msg) {
  const m = msg.message;
  return (
    m?.conversation                                                       ||
    m?.extendedTextMessage?.text                                          ||
    m?.buttonsResponseMessage?.selectedButtonId                           ||
    m?.listResponseMessage?.singleSelectReply?.selectedRowId              ||
    m?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson  ||
    null
  );
}

// ─── API pública ──────────────────────────────────────────────────────────────
async function enviarMensaje(numeroWA, texto) {
  if (!sockGlobal) throw new Error('WhatsApp no conectado aún.');
  return sockGlobal.sendMessage(numeroWA, { text: texto });
}

module.exports = { conectarWhatsApp, enviarMensaje };
