import { expect, test, type Page } from '@playwright/test'
import { mockBackend } from './mock-backend'

async function fillRegistration(page: Page, code: string, name = 'Beneficiario ficticio QA') {
  await page.getByRole('button', { name: 'Nueva inscripción' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nueva inscripción' })
  await dialog.getByLabel('Nombre del apoderado/a').fill('Apoderada ficticia QA')
  await dialog.getByLabel('RUT del apoderado').fill('12.345.678-5')
  await dialog.getByLabel('RUT o código del niño o niña').fill(code)
  await dialog.getByLabel('Nombre completo').fill(name)
  await dialog.getByLabel('Fecha de nacimiento').fill('2019-04-12')
  await dialog.getByLabel('Dirección (opcional)').fill('Domicilio ficticio QA 1')
  return dialog
}

test('guardian RUN reaches the RPC and two siblings persist after reload', async ({ page }) => {
  const { calls } = await mockBackend(page)
  await page.goto('/#inscripciones')
  // Codes belong only to this test. They are not RUNs or UI hints.
  const first = await fillRegistration(page, '12345678-9')
  await first.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(first).not.toBeVisible()
  const second = await fillRegistration(page, 'QA-HERMANO-2', 'Hermano ficticio QA')
  await second.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(second).not.toBeVisible()
  const writes = calls.filter(c => c.path.endsWith('/navidad_register_child_with_guardian'))
  expect(writes).toHaveLength(2)
  for (const write of writes) expect(write.body).toMatchObject({ p_tutor_run: '12345678-5', p_tutor_without_run: false, p_address: 'Domicilio ficticio QA 1' })
  await page.reload()
  await page.getByRole('textbox', { name: 'Buscar por nombre, código o apoderado' }).fill('Apoderada ficticia QA')
  await expect(page.locator('tbody tr')).toHaveCount(2)
})

test('a seeded duplicate is rejected even when its name changes, without another gift', async ({ page }) => {
  const { calls } = await mockBackend(page)
  await page.goto('/#inscripciones')
  let dialog = await fillRegistration(page, '123456789-0')
  await dialog.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(dialog).not.toBeVisible()
  dialog = await fillRegistration(page, '123456789-0', 'Otro nombre ficticio')
  await dialog.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(dialog.getByRole('alert')).toContainText('ya está inscrito')
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await page.getByRole('textbox', { name: 'Buscar por nombre, código o apoderado' }).fill('123456789-0')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody tr')).toContainText('Sin asignar')
  expect(calls.some(c => c.path.endsWith('/navidad_assign_gift'))).toBe(false)
})

test('missing database upgrade leaves the form open and never retries without guardian RUN', async ({ page }) => {
  const { calls } = await mockBackend(page)
  await page.route('**/rest/v1/rpc/navidad_register_child_with_guardian', route => route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'Function not found' } }))
  await page.goto('/#inscripciones')
  const dialog = await fillRegistration(page, 'QA-NO-UPGRADE')
  await dialog.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(dialog.getByRole('alert')).toContainText('no se guardó la inscripción')
  expect(calls.some(c => c.path.endsWith('/navidad_register_child'))).toBe(false)
  await expect(dialog.getByLabel('RUT del apoderado')).toHaveValue('12.345.678-5')
})

test('neither test code is suggested on the page and other invalid RUNs are rejected', async ({ page }) => {
  const { calls } = await mockBackend(page)
  await page.goto('/#inscripciones')
  const dialog = await fillRegistration(page, 'QA-INVALID-GUARDIAN')
  await expect(page.locator('body')).not.toContainText('12345678-9')
  await expect(page.locator('body')).not.toContainText('123456789-0')
  await dialog.getByLabel('RUT del apoderado').fill('12345678-0')
  await dialog.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(dialog.getByRole('alert')).toContainText('RUT válido del apoderado')
  expect(calls.filter(c => c.path.endsWith('/navidad_register_child_with_guardian'))).toHaveLength(0)
})

test('both codes work for child and guardian in demo, without masquerading as RUNs', async ({ page }) => {
  const { calls } = await mockBackend(page)
  await page.goto('/#inscripciones')
  for (const code of ['12345678-9', '123456789-0']) {
    const dialog = await fillRegistration(page, code)
    await dialog.getByLabel('RUT del apoderado').fill(code)
    await dialog.getByRole('button', { name: 'Guardar inscripción' }).click()
    await expect(dialog).not.toBeVisible()
    const write = calls.filter(c => c.path.endsWith('/navidad_register_child_with_guardian')).at(-1)!
    expect(write.body).toMatchObject({ p_child_id: code, p_tutor_run: null, p_tutor_demo_code: code, p_tutor_without_run: false })
    const duplicate = await fillRegistration(page, code)
    await duplicate.getByLabel('RUT del apoderado').fill(code)
    await duplicate.getByRole('button', { name: 'Guardar inscripción' }).click()
    await expect(duplicate.getByRole('alert')).toContainText('ya está inscrito')
    await duplicate.getByRole('button', { name: 'Cancelar' }).click()
  }
  await page.reload()
  await page.getByRole('textbox', { name: 'Buscar por nombre, código o apoderado' }).fill('Beneficiario ficticio QA')
  await expect(page.locator('tbody tr')).toHaveCount(2)
})

test('a demo guardian already registered in another sector triggers duplicate review', async ({ page }) => {
  const { calls } = await mockBackend(page)
  await page.goto('/?sector=centro#inscripciones')
  const seed = await fillRegistration(page, 'QA-DEMO-GUARDIAN-SEED')
  await seed.getByLabel('RUT del apoderado').fill('123456789-0')
  await seed.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(seed).not.toBeVisible()
  await page.goto('/?sector=norte#inscripciones')
  const duplicate = await fillRegistration(page, 'QA-DEMO-GUARDIAN-DUPLICATE')
  await duplicate.getByLabel('RUT del apoderado').fill('123456789-0')
  await duplicate.getByRole('button', { name: 'Guardar inscripción' }).click()
  await expect(duplicate.getByRole('alert')).toContainText('otro sector')
  await duplicate.getByRole('button', { name: 'Cancelar' }).click()
  await page.getByRole('textbox', { name: 'Buscar por nombre, código o apoderado' }).fill('QA-DEMO-GUARDIAN-DUPLICATE')
  await expect(page.locator('tbody tr')).toHaveCount(0)
  expect(calls.some(c => c.path.endsWith('/navidad_assign_gift'))).toBe(false)
})
