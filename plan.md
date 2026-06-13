# 言灵粒子 · Kotodama Particles
### —— 英语学科术语的"粒子星海"学习工具 · 完整实施方案

> 一句话定位:把每个英语学科术语变成一颗会呼吸、会聚散的粒子;成千上万颗粒子按学科凝聚成"角色轮廓",颜色取自轮廓配色;鼠标停在某颗粒子上,它绽放并浮出中文释义与使用场景。

本方案是给 AI / 开发者**逐阶段执行**用的工程文档。每个阶段都包含:目标、技术决策、代码骨架、可直接复制的 AI 提示词、验收标准。建议严格按阶段推进——先跑通,再变美,最后上规模。

---

## 0. 命名与定位

- **建议名**:言灵粒子 / Kotodama Particles。"言灵(ことだま)"是动漫里常见的"词语具有灵性/力量"的概念,正好把"术语"+"动漫气质"+"粒子"三者缝合。备选:术语星云 TermNebula、流光词海 LumiLex。
- **核心体验循环**:看到星海 → 被某颗粒子吸引 → 悬停得到释义与场景 → 标记"已掌握"(粒子升格为亮星)→ 按学科切换,星海重组为新轮廓。
- **它不是什么**:不是单词卡 App 的换皮。它的不可替代性在于"**空间记忆 + 视觉聚类**"——你会记得"光合作用那颗绿粒子在轮廓的左肩位置"。

---

## 1. 创意升级(在原始想法上加的"北极星功能")

原始想法已经很好,下面是让它从"好看"变"难忘"的几个关键增强,建议至少实现 ①②③:

1. **轮廓即聚类(killer feature)**:每个学科对应一个**原创角色轮廓**(见第 2 节版权说明)。切换到某学科时,该学科所有术语粒子会**飞行重组**成那个角色的剪影;"全部"视图下所有粒子汇成一个总轮廓或星云。这把"筛选"从下拉框升级成一次视觉演出。
2. **颜色编码学科**:粒子颜色不是随机的——从对应轮廓图里**采样主色板**,同一学科共享一组色相。于是"颜色 = 学科"这件事是被看见的,而不是靠图例硬记。
3. **悬停绽放(focus bloom)**:悬停时该粒子放大、提亮、轻微脉动,周围粒子下沉变暗(景深效果),释义卡片从粒子位置"长"出来,而不是固定在角落。
4. **掌握度即亮度**:标记已掌握的术语粒子变成持续微光的"恒星",未掌握的是普通"尘埃"。学习进度变成肉眼可见的"星空被点亮"。
5. **关联连线**:悬停某术语时,与它语义相关(`related` 字段)的粒子之间浮现细弱连线,呈现知识网络。
6. **间隔重复入口(可选)**:对"已掌握"的星,按遗忘曲线随机让它"闪烁求关注",点它弹出快速自测。

---

## 2. 剪影素材来源(个人自用)

本项目为**个人自用学习工具,不公开发布**,因此剪影可以直接用你喜欢的任意动漫角色——挑你看着顺眼、有记忆点的就行,这反而能强化"空间记忆"。素材管线对来源完全无所谓,关键是**拿到一张主体清晰、最好带透明背景的图**。

**怎么准备每个学科的剪影**(任选其一):
- 直接找一张该角色的透明 PNG(立绘 / fan art 均可),管线会自动把不透明像素当作"实心区"采样。
- 没有透明背景也行:用纯色背景图,在管线里按"非背景色"判定实心区(见第 5.1 节做个阈值/抠图)。
- 想要更干净的轮廓,可先用任意抠图工具(remove.bg、PS、SAM 等)去背再丢进来。

**学科 → 角色的搭配建议**:挑一个你脑内能和该学科"挂上钩"的角色——比如把某个机械系角色配物理、某个植物/自然系角色配生物。挂钩越强,你越容易记住"那颗术语粒子在轮廓的哪个部位"。

> 配色也直接从你选的这张图里采样即可(第 5.4 节),于是每个学科的色相天然跟着你选的角色走。

---

## 3. 技术架构总览

分层清晰,便于 AI 一层一层实现、各层可独立测试。

