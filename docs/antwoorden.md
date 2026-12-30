# Tab Antwoorden

Wie wacht er op Nino? Alles waar een antwoord op moet komen staat hier: chats, mails, Slack en Teams.
Taken horen hier niet (die staan bij Voorstellen en Taken); een "Reageren op …"-voorstel bestaat niet meer.

Twee bronnen vullen de tab:

| Bron | Wanneer | Wat | Concept |
|---|---|---|---|
| **Scan op de server** (`functions/src/replyScan.ts`) | elk uur op werkdagen, 08:00 t/m 18:00, en met "Antwoorden nu scannen" in Instellingen | Google Chat, mail, en via de meldingsmails ook Teams en Slack | nee |
| **Claude** (`/chats-ophalen`) | als Nino het vraagt | alle kanalen, volledig gelezen (ook Airtable) | ja |
| **Claude, uurronde** (geplande taak `antwoorden-concepten`) | werkdagen elk uur om :05 | Slack (DM's + vermeldingen), Teams (Activity + chatlijst, zonder chats te openen), Airtable (reacties waar iets van Nino nodig is) | ja |

## De scan (zonder AI)

Vaste herkenning, geen Claude-sleutel. De scan leest alleen en verstuurt nooit iets.

- **Google Chat** (laatste 3 dagen): een DM waarvan het laatste bericht niet van jou is, en een vermelding (@jou) zonder later bericht van jou in dezelfde thread. Regels: `findReplyCandidates` in `chatScan.ts`.
- **Mail** (inbox, laatste 7 dagen): een mail van een mens, met jou bij **Aan** (alleen cc telt niet), waar jij daarna niet meer op hebt gereageerd. Nieuwsbrieven, meldingen, bonnetjes, automatische antwoorden, uitnodigingen en "gedeeld met jou" vallen af: op afzender (`noreply@`, `invoice@`, `notification.`-domeinen), op kopregels (`List-Unsubscribe`, `Auto-Submitted`), op onderwerp, en op de categorie die Gmail zelf geeft (Updates, Promoties, Sociaal, Forums). Een oude vraag in een thread die al langer dan 7 dagen zonder jou doorloopt (jij alleen nog in cc) telt ook niet. Regels: `classify` en `pendingMessage` in `mailScan.ts`.
- **Teams** (laatste 3 dagen): meldingsmails van `no-reply@teams.mail.microsoft` ("X sent a message") die nog in je inbox staan. De link in de mail wijst het gesprek aan; dat wordt het verzendadres (`target.url`).
- **Slack** (laatste 3 dagen): meldingsmails van `notification@slack.com` (vermelding of DM) die nog in je inbox staan. De kaart heeft geen verzendadres: uit de mail is niet zeker in welke thread het antwoord hoort. Antwoorden doe je in Slack zelf (knop "Open het gesprek"), of Claude vult het adres aan met `/chats-ophalen`.

Beperking bij Teams en Slack: de server ziet alleen wat als meldingsmail binnenkomt, dus berichten die je gemist hebt terwijl je weg was. Berichten die je in Teams of Slack zelf al zag, komen alleen via `/chats-ophalen`.

**Aansluiten op bestaande kaarten** (`alignWithExisting`): hoort een vondst bij een kaart die er al staat (zelfde mail-thread, chat, Teams-gesprek of Slack-kanaal), dan wordt die kaart bijgewerkt. Naam, verzendadres, concept en uitleg van Claude blijven staan.

**Vanzelf weg** (`closeAnswered`, sinds 2026-12-01 ook bij emoji): een open kaart voor Google Chat of mail gaat naar `dismissed` zodra de scan ziet dat jij in dat gesprek hebt gereageerd ná het laatste bericht van de ander, of (Chat) een emoji op dat laatste bericht zette. Ook als je het concept had aangepast. Een mailkaart van de scan zelf (zonder concept) gaat ook weg als de scan de thread opnieuw leest en er geen openstaande mail meer in ziet.

- **Emoji in Google Chat**: de optelling onder een bericht zegt niet wie de emoji gaf. Daarom vraagt de scan per bericht wie het waren (`listUserReactions`, `reactions.list` met filter `user.name = "users/<jij>"`; mag met de bestaande scope `chat.messages.readonly`). Alleen voor het laatste bericht van de ander in gesprekken die op jou lijken te wachten, en alleen als er emoji onder staan (hooguit 40 per ronde). Code: `readMyReactions` en `lastOtherMessage` in `chatScan.ts`.
- **Emoji vanuit de app** tellen hier niet: na zo'n emoji vraagt de kaart zelf "Klaar met dit gesprek?", en "Ik antwoord ook" moet dan open blijven. Herkend aan de wachtrij van de kaart (`reactionQueue`).
- **Slack, Teams en Airtable** ziet de server niet. Daar ruimt Claude op in de uurronde (skill `/chats-ophalen`, "Opruimen"): leest het gesprek en haalt beantwoorde kaarten weg met de MCP-tool `close_replies`.
- **Ook bij aanleveren** (`mergeReply` → `answeredByMe` in `src/data/replies.ts`): staat er in de aangeleverde berichten na het laatste bericht van een ander een bericht van jou (`mine`), of een emoji van jou (`reactions[].mine`) op dat laatste bericht, dan komt er geen kaart, gaat een open kaart weg (`closed` in de telling) en gaat er niets weer open.

## De kaart

- **De kaart is het antwoord**: de knop *Gesprek tonen* (met het aantal berichten en het laatste bericht), het tekstvak met het concept en de vinkjes. Het gesprek zelf staat niet meer op de kaart.
- **Het hele gesprek in een paneel rechts** (sinds 2026-12-20, mailronde fase 4; `src/views/replies/ThreadPanel.tsx`): *Gesprek tonen* opent rechts een paneel met alle berichten van die kaart, in de stijl van de tool, met emoji. De kaart krijgt een gekleurde rand. Sluiten: nog een klik op de knop, het kruisje of Esc (niet terwijl je typt). Eén paneel tegelijk; verdwijnt de kaart (ander filter, afgehandeld, andere pagina), dan gaat het paneel dicht. Lezen doe je rechts, antwoorden op de kaart. Vanaf 961 px schuift de lijst opzij (`.main:has(.reply-panel)`), smaller ligt het paneel over de lijst, op de telefoon over het hele scherm.
  - Mail: de hele draad vers uit Gmail. Chat en Airtable: de berichten die op de kaart zijn opgeslagen (de scan bewaart er 8, Claude levert er tot ongeveer 15). Bij Teams, Slack en Airtable zegt het paneel erbij dat verder terug lezen in de tool zelf moet (`olderNote` in `channelText.ts`).
  - Google Chat heeft bovenaan de knop **Eerdere berichten laden** (sinds 2026-12-20): de app vraagt `GET /api/replies/:id/older?before=<tijd van het oudste bericht>` en krijgt de 20 berichten daarvoor, met namen en emoji (`olderChatMessages` in `functions/src/chatScan.ts`; app: `src/data/chatOlder.ts` en `loadOlderChat` in `sendReply.ts`). De server zoekt in een tijdvak dat groter wordt (2 weken, 3 maanden, 2 jaar) en neemt de laatste berichten, zodat het niet van de sorteervolgorde van Google afhangt. Een kaart voor een thread leest alleen die thread. Er wordt niets opgeslagen: de berichten staan alleen in het open paneel en zijn weg als het dichtgaat. Op een teruggelezen bericht zie je de emoji, maar zet je er zelf geen (het staat niet op de kaart). Na twee jaar terug of als er niets meer is: "Dit is het begin van het gesprek." In testmodus komen er voorbeeldberichten (`sampleOlder`).
  - **Verstuurd antwoord in het gesprek** (sinds 2026-12-30): zodra een kaart op `sent` staat, toont het paneel (en de knop *Gesprek tonen*) je antwoord als laatste bericht met een vinkje *Verstuurd*. `sentMessage` in `src/data/replies.ts` leidt het af uit `draft` + `sentAt`; er wordt niets extra opgeslagen, en zodra een ronde het echte bericht ophaalt vervalt het. Mail toont de verstuurde mail zelf, vers uit Gmail.
- **Groepen** (sinds 2026-12-20, mailronde fase 1): de tab toont de kaarten in groepen: Vandaag, Even checken, Opvolgen, Naar je lijst, Archiveren (`GROUPS` / `groupOf` in `src/data/replies.ts`). Claude geeft de groep mee (`group`); zonder groep staat een kaart onder Even checken. De kanaalrij bovenin filtert binnen de groepen.
- **Vinkjes in plaats van knoppen**: per kaart *Versturen* (mail: ook *Versturen aan allen* of *Doorsturen aan …*), *Archiveren zonder antwoord* (mail) of *Geen antwoord nodig* (chat), en *Op je lijst: <taak>* (de taak van Claude in `task`, anders "Antwoorden: <titel>"). Versturen en geen-antwoord sluiten elkaar uit. Onderin verschijnt een balk *Verwerk vinkjes*; daarna 6 seconden om het ongedaan te maken. Vinkjes blijven bewaard in de browser (`todo-app:reply-checks`) en vervallen als de kaart elders dicht gaat. Logica: `src/data/replyBatch.ts`.
- **Later versturen** (sinds 2026-12-30): staat er een *Versturen* aangevinkt, dan kies je in de balk wanneer: nu, morgen 8:00, maandag 8:00 of een eigen tijdstip (per 5 minuten). De kaarten staan dan onder **Ingepland** tot de server ze verstuurt; *Terugzetten* haalt ze eruit. De app hoeft niet open te staan. Teams en Slack hebben op dat moment wel de laptop nodig (aan, Chrome open, ingelogd); staat hij uit, dan gaan ze weg zodra hij weer aan is. Mislukt het, dan staat de reden op de kaart en komt er een melding.
- **Mailopties** (`src/views/replies/MailOptions.tsx`): Beantwoorden / Allen beantwoorden / Doorsturen, Aan, Cc/Bcc, onderwerp en bijlagen, zoals in de Mail-tab (`draftFor` uit `src/mail/compose.ts`). Stond er iemand in cc, dan staat Allen beantwoorden voor, met de reden erbij. Doorsturen heeft een eigen tekstvak (het antwoord blijft bewaard), stuurt het oorspronkelijke bericht en de bijlagen mee, en kan pas aangevinkt worden als Aan is ingevuld. De keuze wordt op de kaart bewaard (`compose`). Archiveren zonder antwoord haalt de mail in Gmail uit de inbox.
- **Zaken** (fase 2): geeft Claude een `zaak` mee (wat speelt er, 2-4 opties met voor/tegen en eigen antwoordtekst, advies, let op, dossier), dan staat de kaart onder Zaken als korte kaart met *Open zaak*. De zaakpagina is `/antwoorden/<id>` (`src/views/replies/Zaak.tsx`): *Kies deze* zet de tekst van die optie in het antwoord (`draftEdited`), daaronder de gewone kaart met vinkjes.
- **Tests uit Airtable**: `tests` (`{id, status, live, url}`, door Claude opgezocht) staan als chips op de kaart en in de zaak.
- **Geen herinneringen** (Nino, 2026-12-30): eigen mails zonder antwoord krijgen geen kaart meer; de scan leest Verzonden niet meer. Oude kaarten met `followUp: true` sluit de scan zelf (`closeAnswered` in `functions/src/replyScan.ts`). Onder Opvolgen staat alleen nog wat je zelf met *Herinner me* wegzette.
- **Herinner me**: vinkje met een moment (morgen, over 2 werkdagen, maandag, over een week; altijd 9:00 op een werkdag). De kaart krijgt `snoozeUntil`, is tot dan weg (ook uit de teller) en staat daarna onder Opvolgen. Een nieuw bericht van een ander haalt hem eerder terug. In het paneel staan de herinneringen met *Nu terugzetten*. Dit is los van de mailherinneringen in de Mail-tab (agenda-afspraken).
- **Vandaag**: één regel "Antwoorden: 10 open · 1 zaak · 3 voor vandaag · 1 opvolgen" met een link naar de tab.
- **Al beantwoord**: rechts naast de kanaalrij staat "X al beantwoord · Y door jou afgehandeld" (afgelopen 24 uur, `recentlyClosed`). Dat klapt een lijst uit met per kaart waarom hij dicht ging (`closedBy`, `closedNote`, `closedAt`) en een knop *Terug in de lijst*.
- **Mail**: de app haalt de thread vers uit Gmail en toont de echte mail (opmaak, afbeeldingen, bijlagenamen), **nieuwste mail bovenaan**, in hetzelfde afgeschermde kader als de Mail-tab (`src/mail/render.ts`, `src/views/replies/mailLive.tsx` + `mailData.ts`). Lukt dat niet (testmodus, mail niet gekoppeld), dan staat de opgeslagen tekst van de scan er.
- **Handtekening** (mail): onder het tekstvak staat de handtekening uit Gmail zoals hij meegaat. De Gmail-API geeft alleen de handtekening die in Gmail als **standaard voor nieuwe e-mails** is gekozen. Staat die op "Geen handtekening", dan gaat de mail zonder weg en zegt de kaart dat.
- Een chat (Google Chat, Teams, Slack) blijft in de volgorde van het gesprek.

## Emoji (sinds 2026-11-26)

Onder elk chatbericht (Google Chat, Teams, Slack) staan de emoji die erop gegeven zijn, met hoe vaak; die van Nino zelf zijn gekleurd. Met de knop ernaast (smiley met plus) zet Nino er zelf een: 👍 ❤️ 😂 🙏 ✅ 👀 🎉 🙌. Een emoji van een ander aanklikken = dezelfde erbij zetten. Na een emoji vraagt de kaart "Klaar met dit gesprek?": **Afhandelen** zet de kaart op `dismissed` (komt terug bij een nieuw bericht), **Ik antwoord ook** laat hem open.

**Lezen** (`ReplyMessage.reactions`, met `id` = het bericht-id in de bron):
- Google Chat: de scan leest `emojiReactionSummaries` mee. Google zegt niet wie een emoji gaf; dat het de jouwe is, onthoudt de kaart zelf (`mergeMessages` houdt `mine` vast).
- Teams en Slack: alleen via Claude (`/chats-ophalen` en de uurronde), die per bericht `id` en `reactions` meegeeft. De scan van meldingsmails kent ze niet; een ronde zonder `reactions` laat bestaande staan.

**Zetten** (`Reply.reactionQueue`, één `ReactionRequest` per emoji; alleen de app maakt ze aan, Claude nooit):
- Google Chat: de app roept `POST /api/replies/:id/react` aan (alleen ID-token van de app); de server zet de emoji met de Google-koppeling (scope `chat.messages.reactions.create`, vraagt één keer opnieuw koppelen; zie Instellingen → "Chat emoji").
- Teams en Slack: status `queued`. De **wachter op de laptop** (`claude-sender/`) ziet dat binnen 15 s en start `claude -p`: MCP `list_reaction_queue` → per emoji `report_reaction_result` `sending` → zetten → `sent`/`failed`. Slack met de Slack-koppeling (`slack_add_reaction`), Teams in Nino's eigen Chrome (Claude in Chrome). Niet ingelogd → `failed` met de reden en een macOS-melding. Claude zet alleen wat in de wachtrij staat, nooit iets eigens. Noodroute met de hand: `/chats-ophalen emoji`.
- Het verzendscript op de Mac mini (`reply-sender/`) kan het ook, maar draait nu nergens (mini niet in gebruik, en Nino wil geen apart browserprofiel om op in te loggen; 2026-11-26).
- **Zoekveld `reactionStatuses`** (sinds 2026-12-29): de statussen uit `reactionQueue`, zodat de server alleen kaarten met een wachtende emoji leest. App (`firestoreStore.updateReply`) en server (`saveReply`) schrijven het mee; de scan repareert kaarten van een oude app-versie. Nooit weer alle kaarten lezen in iets dat vaak draait: Firestore rekent per gelezen kaart.
- Statussen: `queued` → `sending` → `sent` | `failed` (Chat begint meteen bij `sending`). Bij `sent` komt de emoji onder het bericht (`withReaction`). Mislukt het terwijl de kaart al was afgehandeld, dan gaat de kaart weer open. Een mislukte emoji staat rood; aanklikken = opnieuw proberen.
- Een emoji-resultaat verandert `updatedAt` van de kaart niet: het is geen nieuw bericht.

Logica gedeeld tussen app en server in `src/data/replies.ts` (`canReact`, `shownReactions`, `stepReaction`, `mergeMessages`), knoppen in `src/views/replies/Reactions.tsx`.

## Altijd een concept

Elke open kaart hoort een conceptantwoord te hebben. De scan schrijft er geen (de server heeft bewust geen Claude-sleutel); Claude vult ze aan. `list_replies` geeft per kaart `hasDraft`; met `details: true` komen de berichten, het verzendadres en de uitleg mee, zodat Claude het concept kan schrijven en met `save_reply_drafts` (zelfde kanaal en `externalId`) op de kaart zet. Zie de skill `/chats-ophalen`, onderdeel "Alleen concepten aanvullen".

Dat gebeurt vanzelf door de geplande taak **`antwoorden-concepten`** in de Claude-app (werkdagen elk uur om :05, kort na de scan; prompt in `~/.claude/scheduled-tasks/antwoorden-concepten/SKILL.md`). De taak draait alleen als de Claude-app op de laptop open staat; staat hij dicht, dan vult de eerstvolgende ronde aan. De taak verstuurt niets en maakt geen taken.

Sinds 2026-11-26 zoekt dezelfde taak eerst zelf naar nieuwe gesprekken in **Slack, Teams en Airtable** (skill `/chats-ophalen`, onderdeel "Uurronde"). Reden: de scan ziet Teams en Slack alleen als ze een meldingsmail sturen (alleen als Nino een tijd inactief was, in de praktijk een paar per twee weken), en Airtable-meldingen (`noreply@airtable.com`) vallen in de scan af als automatische mail. Teams loopt via de ingebouwde browser waar Nino is ingelogd; de taak opent geen chats, zodat niets ongemerkt op gelezen komt. Bij Airtable beslist de taak aan de manier van taggen en de vraag zelf of er iets van Nino nodig is (`CC: @Nino` = nee).

## Actie in Airtable en opdracht aan Claude (sinds 2026-12-20)

Sommige vragen zijn geen antwoord maar een wijziging: "kan ID91 terug naar Test ideas?". Daarvoor heeft een kaart een **actie** (`action`) en een **opdracht** (`order`).

- **Actie** = een voorstel van Claude: 1 tot 4 stappen, elk één veld van één record van een waarde naar een andere (`{baseId, tableId, recordId, record, field, from, to}`), met een `label` voor het vinkje en een `letOp`. De kaart toont de stappen in een oranje blok (`src/views/replies/Action.tsx`) en een oranje vinkje met het label. Nino vinkt aan en klikt op *Verwerk vinkjes*.
- **Uitvoeren doet de server** (`POST /api/replies/:id/action`, alleen met het ID-token van de app; `runAirtableAction` in `functions/src/airtable.ts`):
  1. Mantel (`READONLY_BASES`) wordt geweigerd, al bij het opslaan van het voorstel.
  2. Eerst alles controleren zonder te schrijven: het veld bestaat, is een keuzeveld, tekstregel of datum, de nieuwe keuze bestaat, en het record staat nog op `from`. Staat het al op `to`, dan telt de stap als gedaan.
  3. Pas daarna per stap schrijven (één veld, zonder `typecast`) en het antwoord van Airtable nalezen.
  4. Gaat er iets mis, dan stopt hij en zegt de kaart wat er wél en niet is gewijzigd (`action.error`, `stepsDone`).
- **Wat Nino aanvinkte is wat er gebeurt**: bij het vinkje bewaart de app een vingerafdruk van de stappen (`actionKey`). De server voert alleen uit als het voorstel nog precies zo is; verandert Claude het intussen, dan vervalt het vinkje.
- **Volgorde**: de actie gaat voor versturen, afhandelen en herinneren. Mislukt de actie, dan gebeurt de rest van die kaart niet (het antwoord "Done, moved it back" gaat dus niet weg).
- **Statussen van een actie**: `proposed` → `running` → `done` | `failed`. Na `failed` staat het vinkje er weer als "Opnieuw: …". Een uitgevoerde actie blijft op de kaart staan ("Gedaan en nagelezen in Airtable").
- **Opdracht**: onder het antwoord staat een open veld *Opdracht aan Claude* met de knop *Vraag Claude* (sinds 2026-12-30 op **elke** kaart, zie "Opdracht aan Claude op elke kaart"). Wat Nino daar typt staat op de kaart als `order: {text, at}` en wacht op Claude. Zolang een opdracht openstaat kan de actie niet worden aangevinkt.
- **Claude pakt een opdracht op** via de wachter op de laptop (binnen 15 s gestart), anders in de uurronde of bij `/chats-ophalen`, en antwoordt met `answer_order`. Daarmee krijgt de opdracht `answeredAt`. Intrekken kan tot die tijd.
- **Wat niet kan**: een record aanmaken of verwijderen, een veld leegmaken, gekoppelde records, meerkeuze, getallen, formules, meer dan 4 stappen. Dat vraagt Nino in Claude zelf.
- **Servertoken**: `AIRTABLE_API_TOKEN` heeft hiervoor `data.records:read`, `data.records:write` en `schema.bases:read` nodig, naast `data.recordComments:write` voor reacties.
- **Testmodus**: zonder server doet de app alsof de actie lukt; voorbeeldkaart `r-airtable-actie` in `src/data/seed.ts`.

## Opdracht aan Claude op elke kaart (sinds 2026-12-30)

Nino typt op een kaart wat hij wil; Claude zet een voorstel op diezelfde kaart. Er gaat niets weg zonder vinkje.

- **Wat Claude kan teruggeven** (`answerOrder` in `src/data/replies.ts`, MCP `answer_order`): `draft` (het antwoord herschreven; vervangt ook eigen tekst van Nino), `side` (bericht aan iemand anders), `action` (Airtable) en `note` (antwoord in woorden). Alleen zolang de opdracht openstaat.
- **Bericht aan iemand anders** (`Reply.side`, `SideBlock` in `Action.tsx`): alleen Google Chat. Eigen tekstvak en eigen vinkje *Versturen aan <naam>*. `POST /api/replies/:id/side` (alleen ID-token) controleert eerst of de ontvanger echt in dat gesprek zit (`sendChatTo` in `google.ts`). Volgorde: actie, bericht aan de ander, dan pas het antwoord; mislukt er een, dan stopt de rest van die kaart. Is alleen dit vinkje aan, dan blijft de kaart open.
- **Meteen oppakken**: de wachter (`claude-sender/`) vraagt elke 15 s `GET /api/orders` (zoekveld `orderOpen`, dus alleen kaarten met een open opdracht worden gelezen) en start `claude -p` met `opdracht-ai.md`. Die draait afgesloten van Nino's eigen instellingen (`--setting-sources project`, `--strict-mcp-config`, geen ingebouwde tools) en kan alleen lezen (Google Chat, Airtable) en `answer_order` aanroepen. Reden: in gesprekken staat tekst van anderen.

## Flow met Claude

1. Nino typt `/chats-ophalen` in Claude (skill in de werkmap: `.claude/skills/chats-ophalen/`).
2. Claude leest Google Chat, Slack, Teams en mail, en slaat kaarten op met de MCP-tool `save_reply_drafts` (of `POST /api/replies`).
3. In de app (`/antwoorden`) past Nino het antwoord aan en klikt op **Versturen**.
4. Versturen per kanaal:
   - **mail**: de app zelf (Gmail-API in de browser, `src/data/sendReply.ts`), als antwoord in de thread, met handtekening en citaat; daarna uit Nieuw.
   - **gchat**: `POST /api/replies/:id/send` → de server plaatst het bericht met de Google-koppeling (scope `chat.messages.create`). Alleen met het ID-token van de app. Vereist een Chat-app-configuratie in Google Cloud (API Google Chat → Configuratie: naam Werk-OS, interactief uit), ingesteld 2026-11-23.
   - **airtable**: zelfde endpoint → de server plaatst een reactie op het record (`target.baseId/tableId/recordId`, `parentCommentId` voor een antwoord in de draad) met `AIRTABLE_API_TOKEN` (scope `data.recordComments:write`).
     - **Tags** (sinds 2026-12-30): `@Naam` in het antwoord wordt een echte Airtable-tag (`@[usr…]`), anders krijgt die persoon geen melding (`functions/src/airtableMentions.ts`). Namen komen uit de reacties op het record en daarna uit de mensen in de base (mailadres). Alleen een voornaam mag als er maar één iemand zo heet. Is iemand niet te vinden, dan wordt er niets geplaatst en zegt de kaart wie. Token: ook `data.recordComments:read` en `workspacesAndBases:read`.
     - **Tags in Google Chat** (sinds 2026-12-30): zelfde herkenning (`functions/src/mentions.ts`), met de leden van de space en `<users/…>` als tag; `@all` tagt iedereen. Staat iemand niet in het gesprek, dan gaat er niets weg (`functions/src/chatMentions.ts`).
   - **teams / slack**: status `approved`; de wachter op de laptop (`claude-sender/`) start `claude -p`, die met MCP `list_send_queue` de wachtrij ophaalt, precies `draft` verstuurt (Slack via de Slack-koppeling, Teams in Nino's eigen Chrome) en met `report_reply_result` `sending` → `sent`/`failed` meldt. (Het oude verzendscript op de Mac mini, `reply-sender/`, doet hetzelfde via REST maar draait nu niet.)

**Claude keurt nooit goed.** Dat geldt ook voor een actie in Airtable: Claude stelt voor, alleen de app laat uitvoeren. Claude kan alleen kaarten als `open` aanleveren; goedkeuren kan alleen de app (Firestore-schrijfactie van de ingelogde gebruiker), en `/send` weigert elk token dat geen ID-token is. Claude verstuurt alleen wat Nino met het vinkje goedkeurde (Teams/Slack, via de wachter), precies zoals hij het goedkeurde.

## Regels en stijl (sinds 2026-12-20, mailronde fase 3)

Pagina `/antwoorden/regels` (`src/views/replies/Rules.tsx`, logica in `src/data/replyRules.ts`), link rechtsboven op Antwoorden met een teller voor wat te beslissen is.

- **Opslag:** `users/{uid}/replyRules` (`ReplyRule`: `kind` rule/lesson/quiet, `status` active/proposed/rejected) en `users/{uid}/replyLog` (`ReplyLogEntry`, de app luistert naar de laatste 8 weken).
- **Meting:** bij versturen (Teams/Slack: bij goedkeuren) schrijft `approveReply` een regel in het logboek: was er een concept van Claude (`Reply.claudeDraft`, gezet door `mergeReply`) en ging dat ongewijzigd weg (op spaties na)? Doorsturen telt niet mee. De pagina toont per week welk deel ongewijzigd ging.
- **Claude (MCP):** `list_reply_rules` (vóór elk concept), `list_reply_log` (met `editedOnly`) en `save_reply_lessons`. Een les geldt meteen (Nino kan "Klopt niet" zeggen), een voorstel pas na zijn Ja. Dezelfde tekst wordt overgeslagen. Zie `/chats-ophalen` › "Leren van aanpassingen"; de uurtaak doet dat om 16:05. Het stijlprofiel zelf blijft in de skill `tone-of-voice`, die de regels ook leest.
- **Stil archiveren:** per soort (nieuwsbrieven, bezorgmeldingen, meldingen van apps) een schakelaar, standaard uit (doc `quiet-<soort>`). Staat er een aan, dan haalt de scan (`archiveQuiet` in `replyScan.ts`, herkenning `quietKind` in `mailScan.ts`) zulke threads uit de inbox, hooguit 30 per ronde, alleen mail die binnenkwam na het aanzetten, en zet er een dichte kaart voor neer (`closedBy: 'quiet'`). In het paneel staat die met **Terug in je inbox** (`restoreQuiet`). Nooit: een thread waarin een mens schrijft of jij, mail met een ster, uitnodigingen, deel-meldingen, facturen en betalingen, beveiliging en inloggen, storingen, en meldingen waarin iemand je noemt, iets toewijst of reageert. Een thread met al een kaart wordt nooit gearchiveerd (dus ook niet opnieuw na terugzetten).
- **Telefoon:** filterrij schuift opzij, uitleg bovenaan weg, mailopties ingeklapt tot "Beantwoorden · aan …" (Wijzig), handtekening-voorbeeld weg, de balk Verwerk vinkjes staat net boven de tabbalk en de inspreekknop is weg zolang die balk er staat. Het paneel met het gesprek ligt over het hele scherm, ook over de tabbalk; het kruisje brengt je terug bij de kaart.

## Statussen

`open` → (Verwerk vinkjes) → `approved` (Teams/Slack) of `sending` (mail/Chat) → `sent` | `failed`. Daarnaast `dismissed`: door Nino (`closedBy: 'me'`: geen antwoord nodig, gearchiveerd of alleen een taak) of omdat hij al antwoordde (`closedBy: 'answered'`, door de scan of door Claude met `close_replies` + `note`).
Terugzetten kan vanuit `approved` (zolang het script nog niet begonnen is) en vanuit `failed`.

Een nieuwe ronde van Claude of van de scan (`mergeReply` in `src/data/replies.ts`):
- nieuw gesprek → nieuwe kaart;
- open/mislukt → berichten bijgewerkt; het concept alleen als Nino het niet zelf heeft aangepast (`draftEdited`) én de ronde een concept meegeeft (de scan geeft er geen, dus het concept van Claude blijft staan);
- verstuurd/genegeerd → alleen weer open als er sindsdien een bericht van een ander is;
- goedgekeurd/bezig → niet aangeraakt.

## API

| Methode | Pad | Wie | Wat |
|---|---|---|---|
| POST | `/api/logins` | token of app | `{id: 'teams-transavia'\|'teams-cc', status: 'needed'\|'ok', url?}`: balk "opnieuw inloggen"; `url` alleen `claude://code/…` |
| POST | `/api/replies` | token of app | `{replies: IncomingReply[]}` → `{created, updated, reopened, closed, skipped}` |
| GET | `/api/replies?status=approved&channel=teams,slack` | token of app | wachtrij voor het script |
| POST | `/api/replies/:id/result` | token | `{status: 'sending'|'sent'|'failed', error?}`; alleen approved→sending→sent/failed |
| POST | `/api/replies/:id/send` | alleen app (ID-token) | `{text}` → Google Chat versturen |
| POST | `/api/replies/:id/action` | alleen app (ID-token) | `{key}` = vingerafdruk van het aangevinkte voorstel → voert de actie uit in Airtable; `{done, stepsDone, error?}`. 409 `action_changed` als het voorstel veranderd is, 400 `order_pending` als er een opdracht openstaat |
| GET | `/api/orders` | token of app | `{orders: [{id, title, at}]}`: opdrachten die nog niemand oppakte |
| POST | `/api/replies/:id/side` | alleen app (ID-token) | `{text, space}` → bericht aan iemand anders in Google Chat; 409 `wrong_recipient` als de space niet bij de naam hoort |
| POST | `/api/replies/:id/react` | alleen app (ID-token) | `{messageId, emoji}` → emoji op een Google Chat-bericht |
| GET | `/api/replies/:id/older?before=<ISO>` | alleen app (ID-token) | Alleen Google Chat: `{messages, more}`, de 20 berichten van vlak vóór `before`; alleen lezen, slaat niets op |
| GET | `/api/reactions?status=queued&channel=teams,slack` | token of app | emoji-wachtrij voor het script: `{reactions: [{replyId, channel, title, url, target, reaction}]}` |
| POST | `/api/replies/:id/reactions/:rid/result` | token | `{status: 'sending'|'sent'|'failed', error?}`; alleen queued→sending→sent/failed |

`externalId` per kanaal (zo geeft de scan ze; Claude neemt de naam van een bestaande kaart over): mail `gmail:<threadId>` · gchat de thread `spaces/X/threads/Y`, of voor een DM de space `spaces/X` · teams `teams:<chat-id>` · slack `slack:<kanaal>:<ts>`, of voor een DM `slack:<kanaal>`.

`target` per kanaal: mail `{threadId}` · gchat `{space, thread}` (DM: alleen `space`) · slack `{url, channel, ts}` · teams `{url}` = `https://teams.microsoft.com/l/chat/<chat-id>/0?tenantId=<tenant>` · airtable `{baseId, tableId, recordId, parentCommentId?}`.
