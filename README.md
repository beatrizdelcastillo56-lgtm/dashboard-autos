# Dashboard de autos usados (BMW) · Supabase + Render

Dashboard de ventas de autos usados con análisis (predicciones, tasador, costo de inventario) y gestión de datos (agregar, modificar, eliminar) sobre una base relacional en Supabase.

## Estructura

```
public/                 Sitio estático que publica Render
  index.html            Página (login + dashboard + gestión)
  css/estilos.css
  js/config.js          URL y clave publicable de Supabase (no secreta)
  js/dashboard.js       Lógica analítica original (regresión, predicciones, tasador)
  js/app.js             Acceso, roles, consultas, formularios, importación e historial
supabase/migrations/    Esquema, seguridad (RLS), funciones y catálogos
render.yaml             Despliegue en Render como sitio estático
```

## Base de datos (Supabase, proyecto `dashboard-autos`)

- **Catálogos:** `marcas`, `segmentos`, `modelos`, `combustibles`, `transmisiones`, `monedas`, `sucursales`, `proveedores`.
- **Operación:** `vehiculos`, `compras_stock`, `ventas`, `lotes_importacion`.
- **Seguridad:** `perfiles` (rol y estado de cada usuario) y `auditoria` (bitácora automática de cambios).
- **Vistas:** `v_ventas`, `v_stock`, `v_ventas_eliminadas`.
- **Funciones:** `datos_dashboard`, `anios_venta`, `guardar_venta`, `guardar_compra`, `eliminar_registro`, `importar_ventas`, `deshacer_importacion`.

### Controles
- Login obligatorio (Supabase Auth). Los usuarios nuevos entran como **Lector inactivo** hasta que un administrador los activa.
- Roles: **Administrador** (todo, incluidos catálogos, usuarios, eliminar/restaurar), **Editor** (agrega y modifica ventas, compras y proveedores; importa), **Lector** (solo consulta).
- Los permisos se aplican en la base de datos con RLS, no solo en la pantalla. Nadie puede borrar físicamente desde la app: el borrado es lógico y restaurable.
- Validaciones en la base y en los formularios: precio y costo > 0, millas ≥ 0, cilindrada 0–8, año de fabricación 1990 a año actual + 1, fechas coherentes (compra ≤ venta), VIN y placa únicos.
- Aviso (no bloqueo) si el precio de una venta se desvía más de ±40% del valor del tasador.
- Importación atómica (todo o nada), con resumen previo, detalle de filas rechazadas y opción de deshacer.

## Configuración

`public/js/config.js` contiene la URL del proyecto y la clave **publicable**. Nunca coloque la clave `service_role`/secreta en el sitio.

En Supabase → Authentication → URL Configuration, el **Site URL** y los **Redirect URLs** deben apuntar a la URL de Render para que los enlaces de confirmación y de cambio de contraseña vuelvan a la app.

## Desarrollo local

Cualquier servidor estático sirve, por ejemplo:

```
python3 -m http.server 8000 -d public
```
