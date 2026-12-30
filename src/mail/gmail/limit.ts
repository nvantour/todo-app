// Tijdslimiet op verzoeken. Zonder limiet blijft een verzoek op een dode verbinding (laptop net wakker,
// ander wifi, VPN) eindeloos hangen: het houdt een plek in de rij bezet en de lijst blijft op "Mail ophalen…".

/** Duurde te lang of geen verbinding: opnieuw proberen mag, als het alleen lezen is. */
export class NoAnswer extends Error {
  constructor(writing = false) {
    super(writing
      ? 'Geen antwoord van Gmail. Kijk eerst of het toch gelukt is voordat je het opnieuw doet.'
      : 'Geen antwoord van Gmail. Controleer je verbinding en probeer het opnieuw.')
  }
}

/** Wachttijd per poging bij lezen: eerst kort (een nieuwe verbinding helpt meestal meteen), daarna ruimer. */
export const READ_LIMITS = [10_000, 15_000, 30_000]
/** Wijzigen en versturen proberen we nooit vanzelf opnieuw (dat kan dubbel uitpakken), dus ruim de tijd. */
export const WRITE_LIMIT = 120_000

/**
 * Voert `run` uit met een tijdslimiet. Het signaal breekt het verzoek zelf af; komt `run` dan nog niet terug
 * (bijvoorbeeld omdat het inloggen hangt), dan wachten we er niet langer op.
 */
export async function within<T>(ms: number, run: (signal: AbortSignal) => Promise<T>, writing = false): Promise<T> {
  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new NoAnswer(writing)); ctrl.abort() }, ms)
  })
  try { return await Promise.race([run(ctrl.signal), late]) }
  finally { clearTimeout(timer) }
}
