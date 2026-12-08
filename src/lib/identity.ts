export function normalizeRun(value: string) {
  const cleaned = value.replace(/[.\s-]/g, '').toUpperCase()
  if (!/^\d{1,8}[0-9K]$/.test(cleaned)) return null
  const digits = cleaned.slice(0, -1).replace(/^0+/, '')
  if (!digits) return null
  const sum = [...digits].reverse().reduce((total, digit, index) => total + Number(digit) * (2 + index % 6), 0)
  const verifier = (11 - sum % 11) % 11
  const expected = verifier === 10 ? 'K' : String(verifier)
  return cleaned.endsWith(expected) ? `${digits}-${expected}` : null
}

// Manual test identities for demo registrations only. These are never valid RUNs.
// The database independently restricts them to demo children, campaigns and sectors.
export function normalizeDemoCode(value: string) {
  const code = value.replace(/[.\s]/g, '')
  return code === '12345678-9' || code === '123456789-0' ? code : null
}

export function extractTutorRun(payload: string) {
  const direct = normalizeRun(payload.trim())
  if (direct) return direct
  const field = /(?:^|[?&\s{;,])["']?(?:run|rut|daq)["']?\s*[:=|]?\s*["']?([0-9.]{1,10}-?[0-9k])(?=$|[\s&;,"'|}])/gi
  const values = new Set([...payload.matchAll(field)].map(match => normalizeRun(match[1])).filter(Boolean))
  if (URL.canParse(payload)) {
    for (const [key, value] of new URL(payload).searchParams) {
      if (!/^(run|rut)$/i.test(key)) continue
      const run = normalizeRun(value)
      if (run) values.add(run)
    }
  }
  return values.size === 1 ? [...values][0] : null
}
