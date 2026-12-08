import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CheckCheck, Gift, Plus, Search, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { SECTORS, TERRITORIES, number, type Campaign, type Registration, type SectorFilter, type SectorId } from '@/lib/data'
import { uniqueRegistrations } from '@/lib/operations'
import { useSystem } from '@/lib/system-context'
import { loadRemoteRecords } from '@/lib/supabase'
import type { RecordsPage } from '@/lib/reports'
import { deliverSubsidiary, registerBeneficiary, type BeneficiaryDocument } from '@/lib/municipal'
import { normalizeDemoCode, normalizeRun } from '@/lib/identity'
import { IdentityScanDialog } from './tutor-scanner'

export type OperationsSection = 'inscripciones' | 'asignacion' | 'entregas'
export type View = 'resumen' | OperationsSection | 'observados' | 'compras' | 'usuarios'
export const VIEW_LABELS: Record<View, string> = {
  resumen: 'Resumen', inscripciones: 'Inscripciones', asignacion: 'Asignación de regalos', entregas: 'Entregas',
  observados: 'Registros observados', compras: 'Compras', usuarios: 'Usuarios',
}
const PAGE_SIZE = 15
const documentLabels: Record<BeneficiaryDocument, string> = {
  RUT: 'RUT o RUN del niño',
  IPE: 'IPE del niño',
  PROVISORIO: 'Número de documento provisorio del niño',
}

