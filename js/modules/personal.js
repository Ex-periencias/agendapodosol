import { supabase, isAdmin, createEphemeralClient } from '../supabase-client.js';
import {
  closeModal,
  escapeHtml,
  formatDbError,
  formatMoney,
  openModal,
  showToast,
} from '../utils.js';

export async function renderPersonal(container) {
  if (!isAdmin()) return;

  let perfiles = [];

  async function fetchPerfiles() {
    const { data, error } = await supabase
      .from('perfiles')
      .select('*')
      .order('nombre_completo', { ascending: true });
    if (error) throw error;
    perfiles = data || [];
  }

  function renderTable() {
    const tbody = container.querySelector('#personal-tbody');
    if (perfiles.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No hay personal registrado.</td></tr>`;
      return;
    }

    tbody.innerHTML = perfiles.map((p) => `
      <tr>
        <td>
          <strong>${escapeHtml(p.nombre_completo)}</strong>
          ${p.especialidad ? `<div class="text-xs muted">${escapeHtml(p.especialidad)}</div>` : ''}
        </td>
        <td>
          <span class="badge ${p.rol === 'admin' ? 'badge-teal' : 'badge-info'}">
            ${p.rol === 'admin' ? 'Admin' : 'Podólogo'}
          </span>
        </td>
        <td style="text-transform:capitalize;">${escapeHtml((p.esquema_pago || 'comision').replace('_', ' '))}</td>
        <td class="text-right">${formatMoney(p.sueldo_base)}</td>
        <td class="text-right">${Number(p.porcentaje_comision || 0)}%</td>
        <td>
          <span class="badge ${p.activo ? 'badge-success' : 'badge-neutral'}">
            ${p.activo ? 'Activo' : 'Inactivo'}
          </span>
        </td>
        <td>
          <button type="button" class="btn btn-outline btn-sm btn-edit-perfil" data-id="${escapeHtml(p.id)}">Editar</button>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.btn-edit-perfil').forEach((btn) => {
      btn.addEventListener('click', () => {
        const perfil = perfiles.find((x) => x.id === btn.dataset.id);
        if (perfil) openPerfilModal(perfil);
      });
    });
  }

  function openPerfilModal(perfil = null) {
    const isEdit = Boolean(perfil);

    openModal(
      isEdit ? `Editar Personal — ${perfil.nombre_completo}` : 'Registrar Nuevo Personal',
      `
        <form id="perfil-form" class="stack-md">
          <div id="perf-modal-error" class="alert alert-danger hidden"></div>

          ${!isEdit ? `
            <div class="alert alert-info text-sm">
              Crea el acceso con correo y contraseña (o vincula un UUID existente creado en Supabase Auth).
            </div>
            <div class="form-group">
              <label for="perf-modo">Modo de alta</label>
              <select id="perf-modo">
                <option value="signup">Crear usuario con correo y contraseña</option>
                <option value="uuid">Vincular UUID existente de Supabase Auth</option>
              </select>
            </div>
            <div id="perf-signup-fields" class="grid-2">
              <div class="form-group">
                <label for="perf-email">Correo electrónico *</label>
                <input type="email" id="perf-email" placeholder="podologo@clinica.com" />
              </div>
              <div class="form-group">
                <label for="perf-password">Contraseña inicial *</label>
                <input type="password" id="perf-password" minlength="6" placeholder="Mínimo 6 caracteres" />
              </div>
            </div>
            <div id="perf-uuid-field" class="form-group hidden">
              <label for="perf-uuid">UUID de Auth User *</label>
              <input type="text" id="perf-uuid" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
            </div>
          ` : ''}

          <div class="grid-2">
            <div class="form-group">
              <label for="perf-nombre">Nombre completo *</label>
              <input type="text" id="perf-nombre" required value="${escapeHtml(perfil?.nombre_completo || '')}" />
            </div>
            <div class="form-group">
              <label for="perf-especialidad">Especialidad</label>
              <input type="text" id="perf-especialidad" value="${escapeHtml(perfil?.especialidad || '')}" placeholder="Ej. Podología clínica / Biomecánica" />
            </div>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="perf-rol">Rol de acceso *</label>
              <select id="perf-rol" required>
                <option value="podologo" ${(perfil?.rol || 'podologo') === 'podologo' ? 'selected' : ''}>Podólogo</option>
                <option value="admin" ${perfil?.rol === 'admin' ? 'selected' : ''}>Administrador</option>
              </select>
            </div>
            <div class="form-group">
              <label for="perf-esquema">Esquema de pago *</label>
              <select id="perf-esquema" required>
                <option value="comision" ${(perfil?.esquema_pago || 'comision') === 'comision' ? 'selected' : ''}>Por comisión</option>
                <option value="sueldo_base" ${perfil?.esquema_pago === 'sueldo_base' ? 'selected' : ''}>Sueldo base</option>
                <option value="mixto" ${perfil?.esquema_pago === 'mixto' ? 'selected' : ''}>Mixto (Base + Comisión)</option>
              </select>
            </div>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="perf-sueldo">Sueldo base (MXN)</label>
              <input type="number" id="perf-sueldo" min="0" step="0.01" value="${Number(perfil?.sueldo_base || 0)}" />
            </div>
            <div class="form-group">
              <label for="perf-comision">Porcentaje de comisión (%)</label>
              <input type="number" id="perf-comision" min="0" max="100" step="0.5" value="${Number(perfil?.porcentaje_comision || 0)}" />
            </div>
          </div>

          <label class="checkbox-row">
            <input type="checkbox" id="perf-activo" ${perfil?.activo ?? true ? 'checked' : ''} />
            <span>Usuario activo (puede iniciar sesión)</span>
          </label>

          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="perf-cancel-btn">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="perf-save-btn">
              ${isEdit ? 'Guardar cambios' : 'Registrar personal'}
            </button>
          </div>
        </form>
      `,
      {
        onOpen: (body) => {
          const errBox = body.querySelector('#perf-modal-error');
          const modoSelect = body.querySelector('#perf-modo');
          const signupFields = body.querySelector('#perf-signup-fields');
          const uuidField = body.querySelector('#perf-uuid-field');

          modoSelect?.addEventListener('change', () => {
            const isUuid = modoSelect.value === 'uuid';
            signupFields.classList.toggle('hidden', isUuid);
            uuidField.classList.toggle('hidden', !isUuid);
          });

          body.querySelector('#perf-cancel-btn').addEventListener('click', closeModal);

          body.querySelector('#perfil-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            errBox.classList.add('hidden');
            const saveBtn = body.querySelector('#perf-save-btn');
            saveBtn.disabled = true;

            const basePayload = {
              nombre_completo: body.querySelector('#perf-nombre').value.trim(),
              especialidad: body.querySelector('#perf-especialidad').value.trim() || null,
              rol: body.querySelector('#perf-rol').value,
              esquema_pago: body.querySelector('#perf-esquema').value,
              sueldo_base: Number(body.querySelector('#perf-sueldo').value || 0),
              porcentaje_comision: Number(body.querySelector('#perf-comision').value || 0),
              activo: body.querySelector('#perf-activo').checked,
            };

            try {
              if (isEdit) {
                const { error } = await supabase
                  .from('perfiles')
                  .update(basePayload)
                  .eq('id', perfil.id);
                if (error) throw error;
                showToast('Perfil actualizado.', 'success');
              } else {
                let userId;
                if (modoSelect.value === 'uuid') {
                  userId = body.querySelector('#perf-uuid').value.trim();
                  if (!userId) throw new Error('Ingresa el UUID del usuario.');
                } else {
                  const email = body.querySelector('#perf-email').value.trim();
                  const password = body.querySelector('#perf-password').value;
                  if (!email || !password) throw new Error('Ingresa correo y contraseña.');

                  const tempClient = createEphemeralClient();
                  const { data: authData, error: authErr } = await tempClient.auth.signUp({
                    email,
                    password,
                    options: {
                      data: { nombre_completo: basePayload.nombre_completo },
                    },
                  });
                  if (authErr) throw authErr;
                  if (!authData?.user?.id) {
                    throw new Error('No se recibió el ID del usuario creado.');
                  }
                  userId = authData.user.id;
                }

                const { error: upsertErr } = await supabase
                  .from('perfiles')
                  .upsert({ id: userId, ...basePayload }, { onConflict: 'id' });
                if (upsertErr) throw upsertErr;

                showToast('Personal registrado correctamente.', 'success');
              }

              closeModal();
              await fetchPerfiles();
              renderTable();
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

  await fetchPerfiles();

  container.innerHTML = `
    <div class="stack-md">
      <div class="card">
        <div class="toolbar" style="margin-bottom:0;">
          <div>
            <h3 class="card-title">Equipo Podológico y Accesos</h3>
            <div class="text-sm muted">Configura roles, esquemas de pago, sueldos base y comisiones.</div>
          </div>
          <button type="button" id="nuevo-personal-btn" class="btn btn-primary">+ Nuevo Personal</button>
        </div>
      </div>

      <div class="card">
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Nombre / Especialidad</th>
                <th>Rol</th>
                <th>Esquema</th>
                <th class="text-right">Sueldo Base</th>
                <th class="text-right">% Comisión</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody id="personal-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelector('#nuevo-personal-btn').addEventListener('click', () => openPerfilModal());
  renderTable();
}
