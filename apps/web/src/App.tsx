import { Suspense, lazy, useEffect, useState } from 'react'
import { DevPage } from './dev/DevPage'
import { SettingsPage } from './settings/SettingsPage'
import { GameShell } from './shell/GameShell'

// 模块链图依赖 three，懒加载，不进主包
const ModuleMapPage = lazy(() => import('./modules-map/ModuleMapPage'))

type Route = 'dev' | 'settings' | 'modules' | 'game'

const getRoute = (): Route => {
  const h = window.location.hash
  return h === '#/dev' ? 'dev' : h === '#/settings' ? 'settings' : h === '#/modules' ? 'modules' : 'game'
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
  if (route === 'modules')
    return (
      <Suspense fallback={<p className="m-0 p-4 text-sm text-ink-soft">模块链图加载中…</p>}>
        <ModuleMapPage />
      </Suspense>
    )
  return <GameShell />
}
