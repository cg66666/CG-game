import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { startFileAutosave, syncFromFile } from './game/fileSave'

// store 创建时会同步读 localStorage，所以必须先把文件存档同步到 localStorage，再动态加载 App / store
async function boot() {
  await syncFromFile()
  const [{ default: App }, { useGameStore }] = await Promise.all([import('./App'), import('./game/store')])
  startFileAutosave(useGameStore)
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
void boot()
