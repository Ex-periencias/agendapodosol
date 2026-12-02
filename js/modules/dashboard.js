import { supabase, isAdmin } from '../supabase-client.js';
import {
  escapeHtml,
  formatMoney,
  formatTime,
  getDateRangeBounds,
} from '../utils.js';

const STATUS_BADGE = {
  agendada: { label: 'Agendada', cls: 'badge-info' },
  confirmada: { label: 'Confirmada', cls: 'badge-teal' },
  asistida: { label: 'Asistida', cls: 'badge-success' },
  cancelada: { label: 'Cancelada', cls: 'badge-danger' },
  no_asistio: { label: 'No asistió', cls: 'badge-warning' },
};

export async function renderDashboard(container) {
  const admin = isAdmin();
  const { startIso, endIso, startDate } = getDateRangeBounds('hoy');

  const queries = [
    supabase
      .from('citas')
      .select('id, paciente_id, podologo_id, inicio, fin, estatus, motivo_breve, pagada, total')
      .gte('inicio', startIso)
      .lte('inicio', endIso)
      .order('inicio', { ascending: true }),
    supabase
      .from('v_pacientes_seguros')
      .select('id, nombre_completo'),
    supabase
      .from('perfiles')
      .select('id, nombre_completo'),
    supabase
      .from('catalogo_items')
      .select('id, codigo, nombre, stock_actual, stock_minimo, tipo, activo')
      .eq('tipo', 'producto')
      .eq('activo', true)
      .order('stock_actual', { ascending: true }),
  ];

  if (admin) {
    queries.push(
      supabase
        .from('movimientos_caja')
        .select('id, tipo, monto, metodo_pago, fecha')
        .eq('tipo', 'ingreso')
        .gte('fecha', startIso)
        .lte('fecha', endIso)
    );
  }

  const results = await Promise.all(queries);
  const citasRes = results[0];
  const pacRes = results[1];
  const perfRes = results[2];
  const stockRes = results[3];
  const cajaRes = admin ? results[4] : null;

  if (citasRes.error) throw citasRes.error;

  const citasHoy = citasRes.data || [];
  const pacientesMap = new Map((pacRes.data || []).map((p) => [p.id, p]));
  const podologosMap = new Map((perfRes.data || []).map((p) => [p.id, p]));
  const productos = stockRes.data || [];
  const lowStock = productos.filter((p) => Number(p.stock_actual) <= Number(p.stock_minimo));

  const citasProgramadas = citasHoy.filter((c) => c.estatus !== 'cancelada').length;
  const citasAsistidas = citasHoy.filter((c) => c.estatus === 'asistida').length;

  let ingresosTotal = 0;
  const ingresosPorMetodo = { efectivo: 0, tarjeta: 0, transferencia: 0 };

  if (admin && cajaRes && !cajaRes.error) {
    for (const mov of cajaRes.data || []) {
      const monto = Number(mov.monto || 0);
      ingresosTotal += monto;
      if (ingresosPorMetodo[mov.metodo_pago] !== undefined) {
        ingresosPorMetodo[mov.metodo_pago] += monto;
      }
    }
  }

  container.innerHTML = `
    <div class="stack-lg">
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Citas Programadas Hoy</div>
          <div class="kpi-value">${citasProgramadas}</div>
          <div class="kpi-sub">${citasHoy.length} en agenda (${escapeHtml(startDate)})</div>
        </div>

        <div class="kpi-card kpi-success">
          <div class="kpi-label">Citas Asistidas Hoy</div>
          <div class="kpi-value">${citasAsistidas}</div>
          <div class="kpi-sub">Consultas completadas</div>
        </div>

        <div class="kpi-card ${lowStock.length > 0 ? 'kpi-danger' : 'kpi-success'}">
          <div class="kpi-label">Alertas de Stock Mínimo</div>
          <div class="kpi-value">${lowStock.length}</div>
          <div class="kpi-sub">${lowStock.length > 0 ? 'Productos por reabastecer' : 'Inventario saludable'}</div>
        </div>

        ${admin ? `
          <div class="kpi-card kpi-info">
            <div class="kpi-label">Ingresos del Día</div>
            <div class="kpi-value">${formatMoney(ingresosTotal)}</div>
            <div class="kpi-sub">
              Efectivo: ${formatMoney(ingresosPorMetodo.efectivo)} ·
              Tarjeta: ${formatMoney(ingresosPorMetodo.tarjeta)} ·
              Transf.: ${formatMoney(ingresosPorMetodo.transferencia)}
            </div>
          </div>
        ` : ''}
      </div>

      <div class="grid-2">
        <section class="card">
          <div class="card-header">
            <h3 class="card-title">Agenda de Hoy</h3>
            <a href="#agenda" class="btn btn-outline btn-sm">Ver agenda completa</a>
          </div>
          ${citasHoy.length === 0 ? `
            <div class="empty-state">No hay citas registradas para hoy.</div>
          ` : `
            <div class="table-responsive">
              <table>
                <thead>
                  <tr>
                    <th>Hora</th>
                    <th>Paciente</th>
                    <th>Podólogo</th>
                    <th>Estatus</th>
                  </tr>
                </thead>
                <tbody>
                  ${citasHoy.map((c) => {
                    const pac = pacientesMap.get(c.paciente_id);
                    const pod = podologosMap.get(c.podologo_id);
                    const st = STATUS_BADGE[c.estatus] || { label: c.estatus, cls: 'badge-neutral' };
                    return `
                      <tr>
                        <td class="font-bold">${escapeHtml(formatTime(c.inicio))}</td>
                        <td>${escapeHtml(pac?.nombre_completo || 'Paciente')}</td>
                        <td>${escapeHtml(pod?.nombre_completo || '—')}</td>
                        <td><span class="badge ${st.cls}">${escapeHtml(st.label)}</span></td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `}
        </section>

        <section class="card">
          <div class="card-header">
            <h3 class="card-title">Alertas de Stock Mínimo</h3>
            <a href="#inventario" class="btn btn-outline btn-sm">Ir a inventario</a>
          </div>
          ${lowStock.length === 0 ? `
            <div class="empty-state">Todos los productos tienen stock suficiente.</div>
          ` : `
            <div class="table-responsive">
              <table>
                <thead>
                  <tr>
                    <th>Estado</th>
                    <th>Producto</th>
                    <th class="text-right">Actual</th>
                    <th class="text-right">Mínimo</th>
                  </tr>
                </thead>
                <tbody>
                  ${lowStock.map((item) => `
                    <tr>
                      <td><span class="traffic-dot traffic-red" title="Stock bajo"></span></td>
                      <td>
                        <strong>${escapeHtml(item.nombre)}</strong>
                        ${item.codigo ? `<div class="text-xs muted">${escapeHtml(item.codigo)}</div>` : ''}
                      </td>
                      <td class="text-right font-bold" style="color: var(--danger);">${Number(item.stock_actual)}</td>
                      <td class="text-right">${Number(item.stock_minimo)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </section>
      </div>
    </div>
  `;
}
