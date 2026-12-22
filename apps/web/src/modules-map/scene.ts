// 模块链图的三维外观（星空风格）：星辰配色、节点（星核 + 光晕 + 星芒 + 文字）、星座连线材质、流星光点。只依赖 three，不依赖 React。
import * as THREE from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { LinkKind, ModuleNode, Status } from './data'
import { formatPercent, nodeProbability } from './data'

/** 仙侠衬线字体（index.css 的 --font-serif-cn 在 @theme inline 里，不会生成 CSS 变量，这里写一份同样的字体栈兜底） */
export const SERIF_CN = "'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', 'STSong', 'SimSun', serif"

/** 夜空界面色（场景固定用暗色，不随亮色主题变） */
export const NIGHT = {
  /** 页面底色（星空画出来之前 / 画布外露时） */
  paper: '#05070f',
  paper2: '#0b1024',
  /** 月白文字 */
  ink: '#e8ecf8',
  inkSoft: '#97a1bd',
  line: 'rgba(170,190,240,0.16)',
  cinnabar: '#e0715a',
  gold: '#d9bd7c',
  goldBright: '#f2d894',
}

/**
 * 状态颜色（界面上用：图例、详情面板）：已实现青蓝星光、规格已定橙金星光、占位暗灰蓝、支撑层柔金。
 * 三维里的星辰另有核心色 / 光晕色，见 STAR_COLOR。
 */
export const STATUS_COLOR: Record<Status, string> = {
  done: '#7fdcff',
  spec: '#ffa04d',
  placeholder: '#7d89a3',
  support: '#ecd391',
}

/** 星辰配色：core 星核本体（带状态色）、heart 最中心一点偏白的亮心、glow 光晕；占位是没点亮的暗星 */
export const STAR_COLOR: Record<Status, { core: string; heart: string; glow: string; lit: boolean }> = {
  done: { core: '#45b8f5', heart: '#d4f1ff', glow: '#2f9cf0', lit: true },
  spec: { core: '#f58a2e', heart: '#ffe2b8', glow: '#f07a1e', lit: true },
  placeholder: { core: '#56617a', heart: '#8c96ac', glow: '#3a465e', lit: false },
  support: { core: '#d9b35a', heart: '#fff0c8', glow: '#cfa64a', lit: true },
}

/** 连线样式：流程最亮且有流星光点，影响更淡，规划中最淡、无光点；alpha 是加法混合下的不透明度，width 是世界单位粗细 */
export const LINK_STYLE: Record<LinkKind, { color: string; alpha: number; width: number; particles: number }> = {
  flow: { color: '#9ccfff', alpha: 0.5, width: 1.0, particles: 3 },
  effect: { color: '#a99ef2', alpha: 0.24, width: 0.5, particles: 0 },
  planned: { color: '#e9bf94', alpha: 0.14, width: 0.45, particles: 0 },
}

/** 连线明暗：常态 / 与聚焦节点相连（变亮、加粗）/ 其余（变暗） */
export type LinkLevel = 'normal' | 'bright' | 'dim'
export const LINK_LEVEL: Record<LinkLevel, { alpha: number; width: number }> = {
  normal: { alpha: 1, width: 1 },
  bright: { alpha: 1.5, width: 1.3 },
  dim: { alpha: 0.18, width: 1 },
}

/** 界面上画连线样例用的颜色（图例、详情面板） */
export const LINK_CSS_COLOR: Record<LinkKind, string> = {
  flow: '#9ccfff',
  effect: '#b3a8ff',
  planned: '#e9bf94',
}

/** 流星光点：头部颜色、尾迹颜色、尾长（世界单位） */
export const COMET = { head: '#f2fbff', tail: '#7cc4ff', length: 10, radius: 0.85 }

/** 层级 → 星辰半径：入口最大、子项最小 */
const RADIUS: Record<ModuleNode['layer'], number> = { entry: 6.5, event: 4.8, base: 4.2, support: 3.8, sub: 2.5 }
export const radiusOf = (n: ModuleNode): number => RADIUS[n.layer] * (n.scale ?? 1)

/** 节点各部件相对星辰半径 r 的大小：星核球（半径）、亮心、内光晕、外光晕、星芒（sprite 是直径）；星芒只给入口节点 */
const PART_SCALE = { core: 0.85, heart: 1.1, glow: 2.0, halo: 3.6, flare: 5 }

