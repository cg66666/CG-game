import { useCallback, useEffect, useRef, useState } from 'react'
import ForceGraph3D from '3d-force-graph'
import type { ForceGraph3DInstance, LinkObject } from '3d-force-graph'
import { MOUSE, Quaternion, Spherical, TOUCH, Vector2, Vector3 } from 'three'
import type { Object3D, PerspectiveCamera } from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { CameraDock, ControlHint } from './CameraDock'
import type { CamOp } from './CameraDock'
import { DetailPanel } from './DetailPanel'
import { LAYER_LABEL, LINKS, LINK_LABEL, NODES, NODE_BY_ID, STATUS_LABEL } from './data'
import type { LinkKind, ModuleLink, Status } from './data'
import {
  LAYOUT_KINDS,
  LAYOUT_LABEL,
  LAYOUT_PARAMS,
  collideForce,
  flattenForce,
  levelDistanceOf,
  levelSpread,
  orientOf,
  radialRings,
  ringForce,
  seedRadial,
} from './layout'
import type { GNode, LayoutKind, Orient } from './layout'
import {
  LINK_CSS_COLOR,
  LINK_STYLE,
  NIGHT,
  STATUS_COLOR,
  animateNode,
  cometTemplate,
  createNodeVisual,
  disposeSceneCache,
  linkMaterial,
  linkWidth,
  radiusOf,
  setFocus,
} from './scene'
import type { LinkLevel, NodeVisual } from './scene'
import { createStarfield } from './starfield'
import './styles.css'

type GLink = LinkObject<GNode> & ModuleLink & { __photonsObj?: Object3D }
type Graph = ForceGraph3DInstance<GNode, GLink>

/** 连线端点的 id（初始是字符串，力导向启动后会被替换成节点对象） */
const endId = (e: unknown): string => (typeof e === 'object' && e ? String((e as { id: unknown }).id) : String(e))

/** 每个节点相连的邻居，悬停高亮用 */
const NEIGHBORS = new Map<string, Set<string>>(NODES.map((n) => [n.id, new Set([n.id])]))
for (const l of LINKS) {
  NEIGHBORS.get(l.source)?.add(l.target)
  NEIGHBORS.get(l.target)?.add(l.source)
}

/** 子项 → 父节点（子项标签在父节点被悬停 / 选中时显示） */
const PARENT = new Map<string, string>()
for (const l of LINKS) {
  if (NODE_BY_ID.get(l.target)?.layer === 'sub' && NODE_BY_ID.get(l.source)?.layer !== 'sub') PARENT.set(l.target, l.source)
}

/** 记住上次选的布局；旧值不认识时回落到放射 */
const LAYOUT_STORAGE_KEY = 'cg-game:modules-map:layout'
function readLayout(): LayoutKind {
  try {
    const v = localStorage.getItem(LAYOUT_STORAGE_KEY)
    return LAYOUT_KINDS.includes(v as LayoutKind) ? (v as LayoutKind) : 'radial'
  } catch {
    return 'radial'
  }
}

/** 镜头离子项节点近于「全景镜头距离 × 这个比例」时，才显示子项标签；全景距离还没量到时用固定值兜底 */
const SUB_LABEL_RATIO = 0.5
const SUB_LABEL_DISTANCE = 320
/** 宽屏右侧详情面板的宽度（含边距，px）与断点；窄屏是占 58% 高度的底部抽屉 */
const PANEL_WIDTH = 332
const WIDE_BREAKPOINT = 640
const DRAWER_RATIO = 0.58

/** 默认镜头的初始距离（仰角见 LAYOUT_PARAMS）；之后由 fitView 调到节点占画面约 78% */
const CAMERA_DISTANCE = 1600
/** 全景时节点中心占画面宽高的比例（四周留白给标签、顶部工具条和底部图例） */
const FIT_FILL = 0.78
/** 适配时画面上下要让出的像素：顶部工具条 + 操作提示；底部是最下面节点的名字，窄屏还有图例 */
const FIT_TOP_PX = 92
const FIT_BOTTOM_PX = { wide: 40, narrow: 150 }

/** 镜头控制（OrbitControls）：竖直角度限制（度）、阻尼、各项速度；缩放上下限按全景距离的倍数 */
const ORBIT = {
  minElevation: 5,
  maxElevation: 85,
  damping: 0.08,
  rotateSpeed: 0.4,
  zoomSpeed: 0.8,
  panSpeed: 0.8,
  minDistRatio: 0.05,
  maxDistRatio: 3,
}
/** 自转（默认关）：每分钟转 AUTO_ROTATE_SPEED 圈；一有操作就停，空闲 IDLE_RESUME_MS 后继续 */
const AUTO_ROTATE_SPEED = 0.5
const IDLE_RESUME_MS = 8000
/** 镜头按钮 / 键盘：单步转角、单步缩放倍率、按住时每秒转角与缩放速率、俯视 / 平视的仰角 */
const CAM_STEP = { rotateDeg: 15, keyRotateDeg: 8, tiltDeg: 5, zoom: 0.8, holdRotateDeg: 60, holdZoom: 0.7, topDeg: 80, levelDeg: 8 }
/** 单击节点：镜头保持当前距离，但限制在全景距离的这个范围内；双击拉近到这个距离（不小于全景的 minRatio） */
const CENTER_DIST_RATIO: [number, number] = [0.45, 1]
const FOCUS = { base: 140, perRadius: 14, minRatio: 0.28 }
/** 双击判定间隔（毫秒） */
const DOUBLE_CLICK_MS = 380

