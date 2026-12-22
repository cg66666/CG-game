// 交际提示词的关联检查（见 docs/social.md「与境界、地图数据的关联」）。
// 提示词用变量引用境界描述和地图层级，但正文写法仍可能随它们过时：frontmatter 的 synced 记着写提示词时的指纹，
// 数据一改，texts.test.ts 就会失败，提示重读并按需改写提示词。
import { hashSeed } from '../../random'
import { MAP_SCALES } from '../map'
import { REALMS } from '../realm'

/** 按 REALMS（id、order、name、description、flags）与 MAP_SCALES（name、span、naming）算出的指纹（8 位十六进制） */
export function socialPromptFingerprint(): string {
  const source = JSON.stringify({
    realms: REALMS.map((r) => [r.id, r.order, r.name, r.description, Object.entries(r.flags).sort(([a], [b]) => a.localeCompare(b))]),
    mapScales: MAP_SCALES.map((s) => [s.name, s.span, s.naming]),
  })
  return hashSeed(source).toString(16).padStart(8, '0')
}
