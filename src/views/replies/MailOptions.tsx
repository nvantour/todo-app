// Mailopties op een kaart van de tab Antwoorden, zoals in de Mail-tab: beantwoorden, allen beantwoorden of
// doorsturen, met Aan, Cc/Bcc en bijlagen. Handtekening en citaat komen er bij versturen vanzelf onder.
import { useEffect, useState } from 'react'
import { Paperclip, X } from 'lucide-react'
import type { Reply, ReplyCompose } from '../../model/types'
import type { OutgoingFile } from '../../mail/mail'
import { draftFor, splitAddrs } from '../../mail/compose'
import { store } from '../../data/store'
import { liveCard } from '../../data/replyBatch'
import type { LiveThread } from './mailData'

type Mode = ReplyCompose['mode']

const MODES: [Mode, string][] = [
  ['reply', 'Beantwoorden'],
  ['all', 'Allen beantwoorden'],
  ['fwd', 'Doorsturen'],
]

const MAX_BYTES = 25 * 1024 * 1024
const nameOf = (a: string) => a.replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '').trim() || a

export interface MailCompose {
  mode: Mode
  to: string
  cc: string
  bcc: string
  subject: string
  /** Waarom deze modus, als Claude of de app hem koos. */
  why: string
  showCc: boolean
  files: OutgoingFile[]
  setMode: (m: Mode) => void
  setField: (k: 'to' | 'cc' | 'bcc', v: string) => void
  save: () => void
  openCc: () => void
  addFiles: (list: FileList | null) => void
  removeFile: (i: number) => void
  fileError: string | null
}

/** Stand van de mailopties van één kaart. Lege velden volgen wat Gmail voor die modus zou invullen. */
export function useMailCompose(reply: Reply, live: LiveThread | null): MailCompose {
  const saved = reply.compose
  const [touched, setTouched] = useState(!!saved)
  const [chosen, setModeState] = useState<Mode>(saved?.mode ?? 'reply')
  const [fields, setFields] = useState<{ to?: string; cc?: string; bcc?: string }>({ to: saved?.to, cc: saved?.cc, bcc: saved?.bcc })
  const [ccOpen, setCcOpen] = useState(false)
  const [files, setFiles] = useState<OutgoingFile[]>(() => liveCard.getFiles(reply.id))
  const [fileError, setFileError] = useState<string | null>(null)

  const def = (m: Mode) => (live ? draftFor(live.thread, m, live.email) : { to: m === 'fwd' ? '' : reply.who, cc: '', subject: `${m === 'fwd' ? 'Fwd' : 'Re'}: ${reply.title}` })

  // Stond er iemand in cc? Dan standaard allen beantwoorden, tot Nino zelf iets kiest.
  const ccOfAll = live ? draftFor(live.thread, 'all', live.email).cc : ''
  const mode: Mode = touched ? chosen : ccOfAll ? 'all' : 'reply'

  const d = def(mode)
  const to = fields.to ?? (mode === 'fwd' ? '' : d.to)
  const cc = mode === 'fwd' ? (fields.cc ?? '') : (fields.cc ?? d.cc)
  const bcc = fields.bcc ?? ''
  const compose: ReplyCompose = { mode, to, cc, bcc }

  useEffect(() => {
    liveCard.compose(reply.id, compose)
  })

  const persist = (c: ReplyCompose) => store.updateReply(reply.id, { compose: c })

  return {
    mode,
    to,
    cc,
    bcc,
    subject: d.subject,
    why: !touched && mode === 'all' && cc ? `Allen beantwoorden, want ${splitAddrs(cc).map(nameOf).join(', ')} ${splitAddrs(cc).length === 1 ? 'stond' : 'stonden'} in cc.` : '',
    showCc: ccOpen || !!cc || !!bcc,
    files,
    fileError,
    setMode: (m) => {
      setTouched(true)
      setModeState(m)
      // Aan en Cc horen bij de modus: bij wisselen opnieuw invullen zoals Gmail dat doet.
      setFields({ bcc: fields.bcc })
      persist({ mode: m, ...(fields.bcc ? { bcc: fields.bcc } : {}) })
    },
    setField: (k, v) => {
      setTouched(true)
      setFields((f) => ({ ...f, [k]: v }))
    },
    save: () => persist(compose),
    openCc: () => setCcOpen(true),
    addFiles: (list) => {
      if (!list?.length) return
      setFileError(null)
      void Promise.all([...list].map(readFile)).then(
        (added) => {
          const next = [...files, ...added]
          if (next.reduce((n, f) => n + f.size, 0) > MAX_BYTES) setFileError('Samen meer dan 25 MB: Gmail neemt dat niet aan.')
          setFiles(next)
          liveCard.files(reply.id, next)
        },
        () => setFileError('Een bestand kon niet worden gelezen.'),
      )
    },
    removeFile: (i) => {
      const next = files.filter((_, j) => j !== i)
      setFiles(next)
      liveCard.files(reply.id, next)
    },
  }
}

