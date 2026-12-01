import { useEffect, useState } from 'react'
import { DevPage } from './dev/DevPage'
import { SettingsPage } from './settings/SettingsPage'
import { GameShell } from './shell/GameShell'

type Route = 'dev' | 'settings' | 'game'

const getRoute = (): Route => {
  const h = window.location.hash
  return h === '#/dev' ? 'dev' : h === '#/settings' ? 'settings' : 'game'
}

export default function App() {
  const [route, setRoute] = useState(getRoute)

  useEffect(() => {
    const onChange = () => setRoute(getRoute())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  if (route === 'dev') return <DevPage />
  if (route === 'settings') return <SettingsPage />
  return <GameShell />
}
