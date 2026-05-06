/**
 * tools/hvac.js
 * Herramienta determinista de cálculo de carga térmica (BTU/h).
 *
 * Base: Estándar Bosch / ASHRAE simplified method
 * El LLM NUNCA realiza este cálculo. Solo invoca esta función.
 *
 * FÓRMULA BASE:
 *   BTU = (Área_m² × Factor_base)
 *       + (Ocupantes × 400)
 *       + (Equipos × 200)
 *       + Ajuste_solar
 *       + Ajuste_uso
 *
 * Factor base Bosch: 600 BTU/m² (zona tropical, estándar Colombia/LATAM)
 */

'use strict';

const nombre      = 'calcular_carga_termica_hvac';
const descripcion = 'Calcula la carga térmica en BTU/h y recomienda capacidad de equipo A/C según estándar Bosch.';

/**
 * @param {Object} p - Parámetros
 * @param {number}  p.area_m2            - Área en metros cuadrados
 * @param {string}  p.exposicion_solar   - 'alta' | 'media' | 'baja'
 * @param {number}  p.num_ocupantes      - Número de personas habituales
 * @param {number}  [p.num_equipos=2]    - Equipos electrónicos/fuentes de calor
 * @param {string}  [p.tipo_uso='residencial'] - 'residencial' | 'comercial' | 'industrial'
 * @returns {Object} Resultado detallado del cálculo
 */
async function ejecutar(p) {
  // ── Validación ─────────────────────────────────────────────────────────
  const area       = _parsearPositivo(p.area_m2,       'area_m2');
  const ocupantes  = _parsearPositivo(p.num_ocupantes, 'num_ocupantes');
  const equipos    = parseFloat(p.num_equipos ?? 2);
  const solar      = _normalizarSolar(p.exposicion_solar ?? 'media');
  const uso        = (p.tipo_uso ?? 'residencial').toLowerCase();

  // ── Factores ────────────────────────────────────────────────────────────
  const FACTOR_BASE_BTU_M2 = 600;   // BTU/m² — zona tropical (Bosch LATAM)
  const CALOR_OCUPANTE     = 400;   // BTU/ocupante (adulto en reposo)
  const CALOR_EQUIPO       = 200;   // BTU/equipo electrónico promedio

  const AJUSTE_SOLAR = {
    alta:  area * 0.20 * FACTOR_BASE_BTU_M2,   // +20% por radiación directa
    media: area * 0.10 * FACTOR_BASE_BTU_M2,   // +10% exposición parcial
    baja:  0,                                    // sin ajuste
  };

  const FACTOR_USO = {
    residencial: 1.0,
    comercial:   1.15,  // +15% cargas adicionales (iluminación, equipos)
    industrial:  1.30,  // +30% maquinaria y calor de proceso
  };

  // ── Cálculo componente a componente ────────────────────────────────────
  const cargaBase      = area * FACTOR_BASE_BTU_M2;
  const cargaOcupantes = ocupantes * CALOR_OCUPANTE;
  const cargaEquipos   = equipos * CALOR_EQUIPO;
  const cargaSolar     = AJUSTE_SOLAR[solar];

  const subtotal    = cargaBase + cargaOcupantes + cargaEquipos + cargaSolar;
  const factorUso   = FACTOR_USO[uso] ?? 1.0;
  const btuTotal    = Math.ceil(subtotal * factorUso);

  // ── Selección de capacidad comercial más cercana (serie estándar) ──────
  const CAPACIDADES_BTU = [9000, 12000, 18000, 24000, 30000, 36000, 48000, 60000];
  const btuRecomendado  = CAPACIDADES_BTU.find(c => c >= btuTotal) ?? 60000;
  const toneladas       = +(btuRecomendado / 12000).toFixed(2);

  // ── Categoría de capacidad para búsqueda en BigQuery ───────────────────
  const categoriaEquipo = `${Math.round(btuRecomendado / 1000)}k BTU`;

  return {
    // Inputs normalizados
    inputs: { area_m2: area, exposicion_solar: solar, num_ocupantes: ocupantes, num_equipos: equipos, tipo_uso: uso },

    // Desglose del cálculo
    desglose: {
      carga_base_btu:      Math.round(cargaBase),
      carga_ocupantes_btu: Math.round(cargaOcupantes),
      carga_equipos_btu:   Math.round(cargaEquipos),
      carga_solar_btu:     Math.round(cargaSolar),
      subtotal_btu:        Math.round(subtotal),
      factor_uso:          factorUso,
    },

    // Resultado principal
    btu_calculado:    btuTotal,
    btu_recomendado:  btuRecomendado,
    toneladas:        toneladas,
    categoria_equipo: categoriaEquipo,

    // Metadatos
    norma:   'Bosch Simplified Method + ASHRAE 2017',
    zona:    'Tropical (Colombia/LATAM)',
    nota:    `Capacidad seleccionada: ${categoriaEquipo} (${toneladas} TR). Se recomienda sobredimensionar un 10% en zonas con más de 35°C de temperatura exterior.`,
  };
}

// ─── Helpers privados ─────────────────────────────────────────────────────
function _parsearPositivo(valor, nombre) {
  const n = parseFloat(valor);
  if (isNaN(n) || n <= 0) {
    throw new Error(`Parámetro "${nombre}" inválido: debe ser un número positivo. Recibido: ${valor}`);
  }
  return n;
}

function _normalizarSolar(valor) {
  const mapa = {
    'alta':   'alta',  'high':   'alta',  'a': 'alta',
    'media':  'media', 'medium': 'media', 'm': 'media',
    'baja':   'baja',  'low':    'baja',  'b': 'baja',
  };
  const normalizado = mapa[String(valor).toLowerCase().trim()];
  if (!normalizado) throw new Error(`exposicion_solar debe ser alta/media/baja. Recibido: "${valor}"`);
  return normalizado;
}

module.exports = { nombre, descripcion, ejecutar };