```
┌─────────────────────────────────────────────┐
│  UI 层 (React + Tailwind / 或纯 HTML)          │
│  顶栏:搜索框 · 学科筛选 chips · 进度条          │
│  浮层:释义卡片 · 图例 · 设置(减弱动效)        │
├─────────────────────────────────────────────┤
│  状态层 (Zustand / 或简单全局对象)              │
│  activeSubject · query · hoveredId · masteredSet│
├─────────────────────────────────────────────┤
│  交互层  悬停命中检测(空间哈希最近邻 / GPU 拾取) │
├─────────────────────────────────────────────┤
│  仿真层  粒子物理:弹簧归位 + 光标斥力 + 漂移噪声  │
├─────────────────────────────────────────────┤
│  布局层  轮廓采样 → 目标坐标;学科 → 色板          │
├─────────────────────────────────────────────┤
│  渲染层  MVP: Canvas2D  →  规模化: WebGL/Three  │
├─────────────────────────────────────────────┤
│  数据层  术语库 terms.json + 索引 + 加载器        │
└─────────────────────────────────────────────┘
```

**技术选型(给 AI 的硬性建议)**

| 维度 | MVP(≤1500 粒子) | 规模化(数千~上万) |
|---|---|---|
| 渲染 | Canvas 2D | Three.js GPU Points + 自定义 GLSL,或 PixiJS |
| 命中检测 | CPU 空间哈希取最近粒子 | GPU 拾取(把粒子 id 编码成颜色渲到离屏 buffer) |
| 框架 | React + Vite | 同左 |
| 物理 | 主线程逐帧积分 | 顶点着色器里算,或 Web Worker |

> **决策原则**:先用 Canvas2D 把整套体验跑顺,**不要一上来就 WebGL**——上万粒子是第 6 阶段的事,提前优化会拖垮进度。

---

## 4. 数据模型

### 4.1 术语条目 Schema(`terms.json`)

```jsonc
{
  "id": "bio_0001",
  "term": "Photosynthesis",            // 英文术语(主键展示)
  "phonetic": "/ˌfoʊtoʊˈsɪnθəsɪs/",    // 音标(可选,点击发音)
  "subject": "biology",                 // 学科 id,关联色板与轮廓
  "zh": "光合作用",                      // 中文对应词
  "definition": "绿色植物利用光能,把二氧化碳和水合成有机物并释放氧气的过程。",
  "scenario": "讨论植物代谢、生态系统能量流动、碳循环时的核心概念。",
  "difficulty": 2,                      // 1-3,用于初始亮度/大小
  "related": ["bio_0007", "chem_0003"]  // 关联术语,用于悬停连线
}
```

### 4.2 学科配置(`subjects.json`)

```jsonc
{
  "biology": {
    "labelZh": "生物",
    "labelEn": "Biology",
    "silhouette": "/silhouettes/biology.svg",  // 原创剪影
    "palette": ["#2F9E6B", "#7BD389", "#0E5C3A", "#D8F3DC"], // 从剪影采样得到
    "accent": "#7BD389"
  }
  // chemistry / physics / cs / math ...
}
```

### 4.3 用户进度(本地)

```jsonc
{ "mastered": ["bio_0001", "math_0012"], "lastSeen": { "bio_0001": 1733500000 } }
```
> 在本环境的 Artifact 里**不要用 localStorage**(会失效),用内存状态;若是独立部署再接 localStorage / 后端。

---

## 5. 粒子系统设计(本项目最硬的部分)

把它拆成四个独立、可单测的子问题。

### 5.1 轮廓 → 目标坐标(布局层)

把一张剪影 SVG/PNG 转成 N 个目标点,每个术语粒子认领一个点。

**算法**:
1. 把剪影画到离屏 canvas,读 `getImageData`。
2. 判定"实心点":带透明背景的图按 `alpha > 阈值`;纯色背景的图按"与背景色差异 > 阈值"(取四角像素的均值当背景色)。
3. 实心点通常远多于术语数 → **泊松盘采样 / 均匀抽稀**到 = 当前学科术语数。
4. 把坐标归一化到画布尺寸,作为该批粒子的 `target`。
5. "全部"视图:可用一个总星云(随机散布 + 轻微环形)或多个子轮廓拼成的大构图。

```js
// 伪代码:从剪影取 n 个目标点
function sampleSilhouette(imageData, w, h, n) {
  const solid = [];
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2)
      if (imageData.data[(y * w + x) * 4 + 3] > 128) solid.push([x, y]);
  // 均匀抽稀到 n 个
  const step = solid.length / n;
  return Array.from({ length: n }, (_, i) => solid[Math.floor(i * step)]);
}
```

### 5.2 粒子物理(仿真层)

