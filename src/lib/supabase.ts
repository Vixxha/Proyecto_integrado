import { createClient } from '@supabase/supabase-js'
import { publicConfig } from '@/config/public'
import { CAMPAIGNS, type Campaign, type Registration, type SectorFilter } from './data'
import type { RemoteReports, RecordsPage } from './reports'
import type { MunicipalAccess } from './municipal'
import { normalizeDemoCode, normalizeRun } from './identity'

const url = publicConfig.supabaseUrl.trim()
const key = publicConfig.supabasePublishableKey.trim()
function validateConfiguration() {
  if (publicConfig.mode === 'demo') return null
  if (!url || !key) return 'Falta la configuración pública de conexión del sistema.'
  try {
    if (new URL(url).protocol !== 'https:') return 'La conexión con Supabase debe usar HTTPS.'
  } catch { return 'La dirección de conexión del sistema no es válida.' }
  if (!key.startsWith('sb_publishable_')) return 'La aplicación solo admite una clave pública de Supabase.'
  return null
}
export const configurationError = validateConfiguration()
export const supabase = publicConfig.mode === 'supabase' && !configurationError ? createClient(url, key, {
  auth: { flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true },
}) : null

export async function loadMunicipalAccess() {
  const { data, error } = await supabase!.rpc('navidad_access')
  if (error?.code === 'PGRST202') return undefined
  if (error) throw new Error(error.message)
  return data as MunicipalAccess | null
}

export async function loadRemoteDashboard(municipal = false): Promise<RemoteReports> {
  if (!supabase) throw new Error('Supabase is not configured.')
  const { data, error } = await supabase.rpc(municipal ? 'navidad_municipal_overview' : 'navidad_dashboard')
  if (error) throw new Error(error.message)
  const reports = data as unknown as RemoteReports
  for (const campaign of municipal ? Object.keys(reports ?? {}) as Campaign[] : CAMPAIGNS) {
    if (!Array.isArray(reports?.[campaign]?.sectors) || !Array.isArray(reports?.[campaign]?.deliveries)) throw new Error('El resumen recibido no es válido.')
  }
  return reports
}

export async function loadRemoteRecords(campaign: Campaign, sector: SectorFilter, query: string, status: string, assignedOnly: boolean, page: number, signal?: AbortSignal, municipal = false): Promise<RecordsPage> {
  if (!supabase) throw new Error('Supabase is not configured.')
  const request = supabase.rpc('navidad_records_page', {
    p_campaign: campaign, p_sector: sector === 'todos' ? null : sector, p_query: query.trim(),
    p_status: status, p_assigned_only: assignedOnly, p_limit: 15, p_offset: page * 15,
    ...(municipal ? { p_municipal: true } : {}),
  })
  const { data, error } = await (signal ? request.abortSignal(signal) : request)
  if (error) throw new Error(error.message)
  const result = data as unknown as RecordsPage
  if (!Array.isArray(result?.records) || !Number.isSafeInteger(result?.total) || result.total < 0) throw new Error('La página recibida no es válida.')
  return result
}

export async function remoteRegister(registration: Registration) {
  const tutorRun = registration.tutorRun?.trim() ? normalizeRun(registration.tutorRun) : null
  const tutorDemoCode = normalizeDemoCode(registration.tutorDemoCode ?? '')
  if (registration.tutorRun?.trim() && !tutorRun) throw new Error('El RUT del apoderado no es válido.')
  if (registration.tutorDemoCode && !tutorDemoCode) throw new Error('El código de demostración del apoderado no es válido.')
  if ((tutorRun && tutorDemoCode) || (registration.tutorWithoutRun && (tutorRun || tutorDemoCode))) throw new Error('Revisa el RUT del apoderado y la opción sin RUN.')
  const { error } = await supabase!.rpc('navidad_register_child_with_guardian', {
    p_campaign: registration.campaign, p_sector: registration.sector, p_child_id: registration.childId,
    p_name: registration.name, p_birth_date: registration.birthDate, p_guardian: registration.guardian,
    p_phone: registration.phone || '', p_address: registration.address || '',
    p_tutor_run: tutorRun, p_tutor_without_run: registration.tutorWithoutRun ?? !(tutorRun || tutorDemoCode), p_tutor_demo_code: tutorDemoCode,
  })
  // Never retry the old RPC: it would silently discard the guardian's identity.
  if (error?.code === 'PGRST202') throw new Error('La base conectada aún no tiene instalada la actualización de inscripción con apoderado. Solicita su aplicación al administrador; no se guardó la inscripción.')
  if (error) throw new Error(error.message)
}

export async function remoteAssign(campaign: Campaign, childId: string, name: string) {
  const { error } = await supabase!.rpc('navidad_assign_gift', { p_campaign: campaign, p_child_id: childId, p_name: name })
  if (error) throw new Error(error.message)
}

export async function remoteDeliver(id: string, recipient: string, date: string) {
  const { data, error } = await supabase!.rpc('navidad_deliver_gift', { p_gift_id: id, p_recipient: recipient, p_date: date })
  if (error) throw new Error(error.message)
  if (!data) throw new Error('La entrega ya fue registrada por otro usuario. Actualiza la vista.')
}
