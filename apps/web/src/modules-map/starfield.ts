// 模块链图的夜空：天穹（深靛底色 + 银河带 + 星云，着色器生成）与三层远近视差的星场。只依赖 three，不参与命中。
import * as THREE from 'three'

/** 天穹半径（跟随镜头，始终包住镜头） */
const DOME_RADIUS = 9000

/** 三层星场：越近的层越少、越大、越亮，跟随镜头的比例越小（视差越明显） */
interface LayerDef {
  radius: number
  /** 桌面星点数；窄屏 / 低功耗取 lowCount */
  count: number
  lowCount: number
  /** 视觉直径范围（CSS 像素） */
  size: [number, number]
  /** 亮度范围 */
  bright: [number, number]
  /** 中心跟随镜头位置的比例：1 = 完全跟随（无限远），越小越近、视差越大 */
  follow: number
  /** 集中在银河带附近的星点比例 */
  bandShare: number
}
export const STAR_LAYERS: LayerDef[] = [
  { radius: 5200, count: 2400, lowCount: 1100, size: [0.7, 1.6], bright: [0.25, 0.75], follow: 1, bandShare: 0.4 },
  { radius: 2700, count: 1300, lowCount: 600, size: [0.9, 2.2], bright: [0.35, 0.9], follow: 0.94, bandShare: 0.25 },
  { radius: 1500, count: 380, lowCount: 180, size: [1.4, 3.2], bright: [0.55, 1], follow: 0.85, bandShare: 0.1 },
]

/** 星色（sRGB）：偏白占多数，偏蓝次之，少量偏金 */
const STAR_TINTS: Array<[string, number]> = [
  ['#f4f6ff', 0.46],
  ['#dfe8ff', 0.16],
  ['#a9c2ff', 0.24],
  ['#ffe3ae', 0.09],
  ['#ffc982', 0.05],
]
/** 会闪烁的星点比例、闪烁角速度范围（弧度 / 秒） */
const TWINKLE_SHARE = 0.32
const TWINKLE_SPEED: [number, number] = [0.6, 2.2]

/** 银河带所在大圆的法线（倾斜放置，默认斜俯视角时斜穿画面） */
const BAND_NORMAL = new THREE.Vector3(0.35, 0.85, -0.4).normalize()
/** 第二团星云的方向 */
const NEBULA_DIR = new THREE.Vector3(-0.7, -0.25, -0.65).normalize()

/** 天穹配色（sRGB，传入前转线性） */
export const SKY = {
  /** 底色：远离银河处最暗的墨蓝 / 靠近银河稍亮的深靛 */
  deep: '#04060f',
  base: '#0a0f2a',
  /** 银河云雾：冷蓝为主，掺青与紫 */
  bandBlue: '#2d4fb8',
  bandTeal: '#1f8fa6',
  bandViolet: '#6a3fb5',
  /** 第二团星云：紫偏洋红 */
  nebula: '#5b2f9e',
}

const domeVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const domeFragment = /* glsl */ `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uBase;
uniform vec3 uBlue;
uniform vec3 uTeal;
uniform vec3 uViolet;
uniform vec3 uNebula;
uniform vec3 uBandNormal;
uniform vec3 uNebulaDir;
uniform float uBandStrength;
uniform float uNebulaStrength;
varying vec3 vDir;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float drift = uTime * 0.004;

  // 银河带：沿倾斜大圆的高斯带，云雾用 fbm 打散，再用细噪声挖出暗尘带
  float b = dot(d, uBandNormal);
  float band = exp(-b * b / 0.045);
  float clouds = fbm(d * 2.6 + vec3(drift, 0.0, -drift));
  float detail = fbm(d * 7.5 - vec3(0.0, drift, 0.0));
  float mist = band * smoothstep(0.32, 0.82, clouds);
  mist *= 0.55 + 0.45 * smoothstep(0.28, 0.72, detail);
  float core = exp(-b * b / 0.008) * smoothstep(0.4, 0.9, clouds) * 0.6;

  // 底色：靠近银河处是深靛，远处是更暗的墨蓝
  vec3 col = mix(uDeep, uBase, smoothstep(0.0, 1.0, exp(-b * b / 0.35)));

  // 云雾颜色：冷蓝为主，按大尺度噪声掺入青与紫
  float hueMix = fbm(d * 1.4 + vec3(5.0));
  vec3 mistCol = mix(uBlue, uTeal, smoothstep(0.45, 0.7, hueMix));
  mistCol = mix(mistCol, uViolet, smoothstep(0.5, 0.78, fbm(d * 1.9 + vec3(11.0))));
  col += mistCol * (mist + core) * uBandStrength;

  // 第二团星云：某个方向附近的一小片紫色云
  float nd = dot(d, uNebulaDir);
  float neb = smoothstep(0.78, 0.98, nd) * smoothstep(0.35, 0.8, fbm(d * 4.2 + vec3(3.0, -drift, 1.0)));
  col += uNebula * neb * uNebulaStrength;

  // 轻微抖动，避免暗部渐变出现色带
  col += (hash(d * 4000.0) - 0.5) * 0.0025;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const starVertex = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute vec2 aTwinkle;
uniform float uTime;
uniform float uPixelRatio;
uniform float uTwinkle;
varying vec3 vColor;
varying float vAlpha;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float tw = aTwinkle.y > 0.0 ? 0.5 + 0.5 * sin(uTime * aTwinkle.y + aTwinkle.x) : 1.0;
  tw = mix(1.0, 0.35 + 0.65 * tw, uTwinkle);
  vAlpha = tw;
  vColor = aColor;
  // 点精灵比星点视觉直径大 2.5 倍，外圈留给柔光
  gl_PointSize = aSize * 2.5 * uPixelRatio * (0.85 + 0.15 * tw);
}
`