/** 呼吸脉动：外光晕缩放幅度、内光晕亮度幅度、角速度范围（弧度 / 秒，约 4–6 秒一次） */
const BREATH = { halo: 0.06, glow: 0.12, speed: [1.05, 1.5] as [number, number] }

// ---------------- 贴图（全部节点共用） ----------------

const textures = new Map<string, THREE.CanvasTexture>()

function canvasTexture(key: string, draw: (ctx: CanvasRenderingContext2D, size: number) => void): THREE.CanvasTexture {
  const hit = textures.get(key)
  if (hit) return hit
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  draw(canvas.getContext('2d')!, size)
  const tex = new THREE.CanvasTexture(canvas)
  textures.set(key, tex)
  return tex
}

/** 紧凑的内光晕 */
const glowTexture = () =>
  canvasTexture('glow', (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.18, 'rgba(255,255,255,0.75)')
    g.addColorStop(0.45, 'rgba(255,255,255,0.18)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, s, s)
  })

/** 柔和的外光晕 */
const haloTexture = () =>
  canvasTexture('halo', (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
    g.addColorStop(0, 'rgba(255,255,255,0.55)')
    g.addColorStop(0.25, 'rgba(255,255,255,0.22)')
    g.addColorStop(0.6, 'rgba(255,255,255,0.05)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, s, s)
  })

/** 十字星芒（四道细光刺） */
const flareTexture = () =>
  canvasTexture('flare', (ctx, s) => {
    const c = s / 2
    for (const horizontal of [true, false]) {
      const g = horizontal ? ctx.createLinearGradient(0, c, s, c) : ctx.createLinearGradient(c, 0, c, s)
      g.addColorStop(0, 'rgba(255,255,255,0)')
      g.addColorStop(0.5, 'rgba(255,255,255,0.9)')
      g.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = g
      if (horizontal) ctx.fillRect(0, c - 1, s, 2)
      else ctx.fillRect(c - 1, 0, 2, s)
    }
    const r = ctx.createRadialGradient(c, c, 0, c, c, s * 0.12)
    r.addColorStop(0, 'rgba(255,255,255,0.7)')
    r.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = r
    ctx.fillRect(0, 0, s, s)
  })

// ---------------- 节点 ----------------

/** 高亮状态：normal 常态，focus 被聚焦（悬停 / 选中）的节点和它的邻居，dim 其他节点 */
export type Focus = 'normal' | 'focus' | 'dim'

export const OPACITY: Record<Focus, { core: number; heart: number; glow: number; halo: number; flare: number; label: number }> = {
  normal: { core: 0.95, heart: 0.55, glow: 0.4, halo: 0.15, flare: 0.12, label: 1 },
  focus: { core: 1, heart: 0.62, glow: 0.5, halo: 0.24, flare: 0.2, label: 1 },
  dim: { core: 0.2, heart: 0.06, glow: 0.05, halo: 0.02, flare: 0.02, label: 0.22 },
}
/** 占位（没点亮的星）在上面基础上的倍率 */
const UNLIT = { core: 0.8, heart: 0.4, glow: 0.5, halo: 0.45 }

export interface NodeVisual {
  group: THREE.Group
  core: THREE.Mesh
  heart: THREE.Sprite
  glow: THREE.Sprite
  halo: THREE.Sprite
  flare: THREE.Sprite | null
  /** 固定像素大小的 HTML 标签（名字 + 概率），由 CSS2DRenderer 渲染 */
  label: CSS2DObject
  /** 标签内框：重叠时由页面按画面位置轻微错位（改它的 transform；外层 transform 归 CSS2DRenderer 管） */
  labelInner: HTMLDivElement
  focus: Focus
  lit: boolean
  /** 呼吸相位与角速度 */
  phase: number
  speed: number
  r: number
}

function sprite(map: THREE.Texture, color: string): THREE.Sprite {
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({ map, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  )
  s.raycast = () => {} // 光晕和星芒不参与命中，避免盖住旁边的节点
  return s
}

/** 由 id 得到稳定的 0–1 随机数（呼吸相位不随刷新跳变） */
function hash01(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return ((h >>> 0) % 10000) / 10000
}

/** 创建一个节点的三维对象：带状态色的星核 + 偏白的亮心 + 内外光晕 + 星芒（只有入口节点，很淡）+ 名称，有概率的再多一行概率 */
export function createNodeVisual(node: ModuleNode): NodeVisual {
  const r = radiusOf(node)
  const star = STAR_COLOR[node.status]
  const group = new THREE.Group()

  const core = new THREE.Mesh(
    new THREE.SphereGeometry(r * PART_SCALE.core, 20, 14),
    // 不写深度：让里面的亮心 sprite 能透出来
    new THREE.MeshBasicMaterial({ color: star.core, transparent: true, depthWrite: false, toneMapped: false }),
  )
  group.add(core)
  const heart = sprite(glowTexture(), star.heart)
  heart.scale.setScalar(r * PART_SCALE.heart)
  group.add(heart)

  // 比星辰大一圈的透明命中区，小节点和手机上更容易点中
  const hit = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(r * 1.7, 5.5), 12, 8),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  )
  group.add(hit)

  const glow = sprite(glowTexture(), star.glow)
  glow.scale.setScalar(r * PART_SCALE.glow)
  group.add(glow)
  const halo = sprite(haloTexture(), star.glow)
  halo.scale.setScalar(r * PART_SCALE.halo)
  group.add(halo)
  let flare: THREE.Sprite | null = null
  if (star.lit && node.layer === 'entry') {
    flare = sprite(flareTexture(), star.glow)
    flare.scale.setScalar(r * PART_SCALE.flare)
    group.add(flare)
  }

  // 标签：HTML 元素，字号固定为屏幕像素（入口 / 事件 / 基础 / 支撑 13px，子项 11px，概率 11px），放在星辰下方，不拦截鼠标
  const el = document.createElement('div')
  el.style.cssText = [
    'pointer-events:none',
    'text-align:center',
    'white-space:nowrap',
    'line-height:1.3',
    'margin-top:3px',
    'transition:opacity .2s',
    `font-family:${SERIF_CN}`,
    `color:${star.lit ? NIGHT.ink : '#b8c0d4'}`,
    // 先一圈深色描边保证可读，再叠冷色辉光
    'text-shadow:0 0 2px rgba(3,5,16,.95),0 1px 3px rgba(3,5,16,.9),0 0 8px rgba(140,180,255,.45),0 0 16px rgba(110,140,255,.25)',
  ].join(';')
  const name = document.createElement('div')
  name.textContent = node.name
  name.style.cssText = `font-size:${node.layer === 'sub' ? 11 : 13}px;font-weight:600;letter-spacing:.08em`
  // 内框：柔和的暗色底衬（径向渐隐，盖住从文字下穿过的连线），错位时平滑移动
  const inner = document.createElement('div')
  inner.style.cssText = [
    'padding:1px 8px 2px',
    'border-radius:10px',
    'background:radial-gradient(ellipse at center,rgba(4,6,18,.62) 0%,rgba(4,6,18,.38) 55%,rgba(4,6,18,0) 80%)',
    'transition:transform .35s ease-out',
    'will-change:transform',
  ].join(';')
  el.appendChild(inner)
  inner.appendChild(name)
  const p = nodeProbability(node)
  if (p) {
    const prob = document.createElement('div')
    prob.textContent = formatPercent(p.value)
    prob.style.cssText = `font-size:11px;letter-spacing:.04em;color:${NIGHT.goldBright};text-shadow:0 0 2px rgba(3,5,16,.95),0 0 8px rgba(242,200,110,.45)`
    inner.appendChild(prob)
  }
  const label = new CSS2DObject(el)
  label.center.set(0.5, 0) // 上沿对准锚点：锚点放在星辰的正下方
  label.position.y = -r * 1.3 // 放在内光晕外沿下方，不压着自己的星点
  group.add(label)

  const h = hash01(node.id)
  const v: NodeVisual = {
    group,
    core,
    heart,
    glow,
    halo,
    flare,
    label,
    labelInner: inner,
    focus: 'normal',
    lit: star.lit,
    phase: h * Math.PI * 2,
    speed: BREATH.speed[0] + (BREATH.speed[1] - BREATH.speed[0]) * hash01(node.id + '#'),
    r,
  }
  applyOpacity(v, 1)
  return v
}

