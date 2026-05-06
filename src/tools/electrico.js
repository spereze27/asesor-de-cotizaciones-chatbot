/**
 * tools/electrico.js
 * Herramienta determinista para cálculos eléctricos.
 * Norma: NTC 2050 (Colombia) / NEC equivalente.
 *
 * Cálculos disponibles:
 *   - corriente: Dada potencia y voltaje → I = P / (V × FP × √3 si trifásico)
 *   - calibre:   Dado corriente → calibre AWG/mm² según tabla NTC 2050
 *   - potencia:  Dado voltaje y corriente → P = V × I × FP
 *   - caida:     Caída de tensión en circuito
 */

'use strict';

const nombre      = 'calcular_electrico';
const descripcion = 'Realiza cálculos eléctricos: corriente, calibre de cable, potencia, caída de tensión. Norma NTC 2050.';

// Tabla de calibres AWG → corriente máxima (A) a 60°C, conductores de Cu en conduit
// NTC 2050 Tabla 310-16
const TABLA_CALIBRES = [
  { awg: '14 AWG', mm2: 2.08,  corriente_max: 15  },
  { awg: '12 AWG', mm2: 3.31,  corriente_max: 20  },
  { awg: '10 AWG', mm2: 5.26,  corriente_max: 30  },
  { awg: '8 AWG',  mm2: 8.37,  corriente_max: 40  },
  { awg: '6 AWG',  mm2: 13.3,  corriente_max: 55  },
  { awg: '4 AWG',  mm2: 21.1,  corriente_max: 70  },
  { awg: '3 AWG',  mm2: 26.7,  corriente_max: 85  },
  { awg: '2 AWG',  mm2: 33.6,  corriente_max: 95  },
  { awg: '1 AWG',  mm2: 42.4,  corriente_max: 110 },
  { awg: '1/0',    mm2: 53.5,  corriente_max: 125 },
  { awg: '2/0',    mm2: 67.4,  corriente_max: 145 },
  { awg: '3/0',    mm2: 85.0,  corriente_max: 165 },
  { awg: '4/0',    mm2: 107.2, corriente_max: 195 },
  { awg: '250 MCM',mm2: 127,   corriente_max: 215 },
  { awg: '350 MCM',mm2: 177,   corriente_max: 260 },
];

async function ejecutar(p) {
  const tipo    = (p.tipo_calculo ?? 'corriente').toLowerCase();
  const voltaje = parseFloat(p.voltaje_v ?? 220);
  const fp      = parseFloat(p.factor_potencia ?? 0.9);
  const fases   = p.trifasico ? Math.sqrt(3) : 1;

  switch (tipo) {
    case 'corriente': {
      const potencia = _requerir(p.potencia_w, 'potencia_w');
      const corriente = potencia / (voltaje * fp * fases);
      // Factor de seguridad NTC 2050: 125% para cargas continuas
      const corrienteDiseno = corriente * 1.25;
      const calibre = _seleccionarCalibre(corrienteDiseno);

      return {
        tipo: 'corriente',
        inputs: { potencia_w: potencia, voltaje_v: voltaje, factor_potencia: fp },
        corriente_calculada_A:  +corriente.toFixed(2),
        corriente_diseno_A:     +corrienteDiseno.toFixed(2),
        calibre_recomendado:    calibre.awg,
        corriente_max_calibre:  calibre.corriente_max,
        norma: 'NTC 2050 Tabla 310-16 (Cu, 60°C, conduit)',
        nota: 'Corriente de diseño incluye factor 1.25 (NTC 2050 Art. 210-20).',
      };
    }

    case 'calibre': {
      const corriente = _requerir(p.corriente_a, 'corriente_a');
      const corrienteDiseno = corriente * 1.25;
      const calibre = _seleccionarCalibre(corrienteDiseno);

      return {
        tipo: 'calibre',
        inputs: { corriente_a: corriente },
        corriente_diseno_A:    +corrienteDiseno.toFixed(2),
        calibre_recomendado:   calibre.awg,
        area_mm2:              calibre.mm2,
        corriente_max_calibre: calibre.corriente_max,
        norma: 'NTC 2050 Tabla 310-16',
      };
    }

    case 'potencia': {
      const corriente = _requerir(p.corriente_a, 'corriente_a');
      const potencia = voltaje * corriente * fp * fases;
      return {
        tipo: 'potencia',
        inputs: { voltaje_v: voltaje, corriente_a: corriente, factor_potencia: fp },
        potencia_W:  +potencia.toFixed(2),
        potencia_kW: +(potencia / 1000).toFixed(3),
        potencia_HP: +(potencia / 746).toFixed(2),
      };
    }

    case 'caida':
    case 'caida_tension': {
      const corriente = _requerir(p.corriente_a, 'corriente_a');
      const distancia = _requerir(p.distancia_m, 'distancia_m');
      const calibre   = _seleccionarCalibre(corriente * 1.25);
      // ρ Cu = 0.0175 Ω·mm²/m
      const resistividad = 0.0175;
      const resistencia  = (2 * distancia * resistividad) / calibre.mm2;
      const caida        = corriente * resistencia;
      const porcentaje   = (caida / voltaje) * 100;
      const ok           = porcentaje <= 3; // NTC 2050 límite 3% circuito final

      return {
        tipo: 'caida_tension',
        inputs: { corriente_a: corriente, distancia_m: distancia, voltaje_v: voltaje },
        calibre_base:        calibre.awg,
        caida_tension_V:     +caida.toFixed(3),
        porcentaje_caida:    +porcentaje.toFixed(2),
        cumple_ntc_2050:     ok,
        limite_ntc_pct:      3,
        recomendacion: ok
          ? `Calibre ${calibre.awg} es adecuado para ${distancia}m.`
          : `Calibre ${calibre.awg} excede el 3%. Subir a ${_calibreSuperior(calibre.awg)}.`,
      };
    }

    default:
      throw new Error(`tipo_calculo no reconocido: "${tipo}". Opciones: corriente, calibre, potencia, caida_tension.`);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────
function _requerir(val, nombre) {
  const n = parseFloat(val);
  if (isNaN(n) || n <= 0) throw new Error(`Parámetro "${nombre}" requerido y debe ser positivo.`);
  return n;
}

function _seleccionarCalibre(corrienteDiseno) {
  const c = TABLA_CALIBRES.find(c => c.corriente_max >= corrienteDiseno);
  return c ?? TABLA_CALIBRES[TABLA_CALIBRES.length - 1];
}

function _calibreSuperior(awgActual) {
  const idx = TABLA_CALIBRES.findIndex(c => c.awg === awgActual);
  return idx >= 0 && idx < TABLA_CALIBRES.length - 1
    ? TABLA_CALIBRES[idx + 1].awg
    : 'consultar especialista';
}

module.exports = { nombre, descripcion, ejecutar };
