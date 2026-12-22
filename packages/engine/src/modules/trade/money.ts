// 货币与钱包【草稿，规则照交易演示页】：6 种货币从低到高（CURRENCY_NAMES），相邻两种 1:10000，高级可以拆成低级，低级不能向上兑换。
// 存档里的钱包是 6 个安全整数（各种货币的个数，低到高）；内部一律换成 BigInt「两」运算，避免高境界的大数丢精度。
// 只依赖境界数据，不依赖 game/，所以 game/index.ts（新游戏、旧存档迁移）可以直接引用。
import { CURRENCY_NAMES, REALMS, type RealmWealth } from '../realm/data'

/** 钱包：6 个非负安全整数，分别是银两、灵石、灵晶、星髓、神晶、道晶的个数（和开发模式面板的接口约定，不要改形状） */
export type Wallet = number[]

export const CURRENCY_COUNT = CURRENCY_NAMES.length

/** 显示用的单位名：银两按「两」计，其余就是货币名 */
export const CURRENCY_UNITS = ['两', '灵石', '灵晶', '星髓', '神晶', '道晶'] as const

/** 第 i 种货币折合多少两：10000^i */
export const CURRENCY_UNIT: readonly bigint[] = CURRENCY_NAMES.map((_, i) => 10n ** BigInt(4 * i))

export const emptyWallet = (): Wallet => CURRENCY_NAMES.map(() => 0)

/** 是不是合法的钱包：6 个非负安全整数 */
export function isWallet(v: unknown): v is Wallet {
  return Array.isArray(v) && v.length === CURRENCY_COUNT && v.every((c) => typeof c === 'number' && Number.isSafeInteger(c) && c >= 0)
}

const toBig = (w: Wallet): bigint[] => CURRENCY_NAMES.map((_, i) => BigInt(Math.max(0, Math.floor(w[i] ?? 0))))

/** BigInt 计数转回存档用的安全整数；超过安全整数的部分截在上限（实际玩法里到不了） */
const fromBig = (b: bigint[]): Wallet => b.map((c) => (c <= 0n ? 0 : c > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(c)))

/** 某大境界的通行货币与平均身家；未知境界按炼体境算 */
export function realmWealth(realmId: string): RealmWealth {
  return (REALMS.find((r) => r.id === realmId) ?? REALMS[0]!).wealth
}

/** 某大境界的通行货币（CURRENCY_NAMES 的下标）：物品按品级的这一段收付款 */
export function currencyOf(realmId: string): number {
  return realmWealth(realmId).currency
}

/** 保留 3 位有效数字（Number） */
export function sig3(a: number): number {
  return Number(a.toPrecision(3))
}

/** 保留 3 位有效数字（BigInt，四舍五入） */
export function sig3Big(b: bigint): bigint {
  if (b <= 0n) return 0n
  const s = b.toString()
  if (s.length <= 3) return b
  const p = 10n ** BigInt(s.length - 3)
  return ((b + p / 2n) / p) * p
}

/** 以第 seg 种货币计的数量（Number，可带小数）折成两；正数至少 1 两 */
export function toLiang(amount: number, seg: number): bigint {
  if (!(amount > 0)) return 0n
  if (seg === 0) return BigInt(Math.max(1, Math.round(amount)))
  return BigInt(Math.max(1, Math.round(amount * 10000))) * CURRENCY_UNIT[seg - 1]!
}

/** 某大境界的平均身家，折成两 */
export function averageWealthLiang(realmId: string): bigint {
  const w = realmWealth(realmId)
  return toLiang(w.average, w.currency)
}

/** 平均身家 × 系数（取 3 位有效数字），折成两；用于行商身家、劫匪身家 */
export function wealthLiang(realmId: string, factor: number): bigint {
  const w = realmWealth(realmId)
  return toLiang(sig3(w.average * factor), w.currency)
}

/**
 * 初始钱包：平均身家 × factor 放进该境界的通行货币；不足 1 个时放进低一级货币（炼体境至少 1 两）。
 * 新游戏用 factor 0.6，旧存档迁移用 1（都是草稿）。
 */
export function initialWallet(realmId: string, factor: number): Wallet {
  const { currency, average } = realmWealth(realmId)
  const w = emptyWallet()
  const a = average * factor
  if (a >= 1) w[currency] = Math.round(a)
  else if (currency > 0) w[currency - 1] = Math.max(1, Math.round(a * 10000))
  else w[0] = 1
  return w
}

/** 钱包合计多少两 */
export function walletTotal(w: Wallet): bigint {
  return toBig(w).reduce((t, c, i) => t + c * CURRENCY_UNIT[i]!, 0n)
}

/** 第 seg 种及更高级的货币，全部拆成第 seg 种能有多少个 */
function availUnits(x: bigint[], seg: number): bigint {
  let t = 0n
  for (let j = seg; j < CURRENCY_COUNT; j++) t += x[j]! * 10n ** BigInt(4 * (j - seg))
  return t
}

