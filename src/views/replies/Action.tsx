import { useState } from 'react'
import { Check, Sparkle } from 'lucide-react'
import type { AirtableStep, Reply } from '../../model/types'
import { orderPending } from '../../data/replies'
import { giveOrder, withdrawOrder } from '../../data/sendReply'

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
export function ActionBlock({ reply, editable, busy, onOther }: { reply: Reply; editable: boolean; busy: boolean; onOther: () => void }) {
  const { action, order } = reply
  const other = editable && (
    <button className="linkbtn reply-action__other" disabled={busy} onClick={onOther}>
      Andere opdracht
    </button>
  )

  if (orderPending(reply) && order) {
    return (
      <div className="reply-action is-waiting" role="status">
        <Sparkle size={16} className="reply-action__mark" aria-hidden="true" />
        <div className="reply-action__body">
          <span className="reply-action__title">Opdracht aan Claude</span>
          <span className="reply-action__quote">{order.text}</span>
          <small>Claude zoekt uit wat er moet gebeuren en zet het voorstel hier neer: in de uurronde, of meteen als je /chats-ophalen typt in Claude.</small>
        </div>
        {editable && (
          <button className="linkbtn reply-action__other" disabled={busy} onClick={() => withdrawOrder(reply)}>
            Intrekken
          </button>
        )}
      </div>
    )
  }

  if (!action) {
    // Claude kon van de opdracht geen actie maken: de uitleg blijft staan.
    if (!order?.note) return null
    return (
      <div className="reply-action is-note" role="status">
        <Sparkle size={16} className="reply-action__mark" aria-hidden="true" />
        <div className="reply-action__body">
          <span className="reply-action__title">Je vroeg: {order.text}</span>
          <span>{order.note}</span>
        </div>
        {other}
      </div>
    )
  }

  return (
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
      {action.status !== 'running' && other}
    </div>
  )
}

/** Het veld "Opdracht aan Claude", onder het antwoord. Versturen zet de opdracht op de kaart; Claude pakt hem op. */
export function OrderField({ reply, busy, onClose }: { reply: Reply; busy: boolean; onClose: () => void }) {
  const [text, setText] = useState('')
  const send = () => {
    if (!text.trim()) return
    giveOrder(reply, text)
    onClose()
  }
  return (
    <div className="reply-order">
      <label className="reply-order__label" htmlFor={`order-${reply.id}`}>
        <Sparkle size={13} aria-hidden="true" /> Opdracht aan Claude
      </label>
      <textarea
        id={`order-${reply.id}`}
        className="reply__draft reply-order__text"
        placeholder="Wat moet Claude in Airtable doen? Bijvoorbeeld: zet terug naar Test ideas."
        value={text}
        disabled={busy}
        autoFocus
        rows={1}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
          if (e.key === 'Escape') onClose()
        }}
      />
      <div className="reply-order__foot">
        <button className="btn is-claude" disabled={busy || !text.trim()} onClick={send}>
          Vraag Claude
        </button>
        <button className="btn" onClick={onClose}>
          Annuleer
        </button>
        <small>Claude zet eerst een voorstel op de kaart. Er verandert niets tot jij het aanvinkt.</small>
      </div>
    </div>
  )
}