const starFragment = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float core = 1.0 - smoothstep(0.22, 0.42, r);
  float glow = exp(-r * r * 9.0) * 0.55;
  float a = (core + glow) * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

const linear = (hex: string) => new THREE.Color(hex)

function pickTint(): THREE.Color {
  let x = Math.random()
  for (const [hex, w] of STAR_TINTS) {
    if ((x -= w) <= 0) return linear(hex)
  }
  return linear(STAR_TINTS[0]![0])
}

/** 球面上均匀随机的方向；inBand 时贴近银河带 */
function randomDir(out: THREE.Vector3, inBand: boolean): THREE.Vector3 {
  out.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1)
  if (out.lengthSq() < 1e-6) out.set(1, 0, 0)
  out.normalize()
  if (inBand) {
    // 去掉法线方向的大部分分量，再加一点正态抖动
    const off = out.dot(BAND_NORMAL)
    const keep = (Math.random() + Math.random() + Math.random() - 1.5) * 0.16
    out.addScaledVector(BAND_NORMAL, keep - off).normalize()
  }
  return out
}

function createLayer(def: LayerDef, lowPower: boolean, material: THREE.ShaderMaterial): THREE.Points {
  const count = lowPower ? def.lowCount : def.count
  const pos = new Float32Array(count * 3)
  const color = new Float32Array(count * 3)
  const size = new Float32Array(count)
  const tw = new Float32Array(count * 2)
  const dir = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    randomDir(dir, Math.random() < def.bandShare)
    const r = def.radius * (0.9 + Math.random() * 0.2)
    pos[i * 3] = dir.x * r
    pos[i * 3 + 1] = dir.y * r
    pos[i * 3 + 2] = dir.z * r
    // 幂律分布：绝大多数是小而暗的星，少数大而亮
    const k = Math.pow(Math.random(), 2.6)
    size[i] = def.size[0] + (def.size[1] - def.size[0]) * k
    const bright = def.bright[0] + (def.bright[1] - def.bright[0]) * (0.35 * Math.random() + 0.65 * k)
    const c = pickTint().multiplyScalar(bright)
    color[i * 3] = c.r
    color[i * 3 + 1] = c.g
    color[i * 3 + 2] = c.b
    if (Math.random() < TWINKLE_SHARE) {
      tw[i * 2] = Math.random() * Math.PI * 2
      tw[i * 2 + 1] = TWINKLE_SPEED[0] + Math.random() * (TWINKLE_SPEED[1] - TWINKLE_SPEED[0])
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
  geo.setAttribute('aTwinkle', new THREE.BufferAttribute(tw, 2))
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), def.radius * 1.2)
  const pts = new THREE.Points(geo, material)
  pts.frustumCulled = false
  pts.raycast = () => {}
  pts.userData.follow = def.follow
  pts.userData.radius = def.radius
  return pts
}

export interface Starfield {
  group: THREE.Group
  /** 每帧调用：跟随镜头（视差）、推进闪烁与云雾的时间 */
  update: (camera: THREE.Camera, timeSec: number) => void
  dispose: () => void
}

/** 创建夜空。lowPower：窄屏 / 手机减少星点；animated=false（减少动态效果）时不闪烁、云雾不漂移 */
export function createStarfield(opts: { lowPower: boolean; animated: boolean; pixelRatio: number }): Starfield {
  const group = new THREE.Group()
  group.name = 'modules-map-sky'

  const domeMat = new THREE.ShaderMaterial({
    vertexShader: domeVertex,
    fragmentShader: domeFragment,
    uniforms: {
      uTime: { value: 0 },
      uDeep: { value: linear(SKY.deep) },
      uBase: { value: linear(SKY.base) },
      uBlue: { value: linear(SKY.bandBlue) },
      uTeal: { value: linear(SKY.bandTeal) },
      uViolet: { value: linear(SKY.bandViolet) },
      uNebula: { value: linear(SKY.nebula) },
      uBandNormal: { value: BAND_NORMAL.clone() },
      uNebulaDir: { value: NEBULA_DIR.clone() },
      /** 银河与星云的强度：调亮 / 调暗云雾改这两个 */
      uBandStrength: { value: 0.16 },
      uNebulaStrength: { value: 0.11 },
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  })
  const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS, 48, 32), domeMat)
  dome.renderOrder = -20
  dome.frustumCulled = false
  dome.raycast = () => {}
  group.add(dome)

  const starMat = new THREE.ShaderMaterial({
    vertexShader: starVertex,
    fragmentShader: starFragment,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: opts.pixelRatio },
      uTwinkle: { value: opts.animated ? 1 : 0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  })
  const layers = STAR_LAYERS.map((def) => {
    const pts = createLayer(def, opts.lowPower, starMat)
    pts.renderOrder = -10
    group.add(pts)
    return pts
  })

  const tmp = new THREE.Vector3()
  const update = (camera: THREE.Camera, timeSec: number) => {
    const t = opts.animated ? timeSec : 0
    domeMat.uniforms.uTime!.value = t
    starMat.uniforms.uTime!.value = t
    dome.position.copy(camera.position)
    for (const pts of layers) {
      const follow = pts.userData.follow as number
      pts.position.copy(camera.position).multiplyScalar(follow)
      // 镜头离层中心太远时拉回，保证镜头始终在星壳里面
      tmp.copy(camera.position).sub(pts.position)
      const max = (pts.userData.radius as number) * 0.35
      if (tmp.length() > max) pts.position.copy(camera.position).sub(tmp.setLength(max))
    }
  }

  const dispose = () => {
    dome.geometry.dispose()
    domeMat.dispose()
    for (const pts of layers) pts.geometry.dispose()
    starMat.dispose()
    group.clear()
  }

  return { group, update, dispose }
}
