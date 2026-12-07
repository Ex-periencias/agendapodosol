import { supabase, isAdmin, getCurrentProfile } from '../supabase-client.js';
import {
  WHATSAPP_TEMPLATE_CATALOG,
  buildWhatsAppMessageForCita,
  buildWhatsAppUrl,
  closeModal,
  escapeHtml,
  formatDate,
  formatDateTime,
  formatDbError,
  formatMoney,
  formatTime,
  getClinicConfig,
  getDateRangeBounds,
  openModal,
  showToast,
  toLocalDateInput,
  toLocalDateTimeInput,
} from '../utils.js';

const STATUS_MAP = {
  agendada: { label: 'Agendada', cls: 'badge-info', icon: '◷' },
  confirmada: { label: 'Confirmada', cls: 'badge-teal', icon: '✓' },
  asistida: { label: 'Asistida', cls: 'badge-success', icon: '✓' },
  cancelada: { label: 'Cancelada', cls: 'badge-danger', icon: '✕' },
  no_asistio: { label: 'No asistió', cls: 'badge-warning', icon: '!' },
};

const POD_COLORS = [
  '#f4a2a8',
  '#0f766e',
  '#0284c7',
  '#8b5cf6',
  '#d97706',
  '#16a34a',
  '#e11d48',
];

const START_HOUR = 8;
const END_HOUR = 21; // Última franja visible: 20:30

const state = {
  viewMode: 'dia', // 'dia' (timeline 30 min) | 'lista' (tabla / semana)
  datePreset: 'hoy',
  specificDate: toLocalDateInput(),
  podologoId: 'todos',
};

function shiftLocalDate(yyyyMmDd, deltaDays) {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return toLocalDateInput(dt);
}

function formatDayBarLabel(yyyyMmDd) {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  const dd = String(d).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  const weekday = dt.toLocaleDateString('es-MX', { weekday: 'long' });
  return `${dd}/${mm}/${y} ${weekday}`;
}

