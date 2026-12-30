#!/usr/bin/env node
// Wachter op de laptop: kijkt elke 15 s of Nino in het werk-OS een Teams/Slack-emoji aanklikte of een
// Teams/Slack-antwoord goedkeurde. Zo ja, dan start hij `claude -p` met opdracht.md: Claude zet de emoji
// of verstuurt het antwoord (Slack via de Slack-koppeling, Teams in Nino's eigen Chrome). Zie README.md.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pending, countAttempts, newFailures, failureText, replyKey, reactionKey, orderKey, orderServers, TARGETS } from './lib.mjs'
import { notify as sendNotification } from './notify.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const API = (process.env.TODO_APP_API || 'https://work-apps-48770.web.app/api').replace(/\/$/, '')
const STATE = process.env.CLAUDE_SENDER_STATE || path.join(os.homedir(), '.config', 'todo-app', 'claude-sender-state.json')
const INTERVAL = Number(process.env.CLAUDE_SENDER_INTERVAL || 15) * 1000
// Mislukte onderdelen zijn alleen voor een melding; minder vaak kijken scheelt databasekosten.
const FAILED_EVERY = 5 * 60_000
const RUN_TIMEOUT = 10 * 60_000
// Een opdracht houdt de rij niet te lang op: versturen wacht op dezelfde wachter.
const ORDER_TIMEOUT = 4 * 60_000
const MODEL = process.env.CLAUDE_SENDER_MODEL || 'sonnet'
const ONCE = process.argv.includes('--once')

const ALLOWED = [
  'ToolSearch',
  'mcp__todo__list_send_queue',
  'mcp__todo__report_reply_result',
  'mcp__todo__list_reaction_queue',
  'mcp__todo__report_reaction_result',
  'mcp__claude_ai_Slack__slack_add_reaction',
  'mcp__claude_ai_Slack__slack_send_message',
  'mcp__claude_ai_Slack__slack_read_thread',
  'mcp__claude_ai_Slack__slack_read_channel',
  'mcp__claude-in-chrome',
]

// Opdrachten: alleen lezen, en het antwoord als voorstel op de kaart zetten. Er zit bewust niets bij dat kan versturen of wijzigen:
// in de gesprekken staat tekst van anderen, en die mag nooit iets in gang kunnen zetten.
const ORDER_ALLOWED = [
  'ToolSearch',
  'mcp__todo__list_orders',
  'mcp__todo__answer_order',
  'mcp__todo__list_reply_rules',
  'mcp__google-chat__list_spaces',
  'mcp__google-chat__get_messages',
  'mcp__google-chat__search_messages',
  ...['list_bases', 'search_bases', 'list_tables_for_base', 'get_table_schema', 'list_records_for_table', 'search_records', 'list_record_comments'].map((t) => `mcp__airtable__${t}`),
]

const log = (...a) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function token() {
  const t = process.env.TODO_APP_TOKEN
  if (!t) {
    console.error('TODO_APP_TOKEN ontbreekt. Start via run.sh (leest ~/.zprofile).')
    process.exit(1)
  }
  return t
}

async function api(pathname) {
  const res = await fetch(API + pathname, { headers: { Authorization: `Bearer ${token()}` }, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`GET ${pathname.split('?')[0]} gaf ${res.status}`)
  return res.json()
}

async function queue(status) {
  const [r, e] = await Promise.all([
    api(`/replies?status=${status === 'todo' ? 'approved' : 'failed'}&channel=teams,slack`),
    api(`/reactions?status=${status === 'todo' ? 'queued' : 'failed'}&channel=teams,slack`),
  ])
  return { replies: r.replies ?? [], reactions: e.reactions ?? [] }
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8'))
  } catch {
    return { attempts: {}, notified: [], warnedGivenUp: [] }
  }
}
function saveState(s) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true })
  s.notified = s.notified.slice(-300)
  s.warnedGivenUp = s.warnedGivenUp.slice(-300)
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2))
}

/** macOS-melding; met een doel is hij klikbaar (zie notify.mjs). */
async function notify(title, body, target) {
  const how = await sendNotification(title, body, target)
  if (how !== 'klikbaar') log(how === 'gewoon' ? `! melding "${title}" is niet klikbaar: Hammerspoon reageerde niet` : `! ${how}`)
}

/** MCP-config voor de todo-koppeling, met het pad naar de sleutel-helper buiten de repo. */
function mcpConfig() {
  const file = path.join(os.tmpdir(), 'claude-sender-mcp.json')
  const helper = path.join(os.homedir(), '.config', 'todo-app', 'mcp-headers.sh')
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { todo: { type: 'http', url: API.replace(/\/api$/, '/mcp'), headersHelper: helper } } }))
  return file
}

/** Het Google-account van de Chat-koppeling (de tools vragen erom); staat als bestandsnaam bij de koppeling, niet in de repo. */
function chatAccount() {
  try {
    const f = fs.readdirSync(path.join(os.homedir(), '.config', 'google-chat-mcp', 'credentials')).find((n) => n.includes('@') && n.endsWith('.json'))
    return f ? f.slice(0, -5) : ''
  } catch {
    return ''
  }
}

/**
 * Opdrachten van Nino oppakken. Afgesloten van zijn eigen instellingen: daar staat Airtable helemaal open, ook voor
 * wijzigen. Hier gelden alleen ORDER_ALLOWED, zonder ingebouwde tools (bestanden, terminal, web).
 */
