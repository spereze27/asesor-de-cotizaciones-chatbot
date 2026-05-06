/**
 * tests/tools.test.js
 * Tests unitarios para las herramientas de cálculo deterministas.
 * Ejecutar con: npm test
 */

'use strict';

const hvac        = require('../src/tools/hvac');
const electrico   = require('../src/tools/electrico');
const estructural = require('../src/tools/estructural');
const hidraulico  = require('../src/tools/hidraulico');

// ── HVAC ──────────────────────────────────────────────────────────────────────
describe('Tool: HVAC', () => {
  test('caso base: oficina 50m² exposición media 4 personas', async () => {
    const r = await hvac.ejecutar({
      area_m2: 50, exposicion_solar: 'media', num_ocupantes: 4, num_equipos: 3, tipo_uso: 'comercial',
    });
    expect(r.btu_calculado).toBeGreaterThan(0);
    expect(r.btu_recomendado).toBeGreaterThanOrEqual(r.btu_calculado);
    expect([9000,12000,18000,24000,30000,36000,48000,60000]).toContain(r.btu_recomendado);
    console.log('HVAC 50m² comercial:', r.categoria_equipo, '—', r.nota);
  });

  test('habitación pequeña 15m² baja exposición 1 persona', async () => {
    const r = await hvac.ejecutar({
      area_m2: 15, exposicion_solar: 'baja', num_ocupantes: 1, num_equipos: 1,
    });
    expect(r.btu_recomendado).toBeLessThanOrEqual(12000);
  });

  test('exposición solar alta aumenta el BTU', async () => {
    const rAlta = await hvac.ejecutar({ area_m2: 40, exposicion_solar: 'alta',  num_ocupantes: 2 });
    const rBaja = await hvac.ejecutar({ area_m2: 40, exposicion_solar: 'baja',  num_ocupantes: 2 });
    expect(rAlta.btu_calculado).toBeGreaterThan(rBaja.btu_calculado);
  });

  test('lanza error si area_m2 es inválido', async () => {
    await expect(hvac.ejecutar({ area_m2: -10, exposicion_solar: 'media', num_ocupantes: 2 }))
      .rejects.toThrow('area_m2');
  });
});

// ── Eléctrico ─────────────────────────────────────────────────────────────────
describe('Tool: Eléctrico', () => {
  test('corriente: 2000W a 220V FP=0.9', async () => {
    const r = await electrico.ejecutar({
      tipo_calculo: 'corriente', potencia_w: 2000, voltaje_v: 220, factor_potencia: 0.9,
    });
    expect(r.corriente_calculada_A).toBeCloseTo(10.1, 0);
    expect(r.calibre_recomendado).toBeDefined();
    console.log('Eléctrico 2000W:', r.corriente_calculada_A, 'A →', r.calibre_recomendado);
  });

  test('calibre: 35A requiere al menos 8 AWG', async () => {
    const r = await electrico.ejecutar({ tipo_calculo: 'calibre', corriente_a: 35, voltaje_v: 220 });
    expect(r.calibre_recomendado).toBe('8 AWG');
  });

  test('caída de tensión 50m 15A 220V', async () => {
    const r = await electrico.ejecutar({
      tipo_calculo: 'caida', corriente_a: 15, voltaje_v: 220, distancia_m: 50,
    });
    expect(r.porcentaje_caida).toBeGreaterThan(0);
    console.log('Caída tensión:', r.porcentaje_caida, '% →', r.recomendacion);
  });
});

// ── Estructural ───────────────────────────────────────────────────────────────
describe('Tool: Estructural', () => {
  test('viga simple 6m 500kg/m concreto', async () => {
    const r = await estructural.ejecutar({
      tipo_elemento: 'viga_simple', longitud_m: 6, carga_kg: 500, material: 'concreto',
    });
    expect(r.momento_maximo_kNm).toBeGreaterThan(0);
    expect(r.altura_minima_cm).toBeGreaterThan(0);
    console.log('Viga 6m: M=', r.momento_maximo_kNm, 'kNm, h_min=', r.altura_minima_cm, 'cm');
  });

  test('losa continua 4m', async () => {
    const r = await estructural.ejecutar({
      tipo_elemento: 'losa', longitud_m: 4, carga_kg: 300, material: 'concreto', tipo_apoyo: 'continua',
    });
    expect(r.espesor_constructivo_cm).toBeGreaterThan(0);
  });
});

// ── Hidráulico ────────────────────────────────────────────────────────────────
describe('Tool: Hidráulico', () => {
  test('0.5 L/s en tubería PVC 20m', async () => {
    const r = await hidraulico.ejecutar({
      caudal_lps: 0.5, longitud_m: 20, desnivel_m: 5, material_tubo: 'pvc',
    });
    expect(r.diametro.comercial).toBeDefined();
    expect(r.perdida_carga.hf_m).toBeGreaterThan(0);
    console.log('Hidráulico 0.5 L/s:', r.diametro.comercial, 'V=', r.diametro.velocidad_real_ms, 'm/s');
  });
});
