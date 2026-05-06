import pandas as pd
import numpy as np
import random
import re

print("🏗️ Generando base de datos dummy de materiales y proveedores...\n")
random.seed(42) # Para obtener siempre los mismos resultados de prueba

# 1. Catálogo maestro de materiales
materiales = [
    'Cemento Gris Tipo 1 (50kg)', 'Varilla Corrugada 1/2 pulgada', 
    'Ladrillo Prensado Estructural', 'Arena de Río (m3)', 
    'Tubería PVC Presión 2 pulgadas', 'Pintura Blanca Coraza (5 Gal)',
    'Cable de Cobre THHN Calibre 12', 'Listón de Madera Pino Inmunizado', 
    'Teja Termoacústica (3m)', 'Estuco Plástico (25kg)'
]

ciudades = ['Bogotá', 'Medellín', 'Cali', 'Barranquilla', 'Bucaramanga']
prefijos = ['Ferretería', 'Materiales', 'Distribuidora', 'Aceros', 'Cementos', 'Suministros']
sufijos = ['del Valle SAS', 'Antioquia LTDA', 'Caribe', 'El Constructor', 'Global SAS', 'Nacional']

# 2. Generar Proveedores
proveedores = []
for i in range(1, 16): # 15 proveedores dummy
    nombre = f"{random.choice(prefijos)} {random.choice(sufijos)}"
    email_dominio = re.sub(r'[^a-z]', '', nombre.split()[0].lower() + nombre.split()[1].lower())
    
    proveedores.append({
        'id_proveedor': f'PRV-{str(i).zfill(3)}',
        'razon_social': nombre,
        'ciudad_base': random.choice(ciudades),
        'telefono_contacto': f"573{random.randint(0,2)}{random.randint(1000000, 9999999)}",
        'email_contacto': f"ventas@{email_dominio}.com.co",
        'calificacion': round(random.uniform(3.8, 5.0), 1)
    })

df_proveedores = pd.DataFrame(proveedores)

# 3. Generar Catálogo de Precios (Relación Proveedor - Material)
catalogo = []
for index, prov in df_proveedores.iterrows():
    # Cada proveedor vende entre 4 y 7 materiales aleatorios
    mats_vendidos = random.sample(materiales, random.randint(4, 7))
    for mat in mats_vendidos:
        # Precios aleatorios redondeados
        precio = round(random.uniform(15000, 180000), -2)
        catalogo.append({
            'id_proveedor': prov['id_proveedor'],
            'nombre_material': mat,
            'precio_cop': precio,
            'stock_disponible': random.randint(50, 1000),
            'tiempo_entrega_dias': random.randint(1, 5)
        })

df_catalogo = pd.DataFrame(catalogo)

# 4. Vista consolidada para el Agente (JOIN)
df_vista_bot = pd.merge(df_catalogo, df_proveedores, on='id_proveedor')

# Reordenamos las columnas para mayor claridad
df_vista_bot = df_vista_bot[[
    'nombre_material', 'precio_cop', 'stock_disponible', 'tiempo_entrega_dias', 
    'razon_social', 'ciudad_base', 'telefono_contacto', 'email_contacto', 'calificacion'
]]

# Mostramos una muestra
print("🤖 --- MUESTRA DE LA BASE DE DATOS DUMMY (Lo que verá el Bot) ---")
print(df_vista_bot.head())

# (Opcional) Exportar a CSV para subir a BigQuery
# df_vista_bot.to_csv("catalogo_proveedores_dummy.csv", index=False)