每颗粒子状态:`{ pos, vel, target, baseColor, termId }`。每帧:

```
力 = 弹簧归位(target - pos) * k          // 把粒子拉向轮廓上的目标点
  + 光标斥力(pos - mouse) / dist²        // 鼠标推开附近粒子,产生"拨开星海"感
  + 漂移噪声(simplex noise)              // 让静止的星海仍在轻微呼吸
vel = (vel + 力) * 阻尼(0.85~0.92)
pos += vel
```
- 切换学科时**不要瞬移**:只改 `target`,弹簧会让粒子自然"飞行重组"——这就是创意①的演出。
- 用**减弱动效**开关时:关闭噪声与斥力,直接吸附到 target。

### 5.3 悬停命中检测(交互层)—— 别用逐粒子遍历

成千粒子每帧对鼠标做距离比较会卡。两种正解,按阶段选:

- **MVP(CPU)空间哈希**:把画布切成网格(如 40px),每帧把粒子塞进所属格子的桶。鼠标移动时只检查鼠标所在格 + 8 邻格里的粒子,取最近且在阈值(如 14px)内的一颗作为 `hoveredId`。O(1) 级。
- **规模化(GPU)拾取**:额外渲一遍,把每颗粒子的 id 编码成唯一颜色画到 1×1 离屏像素(鼠标位置),读回颜色 → 反解出 id。零 CPU 距离计算。

```js
// MVP 空间哈希拾取骨架
const CELL = 40;
const grid = new Map();                       // "cx,cy" -> [particleIndex...]
function rebuildGrid(parts){ grid.clear();
  parts.forEach((p,i)=>{ const k=`${p.pos.x/CELL|0},${p.pos.y/CELL|0}`;
    (grid.get(k)??grid.set(k,[]).get(k)).push(i); }); }
function pick(mx,my,parts){ let best=-1,bd=14*14;
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
    const c=grid.get(`${mx/CELL+dx|0},${my/CELL+dy|0}`); if(!c)continue;
    for(const i of c){const p=parts[i];const d=(p.pos.x-mx)**2+(p.pos.y-my)**2;
      if(d<bd){bd=d;best=i;}}}
  return best; }
```

### 5.4 颜色取自轮廓(布局层)

- 离线或加载时,对每个剪影做**主色提取**(中位切分 / k-means,k=4~5),写进 `subjects.json` 的 `palette`。
- 每颗粒子从所属学科 palette 里随机取一色作 `baseColor`,悬停时插值到高亮色(`accent` 提亮 + 提饱和)。
- 未掌握 = `baseColor` 半透明;已掌握 = 全饱和 + 外发光。

---

## 6. 交互与 UX 设计

| 交互 | 行为 |
|---|---|
| 悬停粒子(桌面) | 该粒子绽放;500ms 内浮出释义卡;相关粒子亮连线 |
| 点击/轻触粒子(移动端) | 钉住卡片(再点空白处取消);移动端没有 hover,**必须有 tap** |
| 点学科 chip | 星海飞行重组为该学科轮廓;非该学科粒子淡出或退到边缘星云 |
| 搜索框输入 | 实时模糊匹配(英/中/音标);命中粒子升起、放大、其余压暗 |
| 标记已掌握 | 卡片上一个按钮;粒子升格为恒星,进度条 +1 |
| 键盘 Tab / 方向键 | 在可见粒子间移动焦点(无障碍必需) |

**释义卡片内容**:英文术语(大)· 音标+发音按钮 · 中文词 · 释义 · 使用场景 · 学科标签 · "已掌握"按钮 · 相关术语 chips。

---

## 7. 视觉与动效规范(交给 AI 时附上,避免"AI 通用脸")

- **整体基调**:深空背景(非纯黑,用 `#0A0E1A`→`#131A2E` 的径向渐变 + 极淡噪点纹理),粒子如发光尘埃。氛围参考"夜空 / 极光 / 星图",**不要紫白渐变那种 AI 套路**。
- **字体**:英文术语用有个性的显示字体(如 *Fraunces* / *Space Mono* 取其一,别用 Inter/Roboto);中文用思源宋体或更克制的无衬线;两者对比拉开层级。
- **动效时序**:首屏粒子从中心炸开并归位(stagger 600~1200ms);重组用 `cubic-bezier(.22,1,.36,1)`(easeOutQuint)的飞行;悬停绽放 180ms;卡片入场 `scale .96→1 + 透明度`。
- **微光**:已掌握恒星用 CSS/canvas 叠加发光,缓慢呼吸(2~3s 周期)。
- **克制**:动效服务于"聚散"这一核心,不要满屏乱飞的装饰动画。

