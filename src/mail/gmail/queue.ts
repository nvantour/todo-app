// Rij voor Gmail-verzoeken: hooguit een paar tegelijk, en wat Nino aanklikt gaat voor.
// Achtergrondwerk (adresboek, vooraf ophalen, tellers) krijgt maar een deel van de plekken,
// zodat er altijd plek vrij is voor een klik.

export interface QueueOptions {
  low?: boolean;  // achtergrondwerk: wacht op al het gewone werk
  first?: boolean;  // meteen vooraan: een mail die Nino opent gaat voor op de rest van een lijst
  tag?: string;   // naam om later alsnog voorrang te geven (promote)
}

interface Job { low: boolean; tag?: string; go: () => void }

export function createQueue(max: number, maxLow: number) {
  let running = 0, runningLow = 0;
  const high: Job[] = [], low: Job[] = [];

  function next() {
    while (running < max) {
      const job = high.shift() ?? (runningLow < maxLow ? low.shift() : undefined);
      if (!job) return;
      running++;
      if (job.low) runningLow++;
      job.go();
    }
  }

  function run<T>(fn: () => Promise<T>, o: QueueOptions = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job: Job = {
        low: !!o.low, tag: o.tag,
        go: () => {
          fn().then(resolve, reject).finally(() => { running--; if (job.low) runningLow--; next(); });
        },
      };
      if (o.first) high.unshift(job); else (job.low ? low : high).push(job);
      next();
    });
  }

  /** Wachtend achtergrondwerk met deze naam gaat alsnog voor: Nino klikte erop. */
  function promote(tag: string) {
    for (let i = low.length - 1; i >= 0; i--) {
      if (low[i].tag !== tag) continue;
      const [job] = low.splice(i, 1);
      job.low = false;
      high.unshift(job);
    }
    next();
  }

  return { run, promote };
}
