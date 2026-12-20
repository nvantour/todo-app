import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, BellRing, Check, ChevronRight, ExternalLink, Inbox, RotateCcw, SlidersHorizontal, Sparkle } from 'lucide-react'
import type { Reply, ReplyChannel } from '../model/types'
import { store, useAppData } from '../data/store'
import { CHANNELS, CHANNEL_NAME, GROUPS, actionKey, canOrder, canRunAction, groupOf, orderPending, recentlyClosed, snoozedReplies, visibleReplies } from '../data/replies'
import { dismissReply, reopenReply, restoreQuiet } from '../data/sendReply'
import { proposals } from '../data/replyRules'
import { DEFAULT_LATER, LATER_CHOICES, laterAt, liveCard, pruneChecks, setLater, startBatch, toggleCheck, undoBatch, useReplyBatch, type LaterKey, type ReplyAction } from '../data/replyBatch'
import { TestChips, ZaakBlock, ZaakTeaser } from './replies/Zaak'
import { ActionBlock, OrderField } from './replies/Action'
import { MailOptionsFoot, MailOptionsHead, useMailCompose } from './replies/MailOptions'
import { isInternal } from '../lib/sources'
import { Link, useParams } from 'react-router-dom'
import { LiveMailThread, SignaturePreview } from './replies/mailLive'
import { useMailThread, useSignature } from './replies/mailData'
import { BrandMark, ChatThread } from './replies/ChannelLook'
import { brandName, composeLabel, whereLabel } from './replies/channelText'

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

/**
 * Wie wacht er op een antwoord? De scan op de server zet elk kwartier kaarten klaar (Google Chat, mail, en via
 * meldingsmails ook Teams en Slack), zonder concept. Claude vult met /chats-ophalen de concepten aan en leest
 * Teams en Slack volledig. Nino past het antwoord aan en verstuurt met het vinkje; niets gaat vanzelf weg.
 */