---

## 8. 无障碍与移动端(别等最后)

- **必备 tap 交互**:hover-only 在移动端=不可用。
- **列表视图回退**:提供"星海/列表"切换;列表是所有术语的纯文本可搜索表格,SEO 和读屏都靠它。
- `prefers-reduced-motion`:关闭噪声、斥力、炸开动画,改用淡入淡出。
- 键盘可达 + `aria-label`;释义卡片用 `role="dialog"` 或 `aria-live`。
- 性能档位:检测到低端设备/移动端,自动降粒子数(如上限 800)。

---

## 9. 分阶段实施路线图(每阶段附"可直接复制给 AI 的提示词")

> 用法:把对应阶段的提示词连同本文件第 3–8 节一起发给编码 AI,做完一个阶段验收通过再进下一个。

### 阶段 0 · 立项与数据
- 产出:`terms.json`(先 60 条,覆盖 3 学科,各 20)、`subjects.json`、3 张学科剪影图(透明 PNG 或可抠图的图,见第 2 节)。
- 提示词:
  > 「按附带 Schema 生成 `terms.json`,包含 biology / chemistry / physics 三个学科各 20 个真实英语学科术语,字段含 id、term、phonetic、subject、zh、definition(中文,1 句)、scenario(中文使用场景,1 句)、difficulty(1-3)、related。再生成 `subjects.json`(palette 先用占位色)。术语要专业且常用,释义准确。」

### 阶段 1 · 静态粒子场 + 悬停卡片(Canvas2D)
- 目标:每个术语一颗静止粒子均匀散布;CPU 空间哈希悬停命中;浮出释义卡。**先不做物理、不做轮廓。**
- 验收:60 颗粒子稳定 60fps;悬停任意粒子都能正确弹出对应术语卡。
- 提示词:
  > 「用 React + Vite + Canvas2D 实现:读取 terms.json,为每个术语创建一颗粒子随机散布在画布;实现第 5.3 节的空间哈希悬停拾取;悬停时在粒子附近渲染释义卡片(第 6 节内容)。深空背景+发光粒子,视觉遵循第 7 节,禁用 Inter/紫白渐变。暂不实现物理与轮廓。」

### 阶段 2 · 粒子物理 + 光标交互
- 目标:加入弹簧归位 + 光标斥力 + 噪声漂移(第 5.2 节);鼠标可"拨开"星海。
- 验收:静止时星海轻微呼吸;鼠标划过粒子被推开后平滑回位;不掉帧。
- 提示词:
  > 「在阶段1基础上,给每颗粒子加 vel 与 target,按第 5.2 节实现逐帧物理积分(弹簧+光标斥力+simplex 噪声)。当前 target 暂为初始随机位。加 prefers-reduced-motion 降级。」

### 阶段 3 · 学科筛选 + 轮廓重组
- 目标:剪影采样(第 5.1 节)→ 切学科时改 target → 粒子飞行成形;搜索过滤。
- 验收:点学科 chip,该学科粒子在 1s 内优雅重组成对应轮廓;搜索实时高亮。
- 提示词:
  > 「实现第 5.1 节剪影采样,把每学科剪影转成目标点;点击学科 chip 时,把该学科粒子的 target 设为轮廓采样点(其余粒子退为边缘星云),靠已有弹簧物理自然重组。加顶部搜索框,模糊匹配 term/zh/phonetic 并高亮命中粒子。」

### 阶段 4 · 颜色系统 + 掌握度
- 目标:从剪影提主色板写入 palette;粒子按学科着色;"已掌握"恒星 + 进度条。
- 提示词:
  > 「实现剪影主色提取(k-means,k=4)填充 subjects.json.palette;粒子用所属学科色板着色,悬停插值到 accent。加 masteredSet 内存状态、卡片上的'已掌握'按钮、已掌握粒子升格为发光恒星、顶部进度条。」

### 阶段 5 · 打磨
- 关联连线、移动端 tap、列表视图回退、发音、首屏炸开动画、键盘无障碍、设置面板。

