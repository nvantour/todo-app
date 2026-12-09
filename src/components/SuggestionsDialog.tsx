import { useEffect, useRef } from 'react'
import { Check, Sparkles, X } from 'lucide-react'
import { store, useAppData } from '../data/store'
import { formatDue } from '../lib/dates'
import { openSuggestions } from '../lib/selectors'
import { sourceHref } from '../lib/sources'
import { closeSuggestionsPopup, useOverlays } from '../ui/overlays'
import { SourceLink } from './SourceLink'

/** Pop-up met alle open voorstellen; per voorstel kies je: naar je taken, of weg. */
export function SuggestionsDialog() {
  const data = useAppData()
  const { suggestions: open } = useOverlays()
  const suggestions = openSuggestions(data)
  const empty = suggestions.length === 0
  // na een klik schuift het volgende voorstel omhoog, onder je muis: een dubbelklik mag dat niet ook beslissen
  const lastDecision = useRef(0)
  const decide = (e: React.MouseEvent, action: () => void) => {
    if (lastDecision.current && e.timeStamp - lastDecision.current < 500) return
    lastDecision.current = e.timeStamp
    action()
  }

  // alles beslist: pop-up dicht
  useEffect(() => {
    if (open && empty) closeSuggestionsPopup()
  }, [open, empty])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeSuggestionsPopup()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open || empty) return null

  return (
    <>
      <div className="scrim is-dim" onClick={closeSuggestionsPopup} />
      <div className="suggest-pop" role="dialog" aria-modal="true" aria-labelledby="suggest-pop-title">
        <header className="suggest-pop__head">
          <Sparkles size={18} />
          <div>
            <h2 id="suggest-pop-title">{suggestions.length === 1 ? '1 voorstel' : `${suggestions.length} voorstellen`}</h2>
            <p>
              {suggestions.every((s) => s.source.type === 'calendar') ? 'Gevonden in je agenda. ' : ''}Vinkje = naar je taken,
              kruisje = weg.
            </p>
          </div>
          <button className="icon-btn" aria-label="Sluiten" onClick={closeSuggestionsPopup}>
            <X size={18} />
          </button>
        </header>

        <div className="suggest-pop__list">
          {suggestions.map((s) => {
            const project = data.projects.find((p) => p.id === s.projectId)
            return (
              <div key={s.id} className="suggestion">
                <div>
                  <div className="suggestion__title">{s.title}</div>
                  {s.reason && <div className="suggestion__reason">{s.reason}</div>}
                  <div className="item__tags">
                    {project && (
                      <span className="tag" style={{ '--c': project.color } as React.CSSProperties}>
                        <i />
                        {project.name}
                      </span>
                    )}
                    {s.source.label && (
                      <SourceLink source={s.source} className="tag is-source" title={sourceHref(s.source) ? `Open: ${s.source.label}` : s.source.label}>
                        <span>{s.source.label}</span>
                      </SourceLink>
                    )}
                    {s.due && <span className="tag is-plain">{formatDue(s.due)}</span>}
                  </div>
                </div>
                <button className="round is-yes" aria-label={`Naar taken: ${s.title}`} title="Naar taken" onClick={(e) => decide(e, () => store.acceptSuggestion(s.id))}>
                  <Check size={18} strokeWidth={2.5} />
                </button>
                <button className="round" aria-label={`Weg: ${s.title}`} title="Weg" onClick={(e) => decide(e, () => store.dismissSuggestion(s.id))}>
                  <X size={18} />
                </button>
              </div>
            )
          })}
        </div>

        <footer className="suggest-pop__foot">
          <button className="btn" onClick={closeSuggestionsPopup}>
            Later beslissen
          </button>
        </footer>
      </div>
    </>
  )
}