function readFile(f: File): Promise<OutgoingFile> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve({ name: f.name, mime: f.type || 'application/octet-stream', size: f.size, data: String(r.result).split(',')[1] ?? '' })
    r.onerror = () => reject(r.error)
    r.readAsDataURL(f)
  })
}

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`)

/** Boven het tekstvak: soort antwoord, Aan, Cc/Bcc en onderwerp. */
export function MailOptionsHead({ c, id, disabled }: { c: MailCompose; id: string; disabled?: boolean }) {
  // Op de telefoon ingeklapt tot één regel: je tikt daar alleen je keuze. Doorsturen zonder adres staat open.
  const [open, setOpen] = useState(false)
  const needsTo = c.mode === 'fwd' && !c.to.trim()
  const modeLabel = MODES.find(([m]) => m === c.mode)?.[1] ?? ''
  return (
    <div className={`mailopts${open || needsTo ? ' is-open' : ''}`}>
      <button className="mailopts__summary" onClick={() => setOpen((o) => !o)} aria-expanded={open || needsTo}>
        <span>
          {modeLabel}
          {c.to.trim() ? ` · aan ${c.to}` : ''}
        </span>
        <span className="mailopts__change">{open ? 'Klaar' : 'Wijzig'}</span>
      </button>
      <div className="seg mailopts__mode" role="group" aria-label="Soort antwoord">
        {MODES.map(([m, label]) => (
          <button key={m} className={c.mode === m ? 'is-on' : ''} aria-pressed={c.mode === m} disabled={disabled} onClick={() => c.setMode(m)}>
            {label}
          </button>
        ))}
      </div>
      <div className="mailopts__grid">
        <label htmlFor={`to-${id}`}>Aan</label>
        <div className="mailopts__row">
          <input
            id={`to-${id}`}
            value={c.to}
            disabled={disabled}
            placeholder={c.mode === 'fwd' ? 'Aan wie stuur je hem door?' : ''}
            onChange={(e) => c.setField('to', e.target.value)}
            onBlur={c.save}
          />
          {!c.showCc && (
            <button className="linkbtn" onClick={c.openCc} disabled={disabled}>
              Cc/Bcc
            </button>
          )}
        </div>
        {c.showCc && (
          <>
            <label htmlFor={`cc-${id}`}>Cc</label>
            <input id={`cc-${id}`} value={c.cc} disabled={disabled} onChange={(e) => c.setField('cc', e.target.value)} onBlur={c.save} />
            <label htmlFor={`bcc-${id}`}>Bcc</label>
            <input id={`bcc-${id}`} value={c.bcc} disabled={disabled} onChange={(e) => c.setField('bcc', e.target.value)} onBlur={c.save} />
          </>
        )}
        <span className="mailopts__label">Onderwerp</span>
        <span className="mailopts__subject">{c.subject}</span>
      </div>
      {c.why && <p className="mailopts__why">{c.why}</p>}
    </div>
  )
}

/** Onder het tekstvak: bijlagen en wat er verder meegaat. */
export function MailOptionsFoot({ c, id, disabled }: { c: MailCompose; id: string; disabled?: boolean }) {
  return (
    <div className="mailopts__foot">
      {c.files.length > 0 && (
        <ul className="mailopts__files" aria-label="Bijlagen">
          {c.files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <Paperclip size={13} aria-hidden="true" />
              {f.name} · {kb(f.size)}
              <button onClick={() => c.removeFile(i)} aria-label={`Verwijder bijlage ${f.name}`} disabled={disabled}>
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {c.fileError && <p className="mailopts__err">{c.fileError}</p>}
      <div className="mailopts__tools">
        <label className={`linkbtn${disabled ? ' is-off' : ''}`} htmlFor={`file-${id}`}>
          <Paperclip size={13} aria-hidden="true" /> Bijlage
        </label>
        <input id={`file-${id}`} type="file" multiple hidden disabled={disabled} onChange={(e) => {
          c.addFiles(e.target.files)
          e.target.value = ''
        }} />
        <span className="mailopts__note">{c.mode === 'fwd' ? 'Het oorspronkelijke bericht gaat mee, met de bijlagen.' : 'Het citaat van de laatste mail gaat mee.'}</span>
      </div>
    </div>
  )
}