export function OperationsView({ view, campaign, sector }: { view: OperationsSection; campaign: Campaign; sector: SectorFilter }) {
  const { source, revision, register, assign, deliver, canWrite, remote, access, refresh } = useSystem()
  const municipal = Boolean(access)
  const choices = municipal ? TERRITORIES.filter(t => !access?.territory || t.id === access.territory) : SECTORS
  const canRegister = access ? access.permissions.includes('register') : canWrite
  const canAssign = access ? access.permissions.includes('assign') : canWrite
  const canDeliver = access ? access.permissions.includes('deliver') : canWrite
  const canSubsidy = access?.permissions.includes('subsidy')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('todos')
  const [dialog, setDialog] = useState<'register' | 'assign' | 'deliver' | null>(null)
  const [selected, setSelected] = useState<Registration | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [registrationSector, setRegistrationSector] = useState<SectorId>(sector === 'todos' ? choices[0].id : sector)
  const [documentType, setDocumentType] = useState<BeneficiaryDocument>('RUT')
  const [childId, setChildId] = useState('')
  const [tutorRun, setTutorRun] = useState('')
  const [tutorWithoutRun, setTutorWithoutRun] = useState(false)
  const [requiresJustification, setRequiresJustification] = useState(false)
  const [remotePage, setRemotePage] = useState<RecordsPage>({ total: 0, records: [] })
  const [recordsLoading, setRecordsLoading] = useState(remote)
  const [listError, setListError] = useState('')
  const [reload, setReload] = useState(0)
  const [debouncedQuery, setDebouncedQuery] = useState(query)
  useEffect(() => { const timer = window.setTimeout(() => { if (query !== debouncedQuery) { setDebouncedQuery(query); if (remote) setPage(0) } }, 250); return () => window.clearTimeout(timer) }, [query, remote, debouncedQuery])
  useEffect(() => {
    if (!remote) return
    let active = true
    const controller = new AbortController()
    setRecordsLoading(true); setListError('')
    loadRemoteRecords(campaign, sector, debouncedQuery, status, view === 'entregas', page, controller.signal, municipal).then(result => {
      if (!active) return
      const lastPage = Math.max(0, Math.ceil(result.total / PAGE_SIZE) - 1)
      if (page > lastPage) { setPage(lastPage); return }
      setRemotePage(result)
    }).catch(caught => { if (active) setListError(caught instanceof Error ? caught.message : 'No se pudieron cargar los registros.') })
      .finally(() => { if (active) setRecordsLoading(false) })
    return () => { active = false; controller.abort() }
  }, [remote, campaign, sector, debouncedQuery, status, view, page, revision, reload, municipal])
  const localGifts = useMemo(() => new Map(source.gifts.filter(g => g.campaign === campaign).map(g => [g.childId, g])), [source, campaign])
  const gifts = useMemo(() => remote ? new Map(remotePage.records.filter(row => row.gift).map(row => [row.registration.childId, row.gift!] as const)) : localGifts, [remote, remotePage, localGifts])
  const records = useMemo(() => uniqueRegistrations(source).filter(r => {
    if (r.campaign !== campaign || (sector !== 'todos' && r.sector !== sector)) return false
    const gift = localGifts.get(r.childId)
    if (view === 'entregas' && !gift) return false
    if (status === 'sin-asignar' && gift) return false
    if (status === 'pendientes' && (!gift || gift.deliveredAt)) return false
    if (status === 'entregados' && !gift?.deliveredAt) return false
    const text = `${r.childId} ${r.name || ''} ${r.guardian || ''}`.toLocaleLowerCase('es')
    return text.includes(query.trim().toLocaleLowerCase('es'))
  }), [source, campaign, sector, localGifts, view, query, status])
  const totalRecords = remote ? remotePage.total : records.length
  const pages = Math.max(1, Math.ceil(totalRecords / PAGE_SIZE))
  const currentPage = Math.min(page, pages - 1)
  const visible = remote ? remotePage.records.map(row => row.registration) : records.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' }).format(new Date())
  const defaultDate = today.startsWith(campaign) ? today : `${campaign}-12-20`
  const dateText = (date: string) => new Intl.DateTimeFormat('es-CL', { timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
  const subsidiary = municipal && selected?.tutorWithoutRun === true
  const canSubmit = dialog === 'register' ? canRegister : dialog === 'assign' ? canAssign : canDeliver && (!subsidiary || canSubsidy)

  function open(kind: 'register' | 'assign' | 'deliver', registration: Registration | null = null) {
    setError(''); setMessage(''); setSelected(registration)
    setRegistrationSector(choices.find(t => t.id === sector)?.id ?? choices[0].id)
    setTutorRun('')
    setTutorWithoutRun(false)
    setDocumentType('RUT')
    setChildId('')
    setRequiresJustification(false)
    setDialog(kind)
  }

  function clearDuplicateNotice() {
    if (requiresJustification) {
      setRequiresJustification(false)
      setError('')
    }
  }

  function updateBeneficiaryId(value: string) {
    setChildId(value)
    clearDuplicateNotice()
  }

  function updateGuardianRun(value: string) {
    setTutorRun(value)
    clearDuplicateNotice()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !canSubmit) return
    const form = new FormData(event.currentTarget)
    const field = (name: string) => String(form.get(name) || '').trim()
    setBusy(true); setError('')
    try {
      if (dialog === 'register') {
        const identity = field('childId')
        const normalized = documentType === 'RUT' ? normalizeRun(identity) : null
        if (municipal && documentType === 'RUT' && !normalized) throw new Error('Ingresa un RUT válido del beneficiario.')
        const guardianRun = tutorWithoutRun ? null : normalizeRun(tutorRun)
        const guardianDemoCode = !municipal && !tutorWithoutRun ? normalizeDemoCode(tutorRun) : null
        if (!tutorWithoutRun && tutorRun.trim() && !guardianRun && !guardianDemoCode) throw new Error('Ingresa un RUT válido del apoderado o indica que no tiene RUN.')
        const registration = { campaign, sector: registrationSector, childId: normalized ?? identity, name: field('name'), birthDate: field('birthDate'), guardian: field('guardian'), phone: field('phone'), address: field('address'), tutorRun: guardianRun ?? undefined, tutorDemoCode: guardianDemoCode ?? undefined, tutorWithoutRun: tutorWithoutRun || !(guardianRun || guardianDemoCode) }
        if (municipal) {
          if (!tutorWithoutRun && !normalizeRun(tutorRun)) throw new Error('Ingresa un RUT válido del apoderado o indica que no tiene RUN.')
          const result = await registerBeneficiary({ ...registration, documentType, tutorRun: tutorWithoutRun ? '' : tutorRun, tutorWithoutRun, justification: field('justification') })
          await refresh(true)
          setMessage(result === 'OBSERVADO' ? 'Inscripción observada. Quedó en la bandeja de revisión.' : 'Inscripción guardada en el territorio.')
        } else {
          await register(registration)
          setMessage('Inscripción guardada. El niño o niña ya aparece en el resumen de su sector.')
        }
      } else if (dialog === 'assign' && selected) {
        await assign(campaign, selected.childId, field('giftName'))
        setMessage('Regalo asignado. Se sumó a los pendientes de entrega.')
      } else if (dialog === 'deliver' && selected) {
        const gift = gifts.get(selected.childId)
        if (!gift) throw new Error('El regalo ya no está disponible. Actualiza los registros.')
        if (subsidiary) {
          await deliverSubsidiary(gift.id, field('date'), field('justification'))
          await refresh(true)
        } else {
          await deliver(gift.id, field('recipient'), field('date'))
        }
        setMessage('Entrega registrada. El regalo ya no está pendiente.')
      }
      setDialog(null)
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'No se pudo guardar el cambio.'
      if (message.includes('en otro territorio')) setRequiresJustification(true)
      setError(message)
    }
    finally { setBusy(false) }
  }

  return <section className="operations-section" aria-label={VIEW_LABELS[view]} aria-busy={recordsLoading}>
    <div className="operation-heading"><div><h2>{VIEW_LABELS[view]}</h2><p>{view === 'inscripciones' ? 'Inscribe beneficiarios en la campaña navideña.' : view === 'asignacion' ? 'Asigna un regalo a cada niño inscrito y prepara las próximas entregas.' : 'Registra cada entrega y mantén los pendientes al día.'}</p></div>{view === 'inscripciones' && <Button onClick={() => open('register')} disabled={!canRegister}><Plus />Nueva inscripción</Button>}</div>
    {message && <div className="operation-message" role="status"><CheckCheck size={16} />{message}</div>}
    {!canWrite && <p className="operation-readonly">Tu perfil tiene acceso de lectura. Un operador puede registrar cambios.</p>}
    {recordsLoading && <p role="status" className="operation-storage-note">Cargando registros…</p>}
    {listError && <div role="alert" className="form-error mb-4">{listError}<Button variant="ghost" size="sm" onClick={() => setReload(v => v + 1)}>Reintentar carga</Button></div>}
    <Card><CardHeader className="operation-toolbar"><div className="operation-search"><Search size={16} aria-hidden="true" /><Input maxLength={120} aria-label="Buscar por nombre, código o apoderado" placeholder="Buscar por nombre, código o apoderado…" value={query} onChange={e => { setQuery(e.target.value); if (!remote) setPage(0) }} /></div><Select value={status} onValueChange={v => { setStatus(v); setPage(0) }}><SelectTrigger aria-label="Estado del registro" className="max-w-48"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos los estados</SelectItem>{view !== 'entregas' && <SelectItem value="sin-asignar">Sin regalo asignado</SelectItem>}<SelectItem value="pendientes">Pendientes de entrega</SelectItem><SelectItem value="entregados">Entregados</SelectItem></SelectContent></Select></CardHeader>
      <Table><caption className="sr-only">Registros de {VIEW_LABELS[view].toLowerCase()}, campaña {campaign}</caption><TableHeader><TableRow><TableHead>Niño o niña</TableHead><TableHead>Sector</TableHead><TableHead>Apoderado/a</TableHead><TableHead>Regalo</TableHead><TableHead>Estado</TableHead><TableHead className="text-right">Acción</TableHead></TableRow></TableHeader><TableBody>{visible.map(r => {
        const gift = gifts.get(r.childId)
        return <TableRow key={`${r.campaign}-${r.childId}`}><TableCell><strong className="record-name">{r.name || r.childId}</strong><span className="record-code">{r.childId}</span></TableCell><TableCell>{choices.find(s => s.id === r.sector)?.name}</TableCell><TableCell>{r.guardian || 'Sin información'}</TableCell><TableCell>{gift?.giftName || 'Sin asignar'}</TableCell><TableCell><Badge className={gift?.deliveredAt ? 'status-delivered' : gift ? 'status-pending' : 'status-unassigned'}>{gift?.deliveredAt ? 'Entregado' : gift ? 'Pendiente' : 'Sin asignar'}</Badge></TableCell><TableCell className="text-right">{!gift ? <Button variant="outline" size="sm" onClick={() => open('assign', r)} disabled={!canAssign}><Gift />Asignar regalo</Button> : !gift.deliveredAt ? <Button size="sm" onClick={() => open('deliver', r)} disabled={!canDeliver || (municipal && r.tutorWithoutRun === true && !canSubsidy)}><CheckCheck />{municipal && r.tutorWithoutRun === true ? 'Retiro subsidiario' : 'Registrar entrega'}</Button> : <span className="delivery-date">{dateText(gift.deliveredAt)}</span>}</TableCell></TableRow>
      })}</TableBody></Table>
      {!recordsLoading && !listError && visible.length === 0 && <div className="empty-records"><Users size={28} /><CardTitle>No hay registros para esta búsqueda</CardTitle><CardDescription>Prueba otro nombre, estado o sector.</CardDescription></div>}
      <div className="operation-pagination"><span>{number(totalRecords)} registros · Página {currentPage + 1} de {number(pages)}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={recordsLoading || currentPage === 0} onClick={() => setPage(currentPage - 1)} aria-label="Página anterior"><ArrowLeft /></Button><Button variant="outline" size="sm" disabled={recordsLoading || currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)} aria-label="Página siguiente"><ArrowRight /></Button></div></div>
    </Card>
    <p className="operation-storage-note">{remote ? 'Cambios guardados en el proyecto conectado de Supabase.' : 'Datos ficticios. Los cambios de esta demo se guardan solo en este navegador.'}</p>
    <Dialog open={dialog !== null} onOpenChange={value => { if (!value && !busy) setDialog(null) }}><DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" onEscapeKeyDown={event => { if (busy) event.preventDefault() }} onPointerDownOutside={event => { if (busy) event.preventDefault() }}><DialogTitle className="text-lg font-semibold pr-6">{dialog === 'register' ? 'Nueva inscripción' : dialog === 'assign' ? 'Asignar regalo' : 'Registrar entrega'}</DialogTitle><DialogDescription className="mt-2 text-xs text-muted-foreground leading-relaxed">Campaña Navidad {campaign}. {selected ? `${selected.name || selected.childId}.` : municipal ? 'Ingresa los datos del beneficiario y su tutor.' : 'Ingresa datos ficticios para probar el sistema.'}</DialogDescription><form onSubmit={submit} className="operation-form"><fieldset disabled={busy} className="contents">{dialog === 'register' ? <>
      <label>Nombre del apoderado/a<Input name="guardian" required maxLength={160} autoComplete="off" /></label>
      <label className="!flex-row items-center">
        <input type="checkbox" checked={tutorWithoutRun} onChange={e => { setTutorWithoutRun(e.target.checked); clearDuplicateNotice() }} />
        El apoderado no tiene RUN
      </label>
      {!tutorWithoutRun && <>
        <label>RUT del apoderado<Input name="tutorRun" value={tutorRun} onChange={e => updateGuardianRun(e.target.value)} maxLength={16} autoComplete="off" required={municipal} /></label>
        <IdentityScanDialog onRead={updateGuardianRun} />
      </>}
      {municipal && <label>Documento del niño<Select value={documentType} onValueChange={v => { setDocumentType(v as BeneficiaryDocument); updateBeneficiaryId('') }}><SelectTrigger aria-label="Tipo de identificador"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="RUT">RUT o RUN</SelectItem><SelectItem value="IPE">IPE</SelectItem><SelectItem value="PROVISORIO">Documento provisorio</SelectItem></SelectContent></Select></label>}
      <label>{municipal ? documentLabels[documentType] : 'RUT o código del niño o niña'}<Input name="childId" value={childId} onChange={e => updateBeneficiaryId(e.target.value)} required maxLength={80} autoComplete="off" /></label>
      <label>Nombre completo<Input name="name" required maxLength={160} autoComplete="off" /></label>
      <div className="form-columns"><label>Fecha de nacimiento<Input name="birthDate" type="date" required min={`${Number(campaign) - 15}-01-01`} max={`${campaign}-12-31`} /></label><label>{municipal ? 'Territorio' : 'Sector'}<Select value={registrationSector} onValueChange={v => { setRegistrationSector(v as SectorId); clearDuplicateNotice() }}><SelectTrigger aria-label="Sector de la inscripción"><SelectValue /></SelectTrigger><SelectContent>{choices.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent></Select></label></div>
      <div className="form-columns"><label>Teléfono (opcional)<Input name="phone" type="tel" maxLength={40} autoComplete="off" /></label><label>Dirección (opcional)<Input name="address" maxLength={240} autoComplete="off" /></label></div>
      {municipal && requiresJustification && <label>Justificación de la inscripción duplicada<textarea name="justification" required maxLength={1000} className="min-h-20 rounded-md border p-2 text-sm" /></label>}
    </> : dialog === 'assign' ? <label>Regalo a asignar<Input name="giftName" required maxLength={160} placeholder="Ej.: set de arte" autoComplete="off" /></label> : <>{subsidiary ? <label>Justificación del retiro subsidiario<textarea name="justification" required maxLength={1000} className="min-h-20 rounded-md border p-2 text-sm" /></label> : <label>Recibe el regalo<Input name="recipient" required maxLength={160} defaultValue={selected?.guardian || ''} autoComplete="off" /></label>}<label>Fecha de entrega<Input name="date" type="date" required defaultValue={defaultDate} min={`${campaign}-01-01`} max={`${campaign}-12-31`} /></label><p className="delivery-confirmation">Al guardar, el regalo pasará de pendiente a entregado. Esta entrega no podrá repetirse.</p></>}
      {error && <p className="form-error" role="alert">{error}</p>}<div className="form-actions"><Button type="button" variant="outline" onClick={() => setDialog(null)} disabled={busy}>Cancelar</Button><Button type="submit" disabled={busy || !canSubmit}>{busy ? 'Guardando…' : dialog === 'register' ? 'Guardar inscripción' : dialog === 'assign' ? 'Asignar regalo' : 'Confirmar entrega'}</Button></div></fieldset></form></DialogContent></Dialog>
  </section>
}
