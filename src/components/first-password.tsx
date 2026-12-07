import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { updateMunicipalAccount } from '@/lib/municipal'
import { supabase } from '@/lib/supabase'
import { useSystem } from '@/lib/system-context'

export function FirstPassword() {
  const { refresh } = useSystem()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password'))
    if (password !== form.get('confirmation')) { setError('Las contraseñas no coinciden.'); return }
    setBusy(true)
    setError('')
    try {
      await updateMunicipalAccount({ action: 'first-password', password })
      await supabase?.auth.signOut({ scope: 'local' })
      await refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar la contraseña.')
    } finally { setBusy(false) }
  }

  return <div className="auth-screen"><Card className="auth-card">
    <h1>Cambio obligatorio de contraseña</h1>
    <p>Reemplaza tu contraseña temporal para acceder al sistema municipal.</p>
    <form className="operation-form" onSubmit={submit}>
      <label>Nueva contraseña<Input type="password" name="password" autoComplete="new-password" minLength={12} maxLength={72} required disabled={busy} /></label>
      <label>Repite la contraseña<Input type="password" name="confirmation" autoComplete="new-password" minLength={12} maxLength={72} required disabled={busy} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Button type="submit" disabled={busy}>Guardar y volver al inicio de sesión</Button>
      <Button type="button" variant="outline" onClick={() => void supabase?.auth.signOut()} disabled={busy}>Cerrar sesión</Button>
    </form>
  </Card></div>
}
