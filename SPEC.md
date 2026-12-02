# SPEC.md — Sistema Integral de Agenda y Gestión Podológica

## 1. Objetivo y Stack Tecnológico
Construir una aplicación web SPA (Single Page Application) limpia, rápida y responsiva para la gestión integral de una clínica podológica, diseñada para operar en navegador de escritorio, tablet y móvil.

- **Frontend:** Vanilla HTML5, CSS3 (variables CSS, diseño limpio clínico en tonos blanco, azul petróleo/teal y gris suave) y Vanilla JavaScript (ES Modules, sin frameworks pesados).
- **Backend / BaaS:** Supabase (`@supabase/supabase-js` v2 vía CDN ESM).
- **Despliegue:** GitHub Pages (archivos estáticos).

## 2. Arquitectura de Archivos
- `index.html`: Layout principal (Login + Sidebar dinámico por rol + Contenedor de vistas).
- `css/styles.css`: Sistema de diseño, tablas, tarjetas, modales y estilos `@media print` para recibos.
- `js/config.js`: Constantes `SUPABASE_URL` y `SUPABASE_ANON_KEY` (archivo ignorado en Git o configurado con llaves públicas `anon`).
- `js/supabase-client.js`: Inicialización del cliente Supabase, manejo de sesión y lectura del perfil/rol actual (`public.perfiles`).
- `js/app.js`: Router hash (`#dashboard`, `#agenda`, `#pacientes`, `#historial`, `#inventario`, `#caja`, `#nomina`, `#whatsapp`, `#personal`) y control de visibilidad del menú lateral por rol.
- `js/modules/dashboard.js`: KPIs del día y alertas de stock mínimo.
- `js/modules/agenda.js`: Calendario/Lista de citas, cambio de estatus, desglose de cobro y llamada al RPC `finalizar_y_cobrar_cita`.
- `js/modules/pacientes.js`: CRUD usando la vista `v_pacientes_seguros` y botón directo de WhatsApp (solo `admin`).
- `js/modules/historial.js`: Ficha podológica, evoluciones por sesión y subida/visor de fotos en Storage (`expedientes-fotos`).
- `js/modules/inventario.js`: Catálogo de servicios y productos con semáforo de stock mínimo.
- `js/modules/caja.js`: (Solo `admin`) Ingresos por método de pago, registro de egresos/proveedores y corte por rango de fechas.
- `js/modules/nomina.js`: (Solo `admin`) Cálculo de comisiones por citas asistidas, generación e impresión de recibos.
- `js/modules/whatsapp.js`: (Solo `admin`) Configuración de datos de la clínica y plantillas de mensajes con variables.
- `js/modules/personal.js`: (Solo `admin`) Gestión de podólogos, porcentajes de comisión, sueldos base y roles.

## 3. Reglas de Seguridad y Control de Acceso (UI + RLS)
Al iniciar sesión con `supabase.auth.signInWithPassword`, consultar `public.perfiles` filtrando por `id = user.id` para obtener `{ id, nombre_completo, rol, activo }`:

- **Si `rol === 'podologo'`:**
  - Ocultar en la barra lateral y bloquear en el router los módulos: **Caja / Contabilidad** (`#caja`), **Nómina** (`#nomina`), **WhatsApp** (`#whatsapp`) y **Personal / Accesos** (`#personal`).
  - En **Pacientes** y **Agenda**, consultar siempre la vista `v_pacientes_seguros` (los teléfonos vienen enmascarados como `******1234` desde PostgreSQL) y ocultar los botones de envío directo de WhatsApp.
  - Puede ver la agenda completa de todos los podólogos, agendar/editar citas, registrar el desglose de servicios/productos de la cita y documentar el historial clínico con fotografías.
- **Si `rol === 'admin'`:**
  - Acceso total a los 9 módulos, teléfonos completos de pacientes (vía `v_pacientes_seguros` que valida `public.es_admin()`), envío de recordatorios por WhatsApp (`[https://wa.me/52](https://wa.me/52)...`), corte de caja, egresos a proveedores y emisión de recibos de nómina.

## 4. Contrato de Base de Datos (Supabase / PostgreSQL)
La base de datos ya cuenta con las siguientes tablas, vistas, funciones RPC y políticas RLS desplegadas:

- **`public.perfiles`**: `id` (UUID, FK `auth.users`), `nombre_completo`, `rol` (`'admin'` | `'podologo'`), `especialidad`, `esquema_pago` (`'comision'` | `'sueldo_base'` | `'mixto'`), `sueldo_base`, `porcentaje_comision`, `activo`.
- **`public.configuracion_clinica`**: Fila única (`id = 1`) con `nombre_clinica`, `direccion`, `telefono_clinica`, `horario_texto`, `plantilla_recordatorio`, `plantilla_confirmacion`.
- **`public.pacientes`** y **`public.v_pacientes_seguros`**:
  - Los podólogos no tienen permiso `SELECT` directo sobre `pacientes`; toda lectura en el frontend debe apuntar a `v_pacientes_seguros` (`id`, `nombre_completo`, `fecha_nacimiento`, `genero`, `telefono`, `email`, `contacto_emergencia_nombre`, `contacto_emergencia_tel`, `notas_generales`).
  - Las inserciones (`INSERT`) de nuevos pacientes se hacen sobre `public.pacientes` y deben crear inmediatamente su registro inicial en `public.fichas_podologicas` (`paciente_id`).
