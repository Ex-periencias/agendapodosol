import { supabase, isAdmin } from '../supabase-client.js';
import {
  closeModal,
  escapeHtml,
  formatDbError,
  formatMoney,
  openModal,
  showToast,
} from '../utils.js';

export async function renderInventario(container) {
  const admin = isAdmin();
  let items = [];
  let activeTab = 'servicio';

  async function fetchItems() {
    const { data, error } = await supabase
      .from('catalogo_items')
      .select('*')
      .order('nombre', { ascending: true });
    if (error) throw error;
    items = data || [];
  }

  function renderList(searchTerm = '') {
    const q = searchTerm.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (item.tipo !== activeTab) return false;
      if (!q) return true;
      return (
        (item.nombre || '').toLowerCase().includes(q) ||
        (item.codigo || '').toLowerCase().includes(q) ||
        (item.descripcion || '').toLowerCase().includes(q)
      );
    });

    const isProducto = activeTab === 'producto';
    const thead = container.querySelector('#inv-thead');
    const tbody = container.querySelector('#inv-tbody');

    thead.innerHTML = `
      <tr>
        <th>Código</th>
        <th>Nombre</th>
        <th class="text-right">Precio</th>
        <th class="text-right">Costo</th>
        ${isProducto ? '<th>Semáforo</th><th class="text-right">Stock Actual</th><th class="text-right">Stock Mín.</th>' : ''}
        <th>Estado</th>
        ${admin ? '<th>Acciones</th>' : ''}
      </tr>
    `;

    if (filtered.length === 0) {
      const cols = (isProducto ? 8 : 5) + (admin ? 1 : 0);
      tbody.innerHTML = `<tr><td colspan="${cols}" class="empty-state">No hay ${isProducto ? 'productos' : 'servicios'} registrados.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((item) => {
      const low = isProducto && Number(item.stock_actual) <= Number(item.stock_minimo);
      return `
        <tr>
          <td class="text-sm muted">${escapeHtml(item.codigo || '—')}</td>
          <td>
            <strong>${escapeHtml(item.nombre)}</strong>
            ${item.descripcion ? `<div class="text-xs muted">${escapeHtml(item.descripcion)}</div>` : ''}
          </td>
          <td class="text-right font-bold">${formatMoney(item.precio)}</td>
          <td class="text-right muted">${formatMoney(item.costo_unitario)}</td>
          ${isProducto ? `
            <td>
              <span class="traffic-dot ${low ? 'traffic-red' : 'traffic-green'}"></span>
              <span class="text-xs" style="margin-left:6px; color: ${low ? 'var(--danger)' : 'var(--success)'};">
                ${low ? 'Stock bajo' : 'Óptimo'}
              </span>
            </td>
            <td class="text-right font-bold">${Number(item.stock_actual)}</td>
            <td class="text-right">${Number(item.stock_minimo)}</td>
          ` : ''}
          <td>
            <span class="badge ${item.activo ? 'badge-success' : 'badge-neutral'}">
              ${item.activo ? 'Activo' : 'Inactivo'}
            </span>
          </td>
          ${admin ? `
            <td>
              <div class="actions-cell">
                <button type="button" class="btn btn-outline btn-sm btn-edit-item" data-id="${escapeHtml(item.id)}">Editar</button>
              </div>
            </td>
          ` : ''}
        </tr>
      `;
    }).join('');

    if (admin) {
      tbody.querySelectorAll('.btn-edit-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = items.find((i) => i.id === btn.dataset.id);
          if (item) openItemModal(item);
        });
      });
    }
  }

  function openItemModal(item = null) {
    if (!admin) return;
    const isEdit = Boolean(item);
    const tipoDefault = item?.tipo || activeTab;

    openModal(
      isEdit ? 'Editar Ítem de Catálogo' : 'Nuevo Ítem de Catálogo',
      `
        <form id="inv-form" class="stack-md">
          <div id="inv-modal-error" class="alert alert-danger hidden"></div>

          <div class="grid-3">
            <div class="form-group">
              <label for="inv-tipo">Tipo *</label>
              <select id="inv-tipo" required>
                <option value="servicio" ${tipoDefault === 'servicio' ? 'selected' : ''}>Servicio</option>
                <option value="producto" ${tipoDefault === 'producto' ? 'selected' : ''}>Producto</option>
              </select>
            </div>
            <div class="form-group">
              <label for="inv-codigo">Código</label>
              <input type="text" id="inv-codigo" value="${escapeHtml(item?.codigo || '')}" placeholder="SRV-001" />
            </div>
            <div class="form-group">
              <label for="inv-nombre">Nombre *</label>
              <input type="text" id="inv-nombre" required value="${escapeHtml(item?.nombre || '')}" />
            </div>
          </div>

          <div class="form-group">
            <label for="inv-descripcion">Descripción</label>
            <textarea id="inv-descripcion">${escapeHtml(item?.descripcion || '')}</textarea>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="inv-precio">Precio de venta (MXN) *</label>
              <input type="number" id="inv-precio" required min="0" step="0.01" value="${Number(item?.precio || 0)}" />
            </div>
            <div class="form-group">
              <label for="inv-costo">Costo unitario (MXN)</label>
              <input type="number" id="inv-costo" min="0" step="0.01" value="${Number(item?.costo_unitario || 0)}" />
            </div>
          </div>

          <div id="inv-stock-fields" class="grid-2 ${tipoDefault === 'producto' ? '' : 'hidden'}">
            <div class="form-group">
              <label for="inv-stock-actual">Stock actual</label>
              <input type="number" id="inv-stock-actual" min="0" step="1" value="${Number(item?.stock_actual || 0)}" />
            </div>
            <div class="form-group">
              <label for="inv-stock-minimo">Stock mínimo</label>
              <input type="number" id="inv-stock-minimo" min="0" step="1" value="${Number(item?.stock_minimo || 0)}" />
            </div>
          </div>

          <label class="checkbox-row">
            <input type="checkbox" id="inv-activo" ${item?.activo ?? true ? 'checked' : ''} />
            <span>Ítem activo disponible para agenda/cobro</span>
          </label>

          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="inv-cancel-btn">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="inv-save-btn">
              ${isEdit ? 'Guardar cambios' : 'Crear ítem'}
            </button>
          </div>
        </form>
      `,
      {
        onOpen: (body) => {
          const tipoSelect = body.querySelector('#inv-tipo');
          const stockFields = body.querySelector('#inv-stock-fields');
          const errBox = body.querySelector('#inv-modal-error');

          tipoSelect.addEventListener('change', () => {
            stockFields.classList.toggle('hidden', tipoSelect.value !== 'producto');
          });

          body.querySelector('#inv-cancel-btn').addEventListener('click', closeModal);

          body.querySelector('#inv-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            errBox.classList.add('hidden');
            const saveBtn = body.querySelector('#inv-save-btn');
            saveBtn.disabled = true;

            const tipo = tipoSelect.value;
            const payload = {
              tipo,
              codigo: body.querySelector('#inv-codigo').value.trim() || null,
              nombre: body.querySelector('#inv-nombre').value.trim(),
              descripcion: body.querySelector('#inv-descripcion').value.trim() || null,
              precio: Number(body.querySelector('#inv-precio').value || 0),
              costo_unitario: Number(body.querySelector('#inv-costo').value || 0),
              stock_actual: tipo === 'producto' ? Number(body.querySelector('#inv-stock-actual').value || 0) : 0,
              stock_minimo: tipo === 'producto' ? Number(body.querySelector('#inv-stock-minimo').value || 0) : 0,
              activo: body.querySelector('#inv-activo').checked,
            };

            const query = isEdit
              ? supabase.from('catalogo_items').update(payload).eq('id', item.id)
              : supabase.from('catalogo_items').insert(payload);

            const { error } = await query;
            saveBtn.disabled = false;

            if (error) {
              errBox.textContent = formatDbError(error);
              errBox.classList.remove('hidden');
              return;
            }

            showToast(isEdit ? 'Ítem actualizado.' : 'Ítem agregado al catálogo.', 'success');
            closeModal();
            await fetchItems();
            activeTab = tipo;
            container.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tipo === activeTab));
            renderList(container.querySelector('#inv-search').value);
          });
        },
      }
    );
  }

  await fetchItems();

  container.innerHTML = `
    <div class="stack-md">
      <div class="card">
        <div class="tabs">
          <button type="button" class="tab-btn active" data-tipo="servicio">Servicios</button>
          <button type="button" class="tab-btn" data-tipo="producto">Productos</button>
        </div>

        <div class="toolbar" style="margin-bottom:0;">
          <div class="form-group" style="min-width:250px; flex:1; max-width:420px;">
            <label for="inv-search">Buscar</label>
            <input type="text" id="inv-search" placeholder="Nombre o código..." />
          </div>
          ${admin ? '<button type="button" id="inv-new-btn" class="btn btn-primary">+ Nuevo Ítem</button>' : ''}
        </div>
      </div>

      <div class="card">
        <div class="table-responsive">
          <table>
            <thead id="inv-thead"></thead>
            <tbody id="inv-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tipo;
      container.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderList(container.querySelector('#inv-search').value);
    });
  });

  container.querySelector('#inv-search').addEventListener('input', (e) => {
    renderList(e.target.value);
  });

  if (admin) {
    container.querySelector('#inv-new-btn').addEventListener('click', () => openItemModal());
  }

  renderList();
}
