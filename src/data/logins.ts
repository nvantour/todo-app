// Inlogs die Claude nodig heeft (Teams per organisatie). Los van React en Firestore; ook de server gebruikt dit.
import type { ToolLogin } from '../model/types'

/** De inlogs die de app kent, met hun naam op de balk. */
export const LOGIN_LABELS: Record<string, string> = {
  'teams-transavia': 'Teams Transavia',
  'teams-cc': 'Teams Customer Collective',
}

/** Alleen links die een Claude-sessie openen; al het andere wordt geweigerd. */
export const isClaudeLink = (url: string) => /^claude:\/\/code\/(continue|new)\?/.test(url)

export function normalizeLogin(id: string, raw: Record<string, unknown>): ToolLogin {
  const url = typeof raw.url === 'string' && isClaudeLink(raw.url) ? raw.url : ''
  return {
    id,
    label: LOGIN_LABELS[id] ?? (typeof raw.label === 'string' ? raw.label : id),
    status: raw.status === 'needed' ? 'needed' : 'ok',
    url,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date(0).toISOString(),
  }
}

export const neededLogins = (logins: ToolLogin[]) => logins.filter((l) => l.status === 'needed').sort((a, b) => a.label.localeCompare(b.label))
