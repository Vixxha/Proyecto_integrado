import { expect, test, type Page } from '@playwright/test'
import { BarcodeFormat, QRCodeWriter } from '@zxing/library'
import { TERRITORIES } from '../../src/lib/data'
import { mockBackend } from './mock-backend'

const municipalSupervisor = {
  role: 'SUPERVISOR_MUNI', territory: null, mustChangePassword: false,
  permissions: ['read', 'register', 'assign', 'deliver', 'review', 'buy', 'report', 'create_users'],
  creatableRoles: ['REPRESENTANTE_JJVV'],
}
const municipalRepresentative = {
  role: 'REPRESENTANTE_JJVV', territory: 'territorio-1', mustChangePassword: false,
  permissions: ['read', 'register', 'deliver', 'subsidy'],
  creatableRoles: [],
}
function overview(scope: string | null) {
  return {
    municipal: true,
    sectors: TERRITORIES.filter(t => !scope || t.id === scope).map(t => ({
      ...t, enrolled: 1, assigned: 1, delivered: 0, pending: 1, purchased: 3,
      ages: { age03: 0, age47: 1, age810: 0, other: 0 },
    })),
    deliveries: [],
  }
}
async function municipalSession(page: Page, access: typeof municipalSupervisor | typeof municipalRepresentative) {
  await mockBackend(page)
  await page.route('**/rest/v1/rpc/navidad_access', route => route.fulfill({ json: access }))
  await page.route('**/rest/v1/rpc/navidad_municipal_overview', route =>
    route.fulfill({ json: { 2024: overview(access.territory), 2025: overview(access.territory), 2026: overview(access.territory) } }))
}

