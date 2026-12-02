-- Script de migración para confirmación/cancelación de citas vía enlace público (WhatsApp)
-- Ejecutar en el SQL Editor de tu proyecto Supabase.

-- 1. Agregar token único por cita
ALTER TABLE public.citas
  ADD COLUMN IF NOT EXISTS token_confirmacion UUID NOT NULL DEFAULT gen_random_uuid();

UPDATE public.citas
SET token_confirmacion = gen_random_uuid()
WHERE token_confirmacion IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_citas_token_confirmacion
  ON public.citas (token_confirmacion);

-- 2. RPC pública (solo lectura segura por token) para mostrar resumen al paciente
CREATE OR REPLACE FUNCTION public.obtener_cita_por_token(p_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
  v_clinica RECORD;
BEGIN
  IF p_token IS NULL THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT
    c.id,
    c.inicio,
    c.fin,
    c.estatus,
    c.motivo_breve,
    p.nombre_completo AS paciente_nombre,
    pf.nombre_completo AS podologo_nombre
  INTO v_row
  FROM public.citas c
  LEFT JOIN public.pacientes p ON p.id = c.paciente_id
  LEFT JOIN public.perfiles pf ON pf.id = c.podologo_id
  WHERE c.token_confirmacion = p_token
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT
    nombre_clinica,
    telefono_clinica,
    direccion,
    horario_texto
  INTO v_clinica
  FROM public.configuracion_clinica
  WHERE id = 1
  LIMIT 1;

  RETURN jsonb_build_object(
    'found', true,
    'inicio', v_row.inicio,
    'fin', v_row.fin,
    'estatus', v_row.estatus,
    'motivo_breve', v_row.motivo_breve,
    'paciente_nombre', COALESCE(v_row.paciente_nombre, 'Paciente'),
    'podologo_nombre', COALESCE(v_row.podologo_nombre, 'Especialista'),
    'clinica_nombre', COALESCE(v_clinica.nombre_clinica, 'AgendaPodoSol'),
    'clinica_telefono', v_clinica.telefono_clinica,
    'clinica_direccion', v_clinica.direccion,
    'clinica_horario', v_clinica.horario_texto,
    'expirada', (v_row.fin < now()),
    'puede_responder', (v_row.estatus IN ('agendada', 'confirmada') AND v_row.fin >= now())
  );
END;
$$;

-- 3. RPC pública para confirmar o cancelar la cita desde el enlace del paciente
CREATE OR REPLACE FUNCTION public.responder_cita_por_token(p_token UUID, p_accion TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cita RECORD;
  v_nuevo_estatus TEXT;
BEGIN
  IF p_token IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'invalid_token',
      'message', 'El enlace de confirmación no es válido.'
    );
  END IF;

  IF p_accion NOT IN ('confirmar', 'cancelar') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'invalid_action',
      'message', 'Acción no reconocida.'
    );
  END IF;

  SELECT id, inicio, fin, estatus
  INTO v_cita
  FROM public.citas
  WHERE token_confirmacion = p_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'not_found',
      'message', 'No se encontró una cita asociada a este enlace.'
    );
  END IF;

  IF v_cita.fin < now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'expired',
      'estatus', v_cita.estatus,
      'message', 'Esta cita ya pasó de su fecha y horario.'
    );
  END IF;

  IF v_cita.estatus IN ('asistida', 'no_asistio') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'closed',
      'estatus', v_cita.estatus,
      'message', 'Esta cita ya fue cerrada y no puede modificarse.'
    );
  END IF;

  IF v_cita.estatus = 'cancelada' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'already_canceled',
      'estatus', 'cancelada',
      'message', 'Cita cancelada, favor de reagendar.'
    );
  END IF;

  v_nuevo_estatus := CASE
    WHEN p_accion = 'confirmar' THEN 'confirmada'
    ELSE 'cancelada'
  END;

  UPDATE public.citas
  SET estatus = v_nuevo_estatus
  WHERE id = v_cita.id;

  RETURN jsonb_build_object(
    'ok', true,
    'estatus', v_nuevo_estatus
  );
END;
$$;

-- 4. Permisos de ejecución para visitantes públicos (anon) y usuarios autenticados
REVOKE ALL ON FUNCTION public.obtener_cita_por_token(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.responder_cita_por_token(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.obtener_cita_por_token(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.responder_cita_por_token(UUID, TEXT) TO anon, authenticated;