- **`public.fichas_podologicas`**: `paciente_id` (PK), `diabetes`, `hipertension`, `problemas_circulatorios`, `alergias`, `medicamentos_actuales`, `tipo_calzado_habitual`, `tipo_pie`, `antecedentes_podologicos`.
- **`public.evoluciones_clinicas`**: `id`, `paciente_id`, `podologo_id`, `cita_id`, `fecha_consulta`, `motivo_consulta`, `exploracion_fisica`, `diagnostico`, `tratamiento_realizado`, `indicaciones_casa`, `fotos_paths` (`TEXT[]`).
- **`public.catalogo_items`**: `id`, `codigo`, `nombre`, `tipo` (`'servicio'` | `'producto'`), `descripcion`, `precio`, `costo_unitario`, `stock_actual`, `stock_minimo`, `activo`.
- **`public.citas`** y **`public.cita_detalles`**:
  - `citas`: `id`, `paciente_id`, `podologo_id`, `inicio` (TIMESTAMPTZ), `fin` (TIMESTAMPTZ), `estatus` (`'agendada'` | `'confirmada'` | `'asistida'` | `'cancelada'` | `'no_asistio'`), `motivo_breve`, `notas_cita`, `subtotal`, `descuento`, `total`, `pagada` (BOOLEAN), `metodo_pago` (`'efectivo'` | `'tarjeta'` | `'transferencia'`). Tiene restricción `no_traslape_citas` que devuelve error de PostgreSQL (`23P01`) si el podólogo ya tiene cita en ese horario; el frontend debe capturar ese error y mostrar un aviso claro.
  - `cita_detalles`: `id`, `cita_id`, `item_id`, `cantidad`, `precio_unitario`, `descuento_linea`, `subtotal_linea`.
- **RPC `finalizar_y_cobrar_cita`**:
  - Firma: `supabase.rpc('finalizar_y_cobrar_cita', { p_cita_id, p_metodo_pago, p_descuento_global })`.
  - Ejecutar únicamente después de haber guardado los registros en `cita_detalles`. Esta función valida el stock, descuenta `stock_actual` de los productos, marca la cita como `asistida` y `pagada = true`, e inserta automáticamente el ingreso en `movimientos_caja`.
- **`public.movimientos_caja`** (Solo `admin`): `id`, `fecha`, `tipo` (`'ingreso'` | `'egreso'`), `categoria`, `concepto`, `monto`, `metodo_pago`, `cita_id`, `proveedor_beneficiario`, `registrado_por`.
- **`public.nomina_recibos`** (Solo `admin`): `id`, `podologo_id`, `periodo_inicio`, `periodo_fin`, `citas_atendidas`, `total_generado_servicios`, `monto_sueldo_base`, `monto_comisiones`, `bonos`, `deducciones`, `total_neto`, `metodo_pago`, `pagado`, `notas`.
- **Supabase Storage (`expedientes-fotos`)**: Bucket privado. Subir archivos a la ruta `{paciente_id}/{timestamp}_{nombre_limpio}` y renderizar miniaturas/visor usando `supabase.storage.from('expedientes-fotos').createSignedUrl(path, 3600)`.

## 5. Especificación Funcional por Módulo
1. **Dashboard:** Tarjetas con citas programadas hoy, citas asistidas, alertas de productos con `stock_actual <= stock_minimo` y (solo si es `admin`) ingresos del día desglosados en Efectivo, Tarjeta y Transferencia.
2. **Citas / Agenda:** Filtro por fecha (Hoy, Semana, Fecha específica) y filtro por podólogo. Modal para crear/editar cita. Modal de "Atención y Cobro": agregar ítems de `catalogo_items`, aplicar descuento global, elegir `metodo_pago` (`efectivo`, `tarjeta`, `transferencia`) y ejecutar `finalizar_y_cobrar_cita`.
3. **Pacientes:** Buscador instantáneo por nombre, alta/edición de paciente y acceso directo a su expediente clínico.
4. **Historial Clínico:** Pestañas dentro del expediente del paciente:
   - *Ficha Podológica:* Formulario de antecedentes médicos, alergias, calzado habitual y tipo de pie.
   - *Evoluciones y Fotos:* Línea de tiempo de consultas previas + formulario de nueva nota clínica con carga múltiple de fotografías hacia Storage.
5. **Inventario y Servicios:** Pestañas separadas para Servicios y Productos. Semáforo visual rojo cuando `stock_actual <= stock_minimo`. Solo el `admin` puede crear, editar precios o ajustar stock.
6. **Contabilidad / Caja (Solo Admin):** Filtro por periodo (Hoy, Esta Semana, Este Mes, Rango personalizado). Resumen en tarjetas: Total Ingresos (desglosado por Efectivo, Tarjeta, Transferencia), Total Egresos y Balance Neto. Botón "+ Registrar Egreso / Pago a Proveedor".
7. **Personal y Nómina (Solo Admin):** Administración de perfiles de podólogos (nombre, especialidad, esquema de pago, sueldo base y % comisión). Generador de recibo de nómina: selecciona podólogo y rango de fechas, calcula automáticamente citas `asistida` y total generado en ese periodo, guarda en `nomina_recibos` (con checkbox opcional para registrar el egreso en `movimientos_caja`) y abre vista limpia lista para imprimir (`window.print()`).
8. **WhatsApp (Solo Admin):** Editor de `configuracion_clinica` para personalizar datos del consultorio y plantillas con etiquetas `{paciente}`, `{fecha}`, `{hora}`, `{podologo}`, `{clinica}`.

## 6. Configuración de Credenciales (`js/config.js`)
El proyecto debe incluir un archivo `js/config.example.js` con la plantilla y leer `js/config.js`:
```js
export const SUPABASE_URL = 'REEMPLAZAR_CON_URL_DE_PROYECTO_SUPABASE';
export const SUPABASE_ANON_KEY = 'REEMPLAZAR_CON_ANON_KEY_DE_SUPABASE';
```