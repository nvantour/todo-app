// "@Naam" in een antwoord herkennen en omzetten naar een echte tag. Gedeeld door Airtable (airtableMentions.ts) en
// Google Chat (sendChat in google.ts); elk kanaal levert de mensen en de vorm van de tag.

export interface Person {
  id: string
  /** Volledige naam; bij mensen uit de base afgeleid van het mailadres (`yentl.vanhees` → "yentl vanhees"). */
  name: string
}

/** Kleine letters, zonder accenten en tekens: "Maïté FREITAS" en "maite.freitas" worden gelijk. */
const key = (s: string) =>
  s
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^\p{L}]/gu, '')

const firstName = (name: string) => key(name.trim().split(/\s+/)[0] ?? '')

/** De enige persoon die past, of null (niemand, of meer dan één). */
function only(people: Person[], fits: (p: Person) => boolean): string | null {
  const ids = new Set(people.filter(fits).map((p) => p.id))
  return ids.size === 1 ? [...ids][0] : null
}

// Een @ aan het begin van een woord (dus geen mailadres), met hooguit zes woorden erachter op dezelfde regel.
export const AT = /(?<![\p{L}\p{N}._%+-])@(\p{L}[\p{L}'’-]*(?: \p{L}[\p{L}'’-]*){0,5})/gu

/**
 * Zet elke "@Naam" om. `groups` staat op volgorde van zekerheid: de eerste groep waarin de naam past, telt.
 * `tag` maakt van een id de tag van het kanaal.
 * De langste naam die klopt wint. Alleen een voornaam mag als er één iemand zo heet en er geen achternaam op volgt.
 */
export function addMentions(text: string, groups: Person[][], tag: (id: string) => string): { text: string; missing: string[] } {
  const missing: string[] = []
  const out = text.replace(AT, (all, run: string) => {
    const words = run.split(' ')
    const bare = (w: string) => w.replace(/['’]s$/, '')
    const tagged = (id: string, n: number) => {
      const used = words.slice(0, n).join(' ')
      const last = words[n - 1]
      return `${tag(id)}${last.slice(bare(last).length)}${run.slice(used.length)}`
    }
    for (let n = words.length; n > 1; n--) {
      const wanted = key([...words.slice(0, n - 1), bare(words[n - 1])].join(' '))
      for (const people of groups) {
        const id = only(people, (p) => key(p.name) === wanted)
        if (id) return tagged(id, n)
      }
    }
    // "@Lotte Jansen" mag nooit een andere Lotte worden: volgt er een hoofdletter, dan is de voornaam niet genoeg.
    if (!words[1] || !/^\p{Lu}/u.test(words[1])) {
      const wanted = key(bare(words[0]))
      for (const people of groups) {
        const id = only(people, (p) => firstName(p.name) === wanted)
        if (id) return tagged(id, 1)
        if (people.some((p) => firstName(p.name) === wanted)) break // meer dan één: niet gokken
      }
    }
    const surname = words.slice(1).findIndex((w) => /^\p{Ll}/u.test(w) && !/^(van|de|der|den|het|ten|ter|la|le|di|da|von)$/u.test(w))
    missing.push(`@${words.slice(0, surname === -1 ? words.length : surname + 1).join(' ')}`)
    return all
  })
  return { text: out, missing }
}
