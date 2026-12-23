import { describe, expect, it } from 'vitest'
import { normalizeUrl } from './sources.js'

describe('normalizeUrl', () => {
  it('lowercases host, drops default ports and trailing slashes', () => {
    expect(normalizeUrl('https://Example.COM:443/reports/?a=1')).toBe('https://example.com/reports?a=1')
    expect(normalizeUrl('http://Example.com:80/')).toBe('http://example.com')
    expect(normalizeUrl('https://example.com:8443/path///')).toBe('https://example.com:8443/path')
  })

  it('keeps the query string and distinguishes paths', () => {
    expect(normalizeUrl('https://example.com/a?x=1')).not.toBe(normalizeUrl('https://example.com/b?x=1'))
  })

  it('rejects non-http(s) schemes', () => {
    expect(() => normalizeUrl('ftp://example.com/file')).toThrow(/http/)
    expect(() => normalizeUrl('javascript:alert(1)')).toThrow(/http/)
  })
})
