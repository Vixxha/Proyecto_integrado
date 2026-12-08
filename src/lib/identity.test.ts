import { describe, expect, it } from 'vitest'
import { extractTutorRun, normalizeDemoCode, normalizeRun } from './identity'

describe('RUN de la cédula del tutor', () => {
  it('keeps demo aliases separate from verified RUNs and scanner output', () => {
    for (const code of ['12345678-9', '123456789-0']) {
      expect(normalizeDemoCode(code)).toBe(code)
      expect(normalizeRun(code)).toBeNull()
      expect(extractTutorRun(code)).toBeNull()
    }
    expect(normalizeDemoCode('12345678-5')).toBeNull()
    expect(normalizeDemoCode('12345678-0')).toBeNull()
  })
  it('normaliza separadores y verifica módulo 11', () => {
    expect(normalizeRun('12.345.678-5')).toBe('12345678-5')
    expect(normalizeRun('12.345.678-9')).toBeNull()
    expect(normalizeRun('0-0')).toBeNull()
  })

  it('extrae el RUN de campos explícitos y rechaza códigos ambiguos', () => {
    expect(extractTutorRun('https://example.invalid/document?RUN=12.345.678-5&type=CEDULA')).toBe('12345678-5')
    expect(extractTutorRun('ANSI\nDAQ123456785\nDBB20100101')).toBe('12345678-5')
    expect(extractTutorRun('{"RUN":"12345678-5","RUT":"1-9"}')).toBeNull()
    expect(extractTutorRun('serie=123456785')).toBeNull()
  })
})
