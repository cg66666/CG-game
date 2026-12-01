import type { ComponentType } from 'react'
import { InventoryPanel } from './InventoryPanel'
import { RealmPanel } from './RealmPanel'

export interface PanelDef {
  /** 通常与对应模块 id 相同 */
  id: string
  /** 面板标题（中文） */
  title: string
  slot: 'left' | 'right'
  component: ComponentType
}

// 面板注册入口：模块定义好后，把它的界面面板加到这里。
export const panels: PanelDef[] = [{ id: 'realm', title: '境界', slot: 'left', component: RealmPanel },
  { id: 'inventory', title: '行囊', slot: 'right', component: InventoryPanel },
]
