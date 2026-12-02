import { supabase, isAdmin, getCurrentUser } from '../supabase-client.js';
import {
  closeModal,
  escapeHtml,
  formatDateTime,
  formatDbError,
  formatMoney,
  getDateRangeBounds,
  openModal,
  showToast,
  toLocalDateInput,
  toLocalDateTimeInput,
} from '../utils.js';

const state = {
  preset: 'hoy',
  startDate: toLocalDateInput(),
  endDate: toLocalDateInput(),
};

export async function renderCaja(container) {
  if (!isAdmin()) return;

  async function loadAndRender() {
    const bounds = getDateRangeBounds(state.preset, state.startDate, state.endDate);

    const { data: movimientos, error } = await supabase
      .from('movimientos_caja')
      .select('*')
      .gte('fecha', bounds.startIso)
      .lte('fecha', bounds.endIso)
      .order('fecha', { ascending: false });

    if (error) {
      showToast(formatDbError(error), 'danger');
      return;
    }

    const list = movimientos || [];
    let totalIngresos = 0;
    let totalEgresos = 0;
    const ingMetodo = { efectivo: 0, tarjeta: 0, transferencia: 0 };

    for (const m of list) {
      const monto = Number(m.monto || 0);
      if (m.tipo === 'ingreso') {
        totalIngresos += monto;
        if (ingMetodo[m.metodo_pago] !== undefined) {
          ingMetodo[m.metodo_pago] += monto;
        }
      } else if (m.tipo === 'egreso') {
        totalEgresos += monto;
      }
    }

    const balanceNeto = totalIngresos - totalEgresos;

    container.querySelector('#caja-kpi-ingresos').textContent = formatMoney(totalIngresos);
    container.querySelector('#caja-kpi-ing-sub').textContent =
      `Efectivo: ${formatMoney(ingMetodo.efectivo)} · Tarjeta: ${formatMoney(ingMetodo.tarjeta)} · Transf.: ${formatMoney(ingMetodo.transferencia)}`;
    container.querySelector('#caja-kpi-egresos').textContent = formatMoney(totalEgresos);
    const balEl = container.querySelector('#caja-kpi-balance');
    balEl.textContent = formatMoney(balanceNeto);
    balEl.style.color = balanceNeto < 0 ? 'var(--danger)' : 'var(--primary)';

    const tbody = container.querySelector('#caja-tbody');
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No hay movimientos en el periodo seleccionado.</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((m) => {
      const isIng = m.tipo === 'ingreso';
      return `
        <tr>
          <td class="text-sm">${escapeHtml(formatDateTime(m.fecha))}</td>
          <td>
            <span class="badge ${isIng ? 'badge-success' : 'badge-danger'}">
              ${isIng ? 'Ingreso' : 'Egreso'}
            </span>
          </td>
          <td>${escapeHtml(m.categoria || '—')}</td>
          <td>${escapeHtml(m.concepto || '—')}</td>
          <td>${escapeHtml(m.proveedor_beneficiario || '—')}</td>
          <td style="text-transform:capitalize;">${escapeHtml(m.metodo_pago || '—')}</td>
          <td class="text-right font-bold" style="color: ${isIng ? 'var(--success)' : 'var(--danger)'};">
            ${isIng ? '+' : '-'}${formatMoney(m.monto)}
          </td>
        </tr>
      `;
    }).join('');
  }

  function openEgresoModal() {
    openModal(
      'Registrar Egreso / Pago a Proveedor',
      `
        <form id="egreso-form" class="stack-md">
          <div id="egreso-error" class="alert alert-danger hidden"></div>

          <div class="grid-2">
            <div class="form-group">
              <label for="egr-fecha">Fecha y hora *</label>
              <input type="datetime-local" id="egr-fecha" required value="${toLocalDateTimeInput()}" />
            </div>
            <div class="form-group">
              <label for="egr-categoria">Categoría *</label>
              <select id="egr-categoria" required>
                <option value="Proveedores">Proveedores</option>
                <option value="Insumos médicos">Insumos médicos</option>
                <option value="Renta y servicios">Renta y servicios</option>
                <option value="Mantenimiento">Mantenimiento</option>
                <option value="Nómina">Nómina</option>
                <option value="Otros gastos">Otros gastos</option>
              </select>
            </div>
          </div>

          <div class="form-group">
            <label for="egr-concepto">Concepto *</label>
            <input type="text" id="egr-concepto" required placeholder="Ej. Compra de instrumental / Pago de renta" />
          </div>

          <div class="grid-3">
            <div class="form-group">
              <label for="egr-proveedor">Proveedor / Beneficiario</label>
              <input type="text" id="egr-proveedor" placeholder="Nombre del proveedor" />
            </div>
            <div class="form-group">
              <label for="egr-monto">Monto (MXN) *</label>
              <input type="number" id="egr-monto" required min="0.01" step="0.01" />
            </div>
            <div class="form-group">
              <label for="egr-metodo">Método de pago *</label>
              <select id="egr-metodo" required>
                <option value="efectivo">Efectivo</option>
                <option value="tarjeta">Tarjeta</option>
                <option value="transferencia">Transferencia</option>
              </select>
            </div>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="egr-cancel-btn">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="egr-save-btn">Registrar Egreso</button>
          </div>
        </form>
      `,
      {
        onOpen: (body) => {
          const errBox = body.querySelector('#egreso-error');
          body.querySelector('#egr-cancel-btn').addEventListener('click', closeModal);

          body.querySelector('#egreso-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            errBox.classList.add('hidden');
            const saveBtn = body.querySelector('#egr-save-btn');
            saveBtn.disabled = true;

            const payload = {
              fecha: new Date(body.querySelector('#egr-fecha').value).toISOString(),
              tipo: 'egreso',
              categoria: body.querySelector('#egr-categoria').value,
              concepto: body.querySelector('#egr-concepto').value.trim(),
              proveedor_beneficiario: body.querySelector('#egr-proveedor').value.trim() || null,
              monto: Number(body.querySelector('#egr-monto').value || 0),
              metodo_pago: body.querySelector('#egr-metodo').value,
              registrado_por: getCurrentUser()?.id || null,
            };

            const { error } = await supabase.from('movimientos_caja').insert(payload);
            saveBtn.disabled = false;

            if (error) {
              errBox.textContent = formatDbError(error);
              errBox.classList.remove('hidden');
              return;
            }

            showToast('Egreso registrado correctamente.', 'success');
            closeModal();
            await loadAndRender();
          });
        },
      }
    );
  }

  container.innerHTML = `
    <div class="stack-lg">
      <div class="card">
        <div class="toolbar" style="margin-bottom:0;">
          <div class="filter-group">
            <div class="form-group">
              <label for="caja-preset">Periodo</label>
              <select id="caja-preset">
                <option value="hoy" ${state.preset === 'hoy' ? 'selected' : ''}>Hoy</option>
                <option value="semana" ${state.preset === 'semana' ? 'selected' : ''}>Esta Semana</option>
                <option value="mes" ${state.preset === 'mes' ? 'selected' : ''}>Este Mes</option>
                <option value="personalizado" ${state.preset === 'personalizado' ? 'selected' : ''}>Rango personalizado</option>
              </select>
            </div>

            <div class="form-group ${state.preset === 'personalizado' ? '' : 'hidden'}" id="caja-start-wrap">
              <label for="caja-start">Desde</label>
              <input type="date" id="caja-start" value="${escapeHtml(state.startDate)}" />
            </div>

            <div class="form-group ${state.preset === 'personalizado' ? '' : 'hidden'}" id="caja-end-wrap">
              <label for="caja-end">Hasta</label>
              <input type="date" id="caja-end" value="${escapeHtml(state.endDate)}" />
            </div>
          </div>

          <button type="button" id="caja-new-egreso" class="btn btn-primary">+ Registrar Egreso / Pago a Proveedor</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card kpi-success">
          <div class="kpi-label">Total Ingresos</div>
          <div class="kpi-value" id="caja-kpi-ingresos">$0.00</div>
          <div class="kpi-sub" id="caja-kpi-ing-sub">Efectivo: $0.00 · Tarjeta: $0.00 · Transf.: $0.00</div>
        </div>
        <div class="kpi-card kpi-danger">
          <div class="kpi-label">Total Egresos</div>
          <div class="kpi-value" id="caja-kpi-egresos">$0.00</div>
          <div class="kpi-sub">Pagos a proveedores, gastos y nómina</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Balance Neto</div>
          <div class="kpi-value" id="caja-kpi-balance">$0.00</div>
          <div class="kpi-sub">Ingresos menos egresos del periodo</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Movimientos de Caja</h3>
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Tipo</th>
                <th>Categoría</th>
                <th>Concepto</th>
                <th>Proveedor / Beneficiario</th>
                <th>Método</th>
                <th class="text-right">Monto</th>
              </tr>
            </thead>
            <tbody id="caja-tbody">
              <tr><td colspan="7" class="empty-state">Cargando movimientos...</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const presetEl = container.querySelector('#caja-preset');
  const startWrap = container.querySelector('#caja-start-wrap');
  const endWrap = container.querySelector('#caja-end-wrap');
  const startEl = container.querySelector('#caja-start');
  const endEl = container.querySelector('#caja-end');

  presetEl.addEventListener('change', () => {
    state.preset = presetEl.value;
    const custom = state.preset === 'personalizado';
    startWrap.classList.toggle('hidden', !custom);
    endWrap.classList.toggle('hidden', !custom);
    loadAndRender();
  });

  startEl.addEventListener('change', () => {
    state.startDate = startEl.value;
    loadAndRender();
  });

  endEl.addEventListener('change', () => {
    state.endDate = endEl.value;
    loadAndRender();
  });

  container.querySelector('#caja-new-egreso').addEventListener('click', openEgresoModal);

  await loadAndRender();
}
