import { describe, expect, it } from 'vitest'
import { assertSafeBindHost, isLoopbackHost } from './config.js'

describe('deployment boundary: bind host guard', () => {
  it('recognizes loopback hosts only', () => {
    for (const host of ['127.0.0.1', '127.0.1.1', 'localhost', 'LOCALHOST', '::1', '[::1]']) {
      expect(isLoopbackHost(host), host).toBe(true)
    }
    for (const host of ['0.0.0.0', '::', '192.168.1.10', 'signaldesk.example.com', '10.0.0.5']) {
      expect(isLoopbackHost(host), host).toBe(false)
    }
  })

  it('allows loopback binds without opt-in', () => {
    expect(() => assertSafeBindHost('127.0.0.1', false)).not.toThrow()
    expect(() => assertSafeBindHost('localhost', false)).not.toThrow()
  })

  it('refuses non-loopback binds unless explicitly opted in', () => {
    expect(() => assertSafeBindHost('0.0.0.0', false)).toThrow(/Refusing to bind/)
    expect(() => assertSafeBindHost('0.0.0.0', true)).not.toThrow()
  })
})
