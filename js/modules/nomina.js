import { supabase, isAdmin, getCurrentUser } from '../supabase-client.js';
import {
  closeModal,
  escapeHtml,
  formatDate,
  formatDbError,
  formatMoney,
  getClinicConfig,
  getDateRangeBounds,
  openModal,
  showToast,
  toLocalDateInput,
} from '../utils.js';

export async function renderNomina(container) {
  if (!isAdmin()) return;

  const [perfRes, clinic] = await Promise.all([
    supabase
      .from('perfiles')
      .select('id, nombre_completo, rol, especialidad, esquema_pago, sueldo_base, porcentaje_comision, activo')
      .order('nombre_completo', { ascending: true }),
    getClinicConfig(),
  ]);

  if (perfRes.error) throw perfRes.error;
  const personal = perfRes.data || [];
  const personalMap = new Map(personal.map((p) => [p.id, p]));

  const boundsSemana = getDateRangeBounds('semana');

  function buildReceiptHtml(recibo, podologo) {
    return `
      <div class="receipt-sheet">
        <div class="receipt-header">
          <div>
            <h2 style="margin:0; color: var(--primary);">${escapeHtml(clinic?.nombre_clinica || 'Clínica Podológica')}</h2>
            ${clinic?.direccion ? `<div class="text-sm muted">${escapeHtml(clinic.direccion)}</div>` : ''}
            ${clinic?.telefono_clinica ? `<div class="text-sm muted">Tel: ${escapeHtml(clinic.telefono_clinica)}</div>` : ''}
          </div>
          <div class="text-right">
            <strong style="font-size:1.05rem;">RECIBO DE NÓMINA</strong>
            <div class="text-xs muted">Folio: ${escapeHtml(String(recibo.id || '').slice(0, 8).toUpperCase())}</div>
            <div class="text-xs muted">Emisión: ${escapeHtml(formatDate(new Date().toISOString()))}</div>
          </div>
        </div>

        <div class="grid-2" style="margin-bottom:1.25rem;">
          <div>
            <div class="text-xs muted">COLABORADOR</div>
            <strong>${escapeHtml(podologo?.nombre_completo || 'Podólogo')}</strong>
            ${podologo?.especialidad ? `<div class="text-sm muted">${escapeHtml(podologo.especialidad)}</div>` : ''}
          </div>
          <div class="text-right">
            <div class="text-xs muted">PERIODO LIQUIDADO</div>
            <strong>${escapeHtml(formatDate(recibo.periodo_inicio))} al ${escapeHtml(formatDate(recibo.periodo_fin))}</strong>
            <div class="text-sm muted" style="text-transform:capitalize;">Método: ${escapeHtml(recibo.metodo_pago || 'efectivo')}</div>
          </div>
        </div>

        <table style="margin-bottom:1rem;">
          <thead>
            <tr>
              <th>Concepto</th>
              <th class="text-right">Detalle</th>
              <th class="text-right">Importe</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Citas asistidas en el periodo</td>
              <td class="text-right">${Number(recibo.citas_atendidas || 0)} citas (Total generado: ${formatMoney(recibo.total_generado_servicios)})</td>
              <td class="text-right">—</td>
            </tr>
            <tr>
              <td>Sueldo Base</td>
              <td class="text-right">Esquema: ${escapeHtml(podologo?.esquema_pago || '—')}</td>
              <td class="text-right">${formatMoney(recibo.monto_sueldo_base)}</td>
            </tr>
            <tr>
              <td>Comisiones por servicios</td>
              <td class="text-right">${Number(podologo?.porcentaje_comision || 0)}%</td>
              <td class="text-right">${formatMoney(recibo.monto_comisiones)}</td>
            </tr>
            <tr>
              <td>Bonos adicionales</td>
              <td class="text-right">—</td>
              <td class="text-right">${formatMoney(recibo.bonos)}</td>
            </tr>
            <tr>
              <td>Deducciones</td>
              <td class="text-right">—</td>
              <td class="text-right" style="color:var(--danger);">-${formatMoney(recibo.deducciones)}</td>
            </tr>
          </tbody>
        </table>

        <div class="summary-box">
          <div class="summary-row total" style="margin-top:0; border-top:none; padding-top:0;">
            <span>TOTAL NETO A PAGAR</span>
            <span>${formatMoney(recibo.total_neto)}</span>
          </div>
        </div>

        ${recibo.notas ? `<p class="text-sm muted" style="margin-top:0.85rem;"><strong>Notas:</strong> ${escapeHtml(recibo.notas)}</p>` : ''}

        <div class="receipt-signatures">
          <div class="signature-line">Firma del Administrador</div>
          <div class="signature-line">Firma de Conformidad (${escapeHtml(podologo?.nombre_completo || '')})</div>
        </div>
      </div>
    `;
  }

  function printReceipt(recibo) {
    const podologo = personalMap.get(recibo.podologo_id);
    const receiptHtml = buildReceiptHtml(recibo, podologo);
    const printArea = document.getElementById('print-area');
    printArea.innerHTML = receiptHtml;

    openModal(
      'Vista de Recibo de Nómina',
      `
        <div class="stack-md">
          ${receiptHtml}
          <div class="modal-footer no-print">
            <button type="button" class="btn btn-outline" id="rec-close-btn">Cerrar</button>
            <button type="button" class="btn btn-primary" id="rec-print-btn">Imprimir Recibo</button>
          </div>
        </div>
      `,
      {
        large: true,
        onOpen: (body) => {
          body.querySelector('#rec-close-btn').addEventListener('click', closeModal);
          body.querySelector('#rec-print-btn').addEventListener('click', () => window.print());
        },
      }
    );
  }

  async function loadRecibosHistory() {
    const { data, error } = await supabase
      .from('nomina_recibos')
      .select('*')
      .order('periodo_fin', { ascending: false })
      .limit(50);

    if (error) {
      showToast(formatDbError(error), 'danger');
      return;
    }

    const recibos = data || [];
    const tbody = container.querySelector('#nomina-history-tbody');
    if (recibos.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No hay recibos de nómina generados aún.</td></tr>`;
      return;
    }

    tbody.innerHTML = recibos.map((r) => {
      const pod = personalMap.get(r.podologo_id);
      return `
        <tr>
          <td><strong>${escapeHtml(pod?.nombre_completo || 'Podólogo')}</strong></td>
          <td class="text-sm">${escapeHtml(formatDate(r.periodo_inicio))} - ${escapeHtml(formatDate(r.periodo_fin))}</td>
          <td class="text-right">${Number(r.citas_atendidas || 0)}</td>
          <td class="text-right">${formatMoney(r.total_generado_servicios)}</td>
          <td class="text-right font-bold">${formatMoney(r.total_neto)}</td>
          <td>
            <span class="badge ${r.pagado ? 'badge-success' : 'badge-warning'}">
              ${r.pagado ? 'Pagado' : 'Pendiente'}
            </span>
          </td>
          <td>
            <div class="actions-cell">
              <button type="button" class="btn btn-outline btn-sm btn-print-recibo" data-id="${escapeHtml(r.id)}">Imprimir</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.btn-print-recibo').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = recibos.find((x) => x.id === btn.dataset.id);
        if (rec) printReceipt(rec);
      });
    });
  }

  container.innerHTML = `
    <div class="stack-lg">
      <section class="card stack-md">
        <div class="card-header" style="margin-bottom:0;">
          <h3 class="card-title">Generador de Recibo de Nómina</h3>
        </div>

        <form id="nomina-form" class="stack-md">
          <div class="grid-3">
            <div class="form-group">
              <label for="nom-podologo">Podólogo / Colaborador *</label>
              <select id="nom-podologo" required>
                <option value="">Selecciona...</option>
                ${personal.map((p) => `
                  <option value="${escapeHtml(p.id)}">
                    ${escapeHtml(p.nombre_completo)} (${escapeHtml(p.esquema_pago || 'comision')} · ${Number(p.porcentaje_comision || 0)}%)
                  </option>
                `).join('')}
              </select>
            </div>
            <div class="form-group">
              <label for="nom-inicio">Periodo inicio *</label>
              <input type="date" id="nom-inicio" required value="${escapeHtml(boundsSemana.startDate)}" />
            </div>
            <div class="form-group">
              <label for="nom-fin">Periodo fin *</label>
              <input type="date" id="nom-fin" required value="${escapeHtml(boundsSemana.endDate)}" />
            </div>
          </div>

          <div class="toolbar" style="margin-bottom:0;">
            <button type="button" id="nom-calcular-btn" class="btn btn-outline">Calcular Citas y Comisiones del Periodo</button>
            <div id="nom-calc-summary" class="text-sm muted">Selecciona podólogo y rango de fechas, luego presiona Calcular.</div>
          </div>

          <div class="grid-3">
            <div class="form-group">
              <label for="nom-citas">Citas asistidas</label>
              <input type="number" id="nom-citas" min="0" step="1" value="0" />
            </div>
            <div class="form-group">
              <label for="nom-generado">Total generado en servicios</label>
              <input type="number" id="nom-generado" min="0" step="0.01" value="0" />
            </div>
            <div class="form-group">
              <label for="nom-metodo">Método de pago</label>
              <select id="nom-metodo">
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="tarjeta">Tarjeta</option>
              </select>
            </div>
          </div>

          <div class="grid-3">
            <div class="form-group">
              <label for="nom-sueldo">Monto sueldo base</label>
              <input type="number" id="nom-sueldo" min="0" step="0.01" value="0" />
            </div>
            <div class="form-group">
              <label for="nom-comisiones">Monto comisiones</label>
              <input type="number" id="nom-comisiones" min="0" step="0.01" value="0" />
            </div>
            <div class="form-group">
              <label for="nom-bonos">Bonos</label>
              <input type="number" id="nom-bonos" min="0" step="0.01" value="0" />
            </div>
          </div>

          <div class="grid-3">
            <div class="form-group">
              <label for="nom-deducciones">Deducciones</label>
              <input type="number" id="nom-deducciones" min="0" step="0.01" value="0" />
            </div>
            <div class="form-group">
              <label for="nom-total">Total neto a pagar</label>
              <input type="number" id="nom-total" step="0.01" value="0" readonly style="font-weight:700; color:var(--primary);" />
            </div>
            <div class="form-group">
              <label for="nom-notas">Notas del recibo</label>
              <input type="text" id="nom-notas" placeholder="Observaciones opcionales" />
            </div>
          </div>

          <div class="grid-2">
            <label class="checkbox-row">
              <input type="checkbox" id="nom-pagado" checked />
              <span>Marcar recibo como pagado</span>
            </label>
            <label class="checkbox-row">
              <input type="checkbox" id="nom-registrar-caja" checked />
              <span>Registrar automáticamente este egreso en Movimientos de Caja</span>
            </label>
          </div>

          <div class="text-right">
            <button type="submit" id="nom-save-btn" class="btn btn-primary">Guardar Recibo y Vista Previa</button>
          </div>
        </form>
      </section>

      <section class="card">
        <div class="card-header">
          <h3 class="card-title">Historial de Recibos Generados</h3>
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Colaborador</th>
                <th>Periodo</th>
                <th class="text-right">Citas</th>
                <th class="text-right">Generado</th>
                <th class="text-right">Total Neto</th>
                <th>Estatus</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody id="nomina-history-tbody">
              <tr><td colspan="7" class="empty-state">Cargando historial...</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;

  const sueldoEl = container.querySelector('#nom-sueldo');
  const comisionesEl = container.querySelector('#nom-comisiones');
  const bonosEl = container.querySelector('#nom-bonos');
  const deduccionesEl = container.querySelector('#nom-deducciones');
  const totalEl = container.querySelector('#nom-total');

  function recalcTotalNeto() {
    const net =
      Number(sueldoEl.value || 0) +
      Number(comisionesEl.value || 0) +
      Number(bonosEl.value || 0) -
      Number(deduccionesEl.value || 0);
    totalEl.value = Math.max(0, net).toFixed(2);
  }

  [sueldoEl, comisionesEl, bonosEl, deduccionesEl].forEach((input) => {
    input.addEventListener('input', recalcTotalNeto);
  });

  container.querySelector('#nom-calcular-btn').addEventListener('click', async () => {
    const podId = container.querySelector('#nom-podologo').value;
    const inicio = container.querySelector('#nom-inicio').value;
    const fin = container.querySelector('#nom-fin').value;

    if (!podId || !inicio || !fin) {
      showToast('Selecciona podólogo y rango de fechas.', 'warning');
      return;
    }

    const pod = personalMap.get(podId);
    const bounds = getDateRangeBounds('personalizado', inicio, fin);

    const { data: citas, error } = await supabase
      .from('citas')
      .select('id, total, estatus')
      .eq('podologo_id', podId)
      .eq('estatus', 'asistida')
      .gte('inicio', bounds.startIso)
      .lte('inicio', bounds.endIso);

    if (error) {
      showToast(formatDbError(error), 'danger');
      return;
    }

    const citasList = citas || [];
    const totalGen = citasList.reduce((acc, c) => acc + Number(c.total || 0), 0);

    const esquema = pod?.esquema_pago || 'comision';
    const sueldoBase = esquema === 'comision' ? 0 : Number(pod?.sueldo_base || 0);
    const pct = Number(pod?.porcentaje_comision || 0);
    const comision = esquema === 'sueldo_base' ? 0 : (totalGen * pct) / 100;

    container.querySelector('#nom-citas').value = citasList.length;
    container.querySelector('#nom-generado').value = totalGen.toFixed(2);
    sueldoEl.value = sueldoBase.toFixed(2);
    comisionesEl.value = comision.toFixed(2);
    recalcTotalNeto();

    container.querySelector('#nom-calc-summary').textContent =
      `${citasList.length} citas asistidas · Total generado: ${formatMoney(totalGen)} · Esquema: ${esquema} (${pct}%)`;
  });

  container.querySelector('#nomina-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = container.querySelector('#nom-save-btn');
    saveBtn.disabled = true;

    const podId = container.querySelector('#nom-podologo').value;
    const pod = personalMap.get(podId);
    const periodoInicio = container.querySelector('#nom-inicio').value;
    const periodoFin = container.querySelector('#nom-fin').value;
    const totalNeto = Number(totalEl.value || 0);
    const metodoPago = container.querySelector('#nom-metodo').value;
    const pagado = container.querySelector('#nom-pagado').checked;
    const registrarCaja = container.querySelector('#nom-registrar-caja').checked;

    const payload = {
      id: crypto.randomUUID(),
      podologo_id: podId,
      periodo_inicio: periodoInicio,
      periodo_fin: periodoFin,
      citas_atendidas: Number(container.querySelector('#nom-citas').value || 0),
      total_generado_servicios: Number(container.querySelector('#nom-generado').value || 0),
      monto_sueldo_base: Number(sueldoEl.value || 0),
      monto_comisiones: Number(comisionesEl.value || 0),
      bonos: Number(bonosEl.value || 0),
      deducciones: Number(deduccionesEl.value || 0),
      total_neto: totalNeto,
      metodo_pago: metodoPago,
      pagado,
      notas: container.querySelector('#nom-notas').value.trim() || null,
    };

    try {
      const { error } = await supabase.from('nomina_recibos').insert(payload);
      if (error) throw error;

      if (registrarCaja && totalNeto > 0) {
        const { error: cajaErr } = await supabase.from('movimientos_caja').insert({
          fecha: new Date().toISOString(),
          tipo: 'egreso',
          categoria: 'Nómina',
          concepto: `Pago de nómina (${formatDate(periodoInicio)} al ${formatDate(periodoFin)})`,
          monto: totalNeto,
          metodo_pago: metodoPago,
          proveedor_beneficiario: pod?.nombre_completo || 'Podólogo',
          registrado_por: getCurrentUser()?.id || null,
        });
        if (cajaErr) {
          showToast(`Recibo guardado, pero falló registro en caja: ${formatDbError(cajaErr)}`, 'warning');
        }
      }

      showToast('Recibo de nómina guardado.', 'success');
      await loadRecibosHistory();
      printReceipt(payload);
    } catch (err) {
      showToast(formatDbError(err), 'danger');
    } finally {
      saveBtn.disabled = false;
    }
  });

  await loadRecibosHistory();
}
