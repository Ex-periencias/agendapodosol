import { createEphemeralClient, isSupabaseConfigured } from './supabase-client.js';
import {
  buildWhatsAppUrl,
  escapeHtml,
  formatDate,
  formatTime,
} from './utils.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS_BADGE = {
  agendada: { label: 'Pendiente por confirmar', cls: 'badge-info' },
  confirmada: { label: 'Confirmada', cls: 'badge-teal' },
  asistida: { label: 'Asistida', cls: 'badge-success' },
  cancelada: { label: 'Cancelada', cls: 'badge-danger' },
  no_asistio: { label: 'No asistió', cls: 'badge-warning' },
};

const contentEl = document.getElementById('confirm-content');
const clinicTitleEl = document.getElementById('confirm-clinic-name');

function renderError(message) {
  contentEl.innerHTML = `
    <div class="alert alert-danger">${escapeHtml(message)}</div>
  `;
}

function buildRescheduleButton(cita) {
  if (!cita?.clinica_telefono) {
    return `
      <p class="text-sm muted text-center" style="margin:0;">
        Comunícate con la clínica para agendar un nuevo horario.
      </p>
    `;
  }
  const msg = `Hola, cancelé mi cita del ${formatDate(cita.inicio)} a las ${formatTime(cita.inicio)} y me gustaría reagendar.`;
  const waUrl = buildWhatsAppUrl(cita.clinica_telefono, msg);
  if (!waUrl) return '';
  return `
    <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp btn-block">
      Reagendar por WhatsApp
    </a>
  `;
}