export function RepliesView() {
  const data = useAppData()
  const replies = visibleReplies(data)
  const batch = useReplyBatch()
  const { id: zaakId } = useParams()
  const [filter, setFilter] = useState<ReplyChannel | 'all'>('all')
  const [closedOpen, setClosedOpen] = useState(false)
  const count = (c: ReplyChannel) => replies.filter((r) => r.channel === c && (r.status === 'open' || r.status === 'failed')).length
  const shown = filter === 'all' ? replies : replies.filter((r) => r.channel === filter)
  const closed = recentlyClosed(data)
  const answered = closed.filter((r) => r.closedBy === 'answered').length
  const quiet = closed.filter((r) => r.closedBy === 'quiet').length
  const byMe = closed.length - answered - quiet
  const toDecide = proposals(data.replyRules).length
  const [restoreError, setRestoreError] = useState('')
  // Vinkjes van kaarten die intussen elders zijn afgehandeld, horen er niet meer bij.
  const openKey = replies.filter((r) => r.status === 'open' || r.status === 'failed').map((r) => r.id).join(',')
  useEffect(() => {
    pruneChecks(new Set(openKey.split(',').filter(Boolean)))
  }, [openKey])

  const snoozed = snoozedReplies(data)
  const closedLabel = [answered ? `${answered} al beantwoord` : '', byMe ? `${byMe} door jou afgehandeld` : '', quiet ? `${quiet} stil opgeruimd` : '', snoozed.length ? `${snoozed.length} ${snoozed.length === 1 ? 'herinnering' : 'herinneringen'}` : '']
    .filter(Boolean)
    .join(' · ')

  // Zaakpagina: /antwoorden/<id>.
  const zaak = zaakId ? data.replies.find((r) => r.id === zaakId) : undefined
  if (zaakId) {
    return (
      <>
        <Link className="linkbtn zaak-back" to="/antwoorden">
          <ArrowLeft size={15} /> Terug naar Antwoorden
        </Link>
        {!zaak ? (
          <div className="empty">
            <strong>Deze zaak bestaat niet meer</strong>
            Misschien is hij al afgehandeld.
          </div>
        ) : (
          <>
            <header className="view-header">
              <h1>{zaak.title}</h1>
              <p>
                {zaak.who} · {CHANNEL_NAME[zaak.channel]}
              </p>
            </header>
            {zaak.zaak && <ZaakBlock reply={zaak} />}
            {zaak.status === 'open' || zaak.status === 'failed' || zaak.status === 'approved' ? (
              <ReplyCard key={`${zaak.id}-${zaak.draft.length}-${zaak.draft.slice(0, 20)}`} reply={zaak} projectName={data.projects.find((p) => p.id === zaak.projectId)} checks={batch.checks[zaak.id] ?? []} busy={!!batch.pending} />
            ) : (
              <p className="zaak__closed">Deze zaak is afgehandeld{zaak.closedNote ? `: ${zaak.closedNote}` : ''}.</p>
            )}
          </>
        )}
        <BatchBar batch={batch} />
      </>
    )
  }

  return (
    <>
      <header className="view-header is-replies">
        <h1>Antwoorden</h1>
        <p>Wie wacht er op jou. Vink per gesprek aan wat je wilt en klik op Verwerk vinkjes. Zonder vinkje gebeurt er niets.</p>
      </header>

      <div className="reply-top">
        <div className="seg reply-filter" role="group" aria-label="Kanaal">
          <button className={filter === 'all' ? 'is-on' : ''} onClick={() => setFilter('all')}>
            Alles
          </button>
          {CHANNELS.map((c) => (
            <button key={c} className={filter === c ? 'is-on' : ''} onClick={() => setFilter(c)}>
              {CHANNEL_NAME[c]}
              {count(c) > 0 && <span className="reply-filter__n">{count(c)}</span>}
            </button>
          ))}
        </div>
        {closedLabel && (
          <button className="linkbtn reply-top__closed" aria-expanded={closedOpen} onClick={() => setClosedOpen((o) => !o)}>
            {closedOpen ? 'Verberg wat niet in de lijst staat' : closedLabel}
          </button>
        )}
        <Link className={`linkbtn reply-top__rules${closedLabel ? '' : ' is-alone'}`} to="/antwoorden/regels">
          <SlidersHorizontal size={14} /> Regels en stijl
          {toDecide > 0 && (
            <span className="reply-top__badge" aria-label={`${toDecide} te beslissen`}>
              {toDecide}
            </span>
          )}
        </Link>
      </div>

      {closedOpen && snoozed.length > 0 && (
        <section className="reply-closed" aria-label="Herinneringen">
          <p className="reply-closed__intro">Weggezet met Herinner me. Ze komen terug onder Opvolgen, of eerder als er een nieuw bericht is.</p>
          <ul>
            {snoozed.map((r) => (
              <li key={r.id}>
                <span className="reply-closed__ch">{CHANNEL_NAME[r.channel]}</span>
                <span className="reply-closed__what">
                  <b>{r.who || r.title}</b>
                  {r.who && r.title && r.title !== r.who ? ` · ${r.title}` : ''}
                  <span className="reply-closed__note"> · terug {time(r.snoozeUntil ?? null)}</span>
                </span>
                <button className="btn" onClick={() => store.updateReply(r.id, { snoozeUntil: '' })}>
                  <BellRing size={14} /> Nu terugzetten
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {closedOpen && closed.length > 0 && (
        <section className="reply-closed" aria-label="Niet in de lijst, afgelopen 24 uur">
          <p className="reply-closed__intro">Afgelopen 24 uur uit de lijst gegaan. Toch nog open? Zet hem terug.</p>
          {restoreError && (
            <p className="reply-closed__intro is-error" role="alert">
              {restoreError}
            </p>
          )}
          <ul>
            {closed.map((r) => (
              <li key={r.id}>
                <span className="reply-closed__ch">{CHANNEL_NAME[r.channel]}</span>
                <span className="reply-closed__what">
                  <b>{r.who || r.title}</b>
                  {r.who && r.title && r.title !== r.who ? ` · ${r.title}` : ''}
                  <span className="reply-closed__note"> · {r.closedNote ?? 'afgehandeld'}, {time(r.closedAt ?? null)}</span>
                </span>
                {r.closedBy === 'quiet' ? (
                  <button
                    className="btn"
                    onClick={() => {
                      setRestoreError('')
                      restoreQuiet(r).catch((e: unknown) => setRestoreError(e instanceof Error ? e.message : 'Terugzetten mislukt.'))
                    }}
                  >
                    <Inbox size={14} /> Terug in je inbox
                  </button>
                ) : (
                  <button className="btn" onClick={() => reopenReply(r)}>
                    <RotateCcw size={14} /> Terug in de lijst
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {shown.length === 0 && (
        <div className="empty">
          <strong>{filter === 'all' ? 'Niemand wacht op je' : `Niemand wacht op je in ${CHANNEL_NAME[filter]}`}</strong>
          Google Chat en mail worden elk kwartier nagekeken. Typ <code>/chats-ophalen</code> in Claude voor alle kanalen, met een conceptantwoord erbij.
        </div>
      )}

      {GROUPS.map((g) => {
        const list = shown.filter((r) => groupOf(r) === g.key)
        if (!list.length) return null
        return (
          <section key={g.key} className={`reply-group is-${g.key}`} aria-labelledby={`grp-${g.key}`}>
            <h2 id={`grp-${g.key}`} className="reply-group__title">
              {g.title} <span className="reply-group__n">{list.length}</span>
            </h2>
            <p className="reply-group__hint">{g.hint}</p>
            {list.map((r) =>
              g.key === 'zaken' ? (
                <ZaakTeaser key={r.id} reply={r} />
              ) : (
                <ReplyCard key={r.id} reply={r} projectName={data.projects.find((p) => p.id === r.projectId)} checks={batch.checks[r.id] ?? []} busy={!!batch.pending} />
              ),
            )}
          </section>
        )
      })}

      <BatchBar batch={batch} />
    </>
  )
}

/** Onderin: hoeveel aangevinkt, Verwerk vinkjes, aftellen met Ongedaan maken, en de uitslag. */
function BatchBar({ batch }: { batch: ReturnType<typeof useReplyBatch> }) {
  const checkedCount = Object.keys(batch.checks).length
  return (
    <>
      {(checkedCount > 0 || batch.pending || batch.done) && (
        <div className={`reply-bar${batch.pending ? ' is-pending' : ''}`} role="status">
          {batch.pending ? (
            <>
              <span>
                Wordt over <b>{batch.pending.left} s</b> verwerkt
              </span>
              <button className="btn" onClick={undoBatch}>
                <RotateCcw size={15} /> Ongedaan maken
              </button>
            </>
          ) : checkedCount > 0 ? (
            <>
              <span>
                {checkedCount} {checkedCount === 1 ? 'gesprek' : 'gesprekken'} aangevinkt
              </span>
              <button className="btn is-primary" onClick={startBatch}>
                <Check size={15} strokeWidth={2.5} /> Verwerk vinkjes
              </button>
            </>
          ) : (
            <span>{batch.done}</span>
          )}
        </div>
      )}
    </>
  )
}

function ReplyCard({ reply, projectName, checks, busy }: { reply: Reply; projectName?: { name: string; color: string }; checks: ReplyAction[]; busy: boolean }) {
  const [text, setText] = useState(reply.draft)
  // Doorsturen heeft een eigen tekst (meestal leeg of één regel); het antwoord blijft bewaard.
  const [fwdText, setFwdText] = useState('')
  const [showAll, setShowAll] = useState(false)
  // Het gesprek staat standaard ingeklapt: eerst het concept, het gesprek alleen als je het nodig hebt.
  const [threadOpen, setThreadOpen] = useState(false)
  // Net een emoji gezet: vragen of het gesprek daarmee klaar is.
  const [reacted, setReacted] = useState<string | null>(null)
  // Het veld "Opdracht aan Claude" staat dicht tot Nino erom vraagt.
  const [orderOpen, setOrderOpen] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const locked = reply.status === 'approved' || reply.status === 'sending' || reply.status === 'sent'
  // Teams en Slack gaan via het verzendscript; dat heeft de link naar het juiste gesprek nodig.
  const noAddress = (reply.channel === 'teams' || reply.channel === 'slack') && !reply.target.url
  const isMail = reply.channel === 'mail'
  const editable = reply.status === 'open' || reply.status === 'failed'
  // Mail: de echte thread uit Gmail (met opmaak en afbeeldingen) en de handtekening die eronder komt.
  const live = useMailThread(isMail ? reply.target.threadId : undefined, reply.updatedAt)
  const signature = useSignature(isMail && editable)
  const mc = useMailCompose(reply, isMail ? live : null)
  const fwd = isMail && mc.mode === 'fwd'
  const shownText = fwd ? fwdText : text
  useEffect(() => {
    liveCard.draft(reply.id, shownText)
  }, [reply.id, shownText])
  const canSend = editable && !noAddress && (fwd ? !!mc.to.trim() : !!text.trim())
  // Kan het niet (meer) verstuurd worden, dan gaat het vinkje eraf: anders gaat er straks iets leegs of verkeerds uit.
  const sendChecked = checks.includes('send')
  useEffect(() => {
    if (sendChecked && !canSend && !busy) toggleCheck(reply.id, 'send')
  }, [sendChecked, canSend, busy, reply.id])
  // De actie in Airtable: het vinkje hoort bij precies het voorstel dat er stond toen Nino hem zette. Is het voorstel
  // vervangen, al uitgevoerd of vroeg hij om iets anders, dan gaat het vinkje eraf.
  const batchState = useReplyBatch()
  const runnable = editable && canRunAction(reply)
  const actionChecked = checks.includes('action')
  const actionStale = actionChecked && (!runnable || !reply.action || batchState.actionKeys[reply.id] !== actionKey(reply.action))
  useEffect(() => {
    if (actionStale && !busy) toggleCheck(reply.id, 'action')
  }, [actionStale, busy, reply.id])
  // Mail leest van boven naar beneden: de nieuwste mail eerst. Een chat blijft in de volgorde van het gesprek.
  const ordered = isMail ? [...reply.messages].reverse() : reply.messages
  const messages = showAll ? ordered : isMail ? ordered.slice(0, 3) : ordered.slice(-3)
  const more = reply.messages.length > 3 && !showAll && (
    <button className="reply__more" onClick={() => setShowAll(true)}>
      {reply.messages.length - 3} eerdere berichten
    </button>
  )

  // Een nieuwe ronde kan het voorstel bijwerken zolang Nino niets heeft aangepast.
  const [seenDraft, setSeenDraft] = useState(reply.draft)
  if (reply.draft !== seenDraft) {
    setSeenDraft(reply.draft)
    if (!reply.draftEdited || reply.draft === text) setText(reply.draft)
  }

  // Tekstvak meegroeien met de inhoud, ook als de breedte verandert (eerste opbouw, venster groter/kleiner).
  // (hangt aan de getoonde tekst, ook bij doorsturen)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const grow = () => {
      el.style.height = 'auto'
      const next = `${el.scrollHeight + 2}px`
      el.style.height = next
    }
    grow()
    let width = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      grow()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [shownText])

  function saveDraft() {
    if (text !== reply.draft) store.updateReply(reply.id, { draft: text, draftEdited: true })
  }

  const sendLabel = noAddress
    ? `Versturen kan alleen in ${CHANNEL_NAME[reply.channel]} zelf`
    : isMail
      ? fwd
        ? mc.to.trim()
          ? `Doorsturen aan ${mc.to}`
          : 'Doorsturen (vul eerst in aan wie)'
        : mc.mode === 'all'
          ? 'Versturen aan allen'
          : 'Versturen'
      : `Versturen in ${CHANNEL_NAME[reply.channel]}`

  const compose = (
    <div className={`reply__compose${isMail && editable ? ' is-mail' : ''}${isMail ? '' : ` is-chat is-${reply.channel}`}`}>
      {!isMail && !locked && !noAddress && <div className="reply__composelabel">{composeLabel(reply)}</div>}
      {isMail && editable && <MailOptionsHead c={mc} id={reply.id} disabled={busy} />}
      <textarea
        ref={box}
        className="reply__draft"
        aria-label="Jouw antwoord"
        placeholder={fwd ? 'Schrijf er een regel bij (mag leeg).' : noAddress ? `Antwoorden doe je in ${CHANNEL_NAME[reply.channel]} zelf: open het gesprek met de knop rechtsboven.` : `${isMail ? 'Nog geen concept' : composeLabel(reply)}. Typ je antwoord, of laat Claude er een schrijven met /chats-ophalen.`}
        value={shownText}
        disabled={locked || busy}
        onChange={(e) => (fwd ? setFwdText(e.target.value) : setText(e.target.value))}
        onBlur={() => !fwd && saveDraft()}
        rows={2}
      />
      {isMail && editable && <MailOptionsFoot c={mc} id={reply.id} disabled={busy} />}
      {isMail && editable && <SignaturePreview sig={signature} />}
    </div>
  )

  return (
    <article className={`reply is-${reply.status} ch-${reply.channel}`} aria-label={`${CHANNEL_NAME[reply.channel]}: ${reply.title}`}>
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
      </header>

      <div className="reply__head">
        <div className="reply__who">
          <strong>{reply.who || reply.title}</strong>
          {projectName && (
            <span className="tag" style={{ '--c': projectName.color } as React.CSSProperties}>
              <i />
              {projectName.name}
            </span>
          )}
        </div>
      </div>

      {reply.reason && <p className="reply__reason">{reply.reason}</p>}
      <TestChips tests={reply.tests} />
      <ActionBlock reply={reply} editable={editable} busy={busy} onOther={() => setOrderOpen(true)} />

      {!isMail && (
        <>
          <ThreadToggle open={threadOpen} onToggle={() => setThreadOpen((o) => !o)} count={reply.messages.length} last={reply.messages.at(-1)} isMail={false} />
          {threadOpen && <ChatThread reply={reply} messages={messages} more={more} onReacted={setReacted} />}
        </>
      )}

      {compose}

      {editable && orderOpen && !orderPending(reply) && <OrderField reply={reply} busy={busy} onClose={() => setOrderOpen(false)} />}
      {editable && !orderOpen && !reply.action && !reply.order && canOrder(reply) && (
        <button className="linkbtn reply-order__open" disabled={busy} onClick={() => setOrderOpen(true)}>
          <Sparkle size={13} aria-hidden="true" /> Opdracht aan Claude
        </button>
      )}

      {reacted && editable && (
        <div className="reply__askdone" role="status">
          <span>
            {reacted} {reply.channel === 'gchat' ? 'staat erop.' : 'zet Claude zo voor je.'} Klaar met dit gesprek?
          </span>
          <button
            className="btn is-primary"
            onClick={() => {
              setReacted(null)
              dismissReply(reply)
            }}
          >
            <Check size={15} strokeWidth={2.5} /> Afhandelen
          </button>
          <button className="btn" onClick={() => setReacted(null)}>
            Ik antwoord ook
          </button>
        </div>
      )}

      <footer className="reply__foot">
        <Status reply={reply} />
        {editable ? (
          <fieldset className="reply__choices" disabled={busy}>
            <legend className="reply__choiceslegend">Wat moet er gebeuren?</legend>
            {runnable && reply.action && <Choice id={reply.id} action="action" claude actionKey={actionKey(reply.action)} on={actionChecked} label={reply.action.status === 'failed' ? `Opnieuw: ${reply.action.label}` : reply.action.label} />}
            <Choice id={reply.id} action="send" on={checks.includes('send')} disabled={!canSend} label={sendLabel} />
            <Choice id={reply.id} action="dismiss" on={checks.includes('dismiss')} label={isMail ? 'Archiveren zonder antwoord' : 'Geen antwoord nodig'} />
            <Choice id={reply.id} action="task" on={checks.includes('task')} label={`Op je lijst: ${reply.task?.trim() || `Antwoorden: ${reply.title}`}`} />
            <LaterChoice id={reply.id} on={checks.includes('later')} />
          </fieldset>
        ) : reply.status === 'approved' ? (
          <button className="btn" onClick={() => reopenReply(reply)} title="Nog niet versturen">
            <RotateCcw size={15} /> Terugzetten
          </button>
        ) : null}
      </footer>

      {isMail && (
        <ThreadToggle
          open={threadOpen}
          onToggle={() => setThreadOpen((o) => !o)}
          count={live ? live.thread.messages.length : reply.messages.length}
          last={live ? liveLast(live.thread.messages) : reply.messages.at(-1)}
          isMail
        />
      )}
      {isMail &&
        threadOpen &&
        (live ? (
          <LiveMailThread live={live} />
        ) : (
          <div className="reply__thread is-mail">
            {messages.map((m, i) => (
              <div key={i} className={`reply__msg${m.mine ? ' is-mine' : ''}`}>
                <div className="reply__meta">
                  <b>{m.mine ? 'Jij' : m.author}</b> {time(m.at)}
                </div>
                <div className="reply__text">{m.text}</div>
              </div>
            ))}
            {more}
          </div>
        ))}
    </article>
  )
}

/** "Herinner me": kaart weg tot het gekozen moment, dan terug onder Opvolgen. */
function LaterChoice({ id, on }: { id: string; on: boolean }) {
  const batch = useReplyBatch()
  const key: LaterKey = batch.later[id] ?? DEFAULT_LATER
  const when = laterAt(key).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' })
  return (
    <span className={`choice is-later${on ? ' is-on' : ''}`}>
      <input type="checkbox" id={`later-${id}`} checked={on} onChange={() => toggleCheck(id, 'later')} />
      <label htmlFor={`later-${id}`}>Herinner me</label>
      <select aria-label="Wanneer" value={key} onChange={(e) => setLater(id, e.target.value as LaterKey)} title={`${when}, 9:00`}>
        {LATER_CHOICES.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
    </span>
  )
}

/** Eén vinkje op een kaart. */
function Choice({ id, action, on, label, disabled, claude, actionKey: key }: { id: string; action: ReplyAction; on: boolean; label: string; disabled?: boolean; claude?: boolean; actionKey?: string }) {
  return (
    <label className={`choice${on ? ' is-on' : ''}${disabled ? ' is-off' : ''}${claude ? ' is-claude' : ''}`}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggleCheck(id, action, key)} />
      <span>{label}</span>
    </label>
  )
}

type LastMsg = { author: string; mine?: boolean; at: string | null }

const liveLast = (msgs: { from: string; me?: boolean; date: number }[]): LastMsg | undefined => {
  const m = msgs.at(-1)
  return m && { author: m.from, mine: m.me, at: new Date(m.date).toISOString() }
}

/** Knop om het gesprek uit- en in te klappen, met hoeveel berichten en van wie het laatste is. */
function ThreadToggle({ open, onToggle, count, last, isMail }: { open: boolean; onToggle: () => void; count: number; last?: LastMsg; isMail: boolean }) {
  if (count === 0) return null
  const noun = isMail ? (count === 1 ? 'mail' : 'mails') : count === 1 ? 'bericht' : 'berichten'
  const lastName = last ? (last.mine ? 'jou' : last.author.replace(/\s*<.*>$/, '')) : ''
  return (
    <button className={`reply__toggle${open ? ' is-open' : ''}${isMail ? ' is-mail' : ''}`} onClick={onToggle} aria-expanded={open}>
      <ChevronRight size={15} className="reply__chev" aria-hidden="true" />
      <span className="reply__togglelabel">{open ? 'Gesprek verbergen' : 'Gesprek tonen'}</span>
      <span className="reply__togglemeta">
        {count} {noun}
        {lastName && ` · laatste van ${lastName}${last?.at ? `, ${time(last.at)}` : ''}`}
      </span>
    </button>
  )
}

function Status({ reply }: { reply: Reply }) {
  switch (reply.status) {
    case 'approved':
      return <span className="reply__status">Claude verstuurt hem zo…</span>
    case 'sending':
      return <span className="reply__status">Versturen…</span>
    case 'sent':
      return <span className="reply__status is-ok">Verstuurd {time(reply.sentAt)}</span>
    case 'failed':
      return <span className="reply__status is-bad">Mislukt: {reply.error ?? 'onbekende fout'}</span>
    default:
      // Waar het gesprek staat, staat al in de balk bovenaan.
      return <span className="reply__status" />
  }
}