test('the first-password gate holds the dashboard and requires a new sign-in', async ({ page }) => {
  const requested: string[] = []
  await municipalSession(page, { ...municipalSupervisor, mustChangePassword: true, permissions: [], creatableRoles: [] })
  await page.route('**/rest/v1/rpc/navidad_municipal_overview', route => {
    requested.push('overview')
    return route.fulfill({ json: { 2026: overview(null) } })
  })
  await page.route('**/functions/v1/municipal-accounts', route => {
    const body = route.request().postDataJSON()
    expect(body.action).toBe('first-password')
    requested.push(body.action)
    return route.fulfill({ json: { message: 'Guardada' } })
  })
  await page.route('**/auth/v1/logout?**', route => route.fulfill({ status: 204 }))
  await page.goto('/#compras')
  await expect(page.getByRole('heading', { name: 'Cambio obligatorio de contraseña' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await page.getByLabel('Nueva contraseña').fill('QA-test-password-2026!')
  await page.getByLabel('Repite la contraseña').fill('QA-test-password-2026!')
  await page.getByRole('button', { name: 'Guardar y volver al inicio de sesión' }).click()
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible()
  expect(requested).toEqual(['first-password'])
})

test('IPE registration requires justification for a cross-territory duplicate', async ({ page }) => {
  await municipalSession(page, municipalSupervisor)
  await page.route('**/rest/v1/rpc/navidad_records_page', route => route.fulfill({ json: { total: 0, records: [] } }))
  await page.route('**/rest/v1/rpc/navidad_register_beneficiary', route => {
    const body = route.request().postDataJSON()
    expect(body.id_type).toBe('IPE')
    expect(body.guardian_without_run).toBe(true)
    if (!body.duplicate_reason) return route.fulfill({ status: 400, json: { code: 'P0001', message: 'Ya existe una inscripción en otro territorio. Ingresa una justificación.' } })
    expect(body.duplicate_reason).toBe('Revisión territorial QA')
    return route.fulfill({ json: 'OBSERVADO' })
  })
  await page.goto('/#inscripciones')
  await page.getByRole('button', { name: 'Nueva inscripción' }).click()
  await page.getByRole('combobox', { name: 'Tipo de identificador' }).click()
  await page.getByRole('option', { name: 'IPE' }).click()
  await page.getByLabel('IPE del niño').fill('100000006')
  await page.getByLabel('Nombre completo').fill('Beneficiario QA')
  await page.getByLabel('Fecha de nacimiento').fill('2020-06-01')
  await page.getByLabel('Nombre del apoderado/a').fill('Tutor QA')
  await page.getByRole('checkbox', { name: 'El apoderado no tiene RUN' }).check()
  await page.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(page.getByRole('alert')).toContainText('otro territorio')
  await page.getByLabel('Justificación de la inscripción duplicada').fill('Revisión territorial QA')
  await page.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(page.getByText('Inscripción observada. Quedó en la bandeja de revisión.')).toBeVisible()
})

function tutorQr() {
  const matrix = new QRCodeWriter().encode('https://example.invalid/card?RUN=12.345.678%2D5', BarcodeFormat.QR_CODE, 0, 0, new Map())
  const size = matrix.getWidth()
  const modules = Array.from({ length: size * size }, (_, index) => matrix.get(index % size, Math.floor(index / size)))
  return { size, modules }
}

async function chooseQrPhoto(page: Page) {
  const encoded = await page.evaluate(({ modules, size }) => {
    const scale = 8
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size * scale
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#000'
    modules.forEach((enabled, index) => {
      if (enabled) context.fillRect((index % size) * scale, Math.floor(index / size) * scale, scale, scale)
    })
    return canvas.toDataURL('image/png').split(',')[1]
  }, tutorQr())
  await page.getByLabel('Foto del código de la cédula').setInputFiles({
    name: 'codigo.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64'),
  })
}

test('the camera decodes a QR and stops after filling the guardian RUT', async ({ page }) => {
  await page.addInitScript(({ modules, size }) => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const canvas = document.createElement('canvas')
        const scale = 8
        canvas.width = canvas.height = size * scale
        const context = canvas.getContext('2d')!
        const draw = () => {
          context.fillStyle = '#fff'
          context.fillRect(0, 0, canvas.width, canvas.height)
          context.fillStyle = '#000'
          modules.forEach((enabled, index) => {
            if (enabled) context.fillRect((index % size) * scale, Math.floor(index / size) * scale, scale, scale)
          })
        }
        draw()
        const stream = canvas.captureStream(10)
        const track = stream.getVideoTracks()[0]
        Object.assign(window, { qrTestTrack: track })
        const timer = window.setInterval(() => {
          if (track.readyState === 'ended') window.clearInterval(timer)
          else draw()
        }, 100)
        return stream
      },
    })
  }, tutorQr())
  await municipalSession(page, municipalSupervisor)
  await page.route('**/rest/v1/rpc/navidad_records_page', route => route.fulfill({ json: { total: 0, records: [] } }))
  await page.goto('/#inscripciones')
  await page.getByRole('button', { name: 'Nueva inscripción' }).click()
  await page.getByRole('button', { name: 'Escanear cédula del apoderado' }).click()
  await expect(page.getByLabel('RUT del apoderado')).toHaveValue('12345678-5', { timeout: 10000 })
  await expect(page.getByLabel('RUT o RUN del niño')).toHaveValue('')
  await expect.poll(() => page.evaluate(() => (window as Window & { qrTestTrack: MediaStreamTrack }).qrTestTrack.readyState)).toBe('ended')
})

test('the scanner reads a photo when the camera is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: () => Promise.reject(new DOMException('Camera blocked', 'NotAllowedError')),
    })
  })
  await mockBackend(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Escanear cédula', exact: true }).click()
  await expect(page.getByText('La cámara está bloqueada.', { exact: false })).toBeVisible()
  await chooseQrPhoto(page)
  await expect(page.getByLabel('RUN leído')).toHaveValue('12345678-5')
})

test('the existing registration form fills the guardian RUT separately from the child code', async ({ page }) => {
  const { calls } = await mockBackend(page)
  await page.goto('/#inscripciones')
  await page.getByRole('button', { name: 'Nueva inscripción' }).click()
  await page.getByRole('button', { name: 'Escanear cédula del apoderado' }).click()
  await chooseQrPhoto(page)
  await expect(page.getByLabel('RUT del apoderado')).toHaveValue('12345678-5')
  await expect(page.getByLabel('RUT o código del niño o niña')).toHaveValue('')
  expect(calls.some(call => call.path.endsWith('/navidad_register_child'))).toBe(false)
})

