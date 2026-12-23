import {
  ARTIFACT_MODULES,
  ARTIFACT_MODULE_LABELS,
  CATEGORY_LABELS,
  EFFECT_LABELS,
  TECHNIQUE_EFFECT_LABELS,
  TECHNIQUE_TYPE_LABELS,
  techniqueTypeOf,
  artifactTriggerChance,
  itemPowerBonus,
  consumableValue,
  canDismantle,
  dismantleItem,
  dismantleValue,
  formatPrice,
  formatWallet,
  gradeLabel,
  isArtifactExpired,
  type ArtifactEffect,
  type Item,
} from '@cg-game/engine'
import { useState } from 'react'
import { formatNumber } from '../game/format'
import { useGameStore } from '../game/store'

const TAG = 'rounded-sm border px-1.5 py-0.5 text-xs tracking-widest'

const BTN =
  'min-h-11 rounded-sm border border-gold/60 px-4 font-serif-cn text-sm tracking-widest text-ink hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'

/** 次要按钮（拆解、作罢）：比 BTN 弱一些 */
const SUB_BTN =
  'min-h-11 rounded-sm border border-line px-4 font-serif-cn text-xs tracking-widest text-ink-soft hover:bg-line/50 active:bg-line focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'

/** 消耗品效果的说明，如「修为 +39」「下次突破 +5%」「下次落败免养伤」 */
function consumableText(item: Item, realm: Parameters<typeof consumableValue>[1]): string {
  const v = consumableValue(item, realm)
  if (item.effect === 'exp') return `修为 +${formatNumber(v ?? 0)}`
  if (item.effect === 'breakthrough') return `下次突破 +${Math.round((v ?? 0) * 10_000) / 100}%`
  if (item.effect === 'heal') return '下次落败免养伤'
  return '无效果'
}