/** 按当前明暗写各部件不透明度；pulse 是呼吸系数（1 = 不呼吸） */
function applyOpacity(v: NodeVisual, pulse: number): void {
  const o = OPACITY[v.focus]
  const m = v.lit ? { core: 1, heart: 1, glow: 1, halo: 1 } : UNLIT
  ;(v.core.material as THREE.MeshBasicMaterial).opacity = o.core * m.core
  ;(v.heart.material as THREE.SpriteMaterial).opacity = o.heart * m.heart
  ;(v.glow.material as THREE.SpriteMaterial).opacity = Math.min(1, o.glow * m.glow * pulse)
  ;(v.halo.material as THREE.SpriteMaterial).opacity = o.halo * m.halo
  if (v.flare) (v.flare.material as THREE.SpriteMaterial).opacity = o.flare
}

/** 设置一个节点的明暗 */
export function setFocus(v: NodeVisual, focus: Focus): void {
  v.focus = focus
  applyOpacity(v, 1)
  v.label.element.style.opacity = String(OPACITY[focus].label)
}

/** 每帧调用：呼吸脉动（外光晕轻微缩放、内光晕明暗起伏）。减少动态效果时不调用 */
export function animateNode(v: NodeVisual, timeSec: number): void {
  const s = Math.sin(timeSec * v.speed + v.phase)
  v.halo.scale.setScalar(v.r * PART_SCALE.halo * (1 + BREATH.halo * s))
  applyOpacity(v, 1 + BREATH.glow * s)
}

