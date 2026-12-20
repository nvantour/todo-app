import { useState } from 'react'
import { ArrowLeft, Check, Plus, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ReplyRule } from '../../model/types'
import { store, useAppData } from '../../data/store'
import { newId, nowISO } from '../../data/logic'
import { QUIET_KINDS, activeRules, buildReplyRule, proposals, quietOn, quietRule, recentLessons, setQuiet, weekScores } from '../../data/replyRules'

const decide = (rule: ReplyRule, status: ReplyRule['status']) => store.saveReplyRule({ ...rule, status, updatedAt: nowISO() })

/**
 * Regels en stijl van Antwoorden. Alleen wat Nino hier goedkeurt, geldt:
 * Claude stelt regels voor en houdt bij wat hij leerde; de meting laat zien of de concepten beter worden.
 * De stijl zelf staat in de skill tone-of-voice; dit is de plek om bij te sturen.
 */
export function ReplyRulesView() {
  const { replyRules, replyLog } = useAppData()
  const toDecide = proposals(replyRules)
  const lessons = recentLessons(replyRules)
  const rules = activeRules(replyRules)

  return (
    <>
      <Link className="linkbtn zaak-back" to="/antwoorden">
        <ArrowLeft size={15} /> Terug naar Antwoorden
      </Link>
      <header className="view-header">
        <h1>Regels en stijl</h1>
        <p>Hoe Claude je antwoorden indeelt en schrijft. Claude stelt regels voor; alleen wat jij goedkeurt, geldt.</p>
      </header>

      <Meting log={replyLog} />

      {toDecide.length > 0 && (
        <section className="rules__group" aria-labelledby="rules-decide">
          <h2 id="rules-decide">
            Te beslissen <span className="rules__n">{toDecide.length}</span>
          </h2>
          <ul className="rules__list">
            {toDecide.map((r) => (
              <li key={r.id} className="rules__item is-proposal">
                <RuleText rule={r} />
                <div className="rules__actions">
                  <button className="btn is-primary" onClick={() => decide(r, 'active')}>
                    <Check size={15} strokeWidth={2.5} /> Ja, voortaan
                  </button>
                  <button className="btn" onClick={() => decide(r, 'rejected')}>
                    Nee
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rules__group" aria-labelledby="rules-lessons">
        <h2 id="rules-lessons">Deze week geleerd</h2>
        <p className="hint-text">Wat Claude oppikte uit je aanpassingen. Klopt iets niet, dan vergeet Claude het.</p>
        {lessons.length === 0 ? (
          <div className="settings__empty">Nog niets geleerd deze week. Pas je een concept aan, dan kijkt Claude in de uurronde wat er anders moest.</div>
        ) : (
          <ul className="rules__list">
            {lessons.map((r) => (
              <li key={r.id} className="rules__item">
                <RuleText rule={r} />
                <div className="rules__actions">
                  <button className="btn" onClick={() => decide(r, 'rejected')}>
                    <X size={15} /> Klopt niet
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rules__group" aria-labelledby="rules-mine">
        <h2 id="rules-mine">Je regels</h2>
        <p className="hint-text">Deze gelden bij elk concept en bij het indelen van de lijst.</p>
        {rules.length > 0 && (
          <ul className="rules__list">
            {rules.map((r) => (
              <li key={r.id} className="rules__item">
                <RuleText rule={r} />
                <div className="rules__actions">
                  <button className="btn is-quiet-danger" onClick={() => decide(r, 'rejected')} aria-label={`Regel “${r.text}” weghalen`}>
                    <X size={15} /> Weg
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <AddRule />
      </section>

      <section className="rules__group" aria-labelledby="rules-quiet">
        <h2 id="rules-quiet">Stil archiveren</h2>
        <p className="hint-text">
          Mail waar nooit een antwoord op hoeft. Zet je een soort aan, dan archiveert de scan zulke mail in Gmail. Je ziet hem dan alleen nog bij
          “stil opgeruimd” op Antwoorden, met Terug in je inbox. Het geldt voor mail die binnenkomt nadat je het aanzet.
        </p>
        <ul className="rules__list">
          {QUIET_KINDS.map((q) => {
            const on = quietOn(replyRules, q.kind)
            return (
              <li key={q.kind} className="rules__item is-quiet">
                <label className="rules__switch">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={on}
                    onChange={(e) => store.saveReplyRule(setQuiet(quietRule(replyRules, q.kind), q.kind, e.target.checked, nowISO()))}
                  />
                  <span>
                    <b>{q.label}</b>
                    <span className="rules__sub">{q.uitleg}</span>
                  </span>
                </label>
                <span className={`rules__state${on ? ' is-on' : ''}`}>{on ? 'Aan' : 'Uit'}</span>
              </li>
            )
          })}
        </ul>
        <p className="rules__fine">Facturen, beveiligingsmeldingen, agenda-uitnodigingen en mail met een ster blijven altijd staan.</p>
      </section>

      <section className="rules__group" aria-labelledby="rules-style">
        <h2 id="rules-style">Stijl</h2>
        <p className="hint-text">
          Claude schrijft in jouw stem met het stijlprofiel uit de skill <code>tone-of-voice</code>. De regels en lessen hierboven gelden ook daar,
          dus ook voor berichten die je buiten deze tab laat schrijven.
        </p>
      </section>
    </>
  )
}

function RuleText({ rule }: { rule: ReplyRule }) {
  return (
    <div className="rules__text">
      <span>{rule.text}</span>
      <span className="rules__sub">
        {[rule.who ? `voor ${rule.who}` : '', rule.basis ?? '', rule.kind === 'rule' && rule.source === 'claude' && rule.status === 'active' ? 'voorstel van Claude' : '']
          .filter(Boolean)
          .join(' · ')}
      </span>
    </div>
  )
}

/** Zelf een regel toevoegen, in je eigen woorden. */
function AddRule() {
  const [text, setText] = useState('')
  const add = () => {
    if (!text.trim()) return
    store.saveReplyRule(buildReplyRule({ text }, newId(), nowISO()))
    setText('')
  }
  return (
    <form
      className="field-inline rules__add"
      onSubmit={(e) => {
        e.preventDefault()
        add()
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Zelf iets zeggen, bv. “tegen Marloes mag het korter”" aria-label="Nieuwe regel" maxLength={300} />
      <button className="btn" type="submit" disabled={!text.trim()}>
        <Plus size={15} /> Toevoegen
      </button>
    </form>
  )
}

/** Welk deel van de concepten van Claude ging ongewijzigd de deur uit, per week. */
function Meting({ log }: { log: Parameters<typeof weekScores>[0] }) {
  const weeks = weekScores(log)
  const current = [...weeks].reverse().find((w) => w.total > 0)
  const total = weeks.reduce((n, w) => n + w.total, 0)
  return (
    <section className="rules__group rules__meting" aria-labelledby="rules-meting">
      <h2 id="rules-meting">Ongewijzigd verstuurd</h2>
      {total < 3 || !current ? (
        <div className="settings__empty">
          Nog te weinig verstuurd om iets te zeggen. Vanaf nu telt de app bij elk antwoord of je het concept van Claude hebt aangepast.
        </div>
      ) : (
        <>
          <p className="rules__big">
            <strong>{current.pct}%</strong>
            <span>
              {current.unchanged} van {current.total} concepten ongewijzigd in de week van {current.label}
            </span>
          </p>
          <div className="rules__bars" role="list" aria-label="Ongewijzigd verstuurd per week">
            {weeks.map((w) => (
              <div
                key={w.start}
                className="rules__bar"
                role="listitem"
                title={w.total ? `Week van ${w.label}: ${w.unchanged} van ${w.total} ongewijzigd` : `Week van ${w.label}: niets verstuurd`}
              >
                <span className="rules__bar-val">{w.pct === null ? '–' : `${w.pct}%`}</span>
                <span className="rules__bar-track">
                  <span className="rules__bar-fill" style={{ height: `${w.pct ?? 0}%` }} />
                </span>
                <span className="rules__bar-label">{w.label}</span>
              </div>
            ))}
          </div>
          <p className="rules__fine">Telt alleen antwoorden met een concept van Claude. Hoe hoger, hoe beter Claude je toon en inhoud treft.</p>
        </>
      )}
    </section>
  )
}
