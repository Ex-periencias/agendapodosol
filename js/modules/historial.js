import { supabase, getCurrentProfile } from '../supabase-client.js';
import {
  escapeHtml,
  formatDate,
  formatDateTime,
  formatDbError,
  openModal,
  showToast,
  toLocalDateInput,
} from '../utils.js';

function sanitizeFileName(name) {
  return String(name || 'foto.jpg')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
}

export async function renderHistorial(container, params = new URLSearchParams()) {
  const currentProfile = getCurrentProfile();

  const [pacRes, perfRes] = await Promise.all([
    supabase
      .from('v_pacientes_seguros')
      .select('id, nombre_completo, fecha_nacimiento, genero, telefono, notas_generales')
      .order('nombre_completo', { ascending: true }),
    supabase
      .from('perfiles')
      .select('id, nombre_completo')
      .order('nombre_completo', { ascending: true }),
  ]);

  if (pacRes.error) throw pacRes.error;
  const pacientes = pacRes.data || [];
  const podologos = perfRes.data || [];
  const podologosMap = new Map(podologos.map((p) => [p.id, p]));

  let selectedId = params.get('paciente') || (pacientes[0]?.id ?? '');
  let activeTab = 'ficha';

  container.innerHTML = `
    <div class="stack-md">
      <div class="card">
        <div class="toolbar" style="margin-bottom:0;">
          <div class="form-group" style="min-width:260px; flex:1; max-width:480px;">
            <label for="historial-paciente-select">Seleccionar Paciente</label>
            <select id="historial-paciente-select">
              <option value="">Selecciona un paciente...</option>
              ${pacientes.map((p) => `
                <option value="${escapeHtml(p.id)}" ${selectedId === p.id ? 'selected' : ''}>
                  ${escapeHtml(p.nombre_completo)} ${p.telefono ? `(${escapeHtml(p.telefono)})` : ''}
                </option>
              `).join('')}
            </select>
          </div>
          <a href="#pacientes" class="btn btn-outline">Volver a Pacientes</a>
        </div>
      </div>

      <div id="historial-content"></div>
    </div>
  `;

  const selectEl = container.querySelector('#historial-paciente-select');
  const contentEl = container.querySelector('#historial-content');

  async function renderExpediente() {
    if (!selectedId) {
      contentEl.innerHTML = `<div class="card empty-state">Selecciona un paciente para consultar su ficha podológica y evoluciones.</div>`;
      return;
    }

    const paciente = pacientes.find((p) => p.id === selectedId);
    if (!paciente) {
      contentEl.innerHTML = `<div class="alert alert-warning">No se encontró el paciente seleccionado.</div>`;
      return;
    }

    const [fichaRes, evoRes, citasRes] = await Promise.all([
      supabase
        .from('fichas_podologicas')
        .select('*')
        .eq('paciente_id', selectedId)
        .maybeSingle(),
      supabase
        .from('evoluciones_clinicas')
        .select('*')
        .eq('paciente_id', selectedId)
        .order('fecha_consulta', { ascending: false }),
      supabase
        .from('citas')
        .select('id, inicio, motivo_breve, estatus')
        .eq('paciente_id', selectedId)
        .order('inicio', { ascending: false })
        .limit(20),
    ]);

    if (fichaRes.error) throw fichaRes.error;
    if (evoRes.error) throw evoRes.error;

    const ficha = fichaRes.data || {};
    const evoluciones = evoRes.data || [];
    const citasPaciente = citasRes.data || [];

    // Obtener URLs firmadas para fotos en bucket privado 'expedientes-fotos'
    const signedUrlsByPath = new Map();
    const allPaths = evoluciones.flatMap((e) => Array.isArray(e.fotos_paths) ? e.fotos_paths : []);
    if (allPaths.length > 0) {
      await Promise.all(
        allPaths.map(async (path) => {
          const { data } = await supabase.storage
            .from('expedientes-fotos')
            .createSignedUrl(path, 3600);
          if (data?.signedUrl) {
            signedUrlsByPath.set(path, data.signedUrl);
          }
        })
      );
    }

    contentEl.innerHTML = `
      <div class="card stack-md">
        <div class="card-header" style="margin-bottom:0;">
          <div>
            <h3 class="card-title">${escapeHtml(paciente.nombre_completo)}</h3>
            <div class="text-sm muted">
              Tel: ${escapeHtml(paciente.telefono || '—')} ·
              Nacimiento: ${escapeHtml(formatDate(paciente.fecha_nacimiento))} ·
              Género: ${escapeHtml(paciente.genero || '—')}
            </div>
          </div>
        </div>

        <div class="tabs">
          <button type="button" class="tab-btn ${activeTab === 'ficha' ? 'active' : ''}" data-tab="ficha">Ficha Podológica</button>
          <button type="button" class="tab-btn ${activeTab === 'evoluciones' ? 'active' : ''}" data-tab="evoluciones">
            Evoluciones y Fotos (${evoluciones.length})
          </button>
        </div>

        <div id="tab-ficha" class="${activeTab === 'ficha' ? '' : 'hidden'}">
          <form id="ficha-form" class="stack-md">
            <div class="grid-3">
              <label class="checkbox-row">
                <input type="checkbox" id="ficha-diabetes" ${ficha.diabetes ? 'checked' : ''} />
                <span>Diabetes</span>
              </label>
              <label class="checkbox-row">
                <input type="checkbox" id="ficha-hipertension" ${ficha.hipertension ? 'checked' : ''} />
                <span>Hipertensión</span>
              </label>
              <label class="checkbox-row">
                <input type="checkbox" id="ficha-circulatorios" ${ficha.problemas_circulatorios ? 'checked' : ''} />
                <span>Problemas circulatorios</span>
              </label>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label for="ficha-calzado">Tipo de calzado habitual</label>
                <input type="text" id="ficha-calzado" value="${escapeHtml(ficha.tipo_calzado_habitual || '')}" placeholder="Ej. Deportivo, zapato cerrado, tacón..." />
              </div>
              <div class="form-group">
                <label for="ficha-tipo-pie">Tipo de pie</label>
                <input type="text" id="ficha-tipo-pie" value="${escapeHtml(ficha.tipo_pie || '')}" placeholder="Ej. Normal, plano, cavo, griego..." />
              </div>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label for="ficha-alergias">Alergias</label>
                <textarea id="ficha-alergias">${escapeHtml(ficha.alergias || '')}</textarea>
              </div>
              <div class="form-group">
                <label for="ficha-medicamentos">Medicamentos actuales</label>
                <textarea id="ficha-medicamentos">${escapeHtml(ficha.medicamentos_actuales || '')}</textarea>
              </div>
            </div>

            <div class="form-group">
              <label for="ficha-antecedentes">Antecedentes podológicos</label>
              <textarea id="ficha-antecedentes">${escapeHtml(ficha.antecedentes_podologicos || '')}</textarea>
            </div>

            <div class="text-right">
              <button type="submit" class="btn btn-primary" id="ficha-save-btn">Guardar Ficha Podológica</button>
            </div>
          </form>
        </div>

        <div id="tab-evoluciones" class="stack-lg ${activeTab === 'evoluciones' ? '' : 'hidden'}">
          <form id="evolucion-form" class="summary-box stack-md">
            <strong>+ Nueva Evolución Clínica</strong>

            <div class="grid-3">
              <div class="form-group">
                <label for="evo-fecha">Fecha de consulta *</label>
                <input type="date" id="evo-fecha" required value="${toLocalDateInput()}" />
              </div>
              <div class="form-group">
                <label for="evo-podologo">Podólogo *</label>
                <select id="evo-podologo" required>
                  ${podologos.map((p) => `
                    <option value="${escapeHtml(p.id)}" ${currentProfile?.id === p.id ? 'selected' : ''}>
                      ${escapeHtml(p.nombre_completo)}
                    </option>
                  `).join('')}
                </select>
              </div>
              <div class="form-group">
                <label for="evo-cita">Cita asociada (opcional)</label>
                <select id="evo-cita">
                  <option value="">Sin cita asociada</option>
                  ${citasPaciente.map((c) => `
                    <option value="${escapeHtml(c.id)}">
                      ${escapeHtml(formatDateTime(c.inicio))} ${c.motivo_breve ? `- ${escapeHtml(c.motivo_breve)}` : ''}
                    </option>
                  `).join('')}
                </select>
              </div>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label for="evo-motivo">Motivo de consulta *</label>
                <input type="text" id="evo-motivo" required />
              </div>
              <div class="form-group">
                <label for="evo-diagnostico">Diagnóstico</label>
                <input type="text" id="evo-diagnostico" />
              </div>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label for="evo-exploracion">Exploración física</label>
                <textarea id="evo-exploracion"></textarea>
              </div>
              <div class="form-group">
                <label for="evo-tratamiento">Tratamiento realizado *</label>
                <textarea id="evo-tratamiento" required></textarea>
              </div>
            </div>

            <div class="grid-2">
              <div class="form-group">
                <label for="evo-indicaciones">Indicaciones en casa</label>
                <textarea id="evo-indicaciones"></textarea>
              </div>
              <div class="form-group">
                <label for="evo-fotos">Fotografías clínicas (múltiples)</label>
                <input type="file" id="evo-fotos" accept="image/*" multiple />
                <span class="text-xs muted">Se guardan de forma privada en Storage (<code>expedientes-fotos</code>).</span>
              </div>
            </div>

            <div class="text-right">
              <button type="submit" class="btn btn-primary" id="evo-save-btn">Guardar Evolución</button>
            </div>
          </form>

          <div class="stack-md">
            <h4 style="margin:0;">Línea de Tiempo Clínica</h4>
            ${evoluciones.length === 0 ? `
              <div class="empty-state">Aún no hay evoluciones registradas para este paciente.</div>
            ` : `
              <div class="timeline">
                ${evoluciones.map((evo) => {
                  const pod = podologosMap.get(evo.podologo_id);
                  const fotos = Array.isArray(evo.fotos_paths) ? evo.fotos_paths : [];
                  return `
                    <article class="timeline-item stack-sm">
                      <div class="card-header" style="margin-bottom:0;">
                        <div>
                          <strong>${escapeHtml(formatDate(evo.fecha_consulta))}</strong> —
                          <span>${escapeHtml(evo.motivo_consulta || 'Consulta')}</span>
                        </div>
                        <span class="badge badge-teal">${escapeHtml(pod?.nombre_completo || 'Podólogo')}</span>
                      </div>

                      ${evo.diagnostico ? `<div class="text-sm"><strong>Diagnóstico:</strong> ${escapeHtml(evo.diagnostico)}</div>` : ''}
                      ${evo.exploracion_fisica ? `<div class="text-sm"><strong>Exploración:</strong> ${escapeHtml(evo.exploracion_fisica)}</div>` : ''}
                      ${evo.tratamiento_realizado ? `<div class="text-sm"><strong>Tratamiento:</strong> ${escapeHtml(evo.tratamiento_realizado)}</div>` : ''}
                      ${evo.indicaciones_casa ? `<div class="text-sm"><strong>Indicaciones:</strong> ${escapeHtml(evo.indicaciones_casa)}</div>` : ''}

                      ${fotos.length > 0 ? `
                        <div class="photo-grid">
                          ${fotos.map((path) => {
                            const url = signedUrlsByPath.get(path);
                            return url
                              ? `<img src="${url}" alt="Foto clínica" class="photo-thumb" data-full-url="${url}" />`
                              : `<div class="text-xs muted">Imagen no disponible</div>`;
                          }).join('')}
                        </div>
                      ` : ''}
                    </article>
                  `;
                }).join('')}
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    // Tabs
    contentEl.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        contentEl.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        contentEl.querySelector('#tab-ficha').classList.toggle('hidden', activeTab !== 'ficha');
        contentEl.querySelector('#tab-evoluciones').classList.toggle('hidden', activeTab !== 'evoluciones');
      });
    });

    // Guardar ficha podológica
    contentEl.querySelector('#ficha-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = contentEl.querySelector('#ficha-save-btn');
      btn.disabled = true;

      const payload = {
        paciente_id: selectedId,
        diabetes: contentEl.querySelector('#ficha-diabetes').checked,
        hipertension: contentEl.querySelector('#ficha-hipertension').checked,
        problemas_circulatorios: contentEl.querySelector('#ficha-circulatorios').checked,
        tipo_calzado_habitual: contentEl.querySelector('#ficha-calzado').value.trim() || null,
        tipo_pie: contentEl.querySelector('#ficha-tipo-pie').value.trim() || null,
        alergias: contentEl.querySelector('#ficha-alergias').value.trim() || null,
        medicamentos_actuales: contentEl.querySelector('#ficha-medicamentos').value.trim() || null,
        antecedentes_podologicos: contentEl.querySelector('#ficha-antecedentes').value.trim() || null,
      };

      const { error } = await supabase
        .from('fichas_podologicas')
        .upsert(payload, { onConflict: 'paciente_id' });

      btn.disabled = false;
      if (error) {
        showToast(formatDbError(error), 'danger');
        return;
      }
      showToast('Ficha podológica actualizada.', 'success');
    });

    // Guardar evolución y subir fotos
    contentEl.querySelector('#evolucion-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = contentEl.querySelector('#evo-save-btn');
      btn.disabled = true;
      btn.textContent = 'Guardando...';

      try {
        const files = Array.from(contentEl.querySelector('#evo-fotos').files || []);
        const uploadedPaths = [];

        for (const file of files) {
          const storagePath = `${selectedId}/${Date.now()}_${sanitizeFileName(file.name)}`;
          const { error: upErr } = await supabase.storage
            .from('expedientes-fotos')
            .upload(storagePath, file, { upsert: false });
          if (upErr) throw upErr;
          uploadedPaths.push(storagePath);
        }

        const payload = {
          paciente_id: selectedId,
          podologo_id: contentEl.querySelector('#evo-podologo').value,
          cita_id: contentEl.querySelector('#evo-cita').value || null,
          fecha_consulta: contentEl.querySelector('#evo-fecha').value,
          motivo_consulta: contentEl.querySelector('#evo-motivo').value.trim(),
          diagnostico: contentEl.querySelector('#evo-diagnostico').value.trim() || null,
          exploracion_fisica: contentEl.querySelector('#evo-exploracion').value.trim() || null,
          tratamiento_realizado: contentEl.querySelector('#evo-tratamiento').value.trim(),
          indicaciones_casa: contentEl.querySelector('#evo-indicaciones').value.trim() || null,
          fotos_paths: uploadedPaths,
        };

        const { error: insErr } = await supabase.from('evoluciones_clinicas').insert(payload);
        if (insErr) throw insErr;

        showToast('Evolución clínica registrada.', 'success');
        activeTab = 'evoluciones';
        await renderExpediente();
      } catch (err) {
        showToast(formatDbError(err), 'danger');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Guardar Evolución';
      }
    });

    // Lightbox de fotos
    contentEl.querySelectorAll('.photo-thumb').forEach((img) => {
      img.addEventListener('click', () => {
        openModal(
          'Fotografía Clínica',
          `<img src="${img.dataset.fullUrl}" alt="Fotografía clínica ampliada" class="lightbox-img" />`,
          { large: true }
        );
      });
    });
  }

  selectEl.addEventListener('change', () => {
    selectedId = selectEl.value;
    renderExpediente();
  });

  await renderExpediente();
}
