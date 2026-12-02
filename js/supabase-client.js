import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

/** Verifica si js/config.js ya fue configurado con credenciales reales. */
export function isSupabaseConfigured() {
  return Boolean(
    SUPABASE_URL &&
    SUPABASE_ANON_KEY &&
    !SUPABASE_URL.startsWith('REEMPLAZAR_') &&
    !SUPABASE_ANON_KEY.startsWith('REEMPLAZAR_') &&
    /^https?:\/\//i.test(SUPABASE_URL)
  );
}

/** Normaliza la URL base del proyecto (elimina rutas extra como /rest/v1/). */
function getBaseSupabaseUrl() {
  try {
    return new URL(SUPABASE_URL.trim()).origin;
  } catch {
    return SUPABASE_URL;
  }
}

export const supabase = isSupabaseConfigured()
  ? createClient(getBaseSupabaseUrl(), SUPABASE_ANON_KEY)
  : null;

/**
 * Crea un cliente efímero sin persistencia de sesión (útil para registrar
 * nuevos usuarios desde el panel admin sin cerrar la sesión actual).
 */
export function createEphemeralClient() {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase no está configurado en js/config.js.');
  }
  return createClient(getBaseSupabaseUrl(), SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

let currentUser = null;
let currentProfile = null;

export function getCurrentUser() {
  return currentUser;
}

export function getCurrentProfile() {
  return currentProfile;
}

export function isAdmin() {
  return currentProfile?.rol === 'admin';
}

/** Consulta el perfil activo en public.perfiles para el usuario autenticado. */
async function fetchUserProfile(userId) {
  const { data, error } = await supabase
    .from('perfiles')
    .select('id, nombre_completo, rol, activo, especialidad, esquema_pago, sueldo_base, porcentaje_comision')
    .eq('id', userId)
    .single();

  if (error || !data) {
    throw new Error('No se encontró un perfil válido para este usuario.');
  }
  if (!data.activo) {
    throw new Error('Tu cuenta se encuentra inactiva. Contacta al administrador.');
  }
  return data;
}

/** Carga la sesión activa y su perfil asociado al iniciar la aplicación. */
export async function loadSessionAndProfile() {
  if (!supabase) {
    currentUser = null;
    currentProfile = null;
    return null;
  }

  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.user) {
    currentUser = null;
    currentProfile = null;
    return null;
  }

  try {
    currentUser = session.user;
    currentProfile = await fetchUserProfile(session.user.id);
    return { user: currentUser, profile: currentProfile };
  } catch (err) {
    await supabase.auth.signOut();
    currentUser = null;
    currentProfile = null;
    throw err;
  }
}

/** Inicia sesión con correo y contraseña y valida perfil activo. */
export async function signIn(email, password) {
  if (!supabase) {
    throw new Error('Configura SUPABASE_URL y SUPABASE_ANON_KEY en js/config.js primero.');
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    throw new Error(
      error.message === 'Invalid login credentials'
        ? 'Correo o contraseña incorrectos.'
        : error.message
    );
  }

  try {
    currentUser = data.user;
    currentProfile = await fetchUserProfile(data.user.id);
    return { user: currentUser, profile: currentProfile };
  } catch (err) {
    await supabase.auth.signOut();
    currentUser = null;
    currentProfile = null;
    throw err;
  }
}

/** Cierra la sesión actual y limpia el estado en memoria. */
export async function signOut() {
  if (supabase) {
    await supabase.auth.signOut();
  }
  currentUser = null;
  currentProfile = null;
}
