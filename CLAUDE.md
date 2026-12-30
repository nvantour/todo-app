# CLAUDE.md

Nino's eigen todo-app: AI-native, voor laptop en telefoon. Live op **https://work-apps-48770.web.app**. Vervangt sinds 2026-11-18 het oude `todos.md`-systeem en de oude webapp.

## Taal & communicatie

Spreek Nederlands. Gebruiker: Nino. Bevestig altijd voor grote acties. UI-tekst in eenvoudig Nederlands.

## Commands

```bash
npm run dev         # Dev-server (logt in op het echte project via .env.local)
npm run dev -- --mode qa --port 5177   # Testmodus: lokale opslag met voorbeelddata, geen login, raakt echte taken niet
npm run typecheck   # TypeScript, ook de service worker
npm run lint
npm test            # Vitest (app)
npm run build       # → dist/

cd functions && npx vitest run && npm run build   # Server: tests + bundel
firebase deploy --only hosting                     # Alleen de app
firebase deploy --only functions,hosting,firestore # Alles
```

Deploy is handmatig met de Firebase-CLI (project `work-apps-48770`). Er is geen automatische deploy bij een push.

## Wat de app doet

- De app groeit uit tot Nino's **werk-OS** (plan: `Ideeën/Werk-OS (todo-app als centrale plek).md` in de werkmap). Tabs: Vandaag · Taken · Om te bespreken · Meetings · Mail · Antwoorden · Per klant. Meetings en Mail zijn nog een lege staat (`src/views/ComingSoonView.tsx`).
- **Vandaag** (`/vandaag`, startpagina): dagstart-blok (nog leeg, wordt gevuld door `/werkronde`), voorstellen-balk (opent de pop-up), max. 5 taken "om nu te doen", bespreekgroepen met open punten. Op de telefoon staan Meetings, Mail en Per klant onder "Meer".
- Scherm **Taken** met twee groepen: *Om nu te doen* (`bucket: 'now'`) en *Om niet te vergeten* (`'later'`). Een taak met een datum schuift op die dag vanzelf naar "nu". Geen prioriteiten.
- **Per klant**: raster met een blok per klant plus "Overig".
- **Om te bespreken**: groepen met punten. Punten verplaats je aan het greepje rechts (binnen een groep of naar een andere groep), ook met de vinger: `src/components/talkDrag.ts` gebruikt pointer-events, want HTML-slepen werkt niet op een iPhone. Pijltje omhoog/omlaag op het greepje schuift één plek, Escape breekt af. De volgorde is gewoon de volgorde van `items` in de groep (`moveDiscussionItem` in `data/logic.ts`).
- **Voorstellen** (sinds 2026-12-09 geen tab meer, maar een pop-up: `src/components/SuggestionsDialog.tsx`): mogelijke **taken** die tools of AI zelf vinden, vooral de agenda-scan (elke dag 07:00) en mails met werk uit `/chats-ophalen`. Per voorstel: vinkje = naar taken, kruisje = weg, "Later beslissen" sluit. De pop-up opent vanzelf zodra er een voorstel is dat je nog niet zag (`src/ui/autoSuggestions.ts`, gezien-lijst in localStorage `todo-app:suggestions-seen`), niet op de Mail-tab; daarna via de balk op Vandaag/Taken. `/voorstellen` opent de pop-up op Vandaag. `/meeting-notulen` maakt geen voorstellen meer. Iets waar alleen een antwoord op moet komen is geen voorstel: dat hoort op **Antwoorden**.
- Checklist zoals Notes: klik in de tekst om te bewerken, lege regel onderaan om door te typen. Klant, datum, tijd en herhaling worden herkend uit de tekst (`src/lib/parse.ts`, `src/lib/detect.ts`).
- Inspreken (`src/voice/`), zoeken (⌘K), instellingen (thema, agenda-regels, meldingen, koppelingen).

## Architectuur

**App** (`src/`): Vite + React 19 + TypeScript, plain CSS met tokens in `src/styles/tokens.css`, Poppins (lokaal meegeleverd), PWA met eigen service worker `src/sw.ts`.

- `src/model/types.ts` — het datamodel; leidend voor app, server en koppelingen. Alleen uitbreiden, niet hernoemen.
- `src/data/store.ts` — de `Store`-interface waar alle schermen mee praten. Daaronder: lokale opslag (testmodus) of Firestore (`firestoreStore.ts`), gewisseld door `connection.ts`.
- `src/data/session.ts` — Google-login. `authDomain` is bewust het hostingadres (`web.app`), anders loopt inloggen in de geïnstalleerde app in een lus.
- Datums zijn overal ISO-tekst (`YYYY-MM-DD`), geen Timestamps.

