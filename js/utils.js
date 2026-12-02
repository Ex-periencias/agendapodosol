import { supabase } from './supabase-client.js';

/** Escapa caracteres HTML para prevenir XSS al interpolar en templates. */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Formatea montos numéricos como moneda MXN. */
export function formatMoney(amount) {
  const num = Number(amount || 0);
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0);
}

/** Devuelve YYYY-MM-DD en zona horaria local. */
export function toLocalDateInput(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Devuelve YYYY-MM-DDTHH:mm en zona horaria local para <input type="datetime-local">. */
export function toLocalDateTimeInput(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const datePart = toLocalDateInput(d);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${datePart}T${hh}:${mm}`;
}

/** Formatea una fecha YYYY-MM-DD o ISO a formato legible es-MX. */
export function formatDate(value) {
  if (!value) return '—';
  const str = String(value);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(str) ? new Date(`${str}T12:00:00`) : new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return d.toLocaleDateString('es-MX', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

/** Formatea fecha y hora de un TIMESTAMPTZ. */
export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('es-MX', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Formatea únicamente la hora HH:mm. */
export function formatTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Calcula límites ISO (inicio y fin en hora local convertidos a ISO UTC)
 * para filtros 'hoy', 'semana', 'mes' o 'personalizado'.
 */
export function getDateRangeBounds(preset, customStart, customEnd) {
  const now = new Date();
  let start;
  let end;

  if (preset === 'hoy') {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  } else if (preset === 'semana') {
    const dayOfWeek = now.getDay(); // 0=dom, 1=lun
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday, 0, 0, 0, 0);
    end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
  } else if (preset === 'mes') {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  } else {
    const s = customStart || toLocalDateInput(now);
    const e = customEnd || s;
    const [sy, sm, sd] = s.split('-').map(Number);
    const [ey, em, ed] = e.split('-').map(Number);
    start = new Date(sy, sm - 1, sd, 0, 0, 0, 0);
    end = new Date(ey, em - 1, ed, 23, 59, 59, 999);
  }

  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    startDate: toLocalDateInput(start),
    endDate: toLocalDateInput(end),
  };
}

/** Muestra una notificación temporal flotante. */
export function showToast(message, type = 'info', durationMs = 3800) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, durationMs);
}

/** Abre el modal global con título y contenido HTML. */
export function openModal(title, bodyHtml, { large = false, onOpen } = {}) {
  const backdrop = document.getElementById('modal-backdrop');
  const dialog = document.getElementById('modal-dialog');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');

  dialog.classList.toggle('modal-lg', Boolean(large));
  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  backdrop.classList.remove('hidden');

  if (typeof onOpen === 'function') {
    onOpen(bodyEl);
  }
}

/** Cierra el modal global y limpia su contenido. */
export function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  const bodyEl = document.getElementById('modal-body');
  backdrop.classList.add('hidden');
  bodyEl.innerHTML = '';
}

/** Traduce errores frecuentes de PostgreSQL / Supabase a mensajes claros en español. */
export function formatDbError(error, fallback = 'Ocurrió un error al procesar la solicitud.') {
  if (!error) return fallback;
  const code = error.code || '';
  const msg = error.message || '';

  if (code === '23P01' || msg.includes('no_traslape_citas')) {
    return 'El podólogo ya tiene otra cita en ese horario (traslape de citas). Selecciona otro horario o podólogo.';
  }
  if (code === '23505') {
    return 'Ya existe un registro con los mismos datos únicos (código o identificador duplicado).';
  }
  if (code === '42501' || msg.toLowerCase().includes('row-level security') || msg.toLowerCase().includes('permission denied')) {
    return 'No tienes permisos suficientes para realizar esta acción.';
  }
  return msg || fallback;
}

/** Construye URL de WhatsApp (https://wa.me/52...) para teléfonos mexicanos o internacionales. */
export function buildWhatsAppUrl(phone, text = '') {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits || String(phone).includes('*')) return null;
  const fullNumber = digits.length === 10 ? `52${digits}` : digits;
  const query = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${fullNumber}${query}`;
}

/** Construye la URL pública de confirmación/cancelación para un token de cita. */
export function buildConfirmCitaUrl(token) {
  if (!token) return '';
  const url = new URL('confirmar.html', window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('token', token);
  return url.toString();
}

/** Reemplaza variables de plantilla {paciente}, {fecha}, {hora}, {podologo}, {clinica}, {link_confirmacion}. */
export function interpolateTemplate(template, vars = {}) {
  return String(template || '')
    .replace(/\{paciente\}/g, vars.paciente ?? '')
    .replace(/\{fecha\}/g, vars.fecha ?? '')
    .replace(/\{hora\}/g, vars.hora ?? '')
    .replace(/\{podologo\}/g, vars.podologo ?? '')
    .replace(/\{clinica\}/g, vars.clinica ?? '')
    .replace(/\{link_confirmacion\}/g, vars.link_confirmacion ?? '');
}

let cachedClinicConfig = null;

/** Obtiene la configuración de la clínica (fila id=1) con caché en memoria. */
export async function getClinicConfig(forceRefresh = false) {
  if (cachedClinicConfig && !forceRefresh) return cachedClinicConfig;
  if (!supabase) return null;

  const { data } = await supabase
    .from('configuracion_clinica')
    .select('*')
    .eq('id', 1)
    .maybeSingle();

  cachedClinicConfig = data || {
    id: 1,
    nombre_clinica: 'AgendaPodoSol',
    direccion: '',
    telefono_clinica: '',
    horario_texto: '',
    plantilla_recordatorio: 'Hola {paciente}, te recordamos tu cita en {clinica} el {fecha} a las {hora} con {podologo}. Confirma o cancela tu cita aquí: {link_confirmacion}',
    plantilla_confirmacion: 'Hola {paciente}, confirmamos tu cita en {clinica} para el {fecha} a las {hora} con {podologo}.',
  };
  return cachedClinicConfig;
}

export function clearClinicConfigCache() {
  cachedClinicConfig = null;
}
