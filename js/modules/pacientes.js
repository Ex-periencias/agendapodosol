import { supabase, isAdmin } from '../supabase-client.js';
import {
  buildWhatsAppUrl,
  closeModal,
  escapeHtml,
  formatDate,
  formatDbError,
  openModal,
  showToast,
} from '../utils.js';

export async function renderPacientes(container) {
  const admin = isAdmin();
  let pacientes = [];

  async function fetchPacientes() {
    const { data, error } = await supabase
      .from('v_pacientes_seguros')
      .select('id, nombre_completo, fecha_nacimiento, genero, telefono, email, contacto_emergencia_nombre, contacto_emergencia_tel, notas_generales')
      .order('nombre_completo', { ascending: true });

    if (error) throw error;
    pacientes = data || [];
  }

  function renderTable(term = '') {
    const q = term.trim().toLowerCase();
    const filtered = !q
      ? pacientes
      : pacientes.filter((p) =>
          (p.nombre_completo || '').toLowerCase().includes(q) ||
          (p.email || '').toLowerCase().includes(q) ||
          (p.telefono || '').toLowerCase().includes(q)
        );

    const tbody = container.querySelector('#pacientes-tbody');
    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No se encontraron pacientes.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((p) => {
      const waUrl = admin ? buildWhatsAppUrl(p.telefono) : null;
      return `
        <tr>
          <td>
            <strong>${escapeHtml(p.nombre_completo)}</strong>
            ${p.notas_generales ? `<div class="text-xs muted">${escapeHtml(p.notas_generales)}</div>` : ''}
          </td>
          <td>${escapeHtml(p.telefono || '—')}</td>
          <td>${escapeHtml(p.email || '—')}</td>
          <td>${escapeHtml(formatDate(p.fecha_nacimiento))}</td>
          <td>${escapeHtml(p.genero || '—')}</td>
          <td>
            <div class="actions-cell">
              <a href="#historial?paciente=${encodeURIComponent(p.id)}" class="btn btn-primary btn-sm">Expediente</a>
              <button type="button" class="btn btn-outline btn-sm btn-edit-paciente" data-id="${escapeHtml(p.id)}">Editar</button>
              ${waUrl ? `<a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp btn-sm">WhatsApp</a>` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.btn-edit-paciente').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pac = pacientes.find((item) => item.id === btn.dataset.id);
        if (pac) openPacienteModal(pac);
      });
    });
  }

  function openPacienteModal(paciente = null) {
    const isEdit = Boolean(paciente);
    const phoneMasked = Boolean(isEdit && (paciente.telefono || '').includes('*'));

    openModal(
      isEdit ? 'Editar Paciente' : 'Nuevo Paciente',
      `
        <form id="paciente-form" class="stack-md">
          <div id="pac-modal-error" class="alert alert-danger hidden"></div>

          <div class="grid-2">
            <div class="form-group">
              <label for="pac-nombre">Nombre completo *</label>
              <input type="text" id="pac-nombre" required value="${escapeHtml(paciente?.nombre_completo || '')}" />
            </div>
            <div class="form-group">
              <label for="pac-telefono">Teléfono ${phoneMasked ? '(enmascarado)' : ''}</label>
              <input type="tel" id="pac-telefono" value="${escapeHtml(paciente?.telefono || '')}" placeholder="10 dígitos" />
            </div>
          </div>

          <div class="grid-3">
            <div class="form-group">
              <label for="pac-nacimiento">Fecha de nacimiento</label>
              <input type="date" id="pac-nacimiento" value="${escapeHtml(paciente?.fecha_nacimiento || '')}" />
            </div>
            <div class="form-group">
              <label for="pac-genero">Género</label>
              <select id="pac-genero">
                <option value="">Sin especificar</option>
                <option value="Femenino" ${paciente?.genero === 'Femenino' ? 'selected' : ''}>Femenino</option>
                <option value="Masculino" ${paciente?.genero === 'Masculino' ? 'selected' : ''}>Masculino</option>
                <option value="Otro" ${paciente?.genero === 'Otro' ? 'selected' : ''}>Otro</option>
              </select>
            </div>
            <div class="form-group">
              <label for="pac-email">Correo electrónico</label>
              <input type="email" id="pac-email" value="${escapeHtml(paciente?.email || '')}" />
            </div>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="pac-emerg-nombre">Contacto de emergencia</label>
              <input type="text" id="pac-emerg-nombre" value="${escapeHtml(paciente?.contacto_emergencia_nombre || '')}" />
            </div>
            <div class="form-group">
              <label for="pac-emerg-tel">Tel. emergencia</label>
              <input type="tel" id="pac-emerg-tel" value="${escapeHtml(paciente?.contacto_emergencia_tel || '')}" />
            </div>
          </div>

          <div class="form-group">
            <label for="pac-notas">Notas generales</label>
            <textarea id="pac-notas">${escapeHtml(paciente?.notas_generales || '')}</textarea>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="pac-cancel-btn">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="pac-save-btn">
              ${isEdit ? 'Guardar cambios' : 'Registrar paciente'}
            </button>
          </div>
        </form>
      `,
      {
        onOpen: (body) => {
          const errBox = body.querySelector('#pac-modal-error');
          body.querySelector('#pac-cancel-btn').addEventListener('click', closeModal);

          body.querySelector('#paciente-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            errBox.classList.add('hidden');
            const saveBtn = body.querySelector('#pac-save-btn');
            saveBtn.disabled = true;

            const telVal = body.querySelector('#pac-telefono').value.trim();
            const payload = {
              nombre_completo: body.querySelector('#pac-nombre').value.trim(),
              fecha_nacimiento: body.querySelector('#pac-nacimiento').value || null,
              genero: body.querySelector('#pac-genero').value || null,
              email: body.querySelector('#pac-email').value.trim() || null,
              contacto_emergencia_nombre: body.querySelector('#pac-emerg-nombre').value.trim() || null,
              contacto_emergencia_tel: body.querySelector('#pac-emerg-tel').value.trim() || null,
              notas_generales: body.querySelector('#pac-notas').value.trim() || null,
            };

            // Si el podólogo no modificó el teléfono enmascarado (******1234), evitar sobrescribirlo
            if (!isEdit || !telVal.includes('*')) {
              payload.telefono = telVal || null;
            }

            try {
              if (isEdit) {
                const { error } = await supabase
                  .from('pacientes')
                  .update(payload)
                  .eq('id', paciente.id);
                if (error) throw error;
                showToast('Paciente actualizado.', 'success');
              } else {
                const newId = crypto.randomUUID();
                const { error: insErr } = await supabase
                  .from('pacientes')
                  .insert({ id: newId, ...payload });
                if (insErr) throw insErr;

                // Crear registro inicial inmediato en fichas_podologicas
                const { error: fichaErr } = await supabase
                  .from('fichas_podologicas')
                  .upsert(
                    { paciente_id: newId },
                    { onConflict: 'paciente_id', ignoreDuplicates: true }
                  );
                if (fichaErr) throw fichaErr;

                showToast('Paciente registrado y ficha inicial creada.', 'success');
              }

              closeModal();
              await fetchPacientes();
              renderTable(container.querySelector('#pacientes-search').value);
            } catch (err) {
              errBox.textContent = formatDbError(err);
              errBox.classList.remove('hidden');
            } finally {
              saveBtn.disabled = false;
            }
          });
        },
      }
    );
  }

  await fetchPacientes();

  container.innerHTML = `
    <div class="stack-md">
      <div class="card">
        <div class="toolbar" style="margin-bottom:0;">
          <div class="form-group" style="min-width:260px; flex:1; max-width:420px;">
            <label for="pacientes-search">Buscar paciente</label>
            <input type="text" id="pacientes-search" placeholder="Buscar por nombre, correo o teléfono..." />
          </div>
          <button type="button" id="nuevo-paciente-btn" class="btn btn-primary">+ Nuevo Paciente</button>
        </div>
      </div>

      <div class="card">
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Teléfono</th>
                <th>Correo</th>
                <th>Nacimiento</th>
                <th>Género</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody id="pacientes-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelector('#pacientes-search').addEventListener('input', (e) => {
    renderTable(e.target.value);
  });
  container.querySelector('#nuevo-paciente-btn').addEventListener('click', () => openPacienteModal());

  renderTable();
}
