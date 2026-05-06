/**
 * agent/nodes/consultar_catalogo.js — Nodo 4: Consulta BigQuery
 *
 * Dado el resultado del cálculo, busca productos y materiales relevantes
 * en el dataset de suministros. La query varía según el dominio.
 *
 * Para agregar soporte de un nuevo dominio: agregar un case en _buildQuery().
 */

'use strict';

const { ejecutarQueryBigQuery } = require('../../services/bigquery');
const { PROJECT_ID }            = require('../../config/sdks');

const DATASET = process.env.BQ_DATASET || 'suministros';

/**
 * @param {import('../graph').GraphState} state
 * @returns {Partial<import('../graph').GraphState>}
 */
async function nodoConsultarCatalogo(state) {
  const { dominio, resultadoCalculo, parametros } = state;

  const query = _buildQuery(dominio, resultadoCalculo, parametros);

  if (!query) {
    console.warn(`⚠️ No hay query de catálogo para dominio "${dominio}"`);
    return { productosEncontrados: [] };
  }

  try {
    const resultado = await ejecutarQueryBigQuery(query);
    if (!resultado.exito) {
      console.error('❌ BigQuery error:', resultado.error);
      return { productosEncontrados: [], error: resultado.error };
    }

    console.log(`📦 BigQuery → ${resultado.filas.length} productos encontrados.`);
    return { productosEncontrados: resultado.filas };

  } catch (err) {
    console.error('❌ consultar_catalogo error:', err.message);
    return { productosEncontrados: [], error: err.message };
  }
}

// ─── Builders de queries por dominio ──────────────────────────────────────
function _buildQuery(dominio, calculo, parametros) {
  switch (dominio) {

    case 'hvac': {
      const btu = calculo?.btu_recomendado ?? 12000;
      // Buscar equipo adecuado + materiales estándar de instalación HVAC
      return `
        -- Equipos de A/C con capacidad >= BTU calculado
        SELECT
          p.nombre_proveedor,
          m.codigo_material,
          m.descripcion,
          m.unidad,
          cp.precio_unitario,
          cp.moneda,
          'equipo_ac' AS tipo
        FROM \`${PROJECT_ID}.${DATASET}.catalogo_precios\` cp
        JOIN \`${PROJECT_ID}.${DATASET}.materiales\` m
          ON cp.codigo_material = m.codigo_material
        JOIN \`${PROJECT_ID}.${DATASET}.proveedores\` p
          ON cp.id_proveedor = p.id_proveedor
        WHERE m.categoria = 'AIRE_ACONDICIONADO'
          AND CAST(REGEXP_EXTRACT(m.descripcion, r'(\\d+)') AS INT64) >= ${Math.floor(btu / 1000)}
          AND cp.activo = TRUE
        ORDER BY cp.precio_unitario ASC
        LIMIT 5

        UNION ALL

        -- Materiales de instalación estándar (tubería, aislamiento, gas refrigerante)
        SELECT
          p.nombre_proveedor,
          m.codigo_material,
          m.descripcion,
          m.unidad,
          cp.precio_unitario,
          cp.moneda,
          'material_instalacion' AS tipo
        FROM \`${PROJECT_ID}.${DATASET}.catalogo_precios\` cp
        JOIN \`${PROJECT_ID}.${DATASET}.materiales\` m
          ON cp.codigo_material = m.codigo_material
        JOIN \`${PROJECT_ID}.${DATASET}.proveedores\` p
          ON cp.id_proveedor = p.id_proveedor
        WHERE m.categoria IN ('TUBERIA_HVAC', 'AISLAMIENTO', 'GAS_REFRIGERANTE')
          AND cp.activo = TRUE
        ORDER BY m.categoria, cp.precio_unitario ASC
        LIMIT 10
      `.trim();
    }

    case 'electrico': {
      const calibre = calculo?.calibre_awg ?? '12';
      return `
        SELECT
          p.nombre_proveedor,
          m.codigo_material,
          m.descripcion,
          m.unidad,
          cp.precio_unitario,
          cp.moneda,
          m.categoria AS tipo
        FROM \`${PROJECT_ID}.${DATASET}.catalogo_precios\` cp
        JOIN \`${PROJECT_ID}.${DATASET}.materiales\` m
          ON cp.codigo_material = m.codigo_material
        JOIN \`${PROJECT_ID}.${DATASET}.proveedores\` p
          ON cp.id_proveedor = p.id_proveedor
        WHERE m.categoria IN ('CABLE_ELECTRICO', 'BREAKER', 'CONDUIT')
          AND (m.especificacion LIKE '%${calibre}%' OR m.categoria IN ('BREAKER', 'CONDUIT'))
          AND cp.activo = TRUE
        ORDER BY m.categoria, cp.precio_unitario ASC
        LIMIT 10
      `.trim();
    }

    case 'hidraulico': {
      const diametro = calculo?.diametro_pulgadas ?? '1';
      return `
        SELECT
          p.nombre_proveedor,
          m.codigo_material,
          m.descripcion,
          m.unidad,
          cp.precio_unitario,
          cp.moneda,
          m.categoria AS tipo
        FROM \`${PROJECT_ID}.${DATASET}.catalogo_precios\` cp
        JOIN \`${PROJECT_ID}.${DATASET}.materiales\` m
          ON cp.codigo_material = m.codigo_material
        JOIN \`${PROJECT_ID}.${DATASET}.proveedores\` p
          ON cp.id_proveedor = p.id_proveedor
        WHERE m.categoria IN ('TUBERIA', 'ACCESORIO_HIDRAULICO', 'BOMBA')
          AND (m.especificacion LIKE '%${diametro}%' OR m.categoria IN ('BOMBA', 'ACCESORIO_HIDRAULICO'))
          AND cp.activo = TRUE
        ORDER BY m.categoria, cp.precio_unitario ASC
        LIMIT 10
      `.trim();
    }

    case 'presupuesto_general': {
      const descripcion = parametros?.descripcion_obra ?? '';
      const palabras = descripcion.split(' ').slice(0, 3).join(' ');
      return `
        SELECT
          p.nombre_proveedor,
          m.codigo_material,
          m.descripcion,
          m.unidad,
          cp.precio_unitario,
          cp.moneda,
          m.categoria AS tipo
        FROM \`${PROJECT_ID}.${DATASET}.catalogo_precios\` cp
        JOIN \`${PROJECT_ID}.${DATASET}.materiales\` m
          ON cp.codigo_material = m.codigo_material
        JOIN \`${PROJECT_ID}.${DATASET}.proveedores\` p
          ON cp.id_proveedor = p.id_proveedor
        WHERE LOWER(m.descripcion) LIKE LOWER('%${palabras}%')
          AND cp.activo = TRUE
        ORDER BY cp.precio_unitario ASC
        LIMIT 10
      `.trim();
    }

    default:
      return null;
  }
}

module.exports = { nodoConsultarCatalogo };
