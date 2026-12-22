import type { ComponentType } from 'react'
import { DevPanel } from '../devmode/DevPanel'
import { InventoryPanel } from './InventoryPanel'
import { MapPanel } from './MapPanel'
import { PeoplePanel } from './PeoplePanel'
import { RealmPanel } from './RealmPanel'
import { TechniquePanel } from './TechniquePanel'

export interface PanelDef {
  /** 通常与对应模块 id 相同 */
  id: string
  /** 面板标题（中文） */
  title: string
  /** 手机底部标签用的短名；不写就用 title */
  shortTitle?: string
  slot: 'left' | 'right'
  component: ComponentType
  /** 只在开发模式开着时显示（设置页勾选「开发模式」） */
  devOnly?: boolean
}

// 面板注册入口：模块定义好后，把它的界面面板加到这里。
export const panels: PanelDef[] = [
  { id: 'realm', title: '境界 · 属性', shortTitle: '境界', slot: 'left', component: RealmPanel },
  { id: 'techniques', title: '功法', slot: 'left', component: TechniquePanel },
  { id: 'dev', title: '开发 · 调试', shortTitle: '开发', slot: 'left', component: DevPanel, devOnly: true },
  { id: 'map', title: '地图', slot: 'right', component: MapPanel },
  { id: 'people', title: '人脉', slot: 'right', component: PeoplePanel },
  { id: 'inventory', title: '行囊', slot: 'right', component: InventoryPanel },
]
