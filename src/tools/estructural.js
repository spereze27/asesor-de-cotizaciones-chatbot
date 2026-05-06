/**
 * tools/estructural.js
 * Herramienta determinista para cálculos estructurales básicos.
 * Norma: NSR-10 (Colombia) — Título B y C.
 *
 * Cálculos disponibles:
 *   - viga_simple:  Momento máximo y cortante en viga simplemente apoyada
 *   - columna:      Carga axial máxima (columna corta de concreto/acero)
 *   - losa:         Espesor mínimo de losa según NSR-10
 */

'use strict';

const nombre      = 'calcular_estructural';
const descripcion = 'Cálculos estructurales básicos: vigas, columnas, losas. Norma NSR-10 Colombia.';

async function ejecutar(p) {
  const tipo     = (p.tipo_elemento ?? 'viga_simple').toLowerCase().replace(' ', '_');
  const material = (p.material ?? 'concreto').toLowerCase();

  switch (tipo) {

    case 'viga':
    case 'viga_simple': {
      const L  = _req(p.longitud_m, 'longitud_m');    // longitud (m)
      const W  = _req(p.carga_kg,   'carga_kg');       // carga distribuida (kg/m) o puntual (kg)
      const esTipoCargaDistribuida = !p.carga_puntual;

      // Convertir kg → kN
      const w  = (W * 9.81) / 1000; // kN/m o kN

      const M_max = esTipoCargaDistribuida
        ? (w * L * L) / 8           // Momento máx carga distribuida: wL²/8
        : (w * L) / 4;              // Momento máx carga puntual central: PL/4

      const V_max = esTipoCargaDistribuida
        ? (w * L) / 2
        : w / 2;

      // Altura mínima de viga NSR-10 (Tabla C.9.5(a)): L/16 para concreto simplemente apoyado
      const h_min_m = material === 'concreto' ? L / 16 : L / 20;

      return {
        tipo: 'viga_simple',
        material,
        inputs:   { longitud_m: L, carga_kg: W, tipo_carga: esTipoCargaDistribuida ? 'distribuida' : 'puntual' },
        momento_maximo_kNm: +M_max.toFixed(3),
        cortante_maximo_kN: +V_max.toFixed(3),
        altura_minima_m:    +h_min_m.toFixed(3),
        altura_minima_cm:   +(h_min_m * 100).toFixed(1),
        norma: 'NSR-10 Título C (ACI 318)',
        nota: 'Verificar deflexión y diseño a flexión con refuerzo. Este es un predimensionamiento.',
      };
    }

    case 'columna': {
      const A_cm2    = _req(p.area_seccion_cm2 ?? (p.longitud_m ? p.longitud_m * 100 * 0.30 : null), 'area_seccion_cm2');
      const fc       = parseFloat(p.resistencia_fc_mpa ?? 21); // MPa — f'c=210 kg/cm² ≈ 21 MPa
      const fy       = parseFloat(p.fy_mpa ?? 420);            // MPa — varilla fy=4200 kg/cm²
      const rho_min  = 0.01; // NSR-10 C.10.9.1: ρmin=1%
      const rho_max  = 0.08; // NSR-10 C.10.9.1: ρmax=8%
      const rho      = parseFloat(p.rho ?? rho_min);

      // Carga axial máxima columna corta: Pn = 0.80 × [0.85×f'c×(Ag-Ast) + fy×Ast]
      // Simplificado con ρ asumido
      const Ag     = A_cm2 * 100;   // cm² → mm²
      const Ast    = rho * Ag;
      const Pn_kN  = 0.80 * (0.85 * fc * (Ag - Ast) + fy * Ast) / 1000;
      const φPn_kN = 0.65 * Pn_kN; // Factor φ=0.65 compresión NSR-10

      return {
        tipo: 'columna',
        material: 'concreto_armado',
        inputs: { area_seccion_cm2: A_cm2, fc_mpa: fc, fy_mpa: fy, rho },
        capacidad_nominal_kN:  +Pn_kN.toFixed(1),
        capacidad_diseno_kN:   +φPn_kN.toFixed(1),
        capacidad_diseno_tonf: +(φPn_kN / 9.81).toFixed(1),
        norma: 'NSR-10 Título C Ec.10-2',
        nota: `Rho=${(rho * 100).toFixed(1)}%. Diseño con ρ=${(rho_min * 100)}% (mín NSR-10). Verificar esbeltez y efectos de segundo orden.`,
      };
    }

    case 'losa': {
      const L   = _req(p.longitud_m, 'longitud_m');
      const uso = (p.tipo_uso ?? 'residencial').toLowerCase();

      // NSR-10 Tabla C.9.5(a) — espesor mínimo losa maciza unidireccional
      // simplemente apoyada: L/20; continua: L/24; voladizo: L/10
      const FACTOR = { simplemente_apoyada: 20, continua: 24, voladizo: 10 };
      const apoyo  = (p.tipo_apoyo ?? 'continua').toLowerCase().replace(' ', '_');
      const factor = FACTOR[apoyo] ?? 24;

      const h_min_m  = L / factor;
      const h_min_cm = h_min_m * 100;

      // Redondear a múltiplo de 5cm (práctica constructiva)
      const h_const_cm = Math.ceil(h_min_cm / 5) * 5;

      // Carga muerta propia estimada (γ concreto = 2400 kg/m³)
      const cargaPropiaKgm2 = (h_const_cm / 100) * 2400;

      return {
        tipo: 'losa',
        material: 'concreto',
        inputs: { longitud_m: L, tipo_apoyo: apoyo, tipo_uso: uso },
        espesor_minimo_m:  +h_min_m.toFixed(3),
        espesor_minimo_cm: +h_min_cm.toFixed(1),
        espesor_constructivo_cm: h_const_cm,
        carga_propia_kgm2: +cargaPropiaKgm2.toFixed(0),
        norma: `NSR-10 Tabla C.9.5(a) — losa ${apoyo}`,
        nota: 'Verificar cargas vivas según uso y diseñar refuerzo de temperatura mínimo (ρ=0.18%).',
      };
    }

    default:
      throw new Error(`tipo_elemento no reconocido: "${tipo}". Opciones: viga_simple, columna, losa.`);
  }
}

function _req(val, nombre) {
  const n = parseFloat(val);
  if (isNaN(n) || n <= 0) throw new Error(`Parámetro "${nombre}" requerido y positivo. Recibido: ${val}`);
  return n;
}

module.exports = { nombre, descripcion, ejecutar };
