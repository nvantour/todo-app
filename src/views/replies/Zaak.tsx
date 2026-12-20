// Zaken (een beslissing met opties en advies van Claude) en de Airtable-stand van tests, op de tab Antwoorden.
import { Link } from 'react-router-dom'
import { ArrowRight, Check, TriangleAlert } from 'lucide-react'
import type { Reply, ReplyTest } from '../../model/types'
import { store } from '../../data/store'
import { CHANNEL_NAME } from '../../data/replies'

const shortDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' })

/** Chips met de stand van de tests uit Airtable ("ID66 · Development · live 6 jan"). */
export function TestChips({ tests }: { tests?: ReplyTest[] }) {
  if (!tests?.length) return null
  return (
    <ul className="testchips" aria-label="Tests in Airtable">
      {tests.map((t) => {
        const body = (
          <>
            <b>{t.id}</b> · {t.status}
            {t.live && ` · live ${shortDate(t.live)}`}
          </>
        )
        return (
          <li key={t.id}>
            {t.url ? (
              <a href={t.url} target="_blank" rel="noreferrer" title="Open in Airtable">
                {body}
              </a>
            ) : (
              <span>{body}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** In de lijst: korte kaart met de vraag en een knop naar de zaak. */
export function ZaakTeaser({ reply }: { reply: Reply }) {
  const z = reply.zaak!
  return (
    <article className="zaak-teaser" aria-label={`Zaak: ${reply.title}`}>
      <div className="zaak-teaser__top">
        <span className="zaak-teaser__ch">{CHANNEL_NAME[reply.channel]}</span>
        <strong>{reply.who || reply.title}</strong>
        <span className="zaak-teaser__title">{reply.title}</span>
      </div>
      <p className="zaak-teaser__speelt">{z.speelt}</p>
      <TestChips tests={reply.tests} />
      <div className="zaak-teaser__foot">
        <span>{z.opties.length} opties{z.advies ? ' · met advies' : ''}</span>
        <Link className="btn" to={`/antwoorden/${reply.id}`}>
          Open zaak <ArrowRight size={15} />
        </Link>
      </div>
    </article>
  )
}

/** Op de zaakpagina, boven het antwoord: wat speelt er, de opties, advies, let op en het dossier. */
/** Kiezen zet de tekst van die optie in het antwoord; de kaart eronder laadt dan opnieuw met die tekst. */
export function ZaakBlock({ reply }: { reply: Reply }) {
  const z = reply.zaak!
  const chosen = z.opties.findIndex((o) => !!o.tekst && o.tekst.trim() === reply.draft.trim())
  return (
    <section className="zaak" aria-label="De zaak">
      <h2 className="zaak__h">Wat speelt er</h2>
      <p className="zaak__speelt">{z.speelt}</p>
      <TestChips tests={reply.tests} />

      <h2 className="zaak__h">Opties</h2>
      <ol className="zaak__opties">
        {z.opties.map((o, i) => (
          <li key={o.titel} className={i === chosen ? 'is-on' : ''}>
            <div className="zaak__optie-top">
              <b>{o.titel}</b>
              {o.tekst ? (
                <button
                  className={`btn${i === chosen ? ' is-primary' : ''}`}
                  aria-pressed={i === chosen}
                  onClick={() => {
                    store.updateReply(reply.id, { draft: o.tekst!, draftEdited: true })
                  }}
                >
                  {i === chosen ? (
                    <>
                      <Check size={14} /> Gekozen
                    </>
                  ) : (
                    'Kies deze'
                  )}
                </button>
              ) : null}
            </div>
            {o.voor && (
              <p className="zaak__pro">
                <span>Voor</span> {o.voor}
              </p>
            )}
            {o.tegen && (
              <p className="zaak__con">
                <span>Tegen</span> {o.tegen}
              </p>
            )}
          </li>
        ))}
      </ol>

      {z.advies && (
        <p className="zaak__advies">
          <b>Advies van Claude:</b> {z.advies}
        </p>
      )}
      {z.letOp && (
        <p className="zaak__letop">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>
            <b>Let op:</b> {z.letOp}
          </span>
        </p>
      )}

      {!!z.dossier?.length && (
        <details className="zaak__dossier">
          <summary>Dossier ({z.dossier.length})</summary>
          <ul>
            {z.dossier.map((d, i) => (
              <li key={i}>
                <span>{d.wanneer}</span> {d.wat}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
