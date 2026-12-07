import { supabase, isAdmin } from '../supabase-client.js';
import {
  WHATSAPP_TEMPLATE_CATALOG,
  WHATSAPP_TEMPLATE_VARS,
  buildConfirmCitaUrl,
  clearClinicConfigCache,
  escapeHtml,
  formatDbError,
  getClinicConfig,
  getWhatsAppTemplateText,
  interpolateTemplate,
  showToast,
} from '../utils.js';

function groupTemplatesByCategory() {
  const groups = new Map();
  for (const tpl of WHATSAPP_TEMPLATE_CATALOG) {
    if (!groups.has(tpl.category)) groups.set(tpl.category, []);
    groups.get(tpl.category).push(tpl);
  }
  return groups;
}

export async function renderWhatsapp(container) {
  if (!isAdmin()) return;

  const config = await getClinicConfig(true);
  const grouped = groupTemplatesByCategory();

  // Copia editable en memoria de todas las plantillas
  const draftTemplates = {};
  for (const tpl of WHATSAPP_TEMPLATE_CATALOG) {
    draftTemplates[tpl.key] = getWhatsAppTemplateText(config, tpl.key);
  }
  let activeKey = WHATSAPP_TEMPLATE_CATALOG[0].key;

  container.innerHTML = `
    <div class="grid-2">
      <section class="card stack-md">
        <div class="card-header" style="margin-bottom:0;">
          <h3 class="card-title">Configuración de Clínica y Plantillas</h3>
        </div>

        <form id="whatsapp-config-form" class="stack-md">
          <div class="grid-2">
            <div class="form-group">
              <label for="cfg-nombre">Nombre de la clínica *</label>
              <input type="text" id="cfg-nombre" required value="${escapeHtml(config?.nombre_clinica || '')}" />
            </div>
            <div class="form-group">
              <label for="cfg-telefono">Teléfono de la clínica</label>
              <input type="tel" id="cfg-telefono" value="${escapeHtml(config?.telefono_clinica || '')}" />
            </div>
          </div>

          <div class="form-group">
            <label for="cfg-direccion">Dirección</label>
            <input type="text" id="cfg-direccion" value="${escapeHtml(config?.direccion || '')}" />
          </div>

          <div class="form-group">
            <label for="cfg-horario">Horario de atención</label>
            <input type="text" id="cfg-horario" value="${escapeHtml(config?.horario_texto || '')}" placeholder="Lun-Vie 9:00-19:00, Sáb 9:00-14:00" />
          </div>

          <hr style="border:none; border-top:1px solid var(--border); margin:0.25rem 0;" />

          <div class="form-group">
            <label for="cfg-tpl-selector">Plantilla de WhatsApp a editar</label>
            <select id="cfg-tpl-selector">
              ${Array.from(grouped.entries()).map(([category, items]) => `
                <optgroup label="${escapeHtml(category)}">
                  ${items.map((item) => `
                    <option value="${escapeHtml(item.key)}" ${item.key === activeKey ? 'selected' : ''}>
                      ${escapeHtml(item.label)}
                    </option>
                  `).join('')}
                </optgroup>
              `).join('')}
            </select>
          </div>

          <div>
            <div class="text-xs muted" style="margin-bottom:0.35rem;">Haz clic en una variable para insertarla en la plantilla activa:</div>
            <div class="actions-cell">
              ${WHATSAPP_TEMPLATE_VARS.map((v) => `<button type="button" class="btn btn-outline btn-sm var-chip" data-var="${v}">${v}</button>`).join('')}
            </div>
          </div>

          <div class="form-group">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
              <label for="cfg-tpl-editor" id="cfg-tpl-editor-label" style="margin:0;">Mensaje</label>
              <button type="button" id="cfg-tpl-reset" class="btn btn-outline btn-sm">Restaurar sugerido</button>
            </div>
            <textarea id="cfg-tpl-editor" rows="5"></textarea>
          </div>

          <div class="text-right">
            <button type="submit" id="cfg-save-btn" class="btn btn-primary">Guardar Configuración</button>
          </div>
        </form>
      </section>

      <section class="card stack-md">
        <div class="card-header" style="margin-bottom:0;">
          <h3 class="card-title">Vista Previa del Mensaje</h3>
          <span id="preview-category" class="badge badge-teal"></span>
        </div>

        <div class="summary-box stack-sm">
          <div id="preview-title" class="text-xs muted font-bold"></div>
          <p id="preview-body" style="margin:0; white-space:pre-wrap;"></p>
        </div>

        <div class="alert alert-info text-sm">
          Las variables se reemplazan automáticamente desde Agenda usando los datos de la cita y de la clínica. La liga <code>{link_confirmacion}</code> solo se agrega automáticamente al final en <strong>Solicitud de confirmación</strong> (si no la incluiste en el texto).
        </div>
      </section>
    </div>
  `;

  const selectorEl = container.querySelector('#cfg-tpl-selector');
  const editorEl = container.querySelector('#cfg-tpl-editor');
  const editorLabelEl = container.querySelector('#cfg-tpl-editor-label');
  const nombreEl = container.querySelector('#cfg-nombre');
  const telEl = container.querySelector('#cfg-telefono');
  const dirEl = container.querySelector('#cfg-direccion');
  const horarioEl = container.querySelector('#cfg-horario');

  function updatePreview() {
    const meta = WHATSAPP_TEMPLATE_CATALOG.find((item) => item.key === activeKey);
    const sampleVars = {
      paciente: 'María López',
      fecha: '25 nov 2026',
      hora: '10:30 a.m.',
      podologo: 'Lic. Carlos Ruiz',
      clinica: nombreEl.value.trim() || 'AgendaPodoSol',
      link_confirmacion: buildConfirmCitaUrl('ejemplo-token'),
      direccion: dirEl.value.trim() || 'Av. Principal #123',
      horario: horarioEl.value.trim() || 'Lun-Sáb 9:00 AM - 7:00 PM',
      telefono_clinica: telEl.value.trim() || '5512345678',
      total: '$450.00',
    };

    container.querySelector('#preview-category').textContent = meta?.category || '';
    container.querySelector('#preview-title').textContent = (meta?.label || '').toUpperCase();
    container.querySelector('#preview-body').textContent = interpolateTemplate(editorEl.value, sampleVars);
  }

  function loadActiveTemplateIntoEditor() {
    const meta = WHATSAPP_TEMPLATE_CATALOG.find((item) => item.key === activeKey);
    editorLabelEl.textContent = `Mensaje — ${meta?.label || ''}`;
    editorEl.value = draftTemplates[activeKey] ?? '';
    updatePreview();
  }

  selectorEl.addEventListener('change', () => {
    draftTemplates[activeKey] = editorEl.value;
    activeKey = selectorEl.value;
    loadActiveTemplateIntoEditor();
  });

  editorEl.addEventListener('input', () => {
    draftTemplates[activeKey] = editorEl.value;
    updatePreview();
  });

  [nombreEl, telEl, dirEl, horarioEl].forEach((el) => {
    el.addEventListener('input', updatePreview);
  });

  container.querySelector('#cfg-tpl-reset').addEventListener('click', () => {
    const meta = WHATSAPP_TEMPLATE_CATALOG.find((item) => item.key === activeKey);
    if (!meta) return;
    draftTemplates[activeKey] = meta.defaultText;
    editorEl.value = meta.defaultText;
    updatePreview();
  });

  container.querySelectorAll('.var-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const v = chip.dataset.var;
      const start = editorEl.selectionStart ?? editorEl.value.length;
      const end = editorEl.selectionEnd ?? editorEl.value.length;
      editorEl.value = editorEl.value.slice(0, start) + v + editorEl.value.slice(end);
      draftTemplates[activeKey] = editorEl.value;
      editorEl.focus();
      editorEl.setSelectionRange(start + v.length, start + v.length);
      updatePreview();
    });
  });

  container.querySelector('#whatsapp-config-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    draftTemplates[activeKey] = editorEl.value;

    const saveBtn = container.querySelector('#cfg-save-btn');
    saveBtn.disabled = true;

    const plantillasExtra = {};
    for (const item of WHATSAPP_TEMPLATE_CATALOG) {
      if (!item.storageField) {
        plantillasExtra[item.key] = (draftTemplates[item.key] || '').trim();
      }
    }

    const payload = {
      id: 1,
      nombre_clinica: nombreEl.value.trim(),
      telefono_clinica: telEl.value.trim() || null,
      direccion: dirEl.value.trim() || null,
      horario_texto: horarioEl.value.trim() || null,
      plantilla_recordatorio: (draftTemplates.solicitud_confirmacion || '').trim(),
      plantilla_confirmacion: (draftTemplates.cita_confirmada || '').trim(),
      plantillas_extra: plantillasExtra,
    };

    const { error } = await supabase
      .from('configuracion_clinica')
      .upsert(payload, { onConflict: 'id' });

    saveBtn.disabled = false;
    if (error) {
      showToast(formatDbError(error), 'danger');
      return;
    }

    clearClinicConfigCache();
    const sidebarClinic = document.getElementById('sidebar-clinic-name');
    if (sidebarClinic && payload.nombre_clinica) {
      sidebarClinic.textContent = payload.nombre_clinica;
    }
    showToast('Configuración de clínica y plantillas WhatsApp guardada.', 'success');
  });

  loadActiveTemplateIntoEditor();
}
