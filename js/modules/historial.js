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

const MAX_IMAGE_DIMENSION = 1280;
const WEBP_QUALITY = 0.75;

function sanitizeFileName(name) {
  return String(name || 'foto')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_');
}

function buildWebpFileName(name) {
  const withoutExt = String(name || 'foto').replace(/\.[^.]+$/, '');
  const cleanBase = sanitizeFileName(withoutExt).replace(/^\.+|\.+$/g, '') || 'foto';
  return `${cleanBase}.webp`;
}

/**
 * Redimensiona proporcionalmente una imagen para que su lado más largo sea
 * de máximo 1280px y la convierte a formato image/webp con calidad 0.75.
 */
async function optimizeImageToWebp(file, maxDimension = MAX_IMAGE_DIMENSION, quality = WEBP_QUALITY) {
  if (!(file instanceof Blob)) {
    throw new Error('Archivo de imagen no válido.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`No se pudo leer la imagen "${file.name || 'archivo'}".`));
      image.src = objectUrl;
    });

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error(`La imagen "${file.name || 'archivo'}" tiene dimensiones inválidas.`);
    }

    if (width > maxDimension || height > maxDimension) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * maxDimension) / width));
        width = maxDimension;
      } else {
        width = Math.max(1, Math.round((width * maxDimension) / height));
        height = maxDimension;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo inicializar el lienzo para optimizar la imagen.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/webp', quality);
    });
    if (!blob) {
      throw new Error(`No se pudo convertir "${file.name || 'la imagen'}" a formato WebP.`);
    }

    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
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
                <div class="actions-cell">
                  <button type="button" id="btn-evo-galeria" class="btn btn-outline btn-sm">Elegir de galería</button>
                  <button type="button" id="btn-evo-camara" class="btn btn-outline btn-sm">Tomar foto</button>
                </div>
                <input type="file" id="evo-fotos" class="sr-only" accept="image/*" multiple />
                <input type="file" id="evo-fotos-camara" class="sr-only" accept="image/*" capture="environment" />
                <div id="evo-fotos-preview" class="photo-preview-list hidden"></div>
                <span class="text-xs muted">Se redimensionan a máx. 1280px en WebP y se guardan en Storage (<code>expedientes-fotos</code>).</span>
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

    // Cola de fotos (galería + cámara móvil) con previsualización
    const galleryInput = contentEl.querySelector('#evo-fotos');
    const cameraInput = contentEl.querySelector('#evo-fotos-camara');
    const previewListEl = contentEl.querySelector('#evo-fotos-preview');
    const pendingPhotos = [];

    function renderPendingPhotos() {
      if (pendingPhotos.length === 0) {
        previewListEl.innerHTML = '';
        previewListEl.classList.add('hidden');
        return;
      }
      previewListEl.classList.remove('hidden');
      previewListEl.innerHTML = pendingPhotos.map((item, idx) => `
        <div class="photo-preview-item" title="${escapeHtml(item.file.name || 'Foto')}">
          <img src="${item.previewUrl}" alt="Vista previa ${idx + 1}" />
          <button type="button" class="photo-preview-remove" data-index="${idx}" aria-label="Quitar foto">&times;</button>
        </div>
      `).join('');

      previewListEl.querySelectorAll('.photo-preview-remove').forEach((removeBtn) => {
        removeBtn.addEventListener('click', () => {
          const idx = Number(removeBtn.dataset.index);
          const [removed] = pendingPhotos.splice(idx, 1);
          if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
          renderPendingPhotos();
        });
      });
    }

    function enqueuePhotoFiles(fileList) {
      const files = Array.from(fileList || []);
      for (const file of files) {
        if (file.type && !file.type.startsWith('image/')) {
          showToast(`"${file.name}" no es una imagen válida.`, 'warning');
          continue;
        }
        pendingPhotos.push({
          file,
          previewUrl: URL.createObjectURL(file),
        });
      }
      renderPendingPhotos();
    }

    contentEl.querySelector('#btn-evo-galeria').addEventListener('click', () => galleryInput.click());
    contentEl.querySelector('#btn-evo-camara').addEventListener('click', () => cameraInput.click());
    galleryInput.addEventListener('change', () => {
      enqueuePhotoFiles(galleryInput.files);
      galleryInput.value = '';
    });
    cameraInput.addEventListener('change', () => {
      enqueuePhotoFiles(cameraInput.files);
      cameraInput.value = '';
    });

    // Guardar evolución y subir fotos optimizadas en WebP
    contentEl.querySelector('#evolucion-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = contentEl.querySelector('#evo-save-btn');
      btn.disabled = true;
      btn.textContent = 'Guardando...';

      try {
        const uploadedPaths = [];

        for (let i = 0; i < pendingPhotos.length; i += 1) {
          const { file } = pendingPhotos[i];
          btn.textContent = `Optimizando y subiendo (${i + 1}/${pendingPhotos.length})...`;
          const webpBlob = await optimizeImageToWebp(file);
          const webpName = buildWebpFileName(file.name);
          const storagePath = `${selectedId}/${Date.now()}_${i}_${webpName}`;
          const { error: upErr } = await supabase.storage
            .from('expedientes-fotos')
            .upload(storagePath, webpBlob, {
              upsert: false,
              cacheControl: '31536000',
              contentType: 'image/webp',
            });
          if (upErr) throw upErr;
          uploadedPaths.push(storagePath);
        }

        btn.textContent = 'Guardando evolución...';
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

        pendingPhotos.forEach((item) => {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        });
        pendingPhotos.length = 0;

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
