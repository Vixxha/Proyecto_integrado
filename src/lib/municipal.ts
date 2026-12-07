import type { Campaign, Registration, SectorFilter, TerritoryId } from './data'
import { supabase } from './supabase'
import type { CampaignReport } from './reports'

export interface MunicipalAccess {
  role: string
  territory: TerritoryId | null
  mustChangePassword: boolean
  mustReauthenticate?: boolean
  permissions: string[]
  creatableRoles: string[]
}

export type BeneficiaryDocument = 'RUT' | 'IPE' | 'PROVISORIO'

export interface MunicipalRegistration extends Registration {
  documentType: BeneficiaryDocument
  tutorRun: string
  tutorWithoutRun: boolean
  justification: string
}

export interface ObservedRegistration {
  id: number
  beneficiary: string
  territory: TerritoryId
  reason: string
  status: 'OBSERVADO' | 'REVISADO'
  created: string
  reviewNote: string | null
}

export interface AuditReport {
  generatedAt: string
  purchases: { territory: TerritoryId; reference: string; date: string; quantity: number }[]
  audit: { id: number; happened_at: string; actor_id: string | null; action: string; territory_id: TerritoryId }[]
  auditTotal: number
  overview: CampaignReport
}

async function municipalRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('El servicio municipal requiere conexión.')
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}

export function registerBeneficiary(record: MunicipalRegistration) {
  return municipalRpc<'INSCRITO' | 'OBSERVADO'>('navidad_register_beneficiary', {
    campaign: record.campaign, territory: record.sector,
    id_type: record.documentType, identity_number: record.childId,
    full_name: record.name, birth: record.birthDate, guardian_name: record.guardian,
    guardian_run: record.tutorRun, guardian_without_run: record.tutorWithoutRun, phone_number: record.phone, home_address: record.address,
    duplicate_reason: record.justification,
  })
}

export async function deliverSubsidiary(id: string, date: string, reason: string) {
  const updated = await municipalRpc<boolean>('navidad_deliver', {
    p_gift_id: id, p_recipient: null, p_date: date, p_subsidiary: true, p_reason: reason,
  })
  if (!updated) throw new Error('La entrega ya fue registrada. Actualiza la vista.')
}

export function loadObservations(campaign: Campaign, sector: SectorFilter, page: number, reviewed: boolean) {
  return municipalRpc<{ total: number; records: ObservedRegistration[] }>('navidad_observations_page', {
    campaign, territory: sector === 'todos' ? null : sector, page_index: page, reviewed,
  })
}

export function reviewObservation(id: number, note: string) {
  return municipalRpc<void>('navidad_review_observation', { observation_id: id, note })
}

export function recordPurchase(campaign: Campaign, territory: TerritoryId, reference: string, date: string, units: number) {
  return municipalRpc<void>('navidad_record_purchase', {
    campaign, territory, order_reference: reference, purchase_date: date, units,
  })
}

export async function loadAuditReport(campaign: Campaign, sector: SectorFilter) {
  const territory = sector === 'todos' ? null : sector
  const result = await municipalRpc<AuditReport>('navidad_contraloria', { campaign, territory })
  let page = result.audit
  while (page.length === 1000 && result.audit.length < result.auditTotal) {
    const previous = page[page.length - 1].id
    page = await municipalRpc<AuditReport['audit']>('navidad_audit_page', {
      campaign, territory, earlier_than: previous, snapshot: result.generatedAt,
    })
    if (page.some(event => event.id >= previous)) throw new Error('La auditoría devolvió una página inválida.')
    result.audit = result.audit.concat(page)
  }
  if (result.audit.length !== result.auditTotal) throw new Error('La auditoría cambió durante la descarga. Inténtalo de nuevo.')
  return result
}

export async function updateMunicipalAccount(body: Record<string, unknown>) {
  if (!supabase) throw new Error('El servicio municipal requiere conexión.')
  const { error } = await supabase.functions.invoke('municipal-accounts', { body })
  if (!error) return
  const detail = error.context instanceof Response ? await error.context.json().catch(() => null) : null
  throw new Error(detail?.message || 'El servicio municipal de cuentas no está disponible.')
}
