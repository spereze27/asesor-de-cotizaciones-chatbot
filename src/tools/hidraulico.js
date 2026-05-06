/**
 * tools/hidraulico.js
 * Herramienta determinista para cálculos hidráulicos.
 * Métodos: Hazen-Williams (agua), selección de bomba básica.
 *
 * Cálculos disponibles:
 *   - diametro:    Diámetro de tubería para caudal dado
 *   - perdida:     Pérdida de carga Hazen-Williams
 *   - bomba:       Potencia de bomba requerida
 */

'use strict';

const nombre      = 'calcular_hidraulico';
const descripcion = 'Cálculos hidráulicos: diámetro de tubería, pérdidas de carga, potencia de bomba. Método Hazen-Williams.';

// Coeficientes C de Hazen-Williams por material
const COEF_HW = {
  pvc:   150,
  cpvc:  150,
  pe:    140,
  hg:    120,   // hierro galvanizado
  ci:    100,   // hierro fundido
  acero: 120,
  default: 130,
};

// Diámetros nominales comerciales en pulgadas → mm internos
const DIAMETROS_COMERCIALES = [
  { pulg: '1/2"',  mm: 15.8 },
  { pulg: '3/4"',  mm: 21.3 },
  { pulg: '1"',    mm: 26.6 },
  { pulg: '1 1/4"',mm: 35.0 },
  { pulg: '1 1/2"',mm: 40.9 },
  { pulg: '2"',    mm: 52.5 },
  { pulg: '2 1/2"',mm: 62.7 },
  { pulg: '3"',    mm: 77.9 },
  { pulg: '4"',    mm: 102.3 },
  { pulg: '6"',    mm: 154.1 },
];

async function ejecutar(p) {
  const tipo       = (p.tipo_calculo ?? 'diametro').toLowerCase();
  const caudal_lps = _req(p.caudal_lps, 'caudal_lps');
  const longitud_m = parseFloat(p.longitud_m ?? 0);
  const material   = (p.material_tubo ?? 'pvc').toLowerCase();
  const C          = COEF_HW[material] ?? COEF_HW.default;
  const desnivel_m = parseFloat(p.desnivel_m ?? 0);

  // Caudal en m³/s
  const Q = caudal_lps / 1000;

  // Velocidad recomendada: 0.6–1.5 m/s para agua (0.9 m/s nominal)
  const V_nominal = 0.9;

  // ── Cálculo de diámetro ─────────────────────────────────────────────────
  const D_calc_m  = Math.sqrt((4 * Q) / (Math.PI * V_nominal)); // D = √(4Q/πV)
  const D_calc_mm = D_calc_m * 1000;

  // Seleccionar diámetro comercial inmediatamente superior
  const dComercial = DIAMETROS_COMERCIALES.find(d => d.mm >= D_calc_mm)
    ?? DIAMETROS_COMERCIALES[DIAMETROS_COMERCIALES.length - 1];

  const D_real_m = dComercial.mm / 1000;
  const A_real   = Math.PI * (D_real_m / 2) ** 2;
  const V_real   = Q / A_real;

  // ── Pérdida de carga Hazen-Williams ────────────────────────────────────
  // hf = (10.67 × L × Q^1.852) / (C^1.852 × D^4.87)  [m]
  let hf = 0;
  if (longitud_m > 0) {
    hf = (10.67 * longitud_m * Math.pow(Q, 1.852)) /
         (Math.pow(C, 1.852) * Math.pow(D_real_m, 4.87));
  }

  // Altura manométrica total
  const HMT = hf + desnivel_m;

  // ── Potencia de bomba ──────────────────────────────────────────────────
  const eta    = 0.65; // eficiencia bomba centrífuga típica
  const rho    = 1000; // kg/m³ agua
  const g      = 9.81; // m/s²
  const P_W    = (rho * g * Q * HMT) / eta;
  const P_kW   = P_W / 1000;
  const P_HP   = P_kW / 0.746;

  // Seleccionar potencia comercial
  const POTENCIAS_HP = [0.5, 1, 1.5, 2, 3, 5, 7.5, 10, 15, 20];
  const potComercial = POTENCIAS_HP.find(p => p >= P_HP) ?? P_HP;

  return {
    tipo: 'hidraulico',
    material, coeficiente_hw: C,
    inputs: { caudal_lps, longitud_m, desnivel_m, material },

    diametro: {
      calculado_mm:      +D_calc_mm.toFixed(1),
      comercial:         dComercial.pulg,
      diametro_interno_mm: dComercial.mm,
      velocidad_real_ms: +V_real.toFixed(2),
      rango_recomendado: '0.6–1.5 m/s',
      ok_velocidad:      V_real >= 0.6 && V_real <= 1.5,
    },

    perdida_carga: longitud_m > 0 ? {
      hf_m:              +hf.toFixed(3),
      desnivel_m,
      altura_manometrica_m: +HMT.toFixed(3),
    } : null,

    bomba: HMT > 0 ? {
      potencia_calculada_kW: +P_kW.toFixed(3),
      potencia_calculada_HP: +P_HP.toFixed(2),
      potencia_comercial_HP: potComercial,
      eficiencia_asumida:    `${eta * 100}%`,
      nota: 'Verificar con curva característica del fabricante.',
    } : null,

    norma: 'Hazen-Williams — RAS 2000 Colombia',
  };
}

function _req(val, nombre) {
  const n = parseFloat(val);
  if (isNaN(n) || n <= 0) throw new Error(`"${nombre}" requerido y positivo.`);
  return n;
}

module.exports = { nombre, descripcion, ejecutar };
