import { useEffect } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Sidebar } from './components/Sidebar'
import { MobileNav } from './components/MobileNav'
import { TaskDetail } from './components/TaskDetail'
import { ClientManager } from './components/ClientManager'
import { SearchDialog } from './components/SearchDialog'
import { SuggestionsDialog } from './components/SuggestionsDialog'
import { useAutoOpenSuggestions } from './ui/autoSuggestions'
import { TodayView } from './views/TodayView'
import { MeetingsView } from './views/ComingSoonView'
import { MailView } from './views/MailView'
import { RepliesView } from './views/RepliesView'
import { ReplyRulesView } from './views/replies/Rules'
import { TasksView } from './views/TasksView'
import { ClientsView } from './views/ClientsView'
import { DiscussionsView } from './views/DiscussionsView'
import { SettingsView } from './views/SettingsView'
import { QuickAddPage } from './views/QuickAddPage'
import { ConnectPage } from './views/ConnectPage'
import { LoginScreen } from './views/LoginScreen'
import { useConnection } from './data/connection'
import { LoginBanner } from './components/LoginBanner'
import { UpdateBanner } from './components/UpdateBanner'
import { openSearch, openSuggestionsPopup, useOverlays } from './ui/overlays'

export function App() {
  const { status } = useConnection()

  return (
    <>
      <AppRoutes status={status} />
      <UpdateBanner />
    </>
  )
}

function AppRoutes({ status }: { status: ReturnType<typeof useConnection>['status'] }) {
  if (status === 'loading') return <div className="splash" role="status">Even laden…</div>
  if (status === 'signedOut') return <LoginScreen />

  return (
    <Routes>
      {/* losstaand: geen zijbalk (Chrome-extensie en snelkoppelingen) */}
      <Route path="/quick-add" element={<QuickAddPage />} />
      {/* toestemming voor de Claude-app; de server stuurt hierheen vanuit /oauth/authorize */}
      <Route path="/koppelen" element={<ConnectPage />} />
      <Route element={<Shell />}>
        <Route path="/vandaag" element={<TodayView />} />
        <Route path="/taken" element={<TasksView />} />
        <Route path="/klanten" element={<ClientsView />} />
        <Route path="/bespreken" element={<DiscussionsView />} />
        <Route path="/meetings" element={<MeetingsView />} />
        <Route path="/mail" element={<MailView />} />
        <Route path="/antwoorden" element={<RepliesView />} />
        <Route path="/antwoorden/regels" element={<ReplyRulesView />} />
        <Route path="/antwoorden/:id" element={<RepliesView />} />
        {/* oude tab: voorstellen staan nu in een pop-up (oude links blijven werken) */}
        <Route path="/voorstellen" element={<OpenSuggestions />} />
        <Route path="/instellingen" element={<SettingsView />} />
        <Route path="*" element={<Navigate to="/vandaag" replace />} />
      </Route>
    </Routes>
  )
}

function Shell() {
  const navigate = useNavigate()
  // de mail gebruikt de volle breedte en hoogte, zonder de leeskolom
  const mail = useLocation().pathname.startsWith('/mail')
  const { clients } = useOverlays()
  // nieuwe voorstellen (agenda-scan) openen vanzelf een pop-up, maar niet midden in de mail
  useAutoOpenSuggestions(mail)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Cmd/Ctrl+K opent zoeken, ook tijdens het typen
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        openSearch()
        return
      }
      // Q springt naar de lege regel onder "Vandaag" bij Taken.
      // composedPath: in de mail (Shadow DOM) is e.target de host, niet het veld waarin je typt.
      const el = (e.composedPath()[0] ?? e.target) as HTMLElement
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
      if (e.key.toLowerCase() !== 'q' || typing || e.metaKey || e.ctrlKey || e.altKey || mail) return
      e.preventDefault()
      navigate('/taken')
      // Taken staat er niet altijd meteen: wachten tot het veld bestaat (in de bordweergave is het er niet)
      let tries = 0
      const focusAdd = () => {
        const field = document.getElementById('add-now')
        if (field) field.focus()
        else if (++tries < 30) requestAnimationFrame(focusAdd)
      }
      focusAdd()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, mail])

  return (
    <div className={`shell${mail ? ' is-mail' : ''}`}>
      <Sidebar />
      <main className={`main${mail ? ' is-full' : ''}`}>
        {mail ? (
          <>
            <LoginBanner />
            <Outlet />
          </>
        ) : (
          <div className="content">
            <LoginBanner />
            <Outlet />
          </div>
        )}
      </main>
      <MobileNav />
      <TaskDetail />
      {clients && <ClientManager />}
      <SearchDialog />
      <SuggestionsDialog />
    </div>
  )
}

/** /voorstellen (oude tab): opent de pop-up op Vandaag. */
function OpenSuggestions() {
  useEffect(() => openSuggestionsPopup(), [])
  return <Navigate to="/vandaag" replace />
}