function renderCita(client, token, cita, state = {}) {
  if (cita.clinica_nombre) {
    clinicTitleEl.textContent = cita.clinica_nombre;
    document.title = `Confirmar Cita — ${cita.clinica_nombre}`;
  }

  const st = STATUS_BADGE[cita.estatus] || { label: cita.estatus, cls: 'badge-neutral' };
  const fechaTexto = formatDate(cita.inicio);
  const horaTexto = `${formatTime(cita.inicio)} - ${formatTime(cita.fin)}`;

  let feedbackHtml = '';
  let actionsHtml = '';

  if (state.errorMsg) {
    feedbackHtml += `<div class="alert alert-danger">${escapeHtml(state.errorMsg)}</div>`;
  }

  if (cita.estatus === 'cancelada') {
    feedbackHtml += `
      <div class="alert alert-warning">
        <strong>Cita cancelada, favor de reagendar.</strong>
      </div>
    `;
    actionsHtml = buildRescheduleButton(cita);
  } else if (cita.expirada || cita.estatus === 'asistida' || cita.estatus === 'no_asistio') {
    feedbackHtml += `
      <div class="alert alert-info">
        Esta cita ya concluyó o pasó de su horario programado, por lo que no puede modificarse desde este enlace.
      </div>
    `;
    if (cita.clinica_telefono) {
      const msg = `Hola, me gustaría agendar una nueva cita en ${cita.clinica_nombre || 'la clínica'}.`;
      const waUrl = buildWhatsAppUrl(cita.clinica_telefono, msg);
      if (waUrl) {
        actionsHtml = `
          <a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp btn-block">
            Contactar por WhatsApp
          </a>
        `;
      }
    }
  } else if (state.justConfirmed) {
    feedbackHtml += `
      <div class="alert alert-success">
        <strong>Cita confirmada exitosamente.</strong> Te esperamos el ${escapeHtml(fechaTexto)} a las ${escapeHtml(formatTime(cita.inicio))}.
      </div>
    `;
  } else if (cita.estatus === 'confirmada') {
    feedbackHtml += `
      <div class="alert alert-success">
        Tu cita ya se encuentra confirmada. ¡Te esperamos!
      </div>
    `;
    actionsHtml = `
      <div class="stack-sm">
        <p class="text-xs muted text-center" style="margin:0;">¿Surgió algún imprevisto?</p>
        <button type="button" id="btn-cancel-cita" class="btn btn-outline btn-block" style="color:var(--danger); border-color:#fecaca;">
          Cancelar cita
        </button>
      </div>
    `;
  } else {
    actionsHtml = `
      <div class="stack-sm">
        <p class="text-sm muted" style="margin:0;">
          Por favor confirma tu asistencia o avísanos si necesitas cancelar:
        </p>
        <div class="confirm-actions">
          <button type="button" id="btn-confirm-cita" class="btn btn-primary">
            Confirmar cita
          </button>
          <button type="button" id="btn-cancel-cita" class="btn btn-danger">
            Cancelar cita
          </button>
        </div>
      </div>
    `;
  }

  const clinicMetaParts = [];
  if (cita.clinica_direccion) clinicMetaParts.push(`<div><strong>Dirección:</strong> ${escapeHtml(cita.clinica_direccion)}</div>`);
  if (cita.clinica_horario) clinicMetaParts.push(`<div><strong>Horario:</strong> ${escapeHtml(cita.clinica_horario)}</div>`);

  contentEl.innerHTML = `
    <div class="summary-box stack-sm">
      <div class="summary-row">
        <span class="muted">Paciente:</span>
        <strong>${escapeHtml(cita.paciente_nombre || 'Paciente')}</strong>
      </div>
      <div class="summary-row">
        <span class="muted">Fecha:</span>
        <strong>${escapeHtml(fechaTexto)}</strong>
      </div>
      <div class="summary-row">
        <span class="muted">Horario:</span>
        <strong>${escapeHtml(horaTexto)}</strong>
      </div>
      <div class="summary-row">
        <span class="muted">Podólogo:</span>
        <span>${escapeHtml(cita.podologo_nombre || 'Especialista')}</span>
      </div>
      ${cita.motivo_breve ? `
        <div class="summary-row">
          <span class="muted">Motivo:</span>
          <span>${escapeHtml(cita.motivo_breve)}</span>
        </div>
      ` : ''}
      <div class="summary-row">
        <span class="muted">Estatus:</span>
        <span class="badge ${st.cls}">${escapeHtml(st.label)}</span>
      </div>
    </div>

    ${clinicMetaParts.length > 0 ? `<div class="text-xs muted stack-sm">${clinicMetaParts.join('')}</div>` : ''}

    ${feedbackHtml}
    ${actionsHtml}
  `;

  const confirmBtn = contentEl.querySelector('#btn-confirm-cita');
  const cancelBtn = contentEl.querySelector('#btn-cancel-cita');

  async function handleAction(accion) {
    if (confirmBtn) confirmBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = true;
    if (accion === 'confirmar' && confirmBtn) confirmBtn.textContent = 'Confirmando...';
    if (accion === 'cancelar' && cancelBtn) cancelBtn.textContent = 'Cancelando...';

    const { data, error } = await client.rpc('responder_cita_por_token', {
      p_token: token,
      p_accion: accion,
    });

    if (error) {
      console.error('Error al actualizar cita por token:', error);
      const codeSuffix = error.code ? ` (Código: ${error.code})` : '';
      renderCita(client, token, cita, {
        errorMsg: `No se pudo actualizar tu cita. Intenta de nuevo o comunícate con la clínica.${codeSuffix}`,
      });
      return;
    }

    if (!data?.ok) {
      if (data?.estatus) cita.estatus = data.estatus;
      renderCita(client, token, cita, {
        errorMsg: data?.code === 'already_canceled' ? null : (data?.message || 'No se pudo procesar la solicitud.'),
      });
      return;
    }

    cita.estatus = data.estatus;
    renderCita(client, token, cita, {
      justConfirmed: accion === 'confirmar',
    });
  }

  confirmBtn?.addEventListener('click', () => handleAction('confirmar'));
  cancelBtn?.addEventListener('click', () => handleAction('cancelar'));
}

async function init() {
  if (!isSupabaseConfigured()) {
    renderError('La aplicación aún no está configurada con las credenciales de Supabase.');
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const token = (params.get('token') || '').trim();

  if (!token || !UUID_REGEX.test(token)) {
    renderError('El enlace de confirmación no es válido o está incompleto.');
    return;
  }

  const client = createEphemeralClient();
  const { data, error } = await client.rpc('obtener_cita_por_token', {
    p_token: token,
  });

  if (error) {
    renderError('Ocurrió un error al consultar tu cita. Por favor intenta más tarde.');
    return;
  }

  if (!data?.found) {
    renderError('No encontramos una cita asociada a este enlace. Verifica el mensaje o comunícate con la clínica.');
    return;
  }

  renderCita(client, token, data);
}

init();
