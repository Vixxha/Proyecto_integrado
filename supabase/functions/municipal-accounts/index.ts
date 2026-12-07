import { createClient } from 'npm:@supabase/supabase-js@2.112.2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function reply(message: string, status: number) {
  return Response.json({ message }, { status, headers: cors })
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
  if (request.method !== 'POST') return reply('Método no permitido.', 405)
  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return reply('Inicia sesión nuevamente.', 401)

  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceKey) return reply('El servicio de cuentas requiere configuración.', 503)

  const auth = { persistSession: false, autoRefreshToken: false }
  const caller = createClient(url, anonKey, { auth, global: { headers: { Authorization: authorization } } })
  const privileged = createClient(url, serviceKey, { auth })
  try {
    const { data: { user }, error: authError } = await caller.auth.getUser(authorization.slice(7))
    if (authError || !user) return reply('Inicia sesión nuevamente.', 401)
    const { data: access, error: accessError } = await caller.rpc('navidad_access')
    if (accessError || !access) return reply('Tu cuenta no tiene acceso municipal.', 403)
    const body = await request.json().catch(() => null)
    const password = body?.password
    if (typeof password !== 'string' || password.length < 12 || new TextEncoder().encode(password).length > 72) {
      return reply('Usa una contraseña de al menos 12 caracteres y hasta 72 bytes.', 400)
    }

    if (body.action === 'first-password') {
      if (!access.mustChangePassword) return reply('El cambio inicial ya fue completado.', 409)
      const saved = await fetch(url + '/auth/v1/user', {
        method: 'PUT',
        headers: { Authorization: authorization, apikey: anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (!saved.ok) return reply('Usa una contraseña distinta a la temporal que cumpla la política de seguridad.', 400)
      const { error: revokeError } = await privileged.auth.admin.signOut(authorization.slice(7), 'global')
      if (revokeError) return reply('La contraseña cambió. Inicia sesión con la nueva clave para completar la activación.', 503)
      const { error } = await privileged.rpc('navidad_finish_first_password', { actor: user.id })
      if (error) return reply('No se pudo completar la activación. Inténtalo con otra contraseña.', 503)
      return reply('Contraseña actualizada.', 200)
    }

    if (body.action !== 'create' || !access.creatableRoles.includes(body.role)) {
      return reply('No puedes crear ese perfil.', 403)
    }
    if (typeof body.email !== 'string' || typeof body.name !== 'string' ||
        !body.name.trim() || body.name.length > 160 || body.email.length > 254 ||
        (body.role === 'REPRESENTANTE_JJVV' ? !/^territorio-[1-7]$/.test(body.territory) : Boolean(body.territory))) {
      return reply('Revisa el correo, nombre y territorio.', 400)
    }
    const { data, error } = await privileged.auth.admin.createUser({
      email: body.email.trim(),
      password,
      email_confirm: true,
    })
    if (error || !data.user) return reply('No se pudo crear la cuenta. Revisa el correo y la contraseña temporal.', 400)

    const { error: profileError } = await privileged.rpc('navidad_add_staff', {
      actor: user.id, new_user: data.user.id, new_role: body.role,
      new_territory: body.territory || null, new_name: body.name,
    })
    if (profileError) {
      // A request may have committed before a transport failure. Do not remove an enabled account.
      const { data: existing, error: readError } = await privileged.from('navidad_staff')
        .select('user_id').eq('user_id', data.user.id).maybeSingle()
      if (existing) return reply('Usuario creado.', 201)
      if (!readError) await privileged.auth.admin.deleteUser(data.user.id)
      return reply('No se pudo confirmar el perfil municipal. Revisa el estado antes de reintentar.', 503)
    }
    return reply('Usuario creado.', 201)
  } catch {
    return reply('El servicio de cuentas no está disponible. Inténtalo nuevamente.', 503)
  }
})