/** 整体辉光（UnrealBloomPass）：强度、半径、亮度阈值；窄屏 / 手机不开 */
const BLOOM = { strength: 0.55, radius: 0.35, threshold: 0.55 }
/** 布局预跑步数（同步执行，首帧就接近最终布局）与之后继续微调的时长 */
const WARMUP_TICKS = 220
const COOLDOWN_MS = 2500
/** 标签防重叠：多久算一次（毫秒）、标签间留白（px）、最大错位（px） */
const LABEL_RELAX_MS = 200
const LABEL_GAP = 4
const LABEL_MAX_SHIFT = { x: 56, y: 22 }
/** 流星光点的速度（每帧走过连线的比例） */
const PARTICLE_SPEED = 0.0055

const STATUS_ORDER: Status[] = ['done', 'spec', 'placeholder', 'support']
const KIND_ORDER: LinkKind[] = ['flow', 'effect', 'planned']
const Z_AXIS = new Vector3(0, 0, 1)
const WORLD_UP = new Vector3(0, 1, 0)
const DEG = Math.PI / 180

/** 以 center 为中心、在 +z 一侧的默认斜俯视镜头位置 */
function obliqueCamera(center: { x: number; y: number; z: number }, dist: number, elevationDeg: number) {
  const a = elevationDeg * DEG
  return { x: center.x, y: center.y + Math.sin(a) * dist, z: center.z + Math.cos(a) * dist }
}

/** 焦点在输入框等可编辑元素上时不响应快捷键 */
function isEditable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