function ItemCard({ item }: { item: Item }) {
  const game = useGameStore((s) => s.game)
  const busy = useGameStore((s) => s.combat !== null)
  const consumeItem = useGameStore((s) => s.consumeItem)
  const learnTechnique = useGameStore((s) => s.learnTechnique)
  const realmId = game.realm.realmId
  const consumable = item.category === 'consumable'
  const isTechnique = item.effect === 'technique'
  const expired = !consumable && !isTechnique && isArtifactExpired(item, realmId)
  const dead = game.status === 'dead'
  const trading = useGameStore((s) => s.trade !== null)
  const socializing = useGameStore((s) => s.social !== null)
  const [confirming, setConfirming] = useState(false)
  const dismantleDisabled = dead || busy || trading || socializing
  const dismantleable = canDismantle(item)

  const doDismantle = () => {
    try {
      const r = dismantleItem(useGameStore.getState().game, item.id)
      useGameStore.getState().commitResult(r)
    } catch (e) {
      useGameStore.getState().appendEntry('system', e instanceof Error ? e.message : String(e))
    }
    setConfirming(false)
  }

  return (
    <li
      className={`rounded-sm border border-line px-3 py-2 text-sm ${expired ? 'opacity-60' : ''}`}
      data-testid="inventory-item"
      data-expired={expired || undefined}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-serif-cn text-base tracking-widest">{item.name}</span>
        <span className={`${TAG} border-gold text-gold`}>{item.kind}</span>
        <span className={`${TAG} border-line text-ink-soft`}>{gradeLabel(item.grade, item.category === 'consumable' ? undefined : (item.stage ?? 0))}</span>
      </div>
      <p className="m-0 mt-1 text-xs leading-relaxed text-ink-soft">{item.description}</p>

      {item.effect === null ? (
        <p className="m-0 mt-1 text-xs text-ink-soft">无效果</p>
      ) : isTechnique && item.techniqueEffect ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 text-xs leading-relaxed">
            <div className="text-ink-soft" data-testid="technique-meta">
              功法 · {TECHNIQUE_TYPE_LABELS[techniqueTypeOf(item.techniqueEffect)]} · 适合度 {Math.round((item.compatibility ?? 0) * 100)}%
            </div>
            <div className="text-ink">{TECHNIQUE_EFFECT_LABELS[item.techniqueEffect] ?? EFFECT_LABELS[item.techniqueEffect]}</div>
          </div>
          <button type="button" className={BTN} disabled={dead || busy} onClick={() => learnTechnique(item.id)}>
            参悟
          </button>
        </div>
      ) : consumable ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 text-xs leading-relaxed">
            <div className="text-ink-soft">{EFFECT_LABELS[item.effect]}</div>
            <div className="text-ink" data-testid="consumable-value">
              {consumableText(item, game.realm)}
            </div>
          </div>
          <button type="button" className={BTN} disabled={dead || busy} onClick={() => consumeItem(item.id)}>
            使用
          </button>
        </div>
      ) : (
        <div className="mt-2 text-xs leading-relaxed">
          <div className="text-ink-soft">
            {ARTIFACT_MODULE_LABELS[ARTIFACT_MODULES[item.effect as ArtifactEffect]]}：{EFFECT_LABELS[item.effect]}
          </div>
          {expired ? (
            <div className="mt-1 text-ink-soft">已失效（低于你的境界），可拆解、卖给商人或赠给熟人</div>
          ) : item.effect === 'attrPower' ? (
            <div className="text-ink" data-testid="attr-bonus">
              常驻：战力 +{formatNumber(Math.round(itemPowerBonus(item, realmId)))}
            </div>
          ) : (
            <div className="text-ink" data-testid="trigger-chance">
              触发概率 {Math.round(artifactTriggerChance(item, realmId) * 100)}%
            </div>
          )}
        </div>
      )}
      {dismantleable && (
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          {confirming ? (
            <>
              <span className="text-xs text-ink-soft">
                拆解可得 {formatPrice(dismantleValue(item).price, dismantleValue(item).currency)}，拆后不可复原
              </span>
              <button type="button" className={SUB_BTN} data-testid="item-dismantle-confirm" disabled={dismantleDisabled} onClick={doDismantle}>
                拆解
              </button>
              <button type="button" className={SUB_BTN} onClick={() => setConfirming(false)}>
                作罢
              </button>
            </>
          ) : (
            <button type="button" className={SUB_BTN} data-testid="item-dismantle" disabled={dismantleDisabled} onClick={() => setConfirming(true)}>
              拆解
            </button>
          )}
        </div>
      )}
      <p className="m-0 mt-1 text-xs text-ink-soft">获得于第 {formatNumber(item.obtainedYear)} 年</p>
    </li>
  )
}

function Group({ title, items }: { title: string; items: Item[] }) {
  if (items.length === 0) return null
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="m-0 text-xs tracking-[0.3em] text-ink-soft">
        {title}（{items.length}）
      </h3>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((item) => (
          <ItemCard key={item.id} item={item} />
        ))}
      </ul>
    </section>
  )
}

/** 钱包：从高到低列出不为 0 的货币（6 种，相邻 1:10000，只能向下拆） */
function WalletBar() {
  const wallet = useGameStore((s) => s.game.wallet)
  return (
    <section aria-label="钱包" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-sm border border-line px-3 py-2 text-sm" data-testid="wallet">
      <span className="text-xs tracking-[0.3em] text-ink-soft">钱包</span>
      <span className="font-serif-cn tracking-widest text-ink">{formatWallet(wallet ?? [])}</span>
    </section>
  )
}

/** 行囊：顶部是钱包；消耗品可以使用；功法要先参悟才能修炼；实物被动生效，按当前所在的模块各自掷骰触发。 */
export function InventoryPanel() {
  const inventory = useGameStore((s) => s.game.inventory)
  return (
    <div className="flex flex-col gap-4">
      <WalletBar />
      {inventory.length === 0 ? (
        <p className="m-0 py-4 text-center text-sm tracking-widest text-ink-soft">行囊空空</p>
      ) : (
        <>
          <Group title={CATEGORY_LABELS.consumable} items={inventory.filter((i) => i.category === 'consumable')} />
          <Group title={CATEGORY_LABELS.artifact} items={inventory.filter((i) => i.category === 'artifact' && i.effect !== 'technique')} />
          <Group title="功法" items={inventory.filter((i) => i.effect === 'technique')} />
        </>
      )}
    </div>
  )
}