**Server** (`functions/`): Cloud Functions v2, Node 22, regio `europe-west1`. Logica los van Firestore (`repo.ts` + `MemoryRepo` voor tests).

- `api` — REST-koppelpunt (`/api/...`): capture, todos, suggestions, brief, tokens, transcribe, scans, airtable, schedule.
- `mcp` — Claude-koppeling op `/mcp` (Streamable HTTP). `oauth` — inlogroute voor de Claude-app.
- `calendarScan`, `chatScan`, `morningPush`, `dueTimePush`, `scheduledReplies` — geplande taken.
- **Geen Claude API-sleutel** (bewuste keuze van Nino: geen extra kosten). Slim werk loopt via Claude zelf over de MCP-koppeling; de server gebruikt vaste herkenning.

**Opslag** (Firestore, eur3): `users/{uid}/{todos,projects,labels,suggestions,calendarRules}`; tokens en Google-koppeling in collecties die voor clients dicht zijn. Zie `firestore.rules`.

Het volledige contract voor koppelingen staat in `docs/koppelingen.md`; serverinstellingen en handmatige stappen in `docs/server.md`; spraak in `docs/voice.md`; Siri in `docs/siri.md`.

## Vaste afspraken

- Wat Nino letterlijk vraagt → taak (`add_todo`). Wat een tool of AI zelf vindt → voorstel (`suggest_todo`), nooit direct een taak.
- Voorstellen = taken, Antwoorden = berichten. Een chat, mail, Slack of Teams waar een antwoord op moet komen gaat naar de tab Antwoorden (`save_reply_drafts` of de scan), nooit als "Reageren op …" naar de voorstellen.
- De service worker mag `/__/` (Firebase-login), `/api`, `/mcp`, `/oauth` en `/.well-known` niet onderscheppen.
- Sleutels staan nooit in de repo: Firebase-webconfig in `.env.local` (niet geheim), serversleutels in de kluis van het project (`firebase functions:secrets:set`), de persoonlijke sleutel voor Claude als `TODO_APP_TOKEN` in `~/.zprofile`.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` met waarde `-` betekent: Google-koppeling nog niet ingesteld.

## Mail (sinds 2026-11-22)

- De mail draait als Mail-tab: `src/mail/` (`mailApp.ts` is het hart) in een Shadow DOM via `src/views/MailView.tsx`. Eigen stijlen in `src/mail/mail.css` (`:host`, `@container mail`).
- De code komt uit de losse app Email-Client. Die is op 2026-11-23 uitgefaseerd: site `email-client-nino.web.app` en de server zijn offline, het Firebase-project `email-client-nino` is afgesloten (Google verwijdert het definitief na 30 dagen; tot dan terug te halen via Google Cloud › Manage resources › Resources pending deletion), de lokale map `apps/Email client` is weg, de repo `nvantour/email-client` staat op alleen-lezen als naslag. Alleen de herkenningsregel `Email-Client thread:` in agenda-herinneringen heet nog zo, omdat bestaande herinneringen daarop gevonden worden.
- Inloggen via de Google-koppeling: scopes `gmail.modify` + `gmail.settings.basic`; `GET /api/google/token` (alleen ID-token van de app) geeft een toegangsbewijs van een uur; het refresh-token blijft op de server.
- Regels = Gmail-filters (werken ook als de app dicht is). Voorwaarden: afzender, onderwerp en/of bericht bevat (alles wat is ingevuld moet kloppen); actie: naar een map of doorsturen naar een adres, met optie "niet in Nieuw". Vertaling en controles in `src/mail/gmail/rules.ts` (los getest). Gmail stuurt alleen door naar adressen die in Gmail zijn toegevoegd en bevestigd (Instellingen › Doorsturen); een nieuw adres toevoegen kan niet via de app. Meer doorstuuradressen in één regel kan (komma ertussen of de knoppen met bevestigde adressen aanklikken): Gmail kent per filter maar één doorstuuradres, dus de app maakt één filter per adres (alles of niets) en toont filters met dezelfde voorwaarden als één rij; "Verwijder" haalt ze alle weg. Filters die meer doen dan dit toont de app als "Andere Gmail-regel" en laat hij met rust.
- Gmail-verzoeken gaan via `gmail()` in `gmail/api.ts`: hooguit 4 tegelijk, en bij 429/"rate limit" zelf opnieuw na 1-2-4-8-16 s. Nieuwe aanroepen altijd via `gmail()`, niet met een losse `fetch`, anders komt de melding "Gmail vraagt om even rustiger aan te doen" terug.
- Tijdslimiet (sinds 2026-12-30): elk verzoek gaat door `within()` in `gmail/limit.ts`. Zonder limiet hield één verzoek op een dode verbinding een plek in de rij (of het toegangsbewijs) voor altijd bezet en bleef de lijst op "Mail ophalen…", ook na Vernieuw. Lezen: 10, 15 en 30 s, vanzelf opnieuw. Wijzigen en versturen: 2 min, nooit vanzelf opnieuw (kan dubbel versturen). Lukt de lijst niet, dan probeert `recover` het bij terugkomen, bij weer online en elke 30 s opnieuw, zonder het leesvak te hertekenen.
- Snelheid (sinds 2026-12-25): het scherm loopt voor op Gmail.
  - **Voorrang**: `gmail/queue.ts` geeft klikken voorrang; achtergrondwerk (`low: true`: adresboek, tellers, vooraf ophalen, stille verversing) krijgt hooguit 2 van de 4 plekken. Nieuw achtergrondwerk dus altijd met `low: true`, en nooit honderden verzoeken tegelijk in de rij.
  - **Vooraf ophalen**: `warm()` haalt de bovenste 10 mails (telefoon 4) en de buren van de open mail op. `src/mail/threadStore.ts` onthoudt 60 threads, alleen in het geheugen. `openThread` toont de kopie meteen en kijkt daarna na of hij klopt. Elke functie die een thread wijzigt moet hem laten vallen (`changing` of `dropDraft` in `api.ts`), anders komt een oude stand of een weggegooid concept terug.
  - **Acties meteen**: `act()` en `save()` passen eerst het scherm aan en draaien terug als Gmail een fout geeft. `leaving` en `changes` voorkomen dat een verversing een afgehandelde mail laat terugspringen.
  - **Starten**: laatste lijsten, mappen en het account staan in localStorage (`ec.lists`, `ec.labels`, `mail:account`), dus de lijst staat er voordat de server antwoordt.
  - **Mappen**: `warmFolders()` zet kort na het starten Nieuw (ook Ongelezen), Verzonden, Opgeslagen en Concepten klaar. Een onbekende map (Alle mail, Spam, Prullenbak) toont zijn eerste 8 mails zodra ze binnen zijn (`onPart` in `listThreads`).
  - **`render(false)`** tekent alleen menu en lijst. Gebruik dat voor alles wat op de achtergrond klaarkomt, anders verliest het schrijfvenster de cursor.
- De lijst loopt mee met Gmail (sinds 2026-11-26): elke 30 s en bij terugkomen in het venster haalt `refreshListQuiet` de lijst opnieuw op en tekent alleen de rijen als er iets veranderd is (elders gelezen, afgehandeld of nieuw binnen). De open mail en het schrijfvenster blijven staan.
- De tellers in het menu verversen elke 30 s en tekenen alleen het menu opnieuw. Nooit alles opnieuw tekenen vanuit een timer: dan valt de cursor uit het schrijfvenster en gelden toetsen als sneltoets (E = Klaar, Backspace = prullenbak).
- Herinneringen (`src/mail/reminders.ts`) zijn agenda-afspraken, één per thread. Staan er toch twee voor dezelfde thread, dan voegt `perThread` ze samen en worden ze samen afgevinkt; anders gaat de tweede elke 30 s opnieuw af (mail weer ongelezen + melding, bug van 2026-11-26). Afgaan loopt op de timer en tekent daarom alleen lijst en menu (`refreshListQuiet`).
- Thread (sinds 2026-11-23): Beantwoord / Allen beantwoorden / Stuur door bovenaan in de balk; nieuwste bericht bovenaan; het schrijfvenster staat boven de berichten en verschijnt pas na zo'n klik (of als er al een concept is). Adresvelden zijn `textarea.addr` (lopen door, Enter doet niets). Afbeeldingen altijd aan, ook ingesloten `cid:`-afbeeldingen (`loadInline`). ↑/↓ = vorige/volgende thread. Klik op een datumveld opent de kalender (`showPicker`).
- Adressen aanvullen (sinds 2026-11-24): "eda" typen in Aan/Cc/Bcc toont suggesties (↑/↓, Enter of Tab, of klikken). Adresboek = `loadContacts` in `gmail/api.ts`: To/Cc van je verzonden mail (1 jaar, zwaarder) + afzenders van ontvangen mail (6 maanden), een dag bewaard in de browser; rangschikken en invoegen in `src/mail/contacts.ts` (los getest).
- Menu zonder mappen (een map maak je in het Map-menu van een thread); Regels en Sneltoetsen staan onder Instellingen.
- Meeting-acceptaties (`ACCEPTED_QUERY` in `gmail/api.ts`: onderwerp Geaccepteerd/Accepted + .ics) gaan via een vaste Gmail-regel gelezen naar de prullenbak; bij openen ruimt de app achterblijvers op.
- Label "Taak" (blauw) bij mails met een open taak in het werk-OS (`src/lib/mailTasks.ts`), "Opgeslagen" is zacht rood.
- "Maak taak" en "Bespreek" in een thread praten via `MailHooks` met de store. Gepland verzenden staat uit (daar is een taak op de server voor nodig; die heeft de todo-app nog niet).
- Google-koppeling ingesteld op 2026-11-22: OAuth-client "Todo server (agenda en chat)", secrets `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` (versie 2).

## Antwoorden (sinds 2026-11-23)

- Tab `/antwoorden` (`src/views/RepliesView.tsx`): kaarten per gesprek (mail, Google Chat, Slack, Teams, Airtable) met conceptantwoord. Sinds 2026-12-20 (mailronde fase 1, plan `Ideeën/werk-os-antwoorden-mailronde.md`): kaarten in groepen (Vandaag, Even checken, Opvolgen, Naar je lijst, Archiveren), per kaart vinkjes (Versturen, Geen antwoord nodig/Archiveren, Op je lijst) en één balk *Verwerk vinkjes* met 6 s om terug te draaien (`src/data/replyBatch.ts`); mailkaarten hebben beantwoorden/allen/doorsturen, Cc/Bcc en bijlagen (`src/views/replies/MailOptions.tsx`); een paneel toont wat de afgelopen 24 uur al beantwoord of afgehandeld is. Fase 2 (2026-12-20): zaken met een eigen pagina `/antwoorden/<id>` (`src/views/replies/Zaak.tsx`), Airtable-chips (`tests`), Opvolgen uit Verzonden (`followUp`, scan), vinkje *Herinner me* (`snoozeUntil`) en een regel op Vandaag. Fase 3 (2026-12-20): pagina **Regels en stijl** (`/antwoorden/regels`, `src/views/replies/Rules.tsx`): regels, voorstellen van Claude (Ja/Nee), lessen (Klopt niet), stil archiveren per soort mail (standaard uit) en de meting (welk deel van Claudes concepten ongewijzigd weggaat, uit `replyLog`); MCP `list_reply_rules`, `list_reply_log`, `save_reply_lessons`; telefoonweergave rustiger. Contract en statussen: `docs/antwoorden.md`.
- Kaarten komen uit twee bronnen. (1) De **scan op de server** (`functions/src/replyScan.ts`, geplande functie `chatScan`, elk uur op werkdagen): Google Chat (`chatScan.ts`), mail en de meldingsmails van Teams en Slack (`mailScan.ts`); vaste herkenning, zonder concept. (2) **Claude** via skill `/chats-ophalen` (werkmap) → MCP `save_reply_drafts` / `POST /api/replies`: alle kanalen volledig, met concept. Niemand verstuurt vanzelf; `/api/replies/:id/send` accepteert alleen het ID-token van de app.
- De scan sluit aan op bestaande kaarten (concept en verzendadres van Claude blijven staan) en haalt een Chat- of mailkaart weg zodra Nino in het gesprek zelf heeft gereageerd, in Chat ook met een emoji (sinds 2026-12-01; emoji vanuit de app tellen niet, daar vraagt de kaart zelf "Klaar?"). Slack, Teams en Airtable ruimt Claude op in de uurronde met MCP `close_replies`. Levert iemand een gesprek aan waarin Nino al reageerde (`answeredByMe`), dan komt er geen kaart. Teams en Slack ziet de server alleen via meldingsmails (gemiste berichten); Slack-kaarten uit de scan hebben geen verzendadres.
- De kaart: de knop "Gesprek tonen" (aantal berichten en het laatste bericht; `ThreadToggle` in `RepliesView.tsx`), het concept en de vinkjes. Sinds 2026-12-20 (mailronde fase 4) opent die knop het hele gesprek in een paneel rechts (`src/views/replies/ThreadPanel.tsx`): lezen rechts, antwoorden op de kaart; op de telefoon over het hele scherm. Chat en Airtable tonen de berichten die op de kaart zijn opgeslagen, mail de hele draad. Google Chat heeft in het paneel de knop *Eerdere berichten laden* (`GET /api/replies/:id/older`, alleen lezen, niets wordt opgeslagen; `src/data/chatOlder.ts`). Mail wordt vers uit Gmail getoond (opmaak, afbeeldingen, nieuwste bovenaan) met de handtekening onder het tekstvak (`src/views/replies/`, kader gedeeld met de Mail-tab via `src/mail/render.ts`). De handtekening komt uit Gmail en is alleen gevuld als hij daar als standaard voor nieuwe e-mails is gekozen.
- Elke open kaart hoort een concept te hebben: `list_replies` geeft `hasDraft`, met `details: true` de berichten; Claude vult aan via `save_reply_drafts`. Dat doet de geplande taak `antwoorden-concepten` in de Claude-app (werkdagen elk uur om :05).
- Versturen: mail door de app (Gmail), Google Chat door de server (scope `chat.messages.create`, vraagt één keer opnieuw koppelen), Teams/Slack door de wachter op de laptop (`claude-sender/`, zie hieronder); het oude `reply-sender/` voor de Mac mini draait niet.
- Inplannen (sinds 2026-12-30): in de balk *Verwerk vinkjes* kiest Nino wanneer de antwoorden weggaan (nu, morgen 8:00, maandag 8:00, eigen tijdstip; `src/data/sendTime.ts`). De kaart krijgt status `scheduled` + `sendAt` en staat onder *Ingepland*; de functie `scheduledReplies` (`functions/src/scheduledSend.ts`, elke 5 min) verstuurt. Andere vinkjes gebeuren meteen. Mail staat zolang als concept in Gmail (`gmailDraftId`), Teams/Slack gaan op dat moment naar de wachter op de laptop. Ziet een ronde een nieuw bericht van de ander, dan gaat het niet weg (kaart rood); antwoordde Nino zelf al, dan gaat de kaart dicht. Alleen de app plant in, Claude niet.
- Actie in Airtable en opdracht aan Claude (sinds 2026-12-20): Claude kan op een kaart een wijziging in Airtable voorstellen (`action`: 1-4 stappen, veld van waarde naar waarde), Nino vinkt die aan en de **server** voert uit met controle vooraf en nalezen achteraf (`POST /api/replies/:id/action`, alleen ID-token; `runAirtableAction` in `functions/src/airtable.ts`). De actie gaat voor het versturen; mislukt hij, dan gaat er niets weg. Onder het antwoord staat op elke kaart een open veld *Opdracht aan Claude* (`order`, sinds 2026-12-30); de wachter op de laptop laat Claude dat meteen oppakken (MCP `list_orders` / `answer_order`): antwoord herschrijven, een bericht aan iemand anders klaarzetten (`side`, Google Chat), een actie of een uitleg. Alleen keuzeveld, tekstregel en datum; nooit Mantel. UI: `src/views/replies/Action.tsx`. Details in `docs/antwoorden.md` → "Actie in Airtable".
- Balk "opnieuw inloggen" (sinds 2026-12-25): is Claude uitgelogd bij Teams Transavia of Customer Collective, dan staat bovenin elk scherm een balk (`src/components/LoginBanner.tsx`) met een link naar de Claude-sessie waar het inlogscherm openstaat (`claude://code/continue?session=…`). De uurronde zet hem via `Operationeel/Automatiseringen/notificatie.py` (`--doel teams-claude-…` aan, `--ingelogd …` uit) → `POST /api/logins` → collectie `logins`. Op de telefoon geen link: de Claude-browser staat op de laptop.
- Emoji (sinds 2026-11-26): onder elk chatbericht de emoji erop, en een knop om er zelf een te zetten; daarna vraagt de kaart "Klaar met dit gesprek?". Google Chat leest de scan en zet de server (scope `chat.messages.reactions.create`); Teams en Slack leest Claude; zetten doet de wachter op de laptop (`claude-sender/`: elke 15 s kijken, bij werk `claude -p` met `opdracht.md`; Slack via de Slack-koppeling, Teams via Nino's eigen Chrome). Die verstuurt ook goedgekeurde Teams/Slack-antwoorden (MCP `list_send_queue` + `report_reply_result`). Details in `docs/antwoorden.md` → "Emoji".

## Stand (2026-11-18)

Werkt: app, login, sync, server, Claude-koppeling op de laptop. Nog in te stellen door Nino: Google-koppeling (agenda, Chat), meldingen (VAPID-sleutel), Claude-app op de telefoon, Siri-opdracht. Zie `docs/server.md`.

## Chrome-extensie (`chrome-extension/`)

MV3. Opent `https://work-apps-48770.web.app/quick-add?text=...` in een klein venster (contextmenu + Cmd+Shift+T in Chrome).

## QA

Na elke wijziging in webapp-functionaliteit: voer de `/qa` skill uit, in testmodus (`--mode qa`) zodat echte taken niet vervuild raken.
