import {
  isSupabaseConfigured,
  loadSessionAndProfile,
  signIn,
  signOut,
  getCurrentProfile,
  isAdmin,
} from './supabase-client.js';
import { closeModal, getClinicConfig, showToast } from './utils.js';
import { renderDashboard } from './modules/dashboard.js';
import { renderAgenda } from './modules/agenda.js';
import { renderPacientes } from './modules/pacientes.js';
import { renderHistorial } from './modules/historial.js';
import { renderInventario } from './modules/inventario.js';
import { renderCaja } from './modules/caja.js';
import { renderNomina } from './modules/nomina.js';
import { renderWhatsapp } from './modules/whatsapp.js';
import { renderPersonal } from './modules/personal.js';

const ROUTES = {
  dashboard: { title: 'Dashboard', render: renderDashboard, adminOnly: false },
  agenda: { title: 'Citas / Agenda', render: renderAgenda, adminOnly: false },
  pacientes: { title: 'Pacientes', render: renderPacientes, adminOnly: false },
  historial: { title: 'Historial Clínico', render: renderHistorial, adminOnly: false },
  inventario: { title: 'Inventario y Servicios', render: renderInventario, adminOnly: false },
  caja: { title: 'Contabilidad / Caja', render: renderCaja, adminOnly: true },
  nomina: { title: 'Nómina', render: renderNomina, adminOnly: true },
  personal: { title: 'Personal / Accesos', render: renderPersonal, adminOnly: true },
  whatsapp: { title: 'WhatsApp y Clínica', render: renderWhatsapp, adminOnly: true },
};

const loginView = document.getElementById('login-view');
const appShell = document.getElementById('app-shell');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');
const loginSubmit = document.getElementById('login-submit');
const configWarning = document.getElementById('config-warning');
const viewContainer = document.getElementById('view-container');
const viewTitle = document.getElementById('view-title');
const sidebar = document.getElementById('sidebar');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');

function parseHashRoute() {
  const raw = window.location.hash.replace(/^#/, '') || 'dashboard';
  const [routePart, queryPart] = raw.split('?');
  const route = ROUTES[routePart] ? routePart : 'dashboard';
  const params = new URLSearchParams(queryPart || '');
  return { route, params };
}

function toggleMobileSidebar(open) {
  sidebar.classList.toggle('open', open);
  sidebarBackdrop.classList.toggle('hidden', !open);
}

function showLoginScreen() {
  appShell.classList.add('hidden');
  loginView.classList.remove('hidden');
  configWarning.classList.toggle('hidden', isSupabaseConfigured());
}

async function showAppShell() {
  const profile = getCurrentProfile();
  if (!profile) {
    showLoginScreen();
    return;
  }

  loginView.classList.add('hidden');
  appShell.classList.remove('hidden');

  // Datos de usuario en sidebar
  const initials = (profile.nombre_completo || 'U')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

  document.getElementById('user-avatar').textContent = initials || 'PS';
  document.getElementById('user-name').textContent = profile.nombre_completo || 'Usuario';
  const roleBadge = document.getElementById('user-role-badge');
  roleBadge.textContent = isAdmin() ? 'Administrador' : 'Podólogo';
  roleBadge.className = `badge ${isAdmin() ? 'badge-teal' : 'badge-info'}`;

  // Ocultar elementos exclusivos de admin si el rol es podólogo
  document.querySelectorAll('.admin-only').forEach((el) => {
    el.classList.toggle('hidden', !isAdmin());
  });

  // Fecha actual en topbar
  document.getElementById('topbar-date').textContent = new Date().toLocaleDateString('es-MX', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // Nombre de la clínica desde configuracion_clinica
  try {
    const clinic = await getClinicConfig();
    if (clinic?.nombre_clinica) {
      document.getElementById('sidebar-clinic-name').textContent = clinic.nombre_clinica;
    }
  } catch {
    // No bloquear arranque si configuracion_clinica falla
  }

  await handleRouteChange();
}

async function handleRouteChange() {
  const profile = getCurrentProfile();
  if (!profile) return;

  const { route, params } = parseHashRoute();
  const routeConfig = ROUTES[route];

  if (routeConfig.adminOnly && !isAdmin()) {
    showToast('Acceso restringido: módulo exclusivo para administradores.', 'warning');
    window.location.hash = '#dashboard';
    return;
  }

  // Actualizar enlace activo
  document.querySelectorAll('.nav-link').forEach((link) => {
    link.classList.toggle('active', link.dataset.route === route);
  });

  viewTitle.textContent = routeConfig.title;
  toggleMobileSidebar(false);

  viewContainer.innerHTML = '<div class="card"><p class="muted">Cargando módulo...</p></div>';
  try {
    await routeConfig.render(viewContainer, params);
  } catch (err) {
    console.error(`Error en módulo ${route}:`, err);
    viewContainer.innerHTML = `
      <div class="alert alert-danger">
        <strong>No se pudo cargar el módulo:</strong> ${err.message || 'Error inesperado'}
      </div>
    `;
  }
}

function bindGlobalEvents() {
  // Login
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.add('hidden');
    loginSubmit.disabled = true;
    loginSubmit.textContent = 'Ingresando...';

    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    try {
      await signIn(email, password);
      loginForm.reset();
      await showAppShell();
    } catch (err) {
      loginError.textContent = err.message || 'No se pudo iniciar sesión.';
      loginError.classList.remove('hidden');
    } finally {
      loginSubmit.disabled = false;
      loginSubmit.textContent = 'Iniciar sesión';
    }
  });

  // Logout
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await signOut();
    window.location.hash = '#dashboard';
    showLoginScreen();
  });

  // Sidebar móvil
  document.getElementById('sidebar-open-btn').addEventListener('click', () => toggleMobileSidebar(true));
  document.getElementById('sidebar-close-btn').addEventListener('click', () => toggleMobileSidebar(false));
  sidebarBackdrop.addEventListener('click', () => toggleMobileSidebar(false));

  // Modal close
  document.getElementById('modal-close-btn').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  // Hash router
  window.addEventListener('hashchange', handleRouteChange);
}

async function bootstrap() {
  bindGlobalEvents();
  try {
    const sessionData = await loadSessionAndProfile();
    if (sessionData) {
      await showAppShell();
    } else {
      showLoginScreen();
    }
  } catch (err) {
    showLoginScreen();
    loginError.textContent = err.message;
    loginError.classList.remove('hidden');
  }
}

bootstrap();
