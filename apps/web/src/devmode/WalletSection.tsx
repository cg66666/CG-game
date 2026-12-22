// 钱包：6 种货币各一个整数输入框，直接改 game.wallet。
// 用交易模块在存档里加的 GameState.wallet（6 个安全整数，低到高）和引擎导出的 CURRENCY_NAMES；
// 存档里没有 wallet 时（理论上旧存档迁移后都有）显示「钱包未接入」。
import { useState } from 'react'
import { CURRENCY_NAMES, type GameState } from '@cg-game/engine'
import { btnPrimaryCls, inputCls } from '../ui'
import { Field, Notice, Section, parseNonNegInt, useGame, writeGame } from './common'

type Result = { ok: boolean; text: string } | null

function WalletForm({ game, wallet, result, setResult }: { game: GameState; wallet: number[]; result: Result; setResult: (r: Result) => void }) {
  const names: readonly string[] = CURRENCY_NAMES
  const [texts, setTexts] = useState(() => wallet.map(String))

  const apply = () => {
    const next = texts.map(parseNonNegInt)
    const bad = next.findIndex((n) => n === null)
    if (bad >= 0) return setResult({ ok: false, text: `「${names[bad] ?? `第 ${bad + 1} 项`}」要填不小于 0 的整数` })
    writeGame({ ...game, wallet: next as number[] } as GameState)
    setResult({ ok: true, text: '钱包已更新' })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        {texts.map((t, i) => (
          <Field key={i} label={names[i] ?? `货币 ${i + 1}`}>
            <input
              className={inputCls}
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={t}
              onChange={(e) => setTexts((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </Field>
        ))}
      </div>
      <div>
        <button type="button" className={btnPrimaryCls} onClick={apply}>
          应用钱包
        </button>
      </div>
      <Notice result={result} />
    </div>
  )
}

export function WalletSection() {
  const game = useGame()
  const [result, setResult] = useState<Result>(null)
  const wallet = (game as unknown as { wallet?: unknown }).wallet
  if (!Array.isArray(wallet) || !wallet.every((n) => typeof n === 'number')) {
    return (
      <Section title="钱包">
        <p className="m-0 text-xs leading-relaxed text-ink-soft">钱包未接入（存档里没有 wallet）。</p>
      </Section>
    )
  }
  return (
    <Section title="钱包" hint="按低到高六个档位，都是整数；兑换规则见交易模块">
      <WalletForm key={wallet.join(',')} game={game} wallet={wallet} result={result} setResult={setResult} />
    </Section>
  )
}