function formatMinutesLabel(totalMins) {
  const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const mm = String(totalMins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function buildSlotDate(yyyyMmDd, totalMins) {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(totalMins / 60), totalMins % 60, 0, 0);
}

export async function renderAgenda(container) {
  const admin = isAdmin();
  const currentProfile = getCurrentProfile();

  const [pacRes, perfRes, catRes] = await Promise.all([
    supabase
      .from('v_pacientes_seguros')
      .select('id, nombre_completo, telefono')
      .order('nombre_completo', { ascending: true }),
    supabase
      .from('perfiles')
      .select('id, nombre_completo, rol, activo')
      .eq('activo', true)
      .order('nombre_completo', { ascending: true }),
    supabase
      .from('catalogo_items')
      .select('id, codigo, nombre, tipo, precio, stock_actual, activo')
      .eq('activo', true)
      .order('tipo', { ascending: true })
      .order('nombre', { ascending: true }),
  ]);

  if (pacRes.error) throw pacRes.error;
  if (perfRes.error) throw perfRes.error;

  const pacientes = pacRes.data || [];
  const podologos = perfRes.data || [];
  const catalogo = catRes.data || [];
  const clinicConfig = admin ? await getClinicConfig() : null;

  const pacientesMap = new Map(pacientes.map((p) => [p.id, p]));
  const podologosMap = new Map(podologos.map((p) => [p.id, p]));
  const podColorMap = new Map(
    podologos.map((p, idx) => [p.id, POD_COLORS[idx % POD_COLORS.length]])
  );

  function canSendWhatsApp(cita) {
    if (!admin) return false;
    const pac = pacientesMap.get(cita.paciente_id);
    return Boolean(buildWhatsAppUrl(pac?.telefono));
  }

  function getDefaultWhatsAppKey(cita) {
    if (cita.estatus === 'confirmada') return 'cita_confirmada';
    if (cita.estatus === 'cancelada') return 'cancelacion';
    if (cita.estatus === 'no_asistio') return 'no_confirmo';
    return 'solicitud_confirmacion';
  }

  function openWhatsAppSelectorModal(cita, { fromDetailModal = false } = {}) {
    const pac = pacientesMap.get(cita.paciente_id);
    const pod = podologosMap.get(cita.podologo_id);
    if (!admin || !pac?.telefono || !buildWhatsAppUrl(pac.telefono)) {
      showToast('El paciente no tiene un número de teléfono válido para WhatsApp.', 'warning');
      return;
    }

    const groups = new Map();
    for (const item of WHATSAPP_TEMPLATE_CATALOG) {
      if (!groups.has(item.category)) groups.set(item.category, []);
      groups.get(item.category).push(item);
    }

    let selectedKey = getDefaultWhatsAppKey(cita);
    const initialMsg = buildWhatsAppMessageForCita({
      config: clinicConfig,
      key: selectedKey,
      paciente: pac,
      podologo: pod,
      cita,
    });
    const initialHref = buildWhatsAppUrl(pac.telefono, initialMsg) || '#';

    openModal(
      `Enviar WhatsApp — ${pac.nombre_completo}`,
      `
        <div class="stack-md">
          <div class="summary-box" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem;">
            <div>
              <strong>${escapeHtml(pac.nombre_completo)}</strong>
              <span class="text-sm muted">(${escapeHtml(pac.telefono)})</span>
            </div>
            <div class="text-xs muted">
              ${escapeHtml(formatDate(cita.inicio))} · ${escapeHtml(formatTime(cita.inicio))}
            </div>
          </div>

          <div class="stack-sm">
            ${Array.from(groups.entries()).map(([category, items]) => `
              <div class="wa-category-group">
                <div class="wa-category-title">${escapeHtml(category)}</div>
                <div class="wa-options-grid">
                  ${items.map((item) => `
                    <button
                      type="button"
                      class="btn btn-outline btn-sm wa-option-btn ${item.key === selectedKey ? 'active' : ''}"
                      data-key="${escapeHtml(item.key)}"
                    >
                      ${escapeHtml(item.label)}
                    </button>
                  `).join('')}
                </div>
              </div>
            `).join('')}
          </div>

          <div class="form-group">
            <label for="wa-msg-editor">Mensaje a enviar (puedes ajustarlo antes de abrir WhatsApp)</label>
            <textarea id="wa-msg-editor" rows="5">${escapeHtml(initialMsg)}</textarea>
          </div>

          <div class="modal-footer">
            ${fromDetailModal
              ? '<button type="button" class="btn btn-outline" id="wa-back-btn">Volver a la cita</button>'
              : '<button type="button" class="btn btn-outline" id="wa-close-btn">Cerrar</button>'
            }
            <a id="wa-send-anchor" href="${initialHref}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp">
              Enviar por WhatsApp
            </a>
          </div>
        </div>
      `,
      {
        large: true,
        onOpen: (body) => {
          const msgEl = body.querySelector('#wa-msg-editor');
          const sendAnchor = body.querySelector('#wa-send-anchor');
          const optionBtns = body.querySelectorAll('.wa-option-btn');

          function syncSendLink() {
            const href = buildWhatsAppUrl(pac.telefono, msgEl.value.trim());
            sendAnchor.setAttribute('href', href || '#');
          }

          optionBtns.forEach((btn) => {
            btn.addEventListener('click', () => {
              selectedKey = btn.dataset.key;
              optionBtns.forEach((b) => b.classList.toggle('active', b === btn));
              msgEl.value = buildWhatsAppMessageForCita({
                config: clinicConfig,
                key: selectedKey,
                paciente: pac,
                podologo: pod,
                cita,
              });
              syncSendLink();
            });
          });

          msgEl.addEventListener('input', syncSendLink);

          body.querySelector('#wa-back-btn')?.addEventListener('click', () => {
            openCitaDetailModal(cita);
          });
          body.querySelector('#wa-close-btn')?.addEventListener('click', closeModal);
        },
      }
    );
  }

  async function loadAndRender() {
    if (state.viewMode === 'dia') {
      await loadAndRenderDayTimeline();
    } else {
      await loadAndRenderList();
    }
  }

  async function loadAndRenderDayTimeline() {
    const bounds = getDateRangeBounds('personalizado', state.specificDate, state.specificDate);

    let query = supabase
      .from('citas')
      .select('*')
      .gte('inicio', bounds.startIso)
      .lte('inicio', bounds.endIso)
      .order('inicio', { ascending: true });

    if (state.podologoId !== 'todos') {
      query = query.eq('podologo_id', state.podologoId);
    }

    const { data: citas, error } = await query;
    const slotsContainer = container.querySelector('#agenda-timeline');
    if (error) {
      showToast(formatDbError(error), 'danger');
      if (slotsContainer) {
        slotsContainer.innerHTML = `<div class="empty-state">No se pudieron cargar las citas.</div>`;
      }
      return;
    }

    const citasList = citas || [];
    const enriched = citasList.map((c) => {
      const startDt = new Date(c.inicio);
      const endDt = new Date(c.fin);
      const startMin = startDt.getHours() * 60 + startDt.getMinutes();
      const endMin = Math.max(startMin + 30, endDt.getHours() * 60 + endDt.getMinutes());
      const slotStartMin = Math.floor(startMin / 30) * 30;
      const spanSlots = Math.max(1, Math.ceil((endMin - slotStartMin) / 30));
      return { cita: c, startMin, endMin, slotStartMin, spanSlots };
    });

    // Detectar traslapes activos en el mismo rango horario
    const activeItems = enriched.filter((e) => e.cita.estatus !== 'cancelada');
    const overlappingIds = new Set();
    for (let i = 0; i < activeItems.length; i++) {
      for (let j = i + 1; j < activeItems.length; j++) {
        if (activeItems[i].startMin < activeItems[j].endMin && activeItems[j].startMin < activeItems[i].endMin) {
          overlappingIds.add(activeItems[i].cita.id);
          overlappingIds.add(activeItems[j].cita.id);
        }
      }
    }

    let minTimeline = START_HOUR * 60;
    let maxTimeline = (END_HOUR - 1) * 60 + 30; // 20:30
    for (const item of enriched) {
      if (item.slotStartMin < minTimeline) minTimeline = item.slotStartMin;
      const lastSlot = item.slotStartMin + (item.spanSlots - 1) * 30;
      if (lastSlot > maxTimeline) maxTimeline = Math.min(23 * 60 + 30, lastSlot);
    }

    const bySlotStart = new Map();
    for (const item of enriched) {
      if (!bySlotStart.has(item.slotStartMin)) bySlotStart.set(item.slotStartMin, []);
      bySlotStart.get(item.slotStartMin).push(item);
    }

    const coveredSlots = new Set();
    const rowsHtml = [];

    for (let min = minTimeline; min <= maxTimeline; min += 30) {
      const startingHere = bySlotStart.get(min) || [];

      if (startingHere.length > 0) {
        for (const item of startingHere) {
          const { cita, spanSlots } = item;
          for (let k = 1; k < spanSlots; k++) {
            coveredSlots.add(min + k * 30);
          }

          const pac = pacientesMap.get(cita.paciente_id);
          const pod = podologosMap.get(cita.podologo_id);
          const st = STATUS_MAP[cita.estatus] || { label: cita.estatus, cls: 'badge-neutral', icon: '•' };
          const podColor = podColorMap.get(cita.podologo_id) || '#0f766e';
          const isOverlap = overlappingIds.has(cita.id);
          const isCancelled = cita.estatus === 'cancelada';
          const showDoubleCheck = cita.estatus === 'confirmada' || cita.estatus === 'asistida';

          const timeLabels = [];
          for (let k = 0; k < spanSlots; k++) {
            const label = formatMinutesLabel(min + k * 30);
            timeLabels.push(
              k === 0
                ? `<span>${label}</span>`
                : `<span class="slot-subtime">${label}</span>`
            );
          }

          rowsHtml.push(`
            <div class="slot-row slot-appt ${isOverlap ? 'is-overlap' : ''} ${isCancelled ? 'is-cancelled' : ''}" data-cita-id="${escapeHtml(cita.id)}">
              <div class="slot-time-col">${timeLabels.join('')}</div>
              <div class="slot-appt-body">
                <div class="slot-appt-info">
                  <div class="slot-patient-line">
                    ${showDoubleCheck ? '<span class="slot-double-check" title="Confirmada / Asistida">✓✓</span>' : ''}
                    <span class="slot-patient-name">${escapeHtml(pac?.nombre_completo || 'Paciente')}</span>
                    ${cita.pagada ? `<span class="badge badge-success">Pagada · ${formatMoney(cita.total)}</span>` : ''}
                  </div>
                  <div class="slot-podologo-line">
                    <span class="pod-dot" style="background:${podColor};"></span>
                    <span style="font-style:italic;">${escapeHtml(pod?.nombre_completo || 'Sin podólogo')}</span>
                    ${cita.motivo_breve ? `<span>· ${escapeHtml(cita.motivo_breve)}</span>` : ''}
                  </div>
                </div>
                <div class="slot-status-side">
                  <span class="badge ${st.cls} slot-status-label">${escapeHtml(st.label)}</span>
                  <span class="status-circle st-${escapeHtml(cita.estatus)}" title="${escapeHtml(st.label)}">${st.icon}</span>
                </div>
              </div>
            </div>
          `);
        }
      } else if (!coveredSlots.has(min)) {
        const timeStr = formatMinutesLabel(min);
        rowsHtml.push(`
          <div class="slot-row slot-free" data-slot-min="${min}" title="Clic para agendar a las ${timeStr}">
            <div class="slot-time-col">${timeStr}</div>
            <div class="slot-free-body">
              <span class="slot-free-hint">+ Agendar a las ${timeStr}</span>
            </div>
          </div>
        `);
      }
    }

    slotsContainer.innerHTML = rowsHtml.join('');

    slotsContainer.querySelectorAll('.slot-free').forEach((row) => {
      row.addEventListener('click', () => {
        const min = Number(row.dataset.slotMin);
        const startDate = buildSlotDate(state.specificDate, min);
        openCitaModal(null, startDate);
      });
    });

    slotsContainer.querySelectorAll('.slot-appt').forEach((row) => {
      row.addEventListener('click', () => {
        const cita = citasList.find((c) => c.id === row.dataset.citaId);
        if (cita) openCitaDetailModal(cita);
      });
    });
  }

  async function loadAndRenderList() {
    const bounds =
      state.datePreset === 'fecha'
        ? getDateRangeBounds('personalizado', state.specificDate, state.specificDate)
        : getDateRangeBounds(state.datePreset);

    let query = supabase
      .from('citas')
      .select('*')
      .gte('inicio', bounds.startIso)
      .lte('inicio', bounds.endIso)
      .order('inicio', { ascending: true });

    if (state.podologoId !== 'todos') {
      query = query.eq('podologo_id', state.podologoId);
    }

    const { data: citas, error } = await query;
    if (error) {
      showToast(formatDbError(error), 'danger');
      return;
    }

    const tbodyEl = container.querySelector('#agenda-tbody');
    if (!citas || citas.length === 0) {
      tbodyEl.innerHTML = `
        <tr>
          <td colspan="7" class="empty-state">No hay citas para los filtros seleccionados.</td>
        </tr>
      `;
      return;
    }

    tbodyEl.innerHTML = citas.map((cita) => {
      const pac = pacientesMap.get(cita.paciente_id);
      const pod = podologosMap.get(cita.podologo_id);
      const st = STATUS_MAP[cita.estatus] || { label: cita.estatus, cls: 'badge-neutral' };
      const showWa = canSendWhatsApp(cita);

      return `
        <tr data-cita-id="${escapeHtml(cita.id)}">
          <td>
            <div class="font-bold">${escapeHtml(formatDate(cita.inicio))}</div>
            <div class="text-xs muted">${escapeHtml(formatTime(cita.inicio))} - ${escapeHtml(formatTime(cita.fin))}</div>
          </td>
          <td>
            <div class="font-bold">${escapeHtml(pac?.nombre_completo || 'Paciente')}</div>
            <div class="text-xs muted">${escapeHtml(pac?.telefono || '')}</div>
          </td>
          <td>${escapeHtml(pod?.nombre_completo || '—')}</td>
          <td>${escapeHtml(cita.motivo_breve || '—')}</td>
          <td>
            <span class="badge ${st.cls}">${escapeHtml(st.label)}</span>
          </td>
          <td>
            ${cita.pagada
              ? `<span class="badge badge-success">Pagada (${formatMoney(cita.total)})</span>`
              : `<span class="text-xs muted">${Number(cita.total) > 0 ? formatMoney(cita.total) : 'Pendiente'}</span>`
            }
          </td>
          <td>
            <div class="actions-cell">
              <button type="button" class="btn btn-primary btn-sm btn-cobrar" data-id="${escapeHtml(cita.id)}">
                ${cita.pagada ? 'Ver Cobro' : 'Atender / Cobrar'}
              </button>
              <button type="button" class="btn btn-outline btn-sm btn-editar" data-id="${escapeHtml(cita.id)}">Editar</button>
              <a href="#historial?paciente=${encodeURIComponent(cita.paciente_id)}" class="btn btn-outline btn-sm">Expediente</a>
              ${showWa ? `<button type="button" class="btn btn-whatsapp btn-sm btn-whatsapp-cita" data-id="${escapeHtml(cita.id)}" title="Enviar WhatsApp">WhatsApp</button>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbodyEl.querySelectorAll('.btn-editar').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cita = citas.find((c) => c.id === btn.dataset.id);
        if (cita) openCitaModal(cita);
      });
    });

    tbodyEl.querySelectorAll('.btn-cobrar').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cita = citas.find((c) => c.id === btn.dataset.id);
        if (cita) openCobroModal(cita);
      });
    });

    tbodyEl.querySelectorAll('.btn-whatsapp-cita').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cita = citas.find((c) => c.id === btn.dataset.id);
        if (cita) openWhatsAppSelectorModal(cita, { fromDetailModal: false });
      });
    });
  }

  function openCitaDetailModal(cita) {
    const pac = pacientesMap.get(cita.paciente_id);
    const pod = podologosMap.get(cita.podologo_id);
    const st = STATUS_MAP[cita.estatus] || { label: cita.estatus, cls: 'badge-neutral' };
    const showWa = canSendWhatsApp(cita);

    openModal(
      `Cita — ${pac?.nombre_completo || 'Paciente'}`,
      `
        <div class="stack-md">
          <div class="summary-box stack-sm">
            <div class="summary-row">
              <span class="muted">Paciente:</span>
              <strong>${escapeHtml(pac?.nombre_completo || 'Paciente')} ${pac?.telefono ? `(${escapeHtml(pac.telefono)})` : ''}</strong>
            </div>
            <div class="summary-row">
              <span class="muted">Podólogo:</span>
              <span>${escapeHtml(pod?.nombre_completo || '—')}</span>
            </div>
            <div class="summary-row">
              <span class="muted">Horario:</span>
              <span>${escapeHtml(formatDate(cita.inicio))} · ${escapeHtml(formatTime(cita.inicio))} - ${escapeHtml(formatTime(cita.fin))}</span>
            </div>
            <div class="summary-row">
              <span class="muted">Estatus:</span>
              <span class="badge ${st.cls}">${escapeHtml(st.label)}</span>
            </div>
            <div class="summary-row">
              <span class="muted">Cobro:</span>
              <span>${cita.pagada ? `<span class="badge badge-success">Pagada (${formatMoney(cita.total)})</span>` : 'Pendiente'}</span>
            </div>
            ${cita.motivo_breve ? `
              <div class="summary-row">
                <span class="muted">Motivo:</span>
                <span>${escapeHtml(cita.motivo_breve)}</span>
              </div>
            ` : ''}
            ${cita.notas_cita ? `
              <div class="text-sm muted" style="padding-top:0.35rem; border-top:1px solid var(--border);">
                <strong>Notas:</strong> ${escapeHtml(cita.notas_cita)}
              </div>
            ` : ''}
          </div>

          ${!cita.pagada ? `
            <div class="actions-cell">
              <span class="text-xs muted" style="align-self:center;">Cambio rápido:</span>
              ${cita.estatus !== 'confirmada' ? '<button type="button" class="btn btn-outline btn-sm quick-status" data-status="confirmada">Confirmar</button>' : ''}
              ${cita.estatus !== 'no_asistio' ? '<button type="button" class="btn btn-outline btn-sm quick-status" data-status="no_asistio">No asistió</button>' : ''}
              ${cita.estatus !== 'cancelada' ? '<button type="button" class="btn btn-outline btn-sm quick-status" data-status="cancelada">Cancelar cita</button>' : ''}
            </div>
          ` : ''}

          <div class="modal-footer">
            <a href="#historial?paciente=${encodeURIComponent(cita.paciente_id)}" class="btn btn-outline" id="det-expediente-btn">Expediente</a>
            ${showWa ? '<button type="button" class="btn btn-whatsapp" id="det-whatsapp-btn">WhatsApp</button>' : ''}
            <button type="button" class="btn btn-outline" id="det-edit-btn">Editar</button>
            <button type="button" class="btn btn-primary" id="det-cobro-btn">
              ${cita.pagada ? 'Ver Cobro' : 'Atender / Cobrar'}
            </button>
          </div>
        </div>
      `,
      {
        onOpen: (body) => {
          body.querySelector('#det-expediente-btn').addEventListener('click', closeModal);
          body.querySelector('#det-whatsapp-btn')?.addEventListener('click', () => {
            openWhatsAppSelectorModal(cita, { fromDetailModal: true });
          });
          body.querySelector('#det-edit-btn').addEventListener('click', () => {
            closeModal();
            openCitaModal(cita);
          });
          body.querySelector('#det-cobro-btn').addEventListener('click', () => {
            closeModal();
            openCobroModal(cita);
          });

          body.querySelectorAll('.quick-status').forEach((btn) => {
            btn.addEventListener('click', async () => {
              btn.disabled = true;
              const newStatus = btn.dataset.status;
              const { error } = await supabase
                .from('citas')
                .update({ estatus: newStatus })
                .eq('id', cita.id);
              if (error) {
                showToast(formatDbError(error), 'danger');
                btn.disabled = false;
                return;
              }
              showToast(`Cita marcada como ${STATUS_MAP[newStatus]?.label || newStatus}.`, 'success');
              closeModal();
              await loadAndRender();
            });
          });
        },
      }
    );
  }

  function openCitaModal(cita = null, presetStartDate = null) {
    const isEdit = Boolean(cita);
    let defaultStart;
    if (cita) {
      defaultStart = new Date(cita.inicio);
    } else if (presetStartDate instanceof Date) {
      defaultStart = new Date(presetStartDate);
    } else {
      defaultStart = new Date();
      defaultStart.setMinutes(0, 0, 0);
      defaultStart.setHours(defaultStart.getHours() + 1);
    }

    const defaultDurationMins = presetStartDate ? 30 : 45;
    const defaultEnd = cita
      ? new Date(cita.fin)
      : new Date(defaultStart.getTime() + defaultDurationMins * 60000);

    const selectedPodId = cita
      ? cita.podologo_id
      : state.podologoId !== 'todos'
        ? state.podologoId
        : currentProfile?.id;

    openModal(
      isEdit ? 'Editar Cita' : 'Nueva Cita',
      `
        <form id="cita-form" class="stack-md">
          <div id="cita-modal-error" class="alert alert-danger hidden"></div>

          <div class="grid-2">
            <div class="form-group">
              <label for="cita-paciente">Paciente *</label>
              <select id="cita-paciente" required>
                <option value="">Selecciona un paciente...</option>
                ${pacientes.map((p) => `
                  <option value="${escapeHtml(p.id)}" ${cita?.paciente_id === p.id ? 'selected' : ''}>
                    ${escapeHtml(p.nombre_completo)} ${p.telefono ? `(${escapeHtml(p.telefono)})` : ''}
                  </option>
                `).join('')}
              </select>
            </div>

            <div class="form-group">
              <label for="cita-podologo">Podólogo *</label>
              <select id="cita-podologo" required>
                <option value="">Selecciona un podólogo...</option>
                ${podologos.map((p) => `
                  <option value="${escapeHtml(p.id)}" ${selectedPodId === p.id ? 'selected' : ''}>
                    ${escapeHtml(p.nombre_completo)}
                  </option>
                `).join('')}
              </select>
            </div>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="cita-inicio">Inicio *</label>
              <input type="datetime-local" id="cita-inicio" required value="${toLocalDateTimeInput(defaultStart)}" />
            </div>
            <div class="form-group">
              <label for="cita-fin">Fin *</label>
              <input type="datetime-local" id="cita-fin" required value="${toLocalDateTimeInput(defaultEnd)}" />
            </div>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="cita-estatus">Estatus</label>
              <select id="cita-estatus">
                ${Object.entries(STATUS_MAP).map(([val, meta]) => `
                  <option value="${val}" ${(cita?.estatus || 'agendada') === val ? 'selected' : ''}>
                    ${escapeHtml(meta.label)}
                  </option>
                `).join('')}
              </select>
            </div>
            <div class="form-group">
              <label for="cita-motivo">Motivo breve</label>
              <input type="text" id="cita-motivo" value="${escapeHtml(cita?.motivo_breve || '')}" placeholder="Ej. Quiropodia general, uña encarnada" />
            </div>
          </div>

          <div class="form-group">
            <label for="cita-notas">Notas de la cita</label>
            <textarea id="cita-notas" placeholder="Observaciones adicionales...">${escapeHtml(cita?.notas_cita || '')}</textarea>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="cita-cancel-btn">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="cita-save-btn">
              ${isEdit ? 'Guardar cambios' : 'Agendar cita'}
            </button>
          </div>
        </form>
      `,
      {
        onOpen: (body) => {
          const inicioInput = body.querySelector('#cita-inicio');
          const finInput = body.querySelector('#cita-fin');
          const errBox = body.querySelector('#cita-modal-error');

          if (!isEdit) {
            inicioInput.addEventListener('change', () => {
              const s = new Date(inicioInput.value);
              if (!Number.isNaN(s.getTime())) {
                finInput.value = toLocalDateTimeInput(new Date(s.getTime() + defaultDurationMins * 60000));
              }
            });
          }

          body.querySelector('#cita-cancel-btn').addEventListener('click', closeModal);

          body.querySelector('#cita-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            errBox.classList.add('hidden');

            const inicioVal = new Date(inicioInput.value);
            const finVal = new Date(finInput.value);
            if (finVal <= inicioVal) {
              errBox.textContent = 'La hora de fin debe ser posterior a la hora de inicio.';
              errBox.classList.remove('hidden');
              return;
            }

            const payload = {
              paciente_id: body.querySelector('#cita-paciente').value,
              podologo_id: body.querySelector('#cita-podologo').value,
              inicio: inicioVal.toISOString(),
              fin: finVal.toISOString(),
              estatus: body.querySelector('#cita-estatus').value,
              motivo_breve: body.querySelector('#cita-motivo').value.trim(),
              notas_cita: body.querySelector('#cita-notas').value.trim(),
            };

            const saveBtn = body.querySelector('#cita-save-btn');
            saveBtn.disabled = true;

            const query = isEdit
              ? supabase.from('citas').update(payload).eq('id', cita.id)
              : supabase.from('citas').insert(payload);

            const { error } = await query;
            saveBtn.disabled = false;

            if (error) {
              errBox.textContent = formatDbError(error);
              errBox.classList.remove('hidden');
              return;
            }

            showToast(isEdit ? 'Cita actualizada correctamente.' : 'Cita agendada correctamente.', 'success');
            closeModal();
            state.specificDate = toLocalDateInput(inicioVal);
            syncDayLabel();
            await loadAndRender();
          });
        },
      }
    );
  }

  async function openCobroModal(cita) {
    const pac = pacientesMap.get(cita.paciente_id);
    const pod = podologosMap.get(cita.podologo_id);

    const { data: existingDetails, error: detErr } = await supabase
      .from('cita_detalles')
      .select('*')
      .eq('cita_id', cita.id);

    if (detErr) {
      showToast(formatDbError(detErr), 'danger');
      return;
    }

    let lines = (existingDetails || []).map((d) => ({
      item_id: d.item_id,
      cantidad: Number(d.cantidad),
      precio_unitario: Number(d.precio_unitario),
      descuento_linea: Number(d.descuento_linea || 0),
    }));

    openModal(
      `Atención y Cobro — ${pac?.nombre_completo || 'Paciente'}`,
      `
        <div class="stack-md">
          <div class="alert alert-info text-sm">
            <strong>Podólogo:</strong> ${escapeHtml(pod?.nombre_completo || '—')} ·
            <strong>Horario:</strong> ${escapeHtml(formatDateTime(cita.inicio))}
            ${cita.pagada ? ' · <span class="badge badge-success">Cita Pagada</span>' : ''}
          </div>

          <div id="cobro-error" class="alert alert-danger hidden"></div>

          <div class="card-header" style="margin-bottom:0;">
            <strong>Servicios y Productos Aplicados</strong>
            ${!cita.pagada ? '<button type="button" id="add-line-btn" class="btn btn-outline btn-sm">+ Agregar ítem</button>' : ''}
          </div>

          <div class="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>Servicio / Producto</th>
                  <th style="width:90px;">Cant.</th>
                  <th style="width:120px;">Precio Unit.</th>
                  <th style="width:110px;">Desc. Línea</th>
                  <th class="text-right">Subtotal</th>
                  ${!cita.pagada ? '<th style="width:50px;"></th>' : ''}
                </tr>
              </thead>
              <tbody id="cobro-lines-tbody"></tbody>
            </table>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="cobro-descuento-global">Descuento Global (MXN)</label>
              <input type="number" id="cobro-descuento-global" min="0" step="0.01" value="${Number(cita.descuento || 0)}" ${cita.pagada ? 'disabled' : ''} />
            </div>
            <div class="form-group">
              <label for="cobro-metodo-pago">Método de Pago</label>
              <select id="cobro-metodo-pago" ${cita.pagada ? 'disabled' : ''}>
                <option value="efectivo" ${cita.metodo_pago === 'efectivo' ? 'selected' : ''}>Efectivo</option>
                <option value="tarjeta" ${cita.metodo_pago === 'tarjeta' ? 'selected' : ''}>Tarjeta</option>
                <option value="transferencia" ${cita.metodo_pago === 'transferencia' ? 'selected' : ''}>Transferencia</option>
              </select>
            </div>
          </div>

          <div class="summary-box">
            <div class="summary-row">
              <span>Subtotal ítems:</span>
              <span id="cobro-subtotal-label">$0.00</span>
            </div>
            <div class="summary-row">
              <span>Descuento global:</span>
              <span id="cobro-descuento-label">$0.00</span>
            </div>
            <div class="summary-row total">
              <span>Total a cobrar:</span>
              <span id="cobro-total-label">$0.00</span>
            </div>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="cobro-close-btn">Cerrar</button>
            ${!cita.pagada ? `
              <button type="button" class="btn btn-outline" id="cobro-save-draft-btn">Guardar desglose</button>
              <button type="button" class="btn btn-primary" id="cobro-finalize-btn">Finalizar y Cobrar Cita</button>
            ` : ''}
          </div>
        </div>
      `,
      {
        large: true,
        onOpen: (body) => {
          const tbody = body.querySelector('#cobro-lines-tbody');
          const descGlobalInput = body.querySelector('#cobro-descuento-global');
          const errBox = body.querySelector('#cobro-error');

          function calcTotals() {
            const subtotal = lines.reduce(
              (acc, l) => acc + Math.max(0, l.cantidad * l.precio_unitario - l.descuento_linea),
              0
            );
            const descGlobal = Math.max(0, Number(descGlobalInput.value || 0));
            const total = Math.max(0, subtotal - descGlobal);

            body.querySelector('#cobro-subtotal-label').textContent = formatMoney(subtotal);
            body.querySelector('#cobro-descuento-label').textContent = `-${formatMoney(descGlobal)}`;
            body.querySelector('#cobro-total-label').textContent = formatMoney(total);
            return { subtotal, descGlobal, total };
          }

          function renderLines() {
            if (lines.length === 0) {
              tbody.innerHTML = `<tr><td colspan="6" class="empty-state">Agrega servicios o productos de la consulta.</td></tr>`;
              calcTotals();
              return;
            }

            tbody.innerHTML = lines.map((line, idx) => {
              const sub = Math.max(0, line.cantidad * line.precio_unitario - line.descuento_linea);
              return `
                <tr data-idx="${idx}">
                  <td>
                    <select class="line-item" ${cita.pagada ? 'disabled' : ''}>
                      <option value="">Selecciona...</option>
                      ${catalogo.map((item) => `
                        <option value="${escapeHtml(item.id)}" ${line.item_id === item.id ? 'selected' : ''}>
                          [${item.tipo === 'servicio' ? 'Servicio' : `Prod · Stock: ${item.stock_actual}`}] ${escapeHtml(item.nombre)} (${formatMoney(item.precio)})
                        </option>
                      `).join('')}
                    </select>
                  </td>
                  <td><input type="number" class="line-qty" min="1" step="1" value="${line.cantidad}" ${cita.pagada ? 'disabled' : ''} /></td>
                  <td><input type="number" class="line-price" min="0" step="0.01" value="${line.precio_unitario}" ${cita.pagada ? 'disabled' : ''} /></td>
                  <td><input type="number" class="line-disc" min="0" step="0.01" value="${line.descuento_linea}" ${cita.pagada ? 'disabled' : ''} /></td>
                  <td class="text-right font-bold line-sub">${formatMoney(sub)}</td>
                  ${!cita.pagada ? `
                    <td><button type="button" class="icon-btn btn-remove-line" title="Quitar">&times;</button></td>
                  ` : ''}
                </tr>
              `;
            }).join('');

            tbody.querySelectorAll('tr').forEach((tr) => {
              const idx = Number(tr.dataset.idx);
              const itemSelect = tr.querySelector('.line-item');
              const qtyInput = tr.querySelector('.line-qty');
              const priceInput = tr.querySelector('.line-price');
              const discInput = tr.querySelector('.line-disc');
              const subCell = tr.querySelector('.line-sub');
              const removeBtn = tr.querySelector('.btn-remove-line');

              itemSelect?.addEventListener('change', () => {
                const chosen = catalogo.find((c) => c.id === itemSelect.value);
                lines[idx].item_id = itemSelect.value;
                if (chosen) {
                  lines[idx].precio_unitario = Number(chosen.precio);
                  priceInput.value = lines[idx].precio_unitario;
                }
                const sub = Math.max(0, lines[idx].cantidad * lines[idx].precio_unitario - lines[idx].descuento_linea);
                subCell.textContent = formatMoney(sub);
                calcTotals();
              });

              const updateNumbers = () => {
                lines[idx].cantidad = Math.max(1, Number(qtyInput.value || 1));
                lines[idx].precio_unitario = Math.max(0, Number(priceInput.value || 0));
                lines[idx].descuento_linea = Math.max(0, Number(discInput.value || 0));
                const sub = Math.max(0, lines[idx].cantidad * lines[idx].precio_unitario - lines[idx].descuento_linea);
                subCell.textContent = formatMoney(sub);
                calcTotals();
              };

              qtyInput?.addEventListener('input', updateNumbers);
              priceInput?.addEventListener('input', updateNumbers);
              discInput?.addEventListener('input', updateNumbers);
              removeBtn?.addEventListener('click', () => {
                lines.splice(idx, 1);
                renderLines();
              });
            });

            calcTotals();
          }

          async function persistDetails() {
            const validLines = lines.filter((l) => l.item_id);
            if (validLines.length === 0) {
              throw new Error('Debes agregar al menos un servicio o producto.');
            }

            const { error: delErr } = await supabase
              .from('cita_detalles')
              .delete()
              .eq('cita_id', cita.id);
            if (delErr) throw delErr;

            const rows = validLines.map((l) => ({
              cita_id: cita.id,
              item_id: l.item_id,
              cantidad: l.cantidad,
              precio_unitario: l.precio_unitario,
              descuento_linea: l.descuento_linea,
            }));

            const { error: insErr } = await supabase.from('cita_detalles').insert(rows);
            if (insErr) throw insErr;
          }

          body.querySelector('#cobro-close-btn').addEventListener('click', closeModal);
          descGlobalInput.addEventListener('input', calcTotals);

          body.querySelector('#add-line-btn')?.addEventListener('click', () => {
            const firstItem = catalogo[0];
            lines.push({
              item_id: firstItem?.id || '',
              cantidad: 1,
              precio_unitario: firstItem ? Number(firstItem.precio) : 0,
              descuento_linea: 0,
            });
            renderLines();
          });

          body.querySelector('#cobro-save-draft-btn')?.addEventListener('click', async (e) => {
            errBox.classList.add('hidden');
            e.target.disabled = true;
            try {
              await persistDetails();
              const { subtotal, descGlobal, total } = calcTotals();
              const { error: updErr } = await supabase
                .from('citas')
                .update({ subtotal, descuento: descGlobal, total })
                .eq('id', cita.id);
              if (updErr) throw updErr;
              showToast('Desglose guardado correctamente.', 'success');
              closeModal();
              await loadAndRender();
            } catch (err) {
              errBox.textContent = formatDbError(err);
              errBox.classList.remove('hidden');
            } finally {
              e.target.disabled = false;
            }
          });

          body.querySelector('#cobro-finalize-btn')?.addEventListener('click', async (e) => {
            errBox.classList.add('hidden');
            e.target.disabled = true;
            try {
              await persistDetails();
              const metodoPago = body.querySelector('#cobro-metodo-pago').value;
              const descuentoGlobal = Math.max(0, Number(descGlobalInput.value || 0));

              const { error: rpcErr } = await supabase.rpc('finalizar_y_cobrar_cita', {
                p_cita_id: cita.id,
                p_metodo_pago: metodoPago,
                p_descuento_global: descuentoGlobal,
              });
              if (rpcErr) throw rpcErr;

              showToast('Cita finalizada y cobrada con éxito.', 'success');
              closeModal();
              await loadAndRender();
            } catch (err) {
              errBox.textContent = formatDbError(err);
              errBox.classList.remove('hidden');
            } finally {
              e.target.disabled = false;
            }
          });

          renderLines();
        },
      }
    );
  }

  container.innerHTML = `
    <div class="stack-md">
      <!-- Barra superior tipo calendario diario -->
      <div class="agenda-day-bar">
        <div class="day-nav-pill">
          <button type="button" id="day-prev-btn" class="day-nav-btn" title="Día anterior">&#9664;</button>
          <div class="day-picker-trigger" title="Elegir fecha">
            <span aria-hidden="true">📅</span>
            <span id="day-bar-label">${escapeHtml(formatDayBarLabel(state.specificDate))}</span>
            <input type="date" id="day-picker-input" class="day-picker-overlay" value="${escapeHtml(state.specificDate)}" aria-label="Seleccionar fecha" />
          </div>
          <button type="button" id="day-refresh-btn" class="day-nav-btn" title="Actualizar">↻</button>
          <button type="button" id="day-today-btn" class="btn btn-outline btn-sm" style="padding:0.15rem 0.5rem; font-size:0.76rem;">Hoy</button>
          <button type="button" id="day-next-btn" class="day-nav-btn" title="Día siguiente">&#9654;</button>
        </div>

        <div class="agenda-day-controls">
          <select id="agenda-podologo" aria-label="Filtrar por podólogo">
            <option value="todos">Todos los podólogos</option>
            ${podologos.map((p) => `
              <option value="${escapeHtml(p.id)}" ${state.podologoId === p.id ? 'selected' : ''}>
                ${escapeHtml(p.nombre_completo)}
              </option>
            `).join('')}
          </select>

          <div class="view-switch" role="tablist" aria-label="Modo de vista">
            <button type="button" class="view-switch-btn ${state.viewMode === 'dia' ? 'active' : ''}" data-mode="dia">Día 30 min</button>
            <button type="button" class="view-switch-btn ${state.viewMode === 'lista' ? 'active' : ''}" data-mode="lista">Lista</button>
          </div>

          <button type="button" id="agenda-new-btn" class="btn btn-outline btn-sm" style="background:#fff; border-color:#fff; color:var(--primary);">+ Nueva Cita</button>
        </div>
      </div>

      <!-- Vista Diaria 30 min -->
      <div id="agenda-day-view" class="${state.viewMode === 'dia' ? '' : 'hidden'}">
        <div id="agenda-timeline" class="agenda-slots-card">
          <div class="empty-state">Cargando horarios...</div>
        </div>
      </div>

      <!-- Vista Lista / Semana -->
      <div id="agenda-list-view" class="stack-md ${state.viewMode === 'lista' ? '' : 'hidden'}">
        <div class="card">
          <div class="filter-group">
            <div class="form-group">
              <label for="agenda-preset">Periodo</label>
              <select id="agenda-preset">
                <option value="hoy" ${state.datePreset === 'hoy' ? 'selected' : ''}>Hoy</option>
                <option value="semana" ${state.datePreset === 'semana' ? 'selected' : ''}>Esta semana</option>
                <option value="fecha" ${state.datePreset === 'fecha' ? 'selected' : ''}>Fecha específica</option>
              </select>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>Fecha / Hora</th>
                  <th>Paciente</th>
                  <th>Podólogo</th>
                  <th>Motivo</th>
                  <th>Estatus</th>
                  <th>Cobro</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody id="agenda-tbody">
                <tr><td colspan="7" class="empty-state">Cargando citas...</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;

  const dayPickerInput = container.querySelector('#day-picker-input');
  const dayBarLabel = container.querySelector('#day-bar-label');
  const podologoSelect = container.querySelector('#agenda-podologo');
  const presetSelect = container.querySelector('#agenda-preset');
  const dayViewEl = container.querySelector('#agenda-day-view');
  const listViewEl = container.querySelector('#agenda-list-view');

  function syncDayLabel() {
    dayBarLabel.textContent = formatDayBarLabel(state.specificDate);
    dayPickerInput.value = state.specificDate;
  }

  dayPickerInput.addEventListener('change', () => {
    if (!dayPickerInput.value) return;
    state.specificDate = dayPickerInput.value;
    state.datePreset = 'fecha';
    presetSelect.value = 'fecha';
    syncDayLabel();
    loadAndRender();
  });

  container.querySelector('#day-prev-btn').addEventListener('click', () => {
    state.specificDate = shiftLocalDate(state.specificDate, -1);
    state.datePreset = 'fecha';
    presetSelect.value = 'fecha';
    syncDayLabel();
    loadAndRender();
  });

  container.querySelector('#day-next-btn').addEventListener('click', () => {
    state.specificDate = shiftLocalDate(state.specificDate, 1);
    state.datePreset = 'fecha';
    presetSelect.value = 'fecha';
    syncDayLabel();
    loadAndRender();
  });

  container.querySelector('#day-today-btn').addEventListener('click', () => {
    state.specificDate = toLocalDateInput();
    state.datePreset = 'hoy';
    presetSelect.value = 'hoy';
    syncDayLabel();
    loadAndRender();
  });

  container.querySelector('#day-refresh-btn').addEventListener('click', () => {
    loadAndRender();
  });

  podologoSelect.addEventListener('change', () => {
    state.podologoId = podologoSelect.value;
    loadAndRender();
  });

  presetSelect.addEventListener('change', () => {
    state.datePreset = presetSelect.value;
    if (state.datePreset === 'hoy') {
      state.specificDate = toLocalDateInput();
      syncDayLabel();
    }
    loadAndRender();
  });

  container.querySelectorAll('.view-switch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.viewMode = btn.dataset.mode;
      container.querySelectorAll('.view-switch-btn').forEach((b) => b.classList.toggle('active', b === btn));
      dayViewEl.classList.toggle('hidden', state.viewMode !== 'dia');
      listViewEl.classList.toggle('hidden', state.viewMode !== 'lista');
      loadAndRender();
    });
  });

  container.querySelector('#agenda-new-btn').addEventListener('click', () => {
    const [y, m, d] = state.specificDate.split('-').map(Number);
    const now = new Date();
    const preset = new Date(y, m - 1, d, now.getHours() + 1, 0, 0, 0);
    openCitaModal(null, preset);
  });

  await loadAndRender();
}