/** 模块链图页面（#/modules）：3D 力导向图，节点是模块，连线是流程 / 影响 / 规划中的关系 */
export default function ModuleMapPage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const graphRef = useRef<Graph | null>(null)
  const visualsRef = useRef(new Map<string, NodeVisual>())
  /** 图里的节点对象：每次挂载重新克隆（避免残留上一个图实例写进去的状态），位置由力引擎写回 */
  const gNodesRef = useRef<GNode[]>([])
  const hoverRef = useRef<string | null>(null)
  const selectedRef = useRef<string | null>(null)
  const fitOnStopRef = useRef(true)
  const selectRef = useRef<(id: string | null) => void>(() => {})
  /** 自转暂停到这个时间点（performance.now() 毫秒）；有操作就往后推 */
  const pauseUntilRef = useRef(0)
  /** 全景时镜头到目标点的距离（fitView 算出）：子项标签阈值、缩放上下限、单击 / 双击的距离都按它算 */
  const fullViewDistRef = useRef(0)
  /** 上一次布局的「布局 + 横竖屏」；变了就回到该布局的默认视角 */
  const lastViewKeyRef = useRef<string | null>(null)
  /** 首次适配用瞬切（镜头还没动过，不需要过渡）；之后都平滑过渡 */
  const firstFitDoneRef = useRef(false)
  const lastClickRef = useRef({ id: '', t: 0 })

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [layout, setLayout] = useState<LayoutKind>(readLayout)
  const [showSupport, setShowSupport] = useState(true)
  const [autoRotate, setAutoRotate] = useState(false)
  const [orient, setOrient] = useState<Orient>(() => orientOf(window.innerWidth, window.innerHeight))
  const [wide, setWide] = useState(() => window.innerWidth >= WIDE_BREAKPOINT)
  const [touch] = useState(() => window.matchMedia('(pointer: coarse)').matches)
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const orientRef = useRef(orient)
  orientRef.current = orient
  const autoRotateRef = useRef(autoRotate)
  autoRotateRef.current = autoRotate

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, layout)
    } catch {
      // 隐私模式等存不了就算了，下次回落到放射
    }
  }, [layout])

  /** 有人操作：自转停下，空闲 IDLE_RESUME_MS 后继续 */
  const markInteraction = useCallback((ms = IDLE_RESUME_MS) => {
    pauseUntilRef.current = Math.max(pauseUntilRef.current, performance.now() + ms)
  }, [])

  /** 按当前聚焦（悬停优先，其次选中）刷新节点和连线的明暗 */
  const applyFocus = useCallback(() => {
    const graph = graphRef.current
    if (!graph) return
    const focusId = hoverRef.current ?? selectedRef.current
    const near = focusId ? NEIGHBORS.get(focusId) : null
    for (const [id, v] of visualsRef.current) {
      setFocus(v, !near ? 'normal' : near.has(id) ? 'focus' : 'dim')
    }
    const level = (l: GLink): LinkLevel =>
      !focusId ? 'normal' : endId(l.source) === focusId || endId(l.target) === focusId ? 'bright' : 'dim'
    // 重新设置访问器会让库重建连线和光点
    graph
      .linkMaterial((l) => linkMaterial(l.kind, level(l)))
      .linkWidth((l) => linkWidth(l.kind, level(l)))
      .linkDirectionalParticles((l) => (level(l) === 'dim' ? 0 : LINK_STYLE[l.kind].particles))
  }, [])

  /**
   * 全图适配画面：只按当前显示的节点中心算（不含光晕、标签、星空），让它们落在画面约 78% 的范围内并居中。
   * reorient 为真时回到当前布局的默认斜俯视角（方位在 +z 一侧），否则保持当前观察方向。
   */
  const fitView = useCallback(
    (reorient: boolean, transitionMs?: number) => {
      const graph = graphRef.current
      const el = containerRef.current
      if (!graph || !el) return
      const shown = graph.graphData().nodes.filter((n) => n.x !== undefined && Number.isFinite(n.x))
      if (!shown.length) return
      const lo = new Vector3(Infinity, Infinity, Infinity)
      const hi = new Vector3(-Infinity, -Infinity, -Infinity)
      const v = new Vector3()
      for (const n of shown) {
        v.set(n.x ?? 0, n.y ?? 0, n.z ?? 0)
        lo.min(v)
        hi.max(v)
      }
      const c = lo.clone().add(hi).multiplyScalar(0.5)
      const cam = graph.camera() as PerspectiveCamera
      const controls = graph.controls() as OrbitControls
      const elevation = LAYOUT_PARAMS[layoutRef.current][orientRef.current].elevation * DEG
      const forward = reorient ? new Vector3(0, -Math.sin(elevation), -Math.cos(elevation)) : cam.getWorldDirection(new Vector3())
      const right = new Vector3().crossVectors(forward, WORLD_UP).normalize()
      const up = new Vector3().crossVectors(right, forward).normalize()
      // 竖直方向可用范围（NDC -1~1）：扣掉顶部工具条和底部图例；半高不超过 FIT_FILL，中心随可用范围上下偏
      const h = Math.max(1, el.clientHeight)
      const yHi = 1 - (2 * FIT_TOP_PX) / h
      const yLo = -1 + (2 * (el.clientWidth >= WIDE_BREAKPOINT ? FIT_BOTTOM_PX.wide : FIT_BOTTOM_PX.narrow)) / h
      const halfV = Math.max(0.3, Math.min(FIT_FILL, (yHi - yLo) / 2))
      const midV = Math.max(yLo + halfV, Math.min(yHi - halfV, 0))
      const tanFov = Math.tan((cam.fov * Math.PI) / 360)
      const tanV = tanFov * halfV
      const tanH = tanFov * FIT_FILL * (el.clientWidth / h)
      const fitDist = () => {
        let d = 60
        for (const n of shown) {
          v.set(n.x ?? 0, n.y ?? 0, n.z ?? 0).sub(c)
          const depth = v.dot(forward)
          d = Math.max(d, Math.abs(v.dot(up)) / tanV - depth, Math.abs(v.dot(right)) / tanH - depth)
        }
        return d
      }
      let dist = fitDist()
      // 斜俯视 + 纵深下，三维包围盒中心投影后不在画面中心：按投影后的上下、左右边界把目标点挪正，再重算距离
      for (let iter = 0; iter < 3; iter++) {
        let uMin = Infinity
        let uMax = -Infinity
        let rMin = Infinity
        let rMax = -Infinity
        for (const n of shown) {
          v.set(n.x ?? 0, n.y ?? 0, n.z ?? 0).sub(c)
          const z = dist + v.dot(forward)
          const u = v.dot(up) / z
          const r = v.dot(right) / z
          uMin = Math.min(uMin, u)
          uMax = Math.max(uMax, u)
          rMin = Math.min(rMin, r)
          rMax = Math.max(rMax, r)
        }
        c.addScaledVector(up, ((uMin + uMax) / 2) * dist).addScaledVector(right, ((rMin + rMax) / 2) * dist)
        dist = fitDist()
      }
      // 内容要落在 midV 处：目标点反向挪开
      c.addScaledVector(up, -midV * tanFov * dist)
      const pos = c.clone().addScaledVector(forward, -dist)
      // 缩放上下限跟着全景距离走（过渡途中不能被上限卡住）
      controls.minDistance = Math.max(20, dist * ORBIT.minDistRatio)
      controls.maxDistance = Math.max(dist * ORBIT.maxDistRatio, cam.position.distanceTo(controls.target) * 1.05)
      const ms = transitionMs ?? 700
      markInteraction(ms + 300) // 镜头过渡期间不自转，免得两边抢镜头
      graph.cameraPosition({ x: pos.x, y: pos.y, z: pos.z }, { x: c.x, y: c.y, z: c.z }, ms)
      if (!ms) {
        // 瞬切：库只改了 controls.target，朝向要等下一帧；这里立刻转过去，首帧就是最终视角
        cam.lookAt(c)
        cam.updateMatrixWorld()
      }
      fullViewDistRef.current = dist
    },
    [markInteraction],
  )

  /**
   * 镜头移向某个节点（约 0.9 秒）。zoom 为假（单击）：保持当前距离（限制在全景距离的 45%–100%），能看到周围模块；
   * zoom 为真（双击）：拉近到能看清它和相邻节点。详情面板会盖住的那一块，把目标点偏开。
   */
  const moveTo = useCallback((id: string, zoom: boolean) => {
    const graph = graphRef.current
    const el = containerRef.current
    const node = gNodesRef.current.find((n) => n.id === id)
    if (!graph || !el || !node) return
    const cam = graph.camera() as PerspectiveCamera
    const controls = graph.controls() as OrbitControls
    const dir = cam.position.clone().sub(controls.target)
    const cur = dir.length() || 1
    if (dir.lengthSq() < 1) dir.set(0, 0, 1)
    dir.normalize()
    const full = fullViewDistRef.current || cur
    const dist = zoom
      ? Math.min(cur, Math.max(FOCUS.base + radiusOf(node) * FOCUS.perRadius, full * FOCUS.minRatio))
      : Math.min(full * CENTER_DIST_RATIO[1], Math.max(full * CENTER_DIST_RATIO[0], cur))
    const worldPerPx = (2 * Math.tan((cam.fov * Math.PI) / 360) * dist) / Math.max(1, el.clientHeight)
    const look = new Vector3(node.x ?? 0, node.y ?? 0, node.z ?? 0)
    cam.updateMatrixWorld()
    if (el.clientWidth >= WIDE_BREAKPOINT) {
      // 右侧面板盖住右边 PANEL_WIDTH：目标点往右偏半个面板宽，节点就落在剩余区域的中间
      look.addScaledVector(new Vector3().setFromMatrixColumn(cam.matrixWorld, 0), (PANEL_WIDTH / 2) * worldPerPx)
    } else {
      // 底部抽屉盖住下面 58%：目标点往下偏，节点落在上半屏中间
      look.addScaledVector(new Vector3().setFromMatrixColumn(cam.matrixWorld, 1), -((el.clientHeight * DRAWER_RATIO) / 2) * worldPerPx)
    }
    const pos = look.clone().addScaledVector(dir, dist)
    graph.cameraPosition({ x: pos.x, y: pos.y, z: pos.z }, { x: look.x, y: look.y, z: look.z }, 900)
  }, [])

  /** 选中一个节点（或取消）：更新面板、高亮；选中时镜头平移过去（不拉近） */
  const select = useCallback(
    (id: string | null) => {
      selectedRef.current = id
      setSelectedId(id)
      markInteraction()
      applyFocus()
      if (id) moveTo(id, false)
    },
    [applyFocus, moveTo, markInteraction],
  )
  selectRef.current = select

  /** 单击选中；同一节点双击才拉近聚焦 */
  const onNodeClick = useCallback(
    (id: string) => {
      const now = performance.now()
      const last = lastClickRef.current
      if (last.id === id && now - last.t < DOUBLE_CLICK_MS) {
        lastClickRef.current = { id: '', t: 0 }
        if (selectedRef.current !== id) select(id)
        moveTo(id, true)
        return
      }
      lastClickRef.current = { id, t: now }
      select(id)
    },
    [moveTo, select],
  )
  const onNodeClickRef = useRef(onNodeClick)
  onNodeClickRef.current = onNodeClick

  const resetView = useCallback(() => {
    selectRef.current(null)
    fitView(true)
  }, [fitView])

  /** 绕目标点改镜头的球坐标（方位、仰角、距离），限制在 OrbitControls 的范围内；ms 为 0 立即生效 */
  const orbit = useCallback(
    (mutate: (s: Spherical) => void, ms = 0) => {
      const graph = graphRef.current
      if (!graph) return
      const cam = graph.camera() as PerspectiveCamera
      const controls = graph.controls() as OrbitControls
      const target = controls.target.clone()
      const s = new Spherical().setFromVector3(cam.position.clone().sub(target))
      mutate(s)
      s.phi = Math.min(controls.maxPolarAngle, Math.max(controls.minPolarAngle, s.phi))
      s.radius = Math.min(controls.maxDistance, Math.max(controls.minDistance, s.radius))
      s.makeSafe()
      const pos = target.clone().add(new Vector3().setFromSpherical(s))
      markInteraction()
      if (ms) {
        graph.cameraPosition({ x: pos.x, y: pos.y, z: pos.z }, { x: target.x, y: target.y, z: target.z }, ms)
      } else {
        cam.position.copy(pos)
        cam.lookAt(target)
      }
    },
    [markInteraction],
  )

  /** 镜头按钮 / 键盘的动作；dt 为 null 是单步，否则是按住时这一帧的秒数 */
  const camAction = useCallback(
    (op: CamOp, dt: number | null) => {
      const rot = (sign: number) => (dt === null ? CAM_STEP.rotateDeg : CAM_STEP.holdRotateDeg * dt) * DEG * sign
      const zoom = (sign: number) => (dt === null ? Math.pow(CAM_STEP.zoom, sign) : Math.exp(-CAM_STEP.holdZoom * dt * sign))
      switch (op) {
        case 'zoomIn':
          orbit((s) => (s.radius *= zoom(1)))
          break
        case 'zoomOut':
          orbit((s) => (s.radius *= zoom(-1)))
          break
        case 'left':
          orbit((s) => (s.theta -= rot(1)))
          break
        case 'right':
          orbit((s) => (s.theta += rot(1)))
          break
        case 'top':
          orbit((s) => (s.phi = (90 - CAM_STEP.topDeg) * DEG), 600)
          break
        case 'level':
          orbit((s) => (s.phi = (90 - CAM_STEP.levelDeg) * DEG), 600)
          break
        case 'reset':
          resetView()
          break
      }
    },
    [orbit, resetView],
  )

  // 创建 / 销毁图实例
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const visuals = visualsRef.current
    visuals.clear()
    const nodes: GNode[] = NODES.map((n) => ({ ...n }))
    gNodesRef.current = nodes

    // 窄屏 / 触屏：星点减半、不开辉光；减少动态效果：不闪烁、不呼吸、不自转
    const lowPower = el.clientWidth < WIDE_BREAKPOINT || window.matchMedia('(pointer: coarse)').matches
    const animated = !window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // 名字用 CSS2DRenderer 画成固定像素大小的 HTML 标签（three-spritetext 的字会随镜头缩小，全景下读不出）
    const css2d = new CSS2DRenderer()
    css2d.domElement.style.pointerEvents = 'none'

    const graph = new ForceGraph3D(el, { controlType: 'orbit', extraRenderers: [css2d] }) as unknown as Graph
    graphRef.current = graph
    graph
      .width(el.clientWidth)
      .height(el.clientHeight)
      .backgroundColor(NIGHT.paper)
      .showNavInfo(false)
      .enableNodeDrag(false)
      .nodeId('id')
      .nodeLabel('')
      .nodeThreeObject((n) => {
        const v = createNodeVisual(n)
        visuals.set(String(n.id), v)
        return v.group
      })
      .nodeThreeObjectExtend(false)
      .linkOpacity(1)
      .linkMaterial((l) => linkMaterial(l.kind, 'normal'))
      .linkWidth((l) => linkWidth(l.kind, 'normal'))
      .linkDirectionalParticles((l) => LINK_STYLE[l.kind].particles)
      .linkDirectionalParticleSpeed(PARTICLE_SPEED)
      .linkDirectionalParticleThreeObject(cometTemplate())
      .onDagError((ids) => console.warn('[modules-map] 连线有环，分层布局可能异常：', ids))
      .cooldownTime(COOLDOWN_MS)
      .onNodeHover((n) => {
        hoverRef.current = n ? String(n.id) : null
        el.style.cursor = n ? 'pointer' : ''
        applyFocus()
      })
      .onNodeClick((n) => onNodeClickRef.current(String(n.id)))
      .onBackgroundClick(() => selectRef.current(null))
      .onEngineStop(() => {
        if (!fitOnStopRef.current) return
        fitOnStopRef.current = false
        fitView(false, 700) // 预跑后布局已接近最终，这里只做一次小幅平滑修正
      })

    // 镜头控制：左键旋转、右键 / Shift+左键平移、滚轮朝鼠标处缩放；单指旋转、双指捏合缩放 + 平移；竖直角度限制、带阻尼
    const controls = graph.controls() as OrbitControls
    controls.enableDamping = true
    controls.dampingFactor = ORBIT.damping
    controls.rotateSpeed = ORBIT.rotateSpeed
    controls.zoomSpeed = ORBIT.zoomSpeed
    controls.panSpeed = ORBIT.panSpeed
    controls.screenSpacePanning = true
    controls.zoomToCursor = true
    controls.minPolarAngle = (90 - ORBIT.maxElevation) * DEG
    controls.maxPolarAngle = (90 - ORBIT.minElevation) * DEG
    controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }
    controls.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }
    controls.autoRotate = false
    controls.autoRotateSpeed = AUTO_ROTATE_SPEED
    const onControlStart = () => markInteraction()
    controls.addEventListener('start', onControlStart)

    // 默认斜俯视角。图还没初始化，cameraPosition() 会被库忽略，直接设相机
    {
      const cam0 = graph.camera()
      const p0 = obliqueCamera({ x: 0, y: 0, z: 0 }, CAMERA_DISTANCE, LAYOUT_PARAMS[layoutRef.current][orientRef.current].elevation)
      cam0.position.set(p0.x, p0.y, p0.z)
      cam0.up.set(0, 1, 0)
      cam0.lookAt(0, 0, 0)
      controls.target.set(0, 0, 0)
    }

    // 整体辉光：RenderPass → UnrealBloomPass → OutputPass（OutputPass 负责转 sRGB，加了中间 pass 后必须有）
    const renderer = graph.renderer()
    const composer = graph.postProcessingComposer()
    let bloom: UnrealBloomPass | null = null
    let output: OutputPass | null = null
    if (!lowPower) {
      const pr = renderer.getPixelRatio()
      bloom = new UnrealBloomPass(new Vector2(el.clientWidth * pr, el.clientHeight * pr), BLOOM.strength, BLOOM.radius, BLOOM.threshold)
      output = new OutputPass()
      composer.addPass(bloom)
      composer.addPass(output)
    }

    const sky = createStarfield({ lowPower, animated, pixelRatio: renderer.getPixelRatio() })
    graph.scene().add(sky.group)

    // 每帧：自转开关、星空视差与闪烁、星辰呼吸、流星朝向、子项标签显隐、标签防重叠
    const cam = graph.camera() as PerspectiveCamera
    const p = new Vector3()
    const dir = new Vector3()
    const q = new Quaternion()
    let raf = 0
    const frame = () => {
      raf = requestAnimationFrame(frame)
      const now = performance.now()
      const t = now / 1000

      // 自转：开关打开、没选中、没悬停、空闲够久时才转（OrbitControls 自带，按帧间隔计速）
      const spin = autoRotateRef.current && animated && !selectedRef.current && !hoverRef.current && now > pauseUntilRef.current
      if (controls.autoRotate !== spin) controls.autoRotate = spin

      sky.update(cam, t)
      if (animated) for (const v of visuals.values()) animateNode(v, t)

      // 流星光点：把尾迹（本地 -Z）摆到连线反方向，头朝终点
      for (const l of graph.graphData().links) {
        const ph = l.__photonsObj
        if (!ph || !ph.children.length) continue
        const s = l.source as unknown
        const e = l.target as unknown
        if (typeof s !== 'object' || typeof e !== 'object' || !s || !e) continue
        const a = s as GNode
        const b = e as GNode
        dir.set((b.x ?? 0) - (a.x ?? 0), (b.y ?? 0) - (a.y ?? 0), (b.z ?? 0) - (a.z ?? 0))
        if (dir.lengthSq() < 1e-6) continue
        q.setFromUnitVectors(Z_AXIS, dir.normalize())
        for (const c of ph.children) c.quaternion.copy(q)
      }

      // 子项标签：镜头拉近，或它自己 / 它的父节点被悬停、选中时才显示；其他节点的标签一直显示
      const focusId = hoverRef.current ?? selectedRef.current
      const subLabelDist = fullViewDistRef.current > 0 ? fullViewDistRef.current * SUB_LABEL_RATIO : SUB_LABEL_DISTANCE
      for (const n of nodes) {
        if (n.layer !== 'sub' || n.x === undefined) continue
        const v = visuals.get(n.id)
        if (!v) continue
        const near = p.set(n.x, n.y ?? 0, n.z ?? 0).distanceTo(cam.position) < subLabelDist
        const show = near || focusId === n.id || (focusId !== null && PARENT.get(n.id) === focusId)
        if (v.label.visible !== show) v.label.visible = show
      }

      if (now - lastRelax > LABEL_RELAX_MS) {
        lastRelax = now
        relaxLabels()
      }
    }

    // 标签防重叠：按画面位置检查可见标签，重叠的两个沿重叠较小的方向各让一半（内框 translate，带过渡），位移有上限
    const labelSize = new Map<string, { w: number; h: number }>()
    const lastShift = new Map<string, string>()
    const ndc = new Vector3()
    let lastRelax = 0
    const relaxLabels = () => {
      const W = el.clientWidth
      const H = el.clientHeight
      const boxes: Array<{ id: string; inner: HTMLDivElement; x: number; y: number; w: number; h: number; ox: number; oy: number }> = []
      for (const n of graph.graphData().nodes) {
        const v = visuals.get(n.id)
        if (!v || !v.label.visible || n.x === undefined) continue
        ndc.set(n.x, (n.y ?? 0) + v.label.position.y, n.z ?? 0).project(cam)
        if (ndc.z < -1 || ndc.z > 1) continue
        let size = labelSize.get(n.id)
        if (!size) {
          // 量一次文字区域（扣掉底衬的左右留白），文字不变就一直用
          const w = v.labelInner.offsetWidth - 12
          const h = v.labelInner.offsetHeight - 2
          if (w <= 0) continue
          size = { w, h }
          labelSize.set(n.id, size)
        }
        const cx = ((ndc.x + 1) / 2) * W
        boxes.push({ id: n.id, inner: v.labelInner, x: cx - size.w / 2, y: ((1 - ndc.y) / 2) * H + 4, w: size.w, h: size.h, ox: 0, oy: 0 })
      }
      for (let iter = 0; iter < 12; iter++) {
        let moved = false
        for (let i = 0; i < boxes.length; i++) {
          const a = boxes[i]!
          for (let j = i + 1; j < boxes.length; j++) {
            const b = boxes[j]!
            const ax = a.x + a.ox
            const ay = a.y + a.oy
            const bx = b.x + b.ox
            const by = b.y + b.oy
            const overX = Math.min(ax + a.w, bx + b.w) - Math.max(ax, bx) + LABEL_GAP
            const overY = Math.min(ay + a.h, by + b.h) - Math.max(ay, by) + LABEL_GAP
            if (overX <= 0 || overY <= 0) continue
            moved = true
            if (overX < overY * 1.6) {
              const d = (overX / 2) * (ax + a.w / 2 <= bx + b.w / 2 ? 1 : -1)
              a.ox -= d
              b.ox += d
            } else {
              const d = (overY / 2) * (ay + a.h / 2 <= by + b.h / 2 ? 1 : -1)
              a.oy -= d
              b.oy += d
            }
          }
        }
        for (const b of boxes) {
          b.ox = Math.max(-LABEL_MAX_SHIFT.x, Math.min(LABEL_MAX_SHIFT.x, b.ox))
          b.oy = Math.max(-LABEL_MAX_SHIFT.y, Math.min(LABEL_MAX_SHIFT.y, b.oy))
        }
        if (!moved) break
      }
      for (const b of boxes) {
        const tf = Math.abs(b.ox) < 0.5 && Math.abs(b.oy) < 0.5 ? '' : `translate(${b.ox.toFixed(1)}px,${b.oy.toFixed(1)}px)`
        if (lastShift.get(b.id) === tf) continue
        lastShift.set(b.id, tf)
        if (!animated) b.inner.style.transition = 'none'
        b.inner.style.transform = tf
      }
    }
    raf = requestAnimationFrame(frame)

    // 滚轮、触摸也算操作（拖拽由 controls 的 start 事件捕获）；首次进入先等几秒
    pauseUntilRef.current = performance.now() + 3000
    const onInteract = () => markInteraction()
    el.addEventListener('wheel', onInteract, { passive: true })
    el.addEventListener('touchstart', onInteract, { passive: true })

    const ro = new ResizeObserver(() => {
      graph.width(el.clientWidth).height(el.clientHeight)
      setOrient(orientOf(el.clientWidth, el.clientHeight))
      setWide(el.clientWidth >= WIDE_BREAKPOINT)
    })
    ro.observe(el)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('wheel', onInteract)
      el.removeEventListener('touchstart', onInteract)
      controls.removeEventListener('start', onControlStart)
      graph.scene().remove(sky.group)
      sky.dispose()
      if (bloom) {
        composer.removePass(bloom)
        bloom.dispose()
      }
      if (output) {
        composer.removePass(output)
        output.dispose()
      }
      // 把 CSS2D 标签的 DOM 一起清掉
      for (const v of visuals.values()) {
        v.label.removeFromParent()
        v.label.element.remove()
      }
      visuals.clear()
      css2d.domElement.remove()
      graph._destructor()
      disposeSceneCache()
      graphRef.current = null
    }
  }, [applyFocus, fitView, markInteraction])

  // 布局 / 显示支撑层 / 横竖屏变化：重设数据、力和布局
  useEffect(() => {
    const graph = graphRef.current
    if (!graph) return
    const nodes = gNodesRef.current.filter((n) => showSupport || n.layer !== 'support')
    const ids = new Set(nodes.map((n) => n.id))
    const links: GLink[] = LINKS.filter((l) => ids.has(l.source) && ids.has(l.target)).map((l) => ({ ...l }))
    const p = LAYOUT_PARAMS[layout][orient]
    const host = containerRef.current
    const aspect = host ? host.clientWidth / Math.max(1, host.clientHeight) : 1
    graph.d3Force('charge')?.strength?.(p.charge)
    const linkF = graph.d3Force('link') as unknown as { distance: (d: number) => void; strength: (s?: unknown) => unknown } | undefined
    linkF?.distance(p.linkDistance)
    // 连线力强度：放射布局调弱；其他布局按端点度数算
    if (linkF) {
      // 与库默认一致：1 / 两端较小的度数（自己算，不借用库内部的计数）
      const degree = new Map<string, number>()
      for (const l of links) {
        degree.set(l.source as string, (degree.get(l.source as string) ?? 0) + 1)
        degree.set(l.target as string, (degree.get(l.target as string) ?? 0) + 1)
      }
      linkF.strength(
        p.linkStrength ?? ((l: GLink) => 1 / Math.max(1, Math.min(degree.get(endId(l.source)) ?? 1, degree.get(endId(l.target)) ?? 1))),
      )
    }
    graph.d3Force('collide', collideForce(p.gap, p.subGap) as never)
    graph.d3Force('flatten', flattenForce(p.flattenAxis ?? (layout === 'radial' ? 'y' : 'z'), p.flatten) as never)
    graph.d3Force('levelSpread', (layout === 'layered' ? levelSpread(p.sepX ?? 160, p.sepZ ?? 0, p.subScale ?? 0.5, p.elevation) : null) as never)
    if (layout === 'radial') {
      // 放射：自定义圈层力（不用 dagMode 'radialout'：它会把没有入边的支撑层也当根放到中心），先按圈摆好再细调
      const rings = radialRings(nodes, links)
      const anchors = seedRadial(nodes, links, rings, p.ringR ?? 160, p.ringAspect ?? 1)
      graph.d3Force('rings', ringForce(rings, p.ringR ?? 160, p.ringStrength ?? 0.3, anchors, p.anchorStrength ?? 0.08, p.ringAspect ?? 1) as never)
    } else {
      graph.d3Force('rings', null as never)
      // 放射布局固定过圈心，换布局时解开（分层布局的 fy 由库按层重新设）
      for (const n of nodes) n.fx = n.fy = n.fz = undefined
    }
    if (layout === 'layered') graph.dagLevelDistance(levelDistanceOf(p, aspect))
    // dagMode 的类型不含「关闭」，库里 falsy 即关闭
    graph.dagMode((layout === 'layered' ? 'td' : null) as unknown as 'td')
    // 预跑：库在处理数据时同步跑完 WARMUP_TICKS 步，首帧就接近最终布局
    graph.warmupTicks(WARMUP_TICKS)
    const before = new Map(nodes.map((n) => [n.id, n.x]))
    graph.graphData({ nodes, links })
    graph.d3ReheatSimulation()
    fitOnStopRef.current = true
    // 换了布局或横竖屏（含首次）：回到该布局的默认斜视角；只切支撑层则保持当前观察方向
    const viewKey = `${layout}|${orient}`
    const reorient = lastViewKeyRef.current !== viewKey
    lastViewKeyRef.current = viewKey
    // 库处理数据（含预跑）是异步的：轮询到节点的三维对象都挂上、位置已被预跑改写（两者在同一次同步处理里完成）就适配；
    // 首次瞬切，之后平滑过渡；布局停下（onEngineStop）再小幅修正一次
    let t = 0
    let tries = 0
    const fitWhenReady = () => {
      const ready =
        nodes.every((n) => (n as { __threeObj?: unknown }).__threeObj) && nodes.some((n) => n.x !== before.get(n.id))
      if (!ready && ++tries < 60) {
        t = window.setTimeout(fitWhenReady, 30)
        return
      }
      fitView(reorient, firstFitDoneRef.current ? 700 : 0)
      firstFitDoneRef.current = true
    }
    t = window.setTimeout(fitWhenReady, 30)
    if (!showSupport && selectedRef.current && !ids.has(selectedRef.current)) selectRef.current(null)
    else applyFocus()
    return () => window.clearTimeout(t)
  }, [layout, showSupport, orient, applyFocus, fitView])

  // 键盘：方向键旋转 / 俯仰，+ / - 缩放，R 重置，Esc 关闭详情（焦点在输入框时不响应）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target)) return
      let handled = true
      // 小键盘和不同键盘布局：按物理键位兜底
      const key = e.code === 'NumpadAdd' ? '+' : e.code === 'NumpadSubtract' || e.code === 'Minus' ? '-' : e.code === 'Equal' && !e.key ? '=' : e.key
      switch (key) {
        case 'Escape':
          selectRef.current(null)
          break
        case 'ArrowLeft':
          orbit((s) => (s.theta -= CAM_STEP.keyRotateDeg * DEG))
          break
        case 'ArrowRight':
          orbit((s) => (s.theta += CAM_STEP.keyRotateDeg * DEG))
          break
        case 'ArrowUp':
          orbit((s) => (s.phi -= CAM_STEP.tiltDeg * DEG))
          break
        case 'ArrowDown':
          orbit((s) => (s.phi += CAM_STEP.tiltDeg * DEG))
          break
        case '+':
        case '=':
          camAction('zoomIn', null)
          break
        case '-':
        case '_':
          camAction('zoomOut', null)
          break
        case 'r':
        case 'R':
          resetView()
          break
        default:
          handled = false
      }
      if (handled && e.key !== 'Escape') e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [orbit, camAction, resetView])

  const selected = selectedId ? NODE_BY_ID.get(selectedId) : undefined

  const btn = 'mm-btn inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm whitespace-nowrap'

  return (
    // 场景固定用暗色：在这个子树里覆盖主题变量，tailwind 的 bg-paper / text-ink 等都取暗色值
    <main
      className="mm-root relative h-full w-full overflow-hidden"
      style={
        {
          '--paper': NIGHT.paper,
          '--paper-2': NIGHT.paper2,
          '--ink': NIGHT.ink,
          '--ink-soft': NIGHT.inkSoft,
          '--line': NIGHT.line,
          '--cinnabar': NIGHT.cinnabar,
          '--gold': NIGHT.gold,
          colorScheme: 'dark',
        } as React.CSSProperties
      }
    >
      {/* isolation：CSS2DRenderer 会给每个标签写 z-index（按远近排序），关进这个容器自己的层叠上下文，工具条、图例、详情面板才能盖住标签 */}
      <div ref={containerRef} className="absolute inset-0" style={{ touchAction: 'none', isolation: 'isolate' }} />

      <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-2 overflow-x-auto p-2">
        <a href="#/" className={`${btn} no-underline`}>
          ← 返回游戏
        </a>
        <span className="mm-title shrink-0 px-1.5 text-base tracking-[0.3em]">模块链图</span>
        <div role="group" aria-label="布局" className="mm-seg flex shrink-0">
          {LAYOUT_KINDS.map((id, i) => (
            <button
              key={id}
              type="button"
              aria-pressed={layout === id}
              onClick={() => setLayout(id)}
              className={`${btn} ${i === 0 ? 'rounded-r-none' : i === LAYOUT_KINDS.length - 1 ? 'rounded-l-none' : 'rounded-none'}`}
            >
              {LAYOUT_LABEL[id]}
            </button>
          ))}
        </div>
        <button type="button" aria-pressed={showSupport} onClick={() => setShowSupport((v) => !v)} className={btn}>
          <span aria-hidden>{showSupport ? '✦' : '✧'}</span>显示支撑层
        </button>
        <button
          type="button"
          aria-pressed={autoRotate}
          onClick={() => {
            setAutoRotate((v) => !v)
            pauseUntilRef.current = 0 // 打开后立刻开始转
          }}
          className={btn}
        >
          <span aria-hidden>⟳</span>自转
        </button>
        <button type="button" onClick={resetView} className={btn}>
          重置视角
        </button>
      </div>

      <ControlHint touch={touch || !wide} hidden={!wide && !!selected} />

      <div className={`mm-glass pointer-events-none absolute bottom-3 left-3 z-10 rounded-xl p-2.5 text-xs ${selected ? 'max-sm:hidden' : ''}`}>
        <ul className="m-0 mb-1.5 flex list-none flex-wrap gap-x-3 gap-y-1 p-0">
          {STATUS_ORDER.map((s) => (
            <li key={s} className="flex items-center gap-1.5">
              <span
                className="mm-dot size-2.5"
                style={{
                  background: `radial-gradient(circle, #fff 0 22%, ${STATUS_COLOR[s]} 55%)`,
                  boxShadow: s === 'placeholder' ? 'none' : `0 0 7px ${STATUS_COLOR[s]}`,
                  opacity: s === 'placeholder' ? 0.75 : 1,
                }}
              />
              {STATUS_LABEL[s]}
            </li>
          ))}
        </ul>
        <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0">
          {KIND_ORDER.map((k) => (
            <li key={k} className="flex items-center gap-1.5">
              <span
                className="inline-block w-5"
                style={
                  k === 'flow'
                    ? // 流程：带流星头的亮线
                      { height: 2, background: `linear-gradient(90deg, transparent, ${LINK_CSS_COLOR[k]} 55%, #fff)`, boxShadow: `0 0 6px ${LINK_CSS_COLOR[k]}` }
                    : { borderTop: `1px ${k === 'planned' ? 'dashed' : 'solid'} ${LINK_CSS_COLOR[k]}`, opacity: k === 'effect' ? 0.75 : 0.55 }
                }
              />
              {LINK_LABEL[k]}
            </li>
          ))}
        </ul>
        <p className="mm-soft m-0 mt-1.5">大小：{(['entry', 'event', 'base', 'sub'] as const).map((l) => LAYER_LABEL[l]).join(' > ')}</p>
      </div>

      <CameraDock action={camAction} right={wide && selected ? PANEL_WIDTH + 12 : 12} hidden={!wide && !!selected} />

      {selected && (
        <DetailPanel key={selected.id} node={selected} showSupport={showSupport} onSelect={select} onClose={() => select(null)} />
      )}
    </main>
  )
}