test('the scanned guardian RUT takes the observed flow for a child with a provisional document', async ({ page }) => {
  await municipalSession(page, municipalSupervisor)
  await page.route('**/rest/v1/rpc/navidad_records_page', route => route.fulfill({ json: { total: 0, records: [] } }))
  await page.route('**/rest/v1/rpc/navidad_register_beneficiary', route => {
    const body = route.request().postDataJSON()
    expect(body).toMatchObject({
      id_type: 'PROVISORIO', identity_number: 'PX-0308', guardian_run: '12345678-5', territory: 'territorio-2',
    })
    if (!body.duplicate_reason) return route.fulfill({ status: 400, json: { code: 'P0001', message: 'El RUT del apoderado ya figura en otro territorio de esta campaña. Ingresa una justificación.' } })
    expect(body.duplicate_reason).toBe('Revisión territorial QA')
    return route.fulfill({ json: 'OBSERVADO' })
  })
  await page.goto('/?sector=territorio-2#inscripciones')
  await page.getByRole('button', { name: 'Nueva inscripción' }).click()
  const form = page.getByRole('dialog', { name: 'Nueva inscripción' })
  await form.getByRole('button', { name: 'Escanear cédula del apoderado' }).click()
  await chooseQrPhoto(page)
  await expect(form.getByLabel('RUT del apoderado')).toHaveValue('12345678-5')
  await form.getByRole('combobox', { name: 'Tipo de identificador' }).click()
  await page.getByRole('option', { name: 'Documento provisorio' }).click()
  await form.getByLabel('Número de documento provisorio del niño').fill('PX-0308')
  await form.getByLabel('Nombre completo').fill('Beneficiario QA')
  await form.getByLabel('Fecha de nacimiento').fill('2020-06-01')
  await form.getByLabel('Nombre del apoderado/a').fill('Tutor QA')
  await form.getByRole('button', { name: 'Guardar inscripción' }).click()
  await form.getByLabel('Justificación de la inscripción duplicada').fill('Revisión territorial QA')
  await form.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(page.getByText('Inscripción observada. Quedó en la bandeja de revisión.')).toBeVisible()
})

test('the representative can record a justified subsidiary collection', async ({ page }) => {
  await municipalSession(page, municipalRepresentative)
  await page.route('**/rest/v1/rpc/navidad_records_page', route => route.fulfill({ json: {
    total: 1,
    records: [{ registration: { campaign: '2026', childId: 'IPE:100000006', name: 'Beneficiario QA', sector: 'territorio-1', guardian: 'Tutor QA', tutorWithoutRun: true },
      gift: { id: 'qa-gift', campaign: '2026', childId: 'IPE:100000006', sector: 'territorio-1', deliveredAt: null } }],
  } }))
  await page.route('**/rest/v1/rpc/navidad_deliver', route => {
    expect(route.request().postDataJSON()).toMatchObject({
      p_gift_id: 'qa-gift', p_subsidiary: true, p_reason: 'Retiro autorizado en territorio QA',
    })
    return route.fulfill({ json: true })
  })
  await page.goto('/#entregas')
  await page.getByRole('button', { name: 'Retiro subsidiario' }).click()
  await page.getByLabel('Justificación del retiro subsidiario').fill('Retiro autorizado en territorio QA')
  await page.getByRole('button', { name: 'Confirmar entrega' }).click()
  await expect(page.getByText('Entrega registrada. El regalo ya no está pendiente.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Usuarios', exact: true })).toHaveCount(0)
})

test('the official overview filters seven territories and downloads a Contraloría workbook', async ({ page }) => {
  await municipalSession(page, municipalSupervisor)
  await page.route('**/rest/v1/rpc/navidad_contraloria', route => {
    expect(route.request().postDataJSON()).toEqual({ campaign: '2026', territory: 'territorio-7' })
    return route.fulfill({ json: {
      generatedAt: '2026-12-07T13:15:00Z', purchases: [], audit: [], auditTotal: 0, overview: overview(null),
    } })
  })
  await page.goto('/')
  const territories = page.getByRole('group', { name: 'Territorios municipales' })
  await expect(territories.getByRole('button')).toHaveCount(7)
  await territories.getByRole('button', { name: 'Territorio 7' }).click()
  await expect(page.getByTestId('purchased')).toHaveText('3')
  await expect(page.getByText('Demanda estimada: 1 juguete', { exact: false })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Informe para Contraloría' }).click()
  expect((await download).suggestedFilename()).toBe('contraloria-navidad-2026-territorio-7.xlsx')
})
