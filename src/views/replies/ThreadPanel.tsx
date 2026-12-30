// Het hele gesprek van één kaart in een paneel aan de rechterkant: lezen terwijl je links het antwoord aanpast.
// Antwoorden doe je op de kaart; hier staat alleen het gesprek (met emoji bij een chat).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Reply, ReplyMessage } from '../../model/types'
import { canLoadOlder, mergeOlder } from '../../data/chatOlder'
import { loadOlderChat } from '../../data/sendReply'
import { CHANNEL_NAME, sentMessage } from '../../data/replies'
import { isInternal } from '../../lib/sources'
import { BrandMark, ChatThread, SentMark } from './ChannelLook'
import { brandName, olderNote, whereLabel } from './channelText'
import { LiveMailThread } from './mailLive'
import { useMailThread } from './mailData'

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

/** Id van het paneel, zodat de knop op de kaart ernaar kan verwijzen (aria-controls). */
export const THREAD_PANEL_ID = 'reply-thread-panel'

export function ThreadPanel({ reply, onClose, onReacted }: { reply: Reply; onClose: () => void; onReacted: (emoji: string) => void }) {
  const isMail = reply.channel === 'mail'
  const live = useMailThread(isMail ? reply.target.threadId : undefined, reply.updatedAt)
  const body = useRef<HTMLDivElement>(null)

  // Esc sluit het paneel, behalve als je in een veld typt of er een venster overheen staat.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('.scrim')) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Een chat lees je van onder naar boven: begin bij het laatste bericht. Mail staat met de nieuwste bovenaan.
  // Net verstuurd: je eigen antwoord staat er meteen onder, met een vinkje.
  const sent = sentMessage(reply)
  const messages = sent ? [...reply.messages, sent] : reply.messages
  const count = messages.length
  useEffect(() => {
    const el = body.current
    if (el) el.scrollTop = isMail ? 0 : el.scrollHeight
  }, [reply.id, count, isMail])

  // Google Chat: verder terug lezen. De berichten staan alleen in dit paneel en zijn weg als het dichtgaat.
  const canOlder = canLoadOlder(reply)
  const [older, setOlder] = useState<ReplyMessage[]>([])
  const [olderState, setOlderState] = useState<'idle' | 'loading' | 'end' | 'error'>('idle')
  const [olderError, setOlderError] = useState('')
  // Na het laden blijft het bericht waar je was op zijn plek: we onthouden de afstand tot de onderkant.
  const fromBottom = useRef<number | null>(null)
  async function loadOlder() {
    const first = older[0] ?? reply.messages[0]
    if (!first?.at || olderState === 'loading') return
    setOlderState('loading')
    try {
      const r = await loadOlderChat(reply, first.at)
      const el = body.current
      fromBottom.current = el ? el.scrollHeight - el.scrollTop : null
      setOlder((cur) => mergeOlder(r.messages, cur, reply.messages))
      setOlderState(r.more ? 'idle' : 'end')
    } catch (e) {
      setOlderError(e instanceof Error ? e.message : 'Eerdere berichten laden is mislukt.')
      setOlderState('error')
    }
  }
  useLayoutEffect(() => {
    const el = body.current
    if (el && fromBottom.current !== null) el.scrollTop = el.scrollHeight - fromBottom.current
    fromBottom.current = null
  }, [older.length])

  const note = canOlder ? '' : olderNote(reply)
  const n = (isMail && live ? live.thread.messages.length : count) + older.length
  const sub = isMail
    ? `${n} ${n === 1 ? 'mail' : 'mails'}${live ? ' · vers uit Gmail, nieuwste bovenaan' : ''}`
    : reply.channel === 'airtable'
      ? `${n} ${n === 1 ? 'reactie' : 'reacties'}`
      : `${n} ${n === 1 ? 'bericht' : 'berichten'}`
  return (
    <aside id={THREAD_PANEL_ID} className={`reply-panel ch-${reply.channel}`} aria-label={`Het hele gesprek: ${reply.who || reply.title}`}>
      <header className="reply__bar">
        <span className="reply__brand">
          <BrandMark channel={reply.channel} />
          <b>{brandName(reply.channel)}</b>
        </span>
        {reply.title && (
          <span className="reply__where" title={reply.title}>
            {whereLabel(reply)}
          </span>
        )}
        {reply.url &&
          (isInternal(reply.url) ? (
            <Link className="reply__open" to={reply.url} title="Open het gesprek" aria-label="Open het gesprek">
              <ExternalLink size={15} />
            </Link>
          ) : (
            <a className="reply__open" href={reply.url} target="_blank" rel="noreferrer" title={`Open in ${CHANNEL_NAME[reply.channel]}`} aria-label={`Open in ${CHANNEL_NAME[reply.channel]}`}>
              <ExternalLink size={15} />
            </a>
          ))}
        <button className="reply__open reply-panel__close" onClick={onClose} title="Sluit het gesprek (Esc)" aria-label="Sluit het gesprek">
          <X size={17} />
        </button>
      </header>

      <div className="reply-panel__who">
        <strong>{reply.who || reply.title}</strong>
        <span>{sub}</span>
      </div>

      <div className="reply-panel__body" ref={body}>
        {note && !isMail && <p className="reply-panel__older">{note}</p>}
        {canOlder && (
          <div className="reply-panel__load">
            {olderState === 'end' ? (
              <p>{older.length ? 'Dit is het begin van het gesprek.' : 'Er zijn geen eerdere berichten.'}</p>
            ) : (
              <button className="btn" onClick={loadOlder} disabled={olderState === 'loading'}>
                {olderState === 'loading' ? 'Laden…' : 'Eerdere berichten laden'}
              </button>
            )}
            {olderState === 'error' && (
              <p className="is-error" role="alert">
                {olderError}
              </p>
            )}
          </div>
        )}
        {isMail ? (
          live ? (
            <LiveMailThread live={live} all />
          ) : (
            <div className="reply__thread is-mail">
              {[...messages].reverse().map((m, i) => (
                <div key={i} className={`reply__msg${m.mine ? ' is-mine' : ''}`}>
                  <div className="reply__meta">
                    <b>{m.mine ? 'Jij' : m.author}</b> {time(m.at)}
                    {m === sent && <SentMark />}
                  </div>
                  <div className="reply__text">{m.text}</div>
                </div>
              ))}
            </div>
          )
        ) : (
          <ChatThread reply={reply} messages={[...older, ...messages]} sent={sent} more={null} onReacted={onReacted} readOnlyFirst={older.length} />
        )}
        {count === 0 && !live && <p className="reply-panel__older">Bij deze kaart zijn geen berichten opgeslagen.</p>}
      </div>
    </aside>
  )
}