// ---------------- 连线与光点 ----------------

const linkMaterials = new Map<string, THREE.MeshBasicMaterial>()

/** 星座连线材质：加法混合的细光线，按类型和明暗缓存复用 */
export function linkMaterial(kind: LinkKind, level: LinkLevel): THREE.MeshBasicMaterial {
  const key = `${kind}:${level}`
  let m = linkMaterials.get(key)
  if (!m) {
    m = new THREE.MeshBasicMaterial({
      color: LINK_STYLE[kind].color,
      transparent: true,
      opacity: Math.min(1, LINK_STYLE[kind].alpha * LINK_LEVEL[level].alpha),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
    linkMaterials.set(key, m)
  }
  return m
}

export const linkWidth = (kind: LinkKind, level: LinkLevel): number => LINK_STYLE[kind].width * LINK_LEVEL[level].width

let comet: THREE.Mesh | null = null
/**
 * 流星光点的模板：亮的头 + 渐隐的锥形尾迹（顶点色从头到尾渐暗，加法混合下等于渐透明）。
 * 尾迹沿本地 -Z，头在原点；每帧把光点的 +Z 转向连线终点即可。
 */
export function cometTemplate(): THREE.Mesh {
  if (comet) return comet
  const head = new THREE.SphereGeometry(COMET.radius, 10, 8)
  const L = COMET.length
  const tail = new THREE.CylinderGeometry(COMET.radius * 0.8, 0.02, L, 8, 6, true)
  tail.rotateX(Math.PI / 2) // 圆柱轴 +Y → +Z：粗端（头侧）朝 +Z
  tail.translate(0, 0, -L / 2) // 粗端放到原点，尾巴伸向 -Z
  const headCol = new THREE.Color(COMET.head)
  const tailCol = new THREE.Color(COMET.tail)
  const paint = (g: THREE.BufferGeometry, fn: (z: number) => THREE.Color) => {
    const pos = g.getAttribute('position')
    const col = new Float32Array(pos.count * 3)
    for (let i = 0; i < pos.count; i++) {
      const c = fn(pos.getZ(i))
      col[i * 3] = c.r
      col[i * 3 + 1] = c.g
      col[i * 3 + 2] = c.b
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
  }
  paint(head, () => headCol)
  const c = new THREE.Color()
  paint(tail, (z) => {
    const t = Math.max(0, Math.min(1, 1 + z / L)) // 头 1 → 尾 0
    return c.copy(tailCol).lerp(headCol, t * t * 0.6).multiplyScalar(Math.pow(t, 1.6) * 0.9)
  })
  const geo = mergeGeometries([head, tail])!
  head.dispose()
  tail.dispose()
  comet = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  return comet
}

/** 卸载时释放共用的贴图、连线材质和流星模板 */
export function disposeSceneCache(): void {
  for (const t of textures.values()) t.dispose()
  textures.clear()
  for (const m of linkMaterials.values()) m.dispose()
  linkMaterials.clear()
  if (comet) {
    comet.geometry.dispose()
    ;(comet.material as THREE.Material).dispose()
    comet = null
  }
}