function runOrders() {
  const todo = { type: 'http', url: API.replace(/\/api$/, '/mcp'), headersHelper: path.join(os.homedir(), '.config', 'todo-app', 'mcp-headers.sh') }
  let config = {}
  try {
    config = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8'))
  } catch {
    log('! ~/.claude.json niet gelezen: opdrachten zonder Google Chat en Airtable')
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-orders-'))
  const file = path.join(dir, 'mcp.json')
  fs.writeFileSync(file, JSON.stringify({ mcpServers: orderServers(config, todo) }), { mode: 0o600 })
  const prompt = fs.readFileSync(path.join(HERE, 'opdracht-ai.md'), 'utf8').replaceAll('{{ACCOUNT}}', chatAccount())
  const args = ['-p', prompt, '--model', MODEL, '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', file, '--tools', 'ToolSearch', '--allowedTools', ...ORDER_ALLOWED]
  return spawnClaude(args, ORDER_TIMEOUT).finally(() => fs.rmSync(dir, { recursive: true, force: true }))
}

function runClaude() {
  const prompt = fs.readFileSync(path.join(HERE, 'opdracht.md'), 'utf8')
  const args = ['-p', prompt, '--chrome', '--model', MODEL, '--permission-mode', 'dontAsk', '--mcp-config', mcpConfig(), '--allowedTools', ...ALLOWED]
  return spawnClaude(args, RUN_TIMEOUT)
}

function spawnClaude(args, timeout) {
  return new Promise((resolve) => {
    const child = spawn('claude', args, { cwd: HERE, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    const timer = setTimeout(() => {
      log(`! Claude duurde langer dan ${timeout / 60_000} minuten, gestopt`)
      child.kill('SIGTERM')
    }, timeout)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out: out.trim() })
    })
  })
}

const labelOf = (x) => (x.reaction ? `${x.title} (${x.reaction.emoji})` : x.title)

let failedAt = 0

/** Opdrachten aan Claude. Een server van vóór deze functie kent /orders nog niet: dan gewoon niets. */
const orders = () => api('/orders').then((r) => r.orders ?? [], () => [])

async function round(state) {
  const q = { ...(await queue('todo')), orders: await orders() }
  const { keys, todo, givenUp } = pending(q, state.attempts)
  for (const k of givenUp.filter((k) => !state.warnedGivenUp.includes(k))) {
    state.warnedGivenUp.push(k)
    await notify('Werk-OS: blijft hangen', 'Claude kreeg een emoji, antwoord of opdracht na twee pogingen niet weg. Klik hier voor de tab Antwoorden.', TARGETS.antwoorden)
    log(`! opgegeven na ${2} pogingen: ${k}`)
  }
  if (todo.length) {
    log(`${todo.length} onderdeel/onderdelen klaar: ${todo.join(', ')} → claude -p`)
    const runs = [...(todo.some((k) => !k.startsWith('order:')) ? [runClaude] : []), ...(todo.some((k) => k.startsWith('order:')) ? [runOrders] : [])]
    for (const run of runs) {
      const { code, out } = await run()
      log(`claude klaar (code ${code}):\n${out.split('\n').map((l) => '  | ' + l).join('\n')}`)
    }
    const after = await queue('todo')
    state.attempts = countAttempts(todo, [...after.replies.map(replyKey), ...after.reactions.map(reactionKey), ...(await orders()).map(orderKey)], state.attempts)
  } else if (!keys.length) state.attempts = {}

  // Meldingen voor wat mislukt is (één keer per onderdeel): elke 5 minuten, en meteen nadat Claude iets probeerde.
  if (!todo.length && Date.now() - failedAt < FAILED_EVERY) return saveState(state)
  const failed = await queue('failed')
  failedAt = Date.now()
  const items = [
    ...failed.replies.map((r) => ({ key: `${replyKey(r)}@${r.updatedAt}`, channel: r.channel, what: 'Antwoord', label: labelOf(r), error: r.error })),
    ...failed.reactions.map((x) => ({ key: `${reactionKey(x)}@${x.reaction.doneAt}`, channel: x.channel, what: `Emoji ${x.reaction.emoji}`, label: labelOf(x), error: x.reaction.error })),
  ]
  if (!state.notified.length && items.length) {
    // Eerste start: oude mislukkingen niet allemaal melden.
    state.notified.push(...items.map((i) => i.key))
  } else {
    for (const f of newFailures(items, state.notified)) {
      const { title, body, target } = failureText(f)
      await notify(title, body, target)
      state.notified.push(f.key)
    }
  }
  saveState(state)
}

let stopping = false
process.on('SIGINT', () => (stopping = true))
process.on('SIGTERM', () => (stopping = true))

async function main() {
  token()
  log(`Wachter gestart: elke ${INTERVAL / 1000} s, model ${MODEL}${ONCE ? ', één ronde' : ''}`)
  const state = loadState()
  while (!stopping) {
    try {
      await round(state)
    } catch (e) {
      log(`! ronde mislukt: ${e.message}`)
    }
    if (ONCE) break
    for (let w = 0; w < INTERVAL && !stopping; w += 500) await sleep(500)
  }
  log('Gestopt.')
}

main()