### 阶段 6 · 规模化(仅当粒子数确需上千)
- 迁移渲染到 Three.js GPU Points + GLSL;命中改 GPU 拾取;物理移入着色器/Worker;LOD 与设备分档。
- 提示词:
  > 「将渲染层从 Canvas2D 迁移到 Three.js GPU Points,粒子位置/颜色用 BufferAttribute,物理在顶点着色器或 Web Worker 计算;悬停改用 GPU 拾取(id 编码成颜色渲到离屏 1px 读回)。保持上层交互/状态接口不变。」

---

## 10. 代码骨架(阶段 1 起步,可直接给 AI 续写)

```jsx
// App.jsx —— 起步骨架(Canvas2D),AI 在此基础上按阶段扩展
import { useEffect, useRef, useState } from "react";
import terms from "./terms.json";

export default function App() {
  const canvasRef = useRef(null);
  const [hovered, setHovered] = useState(null); // term object or null
  const stateRef = useRef({ particles: [], grid: new Map(), mouse: { x: -999, y: -999 } });

  // 初始化粒子(阶段1:随机散布;阶段3起:加 target)
  useEffect(() => {
    const { innerWidth: W, innerHeight: H } = window;
    stateRef.current.particles = terms.map((t) => ({
      term: t,
      pos: { x: Math.random() * W, y: Math.random() * H },
      vel: { x: 0, y: 0 },
      target: null,
      r: 3 + (3 - t.difficulty),
    }));
  }, []);

  // 主循环
  useEffect(() => {
    const cv = canvasRef.current, ctx = cv.getContext("2d");
    let raf;
    const loop = () => {
      const { particles, mouse } = stateRef.current;
      cv.width = innerWidth; cv.height = innerHeight;
      // 背景(径向深空渐变)
      const g = ctx.createRadialGradient(cv.width/2, cv.height/2, 0, cv.width/2, cv.height/2, cv.width);
      g.addColorStop(0, "#131A2E"); g.addColorStop(1, "#0A0E1A");
      ctx.fillStyle = g; ctx.fillRect(0, 0, cv.width, cv.height);

      // TODO 阶段2: 物理积分  TODO 第5.3节: rebuildGrid + pick
      for (const p of particles) {
        ctx.beginPath();
        ctx.arc(p.pos.x, p.pos.y, p.r, 0, 7);
        ctx.fillStyle = "rgba(140,200,255,.7)"; // 阶段4换学科色
        ctx.shadowBlur = 8; ctx.shadowColor = "rgba(140,200,255,.6)";
        ctx.fill();
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div onMouseMove={(e) => { stateRef.current.mouse = { x: e.clientX, y: e.clientY }; }}>
      <canvas ref={canvasRef} style={{ display: "block" }} />
      {/* TODO: 顶栏(搜索+学科chips+进度)  释义卡片(hovered)  图例 */}
    </div>
  );
}
```

---

## 11. 验收标准(每阶段都对照)

- 功能:悬停/点击命中正确率 100%;切学科必成对应轮廓;搜索实时无误。
- 性能:目标设备 MVP 稳定 ≥50fps;规模化下上万粒子 ≥30fps。
- 体验:重组动画顺滑无瞬移;移动端可用;减弱动效可用。
- 正确性:术语释义与场景准确(需人工抽检)。

---

## 12. 风险与对策

| 风险 | 对策 |
|---|---|
| 剪影背景脏/主体不清 → 采样出杂点 | 优先用透明 PNG;或先抠图;采样加背景色差阈值(第 5.1 节) |
| 上万粒子卡顿 | 分阶段:Canvas2D 先跑,确需才上 WebGL;设备分档降数 |
| 逐粒子悬停遍历卡死 | 一开始就用空间哈希 / GPU 拾取,绝不暴力遍历 |
| hover-only 移动端不可用 | 阶段5 强制补 tap + 列表视图回退 |
| 释义不准 | 数据生成后人工抽检 + 标注来源 |
| 在本环境 Artifact 用 localStorage 失效 | 用内存状态;独立部署再持久化 |

---

### 给执行 AI 的总纲(可放在每次对话开头)
> 你在实现"言灵粒子"——一个英语学科术语的粒子星海学习工具(个人自用)。严格按本方案分阶段推进,当前只做【第 N 阶段】,跑通验收前不要提前实现后续功能。视觉遵循第 7 节(深空、有个性的字体、禁用 Inter 与紫白渐变 AI 套路),性能遵循第 3、5 节(先 Canvas2D、空间哈希拾取),剪影素材按第 2 节由用户自行提供。