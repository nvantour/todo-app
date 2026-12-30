import { useEffect, useState } from 'react'
import { Check, Send, Sparkle } from 'lucide-react'
import type { AirtableStep, Reply } from '../../model/types'
import { orderPending } from '../../data/replies'
import { store } from '../../data/store'
import { dropSide, giveOrder, withdrawOrder } from '../../data/sendReply'
import { liveCard } from '../../data/replyBatch'

const clock = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) : '')

/** Eén wijziging: "ID87 · Status  Development → Test ideas". */
function Step({ step }: { step: AirtableStep }) {
  return (
    <span className="reply-action__step">
      <b>{step.record}</b>
      <span className="reply-action__field">{step.field}</span>
      <span className="pill">{step.from || 'leeg'}</span>
      <span aria-label="wordt">→</span>
      <span className="pill is-new">{step.to}</span>
    </span>
  )
}

/**
 * Wat Claude in Airtable wil aanpassen, boven het antwoord. Alleen een voorstel: het vinkje onderaan voert het uit
 * (zie runAction). Heeft Nino om iets anders gevraagd, dan staat hier de opdracht tot Claude hem heeft opgepakt.
 */
export function ActionBlock({ reply, editable, busy }: { reply: Reply; editable: boolean; busy: boolean }) {
  const { action, order } = reply

  if (orderPending(reply) && order) {
    return (
      <div className="reply-action is-waiting" role="status">
        <Sparkle size={16} className="reply-action__mark" aria-hidden="true" />
        <div className="reply-action__body">
          <span className="reply-action__title">Opdracht aan Claude</span>
          <span className="reply-action__quote">{order.text}</span>
          <small>Claude pakt dit zo op, als je laptop aanstaat. Het voorstel komt op deze kaart.</small>
        </div>
        {editable && (
          <button className="linkbtn reply-action__other" disabled={busy} onClick={() => withdrawOrder(reply)}>
            Intrekken
          </button>
        )}
      </div>
    )
  }

  // Wat Claude in woorden terugzei op de opdracht; blijft staan, ook naast een voorstel.
  const answer = order?.note ? (
      <div className="reply-action is-note" role="status">
        <Sparkle size={16} className="reply-action__mark" aria-hidden="true" />
        <div className="reply-action__body">
          <span className="reply-action__title">Je vroeg: {order.text}</span>
          <span>{order.note}</span>
        </div>
      </div>
  ) : null
  if (!action) return answer

  return (
    <>
    {answer}
    <div className={`reply-action is-${action.status}`}>
      <Sparkle size={16} className="reply-action__mark" aria-hidden="true" />
      <div className="reply-action__body">
        {action.steps.length === 1 ? (
          <Step step={action.steps[0]} />
        ) : (
          <ol className="reply-action__steps">
            {action.steps.map((s, i) => (
              <li key={i}>
                <Step step={s} />
              </li>
            ))}
          </ol>
        )}
        {action.letOp && <small>Let op: {action.letOp}</small>}
        {action.status === 'proposed' && <small>Claude past dit aan in Airtable zodra je het aanvinkt en op Verwerk vinkjes klikt.</small>}
        {action.status === 'running' && <small role="status">Bezig in Airtable…</small>}
        {action.status === 'done' && (
          <span className="reply-action__done" role="status">
            <Check size={14} strokeWidth={2.5} aria-hidden="true" /> Gedaan en nagelezen in Airtable <small>· {clock(action.doneAt)}</small>
          </span>
        )}
        {action.status === 'failed' && (
          <span className="reply-action__error" role="alert">
            Niet gelukt: {action.error ?? 'onbekende fout'}
          </span>
        )}
      </div>
    </div>
    </>
  )
}

/**
 * Bericht aan iemand anders ("vraag het aan Yuran"), onder het antwoord. Claude zette het klaar op een opdracht;
 * Nino kan de tekst aanpassen en het vinkje verstuurt het.
 */
export function SideBlock({ reply, editable, busy }: { reply: Reply; editable: boolean; busy: boolean }) {
  const side = reply.side
  const [text, setText] = useState(side?.text ?? '')
  const [seen, setSeen] = useState(side?.text)
  if (side && side.text !== seen) {
    setSeen(side.text)
    setText(side.text)
  }
  useEffect(() => {
    liveCard.side(reply.id, text)
  }, [reply.id, text])
  if (!side || orderPending(reply)) return null
  const open = editable && (side.status === 'proposed' || side.status === 'failed')
  return (
    <div className={`reply-action is-side is-${side.status}`}>
      <Send size={16} className="reply-action__mark" aria-hidden="true" />
      <div className="reply-action__body">
        <label className="reply-action__title" htmlFor={`side-${reply.id}`}>
          Bericht aan {side.to} <small>· Google Chat</small>
        </label>
        {open ? (
          <textarea
            id={`side-${reply.id}`}
            className="reply__draft reply-side__text"
            value={text}
            disabled={busy}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => text !== side.text && store.updateReply(reply.id, { side: { ...side, text } })}
          />
        ) : (
          <span className="reply-action__quote">{side.text}</span>
        )}
        {side.status === 'sending' && <small role="status">Versturen…</small>}
        {side.status === 'sent' && (
          <span className="reply-action__done" role="status">
            <Check size={14} strokeWidth={2.5} aria-hidden="true" /> Verstuurd <small>· {clock(side.sentAt)}</small>
          </span>
        )}
        {side.status === 'failed' && (
          <span className="reply-action__error" role="alert">
            Niet verstuurd: {side.error ?? 'onbekende fout'}
          </span>
        )}
      </div>
      {open && (
        <button className="linkbtn reply-action__other" disabled={busy} onClick={() => dropSide(reply)}>
          Weghalen
        </button>
      )}
    </div>
  )
}

/**
 * Het veld "Opdracht aan Claude", onder het antwoord. Staat altijd open, op elke kaart
 * (Nino, 2026-12-20: geen linkje, een open veld; 2026-12-30: bij elke reactie). Versturen zet de opdracht op de kaart; Claude pakt hem op.
 */
export function OrderField({ reply, busy }: { reply: Reply; busy: boolean }) {
  const [text, setText] = useState('')
  const send = () => {
    if (!text.trim() || busy) return
    giveOrder(reply, text)
    setText('')
  }
  const proposal = (!!reply.action && reply.action.status !== 'done') || (!!reply.side && reply.side.status !== 'sent')
  const hint = proposal ? 'Iets anders? Zeg het tegen Claude.' : 'Bijv. vraag Yuran hoe dit kan, of maak dit korter'
  return (
    <div className="reply-order">
      <label className="reply-order__label" htmlFor={`order-${reply.id}`}>
        <Sparkle size={13} aria-hidden="true" /> Opdracht aan Claude
      </label>
      <div className="reply-order__row">
        <textarea
          id={`order-${reply.id}`}
          className="reply__draft reply-order__text"
          placeholder={hint}
          value={text}
          disabled={busy}
          rows={1}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
            if (e.key === 'Escape') setText('')
          }}
        />
        <button className="btn is-claude" disabled={busy || !text.trim()} onClick={send}>
          Vraag Claude
        </button>
      </div>
      <small className="reply-order__fine">
        Claude zet een voorstel op de kaart. Er gaat niets weg tot jij het aanvinkt.
      </small>
    </div>
  )
}
