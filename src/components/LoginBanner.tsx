import { LogIn } from 'lucide-react'
import { neededLogins } from '../data/logins'
import { store, useAppData } from '../data/store'

/** De Claude-app met de ingebouwde browser staat op de laptop; op de telefoon doet de link niets. */
const onPhone = /iPhone|iPad|Android/i.test(navigator.userAgent)

/**
 * Balk bovenin elk scherm als Claude ergens opnieuw ingelogd moet worden (Teams). De knop opent de
 * Claude-sessie waar het inlogscherm klaarstaat. De balk gaat weg na "Ik ben ingelogd", of vanzelf als de
 * volgende uurronde merkt dat het weer werkt; is het toch niet gelukt, dan zet die ronde hem terug.
 */
export function LoginBanner() {
  const logins = neededLogins(useAppData().logins)
  if (!logins.length) return null
  return (
    <div className="login-banners" role="status">
      {logins.map((l) => (
        <div key={l.id} className="login-banner">
          <LogIn size={16} />
          <p>
            <strong>{l.label}: opnieuw inloggen</strong>
            <span>{onPhone ? 'Dit kan alleen op je laptop, in de Claude-browser.' : 'Tot dan mis je hier nieuwe berichten uit deze Teams.'}</span>
          </p>
          {!onPhone && l.url && (
            <a className="login-banner__go" href={l.url}>
              Inloggen
            </a>
          )}
          <button type="button" className="login-banner__done" onClick={() => store.updateLogin(l.id, 'ok')}>
            Ik ben ingelogd
          </button>
        </div>
      ))}
    </div>
  )
}
