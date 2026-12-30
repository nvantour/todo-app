// Verstuurmoment voor "Verwerk vinkjes": meteen, of ingepland (de server verstuurt dan, zie functions/src/scheduledSend.ts).

export type SendWhen = 'nu' | 'morgen' | 'maandag' | 'anders'

const HOUR = 8

function at8(days: number, now: Date): Date {
  const d = new Date(now)
  d.setDate(d.getDate() + days)
  d.setHours(HOUR, 0, 0, 0)
  return d
}

/** De keuzes, vanaf `now`. Maandag valt weg als morgen al maandag is. */
export function sendChoices(now = new Date()): { key: SendWhen; label: string }[] {
  return [
    { key: 'nu', label: 'nu' },
    { key: 'morgen', label: 'morgen 8:00' },
    ...(now.getDay() === 0 ? [] : [{ key: 'maandag' as const, label: 'maandag 8:00' }]),
    { key: 'anders', label: 'ander tijdstip…' },
  ]
}

/** Het moment bij een keuze. `null` = nu; `undefined` = nog geen geldig tijdstip (leeg of al voorbij). */
export function sendMoment(when: SendWhen, custom: string, now = new Date()): Date | null | undefined {
  if (when === 'nu') return null
  if (when === 'morgen') return at8(1, now)
  if (when === 'maandag') return at8((8 - now.getDay()) % 7 || 7, now)
  const d = new Date(custom)
  return custom && !Number.isNaN(d.getTime()) && d.getTime() > now.getTime() ? d : undefined
}

/** "do 31 dec 08:00" */
export const momentLabel = (d: Date) => d.toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Waarde voor een datum-tijdveld in lokale tijd. */
export function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
