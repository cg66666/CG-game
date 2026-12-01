import { useEffect, useState } from 'react'
import { DevPage } from './dev/DevPage'
import { GameShell } from './shell/GameShell'

const isDev = () => window.location.hash === '#/dev'

export default function App() {
  const [dev, setDev] = useState(isDev)

  useEffect(() => {
    const onChange = () => setDev(isDev())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  return dev ? <DevPage /> : <GameShell />
}
