import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { TERRITORIES, number, type Campaign, type SectorFilter, type SectorSummary, type TerritoryId } from '@/lib/data'
import { loadObservations, recordPurchase, reviewObservation, updateMunicipalAccount, type ObservedRegistration } from '@/lib/municipal'
import { municipalHistory, type RemoteReports } from '@/lib/reports'
import { useSystem } from '@/lib/system-context'

const labels: Record<string, string> = {
  SUPER_ADMIN: 'Administrador general', SUPERVISOR_MUNI: 'Supervisor municipal', REPRESENTANTE_JJVV: 'Representante JJVV',
}
const inputStyle = 'h-9 w-full rounded-md border bg-white px-2 text-sm'
const outputDate = new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' })

export function MunicipalForm({ view, campaign, sector }: { view: 'compras' | 'usuarios'; campaign: Campaign; sector: SectorFilter }) {
  const { access, refresh } = useSystem()
  const creatingUser = view === 'usuarios'
  const [role, setRole] = useState(access?.creatableRoles[0] ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const needsTerritory = !creatingUser || role === 'REPRESENTANTE_JJVV'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const data = new FormData(form)
    const field = (name: string) => String(data.get(name) ?? '').trim()
    setBusy(true); setError(''); setSuccess('')
    try {
      if (creatingUser) {
        await updateMunicipalAccount({
          action: 'create', name: field('name'), email: field('email'), role,
          password: String(data.get('password')), territory: needsTerritory ? field('territory') : null,
        })
        setSuccess('Cuenta creada. Se exigirá un cambio de contraseña en el primer acceso.')
      } else {
        await recordPurchase(campaign, field('territory') as TerritoryId, field('reference'), field('date'), Number(field('units')))
        await refresh(true)
        setSuccess('Compra registrada.')
      }
      form.reset()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar el registro.')
    } finally { setBusy(false) }
  }

  return <Card className="px-5 pb-5">
    <form className="operation-form max-w-xl" onSubmit={submit}>
      <h2 className="text-lg font-semibold">{creatingUser ? 'Crear usuario municipal' : 'Registrar juguetes comprados'}</h2>
      {creatingUser ? <>
        <label>Nombre completo<Input name="name" required maxLength={160} /></label>
        <label>Correo electrónico<Input name="email" type="email" required maxLength={254} autoComplete="off" /></label>
        <label>Perfil<select className={inputStyle} value={role} onChange={event => setRole(event.target.value)}>
          {access?.creatableRoles.map(value => <option key={value} value={value}>{labels[value] ?? value}</option>)}
        </select></label>
        <label>Contraseña temporal<Input name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" /></label>
      </> : <>
        <label>Referencia de la compra<Input name="reference" required maxLength={120} /></label>
        <div className="form-columns">
          <label>Fecha de compra<Input name="date" type="date" required /></label>
          <label>Cantidad<Input name="units" type="number" min={1} step={1} required /></label>
        </div>
      </>}
      {needsTerritory && <label>Territorio<select name="territory" className={inputStyle} required defaultValue={access?.territory ?? (sector.startsWith('territorio-') ? sector : '')}>
        <option value="" disabled>Selecciona un territorio</option>
        {TERRITORIES.filter(t => !access?.territory || t.id === access.territory).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {success && <p role="status" className="operation-message">{success}</p>}
      <Button type="submit" disabled={busy}>{busy ? 'Guardando…' : creatingUser ? 'Crear usuario' : 'Guardar compra'}</Button>
    </form>
  </Card>
}

export function Observations({ campaign, sector }: { campaign: Campaign; sector: SectorFilter }) {
  const { access, refresh, revision } = useSystem()
  const [reviewed, setReviewed] = useState(false)
  const [page, setPage] = useState(0)
  const [list, setList] = useState<{ total: number; records: ObservedRegistration[] }>({ total: 0, records: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revisionLocal, reload] = useState(0)
  const [selected, select] = useState<ObservedRegistration | null>(null)
  const [busy, setBusy] = useState(false)
  const [reviewError, setReviewError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true); setError('')
    void loadObservations(campaign, sector, page, reviewed).then(result => {
      if (!active) return
      const last = Math.max(0, Math.ceil(result.total / 15) - 1)
      if (page > last) setPage(last)
      else setList(result)
    }).catch(caught => { if (active) setError(caught instanceof Error ? caught.message : 'No se pudo cargar la bandeja.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [campaign, sector, page, reviewed, revision, revisionLocal])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || busy) return
    const note = String(new FormData(event.currentTarget).get('note'))
    setBusy(true); setReviewError('')
    try {
      await reviewObservation(selected.id, note)
      select(null)
      await refresh(true)
    } catch (caught) {
      setReviewError(caught instanceof Error ? caught.message : 'No se pudo guardar la revisión.')
    } finally { setBusy(false) }
  }

  return <section aria-label="Registros observados" aria-busy={loading}>
    <div className="operation-heading">
      <h2>Registros observados</h2>
      <label className="flex items-center gap-2"><input type="checkbox" checked={reviewed} onChange={e => { setReviewed(e.target.checked); setPage(0) }} />Ver revisados</label>
    </div>
    <Card>
      {error && <p className="form-error m-4" role="alert">{error} <Button size="sm" variant="ghost" onClick={() => reload(value => value + 1)}>Reintentar</Button></p>}
      <Table><TableHeader><TableRow><TableHead>Beneficiario</TableHead><TableHead>Territorio</TableHead><TableHead>Justificación</TableHead><TableHead>Fecha y hora</TableHead><TableHead>Estado</TableHead></TableRow></TableHeader>
        <TableBody>{!error && list.records.map(item => <TableRow key={item.id}>
          <TableCell>{item.beneficiary}</TableCell>
          <TableCell>{TERRITORIES.find(t => t.id === item.territory)?.name}</TableCell>
          <TableCell className="max-w-xs whitespace-normal break-words">{item.reason}</TableCell>
          <TableCell>{outputDate.format(new Date(item.created))}</TableCell>
          <TableCell>{item.status}{item.reviewNote && <p className="max-w-xs whitespace-normal break-words">{item.reviewNote}</p>}
            {!reviewed && access?.permissions.includes('review') && <Button size="sm" variant="outline" className="ml-2" onClick={() => { setReviewError(''); select(item) }}>Revisar</Button>}
          </TableCell>
        </TableRow>)}</TableBody>
      </Table>
      {!loading && !error && !list.records.length && <p className="p-4" role="status">No hay registros en esta bandeja.</p>}
      <div className="operation-pagination"><span>{number(list.total)} registros</span><div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={loading || page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
        <Button size="sm" variant="outline" disabled={loading || 15 * (page + 1) >= list.total} onClick={() => setPage(page + 1)}>Siguiente</Button>
      </div></div>
    </Card>
    <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open && !busy) select(null) }}>
      <DialogContent>
        <DialogTitle>Revisar inscripción</DialogTitle>
        <DialogDescription>{selected?.beneficiary}. La inscripción observada queda en el historial de revisión.</DialogDescription>
        <form className="operation-form" onSubmit={submit}>
          <label>Resultado de la revisión<textarea name="note" required maxLength={1000} className="min-h-20 rounded-md border p-2" disabled={busy} /></label>
          {reviewError && <p role="alert" className="form-error">{reviewError}</p>}
          <Button type="submit" disabled={busy}>Guardar revisión</Button>
        </form>
      </DialogContent>
    </Dialog>
  </section>
}

export function MunicipalStatistics({ sectors, reports, sector }: { sectors: SectorSummary[]; reports: RemoteReports; sector: SectorFilter }) {
  const year = Number(new Intl.DateTimeFormat('es-CL', { year: 'numeric', timeZone: 'America/Santiago' }).format(new Date()))
  const history = municipalHistory(reports, sector, year)
  return <div className="lower-grid mt-5">
    <Card className="p-5"><h2 className="font-semibold">Inscritos por territorio y edad</h2>
      <Table><TableHeader><TableRow><TableHead>Territorio</TableHead><TableHead>0–3</TableHead><TableHead>4–7</TableHead><TableHead>8–10</TableHead><TableHead>Otros</TableHead><TableHead>Comprados</TableHead></TableRow></TableHeader>
        <TableBody>{sectors.map(s => <TableRow key={s.id}><TableCell>{s.name}</TableCell><TableCell>{number(s.ages?.age03 ?? 0)}</TableCell><TableCell>{number(s.ages?.age47 ?? 0)}</TableCell><TableCell>{number(s.ages?.age810 ?? 0)}</TableCell><TableCell>{number(s.ages?.other ?? 0)}</TableCell><TableCell>{s.purchased == null ? 'Sin registro' : number(s.purchased)}</TableCell></TableRow>)}</TableBody>
      </Table>
      <p className="operation-storage-note">Edad al 31 de diciembre de la campaña.</p>
    </Card>
    <Card className="p-5"><h2 className="font-semibold">Histórico y proyección</h2>
      <Table><TableHeader><TableRow><TableHead>Campaña</TableHead><TableHead>Inscritos</TableHead><TableHead>Comprados</TableHead><TableHead>Entregados</TableHead></TableRow></TableHeader>
        <TableBody>{history.rows.map(row => <TableRow key={row.campaign}><TableCell>{row.campaign}</TableCell><TableCell>{number(row.enrolled)}</TableCell><TableCell>{row.purchased == null ? 'Sin registro' : number(row.purchased)}</TableCell><TableCell>{number(row.delivered)}</TableCell></TableRow>)}</TableBody>
      </Table>
      <p className="operation-storage-note">{history.projection === null
        ? 'La proyección requiere al menos dos campañas cerradas con inscripciones municipales.'
        : `Demanda estimada: ${number(history.projection)} ${history.projection === 1 ? 'juguete' : 'juguetes'}, según el promedio de inscritos en ${history.campaigns.join(', ')}.`}</p>
    </Card>
  </div>
}