/** 付 price 两需要多少个第 seg 种货币（向上取整：付款只收这一段及更高级的货币） */
function needUnits(price: bigint, seg: number): bigint {
  const u = CURRENCY_UNIT[seg]!
  return (price + u - 1n) / u
}

/** 把 rem 两按从高到低存进第 seg 种以下的货币（找零、收款余数） */
function giveDown(x: bigint[], rem: bigint, seg: number): void {
  let r = rem
  for (let k = seg - 1; k >= 0; k--) {
    const u = CURRENCY_UNIT[k]!
    x[k]! += r / u
    r %= u
  }
}

/** 把第 j 种货币拆开一个，逐级拆到第 seg 种（中间各级留 9999 个） */
function breakOne(x: bigint[], j: number, seg: number): void {
  x[j]! -= 1n
  for (let k = j - 1; k > seg; k--) x[k]! += 9999n
  x[seg]! += 10000n
}

/** 付不付得起：只算第 seg 种（物品品级所在段）及更高级的货币，低级货币不能向上兑换 */
export function canPay(w: Wallet, price: bigint, seg: number): boolean {
  if (price <= 0n) return true
  return availUnits(toBig(w), seg) >= needUnits(price, seg)
}

/**
 * 付款：只收第 seg 种及更高级的货币；第 seg 种不够时自动把更高级的货币逐级拆开，
 * 按第 seg 种货币向上取整付出，找零（多付的两）存进更低级的货币。付不起返回 null。
 */
export function pay(w: Wallet, price: bigint, seg: number): Wallet | null {
  if (price <= 0n) return [...w]
  const x = toBig(w)
  if (availUnits(x, seg) < needUnits(price, seg)) return null
  const n = needUnits(price, seg)
  while (x[seg]! < n) {
    let j = seg + 1
    while (j < CURRENCY_COUNT && x[j] === 0n) j++
    if (j >= CURRENCY_COUNT) return null
    breakOne(x, j, seg)
  }
  x[seg]! -= n
  giveDown(x, n * CURRENCY_UNIT[seg]! - price, seg)
  return fromBig(x)
}

/** 收款：按金额所属段（第 seg 种）存入，余数存进更低级的货币 */
export function receive(w: Wallet, amount: bigint, seg: number): Wallet {
  if (amount <= 0n) return [...w]
  const x = toBig(w)
  const u = CURRENCY_UNIT[seg]!
  x[seg]! += amount / u
  giveDown(x, amount % u, seg)
  return fromBig(x)
}

/** 扣下每种货币各 share（向下取整），如落败扣 30% */
export function takeShare(w: Wallet, share: number): Wallet {
  const pct = BigInt(Math.round(share * 100))
  return fromBig(toBig(w).map((c) => c - (c * pct) / 100n))
}

// ---- 格式化（照演示页 fmtPrice） ----

const fmtInt = (b: bigint) => b.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** 个数的显示：一万以下原样（带千分位），以上写成「1.23 万」「4.56 亿」 */
export function formatCount(b: bigint): string {
  if (b < 10000n) return fmtInt(b)
  const big = b >= 100000000n
  const v = Number(b) / (big ? 1e8 : 1e4)
  const s = Number(v.toPrecision(3))
  if (!big && s >= 10000) return '1 亿'
  return `${s >= 1000 ? fmtInt(BigInt(Math.round(s))) : String(s)} ${big ? '亿' : '万'}`
}

const fmtUnit = (count: bigint, seg: number) => `${formatCount(count)} ${CURRENCY_UNITS[seg]}`

/**
 * 价格的显示：从第 seg 种货币起，金额不足一个就往低一级写；主单位不足 100 个且有零头时补一个低一级的零头，
 * 如「3 灵石 2,500 两」「1.5 万 灵石」。
 */
export function formatPrice(liang: bigint, seg: number): string {
  if (liang <= 0n) return '0 两'
  let s = seg
  while (s > 0 && liang < CURRENCY_UNIT[s]!) s--
  const main = liang / CURRENCY_UNIT[s]!
  const rest = liang % CURRENCY_UNIT[s]!
  let out = fmtUnit(main, s)
  if (s > 0 && main < 100n && rest > 0n) {
    const low = rest / CURRENCY_UNIT[s - 1]!
    if (low > 0n) out += ` ${fmtUnit(low, s - 1)}`
  }
  return out
}

/** 钱包的显示：从高到低列出不为 0 的货币，如「灵石 12 · 银两 3,400」；空钱包是「身无分文」 */
export function formatWallet(w: Wallet): string {
  const parts: string[] = []
  for (let i = CURRENCY_COUNT - 1; i >= 0; i--) {
    const c = w[i] ?? 0
    if (c > 0) parts.push(`${CURRENCY_NAMES[i]} ${formatCount(BigInt(c))}`)
  }
  return parts.length > 0 ? parts.join(' · ') : '身无分文'
}
