import { supabase, isAdmin } from '../supabase-client.js';
import {
  buildConfirmCitaUrl,
  clearClinicConfigCache,
  escapeHtml,
  formatDbError,
  getClinicConfig,
  interpolateTemplate,
  showToast,
} from '../utils.js';

const VARS = ['{paciente}', '{fecha}', '{hora}', '{podologo}', '{clinica}', '{link_confirmacion}'];

export async function renderWhatsapp(container) {
  if (!isAdmin()) return;

  const config = await getClinicConfig(true);
  let lastFocusedTextarea = null;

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

          <div>
            <div class="text-xs muted" style="margin-bottom:0.35rem;">Haz clic en una variable para insertarla en la plantilla activa:</div>
            <div class="actions-cell">
              ${VARS.map((v) => `<button type="button" class="btn btn-outline btn-sm var-chip" data-var="${v}">${v}</button>`).join('')}
            </div>
          </div>

          <div class="form-group">
            <label for="cfg-tpl-recordatorio">Plantilla de Recordatorio de Cita</label>
            <textarea id="cfg-tpl-recordatorio" rows="3">${escapeHtml(config?.plantilla_recordatorio || '')}</textarea>
          </div>

          <div class="form-group">
            <label for="cfg-tpl-confirmacion">Plantilla de Confirmación de Cita</label>
            <textarea id="cfg-tpl-confirmacion" rows="3">${escapeHtml(config?.plantilla_confirmacion || '')}</textarea>
          </div>

          <div class="text-right">
            <button type="submit" id="cfg-save-btn" class="btn btn-primary">Guardar Configuración</button>
          </div>
        </form>
      </section>

      <section class="card stack-md">
        <div class="card-header" style="margin-bottom:0;">
          <h3 class="card-title">Vista Previa de Mensajes WhatsApp</h3>
        </div>

        <div class="summary-box stack-sm">
          <div class="text-xs muted font-bold">RECORDATORIO (EJEMPLO)</div>
          <p id="preview-recordatorio" style="margin:0; white-space:pre-wrap;"></p>
        </div>

        <div class="summary-box stack-sm">
          <div class="text-xs muted font-bold">CONFIRMACIÓN (EJEMPLO)</div>
          <p id="preview-confirmacion" style="margin:0; white-space:pre-wrap;"></p>
        </div>

        <div class="alert alert-info text-sm">
          Las variables <code>{paciente}</code>, <code>{fecha}</code>, <code>{hora}</code>, <code>{podologo}</code>, <code>{clinica}</code> y <code>{link_confirmacion}</code> se reemplazan automáticamente desde el módulo de Agenda al enviar WhatsApp. Si la plantilla de recordatorio no incluye <code>{link_confirmacion}</code>, el enlace se agregará al final automáticamente.
        </div>
      </section>
    </div>
  `;

  const tplRec = container.querySelector('#cfg-tpl-recordatorio');
  const tplConf = container.querySelector('#cfg-tpl-confirmacion');
  const nombreEl = container.querySelector('#cfg-nombre');
  lastFocusedTextarea = tplRec;

  [tplRec, tplConf].forEach((el) => {
    el.addEventListener('focus', () => {
      lastFocusedTextarea = el;
    });
    el.addEventListener('input', updatePreviews);
  });
  nombreEl.addEventListener('input', updatePreviews);

  function updatePreviews() {
    const sampleVars = {
      paciente: 'María López',
      fecha: '25 nov 2026',
      hora: '10:30 a.m.',
      podologo: 'Lic. Carlos Ruiz',
      clinica: nombreEl.value.trim() || 'AgendaPodoSol',
      link_confirmacion: buildConfirmCitaUrl('ejemplo-token'),
    };
    container.querySelector('#preview-recordatorio').textContent = interpolateTemplate(tplRec.value, sampleVars);
    container.querySelector('#preview-confirmacion').textContent = interpolateTemplate(tplConf.value, sampleVars);
  }

  container.querySelectorAll('.var-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const target = lastFocusedTextarea || tplRec;
      const v = chip.dataset.var;
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? target.value.length;
      target.value = target.value.slice(0, start) + v + target.value.slice(end);
      target.focus();
      target.setSelectionRange(start + v.length, start + v.length);
      updatePreviews();
    });
  });

  container.querySelector('#whatsapp-config-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = container.querySelector('#cfg-save-btn');
    saveBtn.disabled = true;

    const payload = {
      id: 1,
      nombre_clinica: nombreEl.value.trim(),
      telefono_clinica: container.querySelector('#cfg-telefono').value.trim() || null,
      direccion: container.querySelector('#cfg-direccion').value.trim() || null,
      horario_texto: container.querySelector('#cfg-horario').value.trim() || null,
      plantilla_recordatorio: tplRec.value.trim(),
      plantilla_confirmacion: tplConf.value.trim(),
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
    showToast('Configuración de clínica y WhatsApp guardada.', 'success');
  });

  updatePreviews();
}
