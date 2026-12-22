import type { AnyGameModule } from '../module'
import { combatModule } from './combat'
import { mapModule } from './map'
import { realmModule } from './realm'
import { socialModule } from './social'
import { timeModule } from './time'
import { tradeModule } from './trade'

// 模块注册入口：每定义好一个模块，在这里 import 并加进数组。
// 顺序无所谓，引擎会按 deps 自动排出执行顺序。
export const modules: AnyGameModule[] = [timeModule, realmModule, combatModule, mapModule, tradeModule, socialModule]
