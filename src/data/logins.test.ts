import { describe, expect, it } from 'vitest'
import { isClaudeLink, neededLogins, normalizeLogin } from './logins'

describe('inlogs', () => {
  it('toont alleen wat nodig is', () => {
    const list = [normalizeLogin('teams-transavia', { status: 'needed' }), normalizeLogin('teams-cc', { status: 'ok' })]
    expect(neededLogins(list).map((l) => l.label)).toEqual(['Teams Transavia'])
  })
  it('laat alleen links naar een Claude-sessie door', () => {
    expect(isClaudeLink('claude://code/continue?session=local_1')).toBe(true)
    expect(isClaudeLink('claude://code/new?q=x')).toBe(true)
    expect(isClaudeLink('javascript:alert(1)')).toBe(false)
    expect(normalizeLogin('teams-cc', { status: 'needed', url: 'https://nep.nl' }).url).toBe('')
  })
})
