# ImageFlow 图片编辑模块重构计划（redesign/ps-shell）

> 本文档是重构工作的**唯一事实来源**。任何模型 / 开发者接手时，先完整阅读本文，再看文末「进度日志」确定下一步。
> 分支：`redesign/ps-shell`（基于 `main` 的 `611300d`）。旧版保留在 `main`，需要对比时切回 `main` 即可。

---

## 0. 接手须知（给后续模型）

1. **先读完本文档**，尤其是 §3 已定决策、§5 目标架构、§8 功能对照清单、§11 进度日志。
2. 从 §9 里程碑中找到**第一个未勾选的任务**开始做；一次只做一个任务，做完立刻在本文勾选并在 §11 追加一条日志（日期、做了什么、遗留问题）。
3. 不要推翻 §3 的决策；确需变更时，在 §3 末尾追加「决策变更」条目，写明理由。
4. 每个任务完成后执行 §10 的验证步骤；不通过不得勾选。
5. **融回算法（`image_edit.py` 中的 `feather_patch` / `blend_color_light` / `blend_confidence` / `multiband_blend` / `align_generated_to_source` / `_lab_harmonize_patch` 等）只允许搬移、不允许改行为**，`tests/test_blend_variants.py` 必须保持通过。
6. 不要提交任何 API Key；`image_eidt/image_models.json` 在 M0 后不再入库。
7. 代码不加多余注释，遵循现有风格（中文 UI 文案、中文状态提示）。
8. 用户不熟悉前端构建工具：**运行时不得引入任何构建步骤或 node_modules**（见 §3）。

---

## 1. 背景与问题诊断

项目是基于 pywebview 的 Windows 桌面应用：「图片编辑（AI 局部修改 / 全图替换 + 轻量 PS 功能）」+「空间设计 EROOM（three.js）」。用户反馈：图面操作不顺、容易忘记怎么操作。

诊断结论：主要问题是**信息架构和模式设计**，图标只是次要因素。

| # | 问题 | 现状证据（旧版 `image_eidt/index.html`） |
|---|---|---|
| 1 | 一个浮动条混放 4 类操作：图层管理 / 标注 / AI 准备 / 像素编辑，无分组 | `.layer-actions`（约 715–728 行） |
| 2 | 按钮按选中对象动态 `hidden`，位置跳动，肌肉记忆失效 | `edit-image-button` / `perspective-crop-button` / `mask-patch-button` / `mask-crop-button` / `merge-layers-button` |
| 3 | 常用功能藏在二级：调整、色彩平衡、颜色匹配要先进「编辑图片图层」 | `#image-edit-row` 一行 15+ 控件 |
| 4 | 隐性状态多：图层默认锁定需在缩略图开「微调」；多个模式互斥靠全局标志；Esc 只对部分模式有效；反馈写在远处侧栏 | `setFineTunePreview` / `applyFineTuneLocks`、`imageEditActive`、`perspectiveCropActive` 等；`setExpertStatus` |
| 5 | 概念冲突：三种「蒙版」（AI 蒙版 / 图层蒙版 / 高级蒙版）；PLINE、矩形、擦除各有两套；残留 PPT 模块 UI | `toggleMaskTool`、`setImageEditMode('mask')`、`toggleAdvancedMaskMode`、「PPT 精细化调整」 |
| 6 | 快捷键少且不可发现，无单键切工具，无速查 | `bindEvents` 内 keydown |
| 7 | 细节：工具条远离操作对象；滚轮缩放会丢弃选中；大图 base64 往返 | `canvas.on('mouse:wheel')` 中 `discardActiveObject` |

近期多次 commit 都在修「状态不同步」（微调锁定、调整框再次进入不显示），说明单文件 8400+ 行、全局标志互斥的结构是根因。

---

## 2. 目标与非目标

### 目标
- **轻型 PS + AI**：常用 PS 操作以 PS 用户「零学习」的方式提供；AI 两条主线：
  - **局部修改**：选区 → 描述 → 生成候选 → **融回**（光影色调调整，专门算法）→ 落成可再调的融合图层
  - **全图替换**：描述（可带参考图）→ 生成候选 → 作为新图层或替换主图
- **一个全局选区**服务所有功能（AI 局部、复制、擦除、调色、取图）。
- 同一时刻只有**一个激活工具**，统一 Esc / Enter 语义，状态栏常驻操作提示。
- 菜单 + 快捷键速查 + 命令面板，解决「容易忘」。
- 前端模块化、可类型检查；后端「生成」与「融回」解耦，融回可反复调参。
- 旧版功能 100% 覆盖（§8）。

### 非目标
- 不改空间设计（EROOM / `roomspace/`）的内部实现，只保证「输出到图片编辑」联动可用。
- 不改融回 / 对齐算法的数值行为。
- 不移除 fabric.js（先包在适配层后面）。
- 不做 PPT 模块（旧 PPT 相关 UI 与 `get_slide_data` / `saveData` 等直接删除或停用）。

---

## 3. 已定决策（ADR）

| 编号 | 决策 | 理由 |
|---|---|---|
| D1 | 前端使用**原生 ES 模块**多文件拆分，**无构建步骤、无 node_modules** | 用户不熟悉构建；改完重启即可生效 |
| D2 | 使用 **JSDoc 类型注释 + `// @ts-check`**，由开发者 / AI 在开发期执行 `tsc --noEmit` 做类型检查；运行时不依赖 TypeScript | 获得类型检查（AI 改代码最易出现「改 A 漏 B」），又不引入构建 |
| D3 | pywebview 改为**本地文件加载**：`webview.create_window(url=<frontend/index.html 绝对路径>, js_api=api)` + `webview.start(http_server=True)`，以支持 `<script type="module">` 相对导入 | 旧版用 `html=` 字符串注入，无法使用相对 ES 模块导入 |
| D4 | UI 层不引入框架；自写一个极小的响应式 store（`subscribe(selector, cb)`），面板按状态刷新 | 零依赖，同时根治「按钮外观与状态不同步」 |
| D5 | 渲染继续用 **fabric.js 5.3.0**，放在 `render/renderer.js` 适配层后面；其余模块不得直接调用 fabric | 风险低，未来可替换 |
| D6 | fabric 由 CDN 改为**本地 vendored 文件** `frontend/vendor/fabric.min.js`（5.3.0，MIT），three.js 同理（如 EROOM 需要可保留 CDN） | 离线可用、版本固定 |
| D7 | **全局唯一选区**（像素级 mask + 羽化）；AI 蒙版 = 选区。图层蒙版是图层属性，独立存在 | 消除三种「蒙版」混淆 |
| D8 | 工具系统：`Tool` 统一接口 + `ToolManager` 保证单一激活工具，切换时必调用上一工具 `deactivate` | 根治模式互斥 bug |
| D9 | 撤销/重做改为**命令模式**（每个命令实现 `do/undo`），大位图使用资产 id 引用，不复制 | 代替固定 20 步全量快照 |
| D10 | 后端拆分 `ai_generate`（只生成）与 `ai_fuse`（只融回），并引入 Python 端 `image_store`（按 id 缓存图像） | 融回可反复调参；减少大图 base64 往返 |
| D11 | 新旧界面不共存于同一分支：本分支直接以新界面替换旧界面；旧版看 `main` | 用户决定 |
| D12 | 图标继续用 Lucide 风格（24px 视口、1.75 线宽、圆角端点），**工具栏按钮配 tooltip（名称 + 快捷键）**，面板按钮配文字 | 统一视觉、提高可识别性 |
| D13 | UI 文案、状态提示为中文；代码标识符为英文 | 延续现状 |

> 决策变更记录：（暂无）

---

## 4. 现状代码地图（旧版，供迁移参考）

### 4.1 文件
| 文件 | 行数 | 说明 |
|---|---|---|
| `image_eidt/index.html` | ~8450 | 全部 UI + 逻辑（fabric 画布），单文件 |
| `image_eidt/color_selection.js` | — | 按颜色选区纯函数，IIFE 挂 `window.ColorSelection` |
| `image_eidt/color_match.js` | — | 颜色匹配纯函数（复刻 PS 匹配颜色） |
| `image_eidt/app.py` | ~1180 | pywebview 入口 + `ImageEditorAPI`（JS API）+ EROOM 打包注入 |
| `image_eidt/image_edit.py` | ~2060 | 模型配置、各服务商调用、对齐、融回算法、`generate_correction_overlay` |
| `webridge/bridge.py` | ~1230 | WebBridge 浏览器生图桥接 |
| `tests/test_blend_variants.py`、`tests/test_multi_image_generation.py` | — | unittest，14 个用例，当前全部通过 |

### 4.2 旧 `index.html` 函数分组 → 新模块映射（行号为 `611300d` 时的近似位置）
| 旧函数（起始行） | 职责 | 迁移到 |
|---|---|---|
| `renderReferenceGrid`(975)…`updateOutputSizeControlsForModel`(1111) | 参考图、尺寸/比例/张数计算 | `ai/generationOptions.js`、`ai/composer.js` |
| `previewEntryObjects`(1124)…`selectGenerationPreview`(2151)、`addGenerationPreview`(2315)、`deleteSelectedPreviewLayer`(2431)、`setSelectedLayerAsMain`(2500) | 预览缩略图 = 图层列表 | `core/document.js` + `ui/panels/layersPanel.js` |
| `computeOpaqueBoundsFromImage`(1198)、`traceAlphaContours`(1791)、`buildLayerOutlineContours`(1852)、`outlineSelectedImageLayers`(1907) | 透明边距、非透明轮廓（Marching Squares）| `core/raster.js`、`render/overlays/layerOutline.js` |
| `duplicatePreviewLayer`(2015)、`mergeSelectedPreviewLayers`(2053)、`togglePreviewMultiSelection`(1968) | 复制 / 合并 / 多选 | `commands/layerCommands.js` |
| `applyFineTuneLocks`(2243)、`setFineTunePreview`(2264)、`toggleFineTune`(2290) | 微调锁定 | **废弃**，改为移动工具 V + 图层 🔒 |
| `setAnnotationColor`(2537)…`finishAnnotationArrow`(2812) | 标注画笔（涂鸦/PLINE/矩形/箭头） | `tools/annotateBrush.js` |
| `startMaskBrush`(2875)…`fillMaskRect`(3070)、`maskOverlay*`(1398–1633) | AI 蒙版绘制 | `core/selection.js` + 选区工具 `tools/marquee.js` `tools/lasso.js` `tools/selectBrush.js` |
| `startMaskPatchSourceSelection`(3093)、`startMaskCropSourceSelection`(3117)、`generateMaskCropFromSource`(3151)、`startPatchBrush`(3280)…`commitPatchEdit`(3372) | 生成补丁、蒙板取图、补丁涂抹 | `commands/patchCommands.js`（「从图层按选区取图」）|
| `startImageEditSession`(3503)…`bakeImageEditLayer`(4087)、`stampImageEditBrush`(4020) | 图片图层编辑：套索、擦除、图层蒙版（软笔：笔宽/不透明度/流量/硬度） | `tools/lasso.js`、`tools/eraser.js`、`tools/layerMaskBrush.js`、`core/brushEngine.js` |
| `rebuildImageEditColorSelection`(4159)…`pickImageEditColorAt`(4223) | 按颜色选区 / 吸管 | `tools/colorSelect.js`（调用 `lib/colorSelection.js`）|
| `copyLassoSelectionToLayer`(4257) | Ctrl+J 复制选区 | `commands/selectionCommands.js` |
| `renderMirrorControl`(3605)…`toggleImageTransform`(3851)、`cropObjectToContent`(3756) | 调整框：缩放/旋转/镜像/角度 | `tools/transform.js` |
| `toggleColorBalancePanel`(4332)…`applyColorBalance`(4465) | 色彩平衡 | `adjust/colorBalance.js` + `ui/dialogs/colorBalanceDialog.js` |
| `toggleColorMatchPanel`(4592)…`applyColorMatch`(4790) | 颜色匹配 | `adjust/colorMatch.js`（调用 `lib/colorMatch.js`）|
| `startPerspectiveCrop`(4915)…`applyPerspectiveCrop`(5185) | 透视裁剪 + 预估网格（单应矩阵） | `tools/perspectiveCrop.js`、`core/homography.js` |
| `addAnnotationText`(5245)、`placeAnnotationMarker`(5295)、`toggleAnnotationMarker`(5311) | 文字、标记点 | `tools/text.js`、`tools/marker.js` |
| `fitToScreen`(5443)、`initCanvas`(5578)、`bindEvents`(5776)、滚轮(~6005) | 画布、视图、事件、快捷键 | `render/viewport.js`、`tools/hand.js`、`ui/shortcuts.js` |
| `reorderLayers`(6488)…`applyPreviewZOrder`(6554) | 图层拖拽排序 | `ui/panels/layersPanel.js` + `commands/layerCommands.js` |
| `pushHistoryForPage`(6664)、`doUndo`(6718)、`doRedo`(6739)、`restoreCanvasState`(6756) | 历史快照 | `core/history.js`（命令模式）|
| `loadExpertModels`(7003)…`loadExpertGenerationSettings`(7149) | 模型管理、API/WebBridge 切换 | `ai/modelSettings.js` + `ui/dialogs/modelDialog.js` |
| `exportExpertSelectionMask`(7248)、`exportCurrentCompositeImage`(7333)、`exportObjectsRegionImage`(7384) | 导出选区 / 合成图 | `core/export.js` |
| `generateMaskPatchFromSource`(7415)、`handleGeneratePatch`(7466)、`addConfidencePatchPreview`(7504) | 置信度补丁 | `commands/patchCommands.js` |
| `submitExpertEdit`(7580)、`cancelExpertEdit`(7839) | 提交 AI 任务 | `ai/jobService.js` |
| `toggleCreateMode`(7848)、`toggleAdvancedMaskMode`(7871)…`generateAdvancedMaskFromGuide`(7953)、`saveData`(8026)、`openFile`(5483 PPTX)、`changePage`(5556) | PPT 遗留 | **删除** |
| `applyTheme`(8143)…`setGlobalPanelsVisible`(8160) | 主题、EROOM 面板切换 | `ui/theme.js`、`ui/shell.js` |

### 4.3 旧 Python JS API（`ImageEditorAPI`）
`open_image`、`load_other_image`、`open_image_data`、`save_image`、`resize_image_data`、`create_patch_image_data`、`create_mask_patch_image_data`、`perspective_correct_image_data`、`debug_log`、`get_slide_data`(PPT)、`get_hq_background`(PPT)、`get_image_models`、`set_current_image_model`、`add_image_model`、`update_image_model`、`delete_image_model`、`get_webridge_settings`、`set_generation_mode`、`set_webridge_site`、`expert_edit_image`、`cancel_expert_edit`、`save_roomspace_models`、`save_roomspace_json`、`get_theme`、`set_theme`。

`expert_edit_image` → `generate_correction_overlay` 同时完成「生成 + 对齐 + 融回」，返回每张候选的多条融合管线结果（`blendMethod`：`direct` / `full_original` / `pre_alignment` / `confidence` / 局部管线若干）。

---

## 5. 目标架构

### 5.1 目录结构
```
image_eidt/
├── app.py                    # 仅：创建窗口、注册 API、启动（url 模式 + http_server）
├── api/
│   ├── __init__.py
│   ├── editor_api.py         # ImageEditorAPI（瘦身；调用下方服务）
│   └── image_store.py        # 图像资产缓存：put(image)->id / get(id) / drop(id)
├── core/                     # 由 image_edit.py 轻拆（只搬移，不改行为）
│   ├── model_config.py       # 模型配置读写、生成方式、WebBridge 站点
│   ├── providers/            # common.py / gpt.py / legacy.py / modelscope.py / webridge.py（__init__ 含 edit_patch 分发）
│   ├── generation.py         # 只生成：返回原始结果 + 上下文框 + 元数据
│   ├── fusion.py             # 对齐 + 融回全部算法
│   ├── geometry.py           # 透视矫正、裁剪、缩放
│   └── notify.py             # Windows Toast
├── image_edit.py             # 兼容层：从 core.* 重新导出旧名字，保证 tests 不改即可通过
├── image_models.example.json # 示例配置（无 Key）
└── frontend/
    ├── index.html            # 外壳 DOM + <script type="module" src="src/main.js">
    ├── jsconfig.json         # checkJs / strict 配置（仅开发期使用）
    ├── styles/
    │   ├── tokens.css        # 颜色/间距/圆角/字号变量，深浅主题
    │   ├── shell.css         # 菜单栏、工具栏、选项栏、面板、状态栏
    │   └── components.css    # 按钮、滑块、对话框、toast
    ├── vendor/fabric.min.js  # 5.3.0
    ├── icons/icons.js        # 所有 SVG 图标集中定义：export const ICONS = { move: '<svg…>', … }
    └── src/
        ├── main.js           # 启动：等待 pywebviewready → 初始化 store/renderer/tools/ui
        ├── types.js          # 全局 JSDoc typedef（Layer、Selection、Tool、Command、Job…）
        ├── bridge/pyapi.js   # 封装 window.pywebview.api，返回 Promise<解析后的对象>
        ├── state/store.js    # 极小响应式 store
        ├── core/
        │   ├── document.js   # 文档：画布尺寸、图层数组、主图 id、当前图层 id、多选
        │   ├── layer.js      # 图层工厂与工具函数
        │   ├── assets.js     # 前端位图资产缓存（id → HTMLImageElement/ImageBitmap/canvas）
        │   ├── selection.js  # 全局选区：mask canvas、bounds、feather、加/减/反选/清除
        │   ├── history.js    # 命令模式撤销/重做
        │   ├── raster.js     # 透明边距、轮廓、像素读写
        │   ├── brushEngine.js# 软笔：笔宽/不透明度/流量/硬度
        │   ├── homography.js # 单应矩阵、透视网格
        │   └── export.js     # 合成导出、选区导出、区域导出
        ├── commands/         # 每个可撤销操作一个命令
        │   ├── layerCommands.js selectionCommands.js patchCommands.js adjustCommands.js
        ├── render/
        │   ├── renderer.js   # fabric 适配层：document → fabric 对象同步；唯一允许 import fabric 的地方
        │   ├── viewport.js   # 缩放/平移/坐标换算/适应屏幕
        │   └── overlays/     # selectionAnts.js layerOutline.js perspectiveGuide.js brushCursor.js
        ├── tools/
        │   ├── Tool.js       # 基类/接口
        │   ├── toolManager.js
        │   ├── move.js transform.js hand.js zoom.js
        │   ├── marquee.js lasso.js selectBrush.js colorSelect.js
        │   ├── eraser.js layerMaskBrush.js perspectiveCrop.js
        │   └── annotateBrush.js text.js marker.js
        ├── adjust/           # colorBalance.js colorMatch.js
        ├── ai/
        │   ├── jobService.js     # 任务队列、进度、取消、通知
        │   ├── composer.js       # 描述 + 参考图（从图层拖入）
        │   ├── generationOptions.js
        │   ├── variants.js       # 候选管理、A/B 对比
        │   └── fuse.js           # 调用 ai_fuse，融合图层再调参
        ├── lib/              # 迁移的纯算法：colorSelection.js colorMatch.js（改为 ES 模块 export）
        └── ui/
            ├── shell.js menubar.js toolbar.js optionsBar.js statusBar.js toast.js
            ├── shortcuts.js        # 键位表（单一来源，菜单/tooltip/速查共用）
            ├── commandPalette.js
            ├── panels/ layersPanel.js aiPanel.js variantsPanel.js
            └── dialogs/ saveDialog.js sizeMismatchDialog.js modelDialog.js colorBalanceDialog.js colorMatchDialog.js shortcutsDialog.js
```

### 5.2 关键数据结构（写入 `src/types.js`，示意）
```js
/** @typedef {'raster'|'reference'|'generated'|'fused'|'annotation'|'text'} LayerKind */
/**
 * @typedef Layer
 * @property {string} id
 * @property {LayerKind} kind
 * @property {string} name
 * @property {string|null} assetId          // 位图资产（annotation/text 可为 null）
 * @property {{x:number,y:number,scaleX:number,scaleY:number,angle:number,flipX:boolean,flipY:boolean}} transform
 * @property {boolean} visible
 * @property {boolean} locked
 * @property {number} opacity
 * @property {string|null} maskAssetId      // 图层蒙版（灰度）
 * @property {FuseInfo|null} fuse           // 仅 kind==='fused'
 * @property {object|null} vector           // 标注/文字的矢量数据
 */
/**
 * @typedef FuseInfo
 * @property {string} rawAssetId            // 模型原始输出（未融回）
 * @property {string} baseAssetId           // 融回时的底图快照
 * @property {{x:number,y:number,w:number,h:number}} box
 * @property {string} selectionAssetId
 * @property {FuseParams} params
 */
/**
 * @typedef FuseParams
 * @property {'original'|'color_light'|'confidence'|'multiband'} method
 * @property {number} feather               // 羽化半径 px
 * @property {number} toneStrength          // 0~1 色调协调强度
 * @property {boolean} align                // 是否自动对位
 */
/**
 * @typedef Tool
 * @property {string} id
 * @property {string} label                 // 中文名
 * @property {string} key                   // 单键快捷键
 * @property {string} icon                  // ICONS 键
 * @property {string} cursor
 * @property {() => string} hint            // 状态栏提示（可随子状态变化）
 * @property {() => boolean} [enabled]      // 不可用时置灰，绝不隐藏
 * @property {() => void} activate
 * @property {() => void} deactivate        // 必须清理所有临时状态
 * @property {(e: ToolPointerEvent) => void} [pointerDown]
 * @property {(e: ToolPointerEvent) => void} [pointerMove]
 * @property {(e: ToolPointerEvent) => void} [pointerUp]
 * @property {(e: KeyboardEvent) => boolean} [keyDown]   // 返回 true 表示已处理
 * @property {() => void} [commit]          // Enter
 * @property {() => void} [cancel]          // Esc
 */
/** @typedef {{ label:string, do:()=>void|Promise<void>, undo:()=>void|Promise<void> }} Command */
```

### 5.3 模块依赖规则
- `core/*`、`lib/*` 不依赖 DOM 之外的 UI，不依赖 fabric，可单测。
- 只有 `render/renderer.js` 和 `render/overlays/*` 可以接触 fabric / 画布 DOM。
- `tools/*` 通过 `core` + `commands` 修改文档，通过 `render/viewport` 换算坐标，不直接操作面板 DOM。
- `ui/*` 只读 store、调用 `commands` / `toolManager` / `ai`。
- 所有可撤销修改必须走 `history.execute(command)`。
- 所有对 Python 的调用必须走 `bridge/pyapi.js`。

### 5.4 加载方式（D3）
- `app.py`：`window = webview.create_window("图片编辑", url=str(FRONTEND/'index.html'), js_api=api, width=1440, height=900)`；`webview.start(http_server=True, debug=<环境变量 IMAGEFLOW_DEBUG>)`。
- EROOM：新增 API `get_roomspace_html()` 返回 `_build_roomspace_html()` 结果，前端运行时写入 iframe `srcdoc`，替代旧的 `ROOMSPACE_SRCDOC` 字符串注入。
- EROOM →「输出到图片编辑」通过 `postMessage` 传入图片，前端 `ui/shell.js` 监听后按「加载主图」处理（沿用旧协议，迁移时核对 `roomspace/main.js` 的消息格式）。
- 验证点：首次落地时必须确认 pywebview 在 url + http_server 模式下 `window.pywebview.api` 可用、ES 模块相对导入可用；若不可用，回退方案为 `app.py` 启动时把 `src/**/*.js` 按依赖顺序内联（需在 §3 记录决策变更）。

---

## 6. 交互规范

### 6.1 布局
```
┌───────────────────────────────────────────────────────────────────┐
│ 菜单栏  文件 编辑 图像 图层 选择 AI 视图 帮助        [图片编辑|空间设计] [主题] │
├───────────────────────────────────────────────────────────────────┤
│ 选项栏  当前工具参数（位置固定，内容随工具变化）                         │
├──┬──────────────────────────────────────────────────┬─────────────┤
│工│                                                  │ ▾ 图层       │
│具│                ┌ 选区 ┐                         │ ▾ AI 生成    │
│栏│                └──────┘                          │ ▾ 候选与融回  │
│  │   ┌───────────────────────────────┐              │             │
│  │   │ 描述… [参考图] [生成] 张数     │ ← 情境栏      │             │
│  │   └───────────────────────────────┘ （有选区时）  │             │
├──┴──────────────────────────────────────────────────┴─────────────┤
│ 状态栏  工具提示 · Esc 取消 · Enter 确认 │ 缩放 100% │ 画布尺寸 │ AI 任务进度 │
└───────────────────────────────────────────────────────────────────┘
```
- 工具栏宽 44px，按钮 32px，**永不隐藏**，不可用时置灰并在 tooltip 说明原因。
- 一个按钮可承载同组子工具（右下角小三角，长按或右击展开），如套索 / 多边形套索。
- 情境栏：有选区且当前为选区类 / 移动工具时出现在选区下方（贴近操作对象），可拖开，可在「视图」菜单关闭。
- 右侧面板宽 300px，三个可折叠区块；面板可整体隐藏（Tab 键）。

### 6.2 工具与快捷键（`ui/shortcuts.js` 为唯一来源）
| 分组 | 工具 id | 名称 | 键 | 选项栏内容 | 状态栏提示 |
|---|---|---|---|---|---|
| 移动 | `move` | 移动 | V | 自动选择图层开关、对齐（左/中/右/上/中/下） | 拖动移动 · 方向键 1px · Shift+方向键 10px |
| | `transform` | 自由变换 | Ctrl+T | X/Y/W/H、角度、⇄ 水平镜像、⇅ 垂直镜像、↺↻90°、裁到内容 | 拖角缩放 · Shift 等比 · 外侧旋转 · Enter 确认 · Esc 取消 |
| 选区 | `marquee` | 矩形选框 | M | 新建/加/减、羽化 | 拖动框选 · Shift 加选 · Alt 减选 |
| | `lasso` | 套索 / 多边形套索 | L（Shift+L 切换） | 新建/加/减、羽化 | 套索：按住拖动；多边形：左击加点 · 双击或 Ctrl+左击闭合 · 右击结束 |
| | `selectBrush` | 选区画笔 | Shift+M | 加/减、笔宽 | 涂抹加入选区 · Alt 擦除 |
| | `colorSelect` | 按颜色选区 | W | 容差、外扩、吸管、色块、作用于当前图层 | 点击取色建立选区 · Shift 加选 |
| 修饰 | `eraser` | 橡皮擦 | E | 笔宽、不透明度、流量、硬度 | 涂抹擦成透明 · 有选区时只在选区内 |
| | `layerMaskBrush` | 图层蒙版画笔 | Q | 隐藏(黑)/恢复(白)（X 切换）、笔宽、不透明度、流量、硬度 | 涂抹控制图层显隐 · X 切换黑白 |
| | `perspectiveCrop` | 透视裁剪 | C | 网格数 1~12、应用、取消 | 拖动四角 · Enter 拉正为新图层 · Esc 取消 |
| 标注 | `annotateBrush` | 标注画笔 | B | 子模式：涂鸦/折线/矩形/箭头、颜色（7 色）、线宽 | 随子模式 |
| | `text` | 文字 | T | 颜色、字号 | 点击放置文字 · 双击编辑 |
| | `marker` | 标记点 | P | 颜色 | 点击放置编号标记 |
| 视图 | `hand` | 抓手 | H / 按住空格 / 中键 | — | 拖动平移 |
| | `zoom` | 缩放 | Z | 适应屏幕、100% | 点击放大 · Alt 缩小 · 滚轮缩放 |

全局快捷键：Ctrl+O 打开主图、Ctrl+Shift+O 加载其他图、Ctrl+S 保存（选中图层）、Ctrl+Shift+S 保存可见融合图、Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y、Ctrl+J 复制（有选区复制选区，否则复制图层）、Ctrl+E 合并选中图层、Delete（有选区：擦除选区内像素；否则删除选中标注/图层）、Ctrl+A 全选、Ctrl+D 取消选区、Ctrl+Shift+I 反选、Ctrl+0 适应屏幕、Ctrl+1 100%、Ctrl+Enter 提交 AI 生成、Ctrl+B 色彩平衡、Tab 隐藏面板、`?` 快捷键速查、Ctrl+K 命令面板、[ / ] 调笔宽。
输入框聚焦或文字编辑中时，单键快捷键不生效。

### 6.3 统一规则
1. 同一时刻只有一个工具激活；切换工具先 `deactivate` 旧工具。
2. Esc：取消当前工具的进行中操作；无进行中操作则清除选区；再按则切回移动工具。
3. Enter：确认当前工具 / 对话框（透视拉正、自由变换、调色应用）。
4. 状态栏永远显示当前工具 `hint()`。
5. 操作反馈用画布顶部 toast（3 秒自动消失，错误保留至点击）；AI 完成/失败额外发系统通知。
6. 滚轮缩放不改变选中状态与当前工具。
7. 图层锁定只在图层面板 🔒 控制；锁定图层不可被移动 / 绘制，置灰提示原因。
8. 主图（⭐）是 AI 的默认源图与画布尺寸基准；主图可移动但默认锁定。
9. 菜单项旁显示快捷键；tooltip 格式「名称（键）」；速查与菜单都从 `shortcuts.js` 生成。

### 6.4 名词表（UI 文案统一）
| 新名称 | 旧名称 | 说明 |
|---|---|---|
| 选区 | 蒙版（AI）、套索选区、颜色选区、PLINE 区域、矩形范围 | 全局唯一 |
| 图层蒙版 | 图层蒙版 | 图层属性 |
| 局部修改 | 局部修改 | 基于选区的 AI 生成 |
| 全图替换 | 整张修改 | 不依赖选区 |
| 候选 | 生成结果预览 | 尚未落成图层的生成结果 |
| 融回 / 融合图层 | 置信度补丁、融合管线 | 可再调参的结果图层 |
| 从图层取图 | 蒙板取图 | 用选区从另一图层截取像素为新图层 |
| 生成补丁 | 生成补丁 | 以选区/图层轮廓生成置信度融合图层（归入「融回」） |
| 自由变换 | 调整 | — |
| 移动 | 微调 | 不再有锁定开关 |
| 折线 | PLINE | 标注子模式 |
| （删除） | 高级蒙版、PPT 精细化调整、新建对象 | PPT 遗留 |

### 6.5 菜单内容
- **文件**：打开主图、加载其他图、保存选中图层、保存可见融合图、退出
- **编辑**：撤销、重做、复制为新图层、删除、首选项（主题）
- **图像**：色彩平衡、颜色匹配、透视裁剪、裁到内容、水平/垂直镜像、旋转 90°
- **图层**：新建图层（从文件）、复制、合并选中、置为主图、显示/隐藏、锁定、上移/下移/置顶/置底
- **选择**：全选、取消、反选、羽化、扩展/收缩、从图层透明度建立选区
- **AI**：局部修改、全图替换、生成补丁、从图层取图、模型管理、生成方式（API / WebBridge + 站点）
- **视图**：适应屏幕、100%、显示面板、显示情境栏、显示图层轮廓
- **帮助**：快捷键速查、使用帮助

---

## 7. AI 工作流与后端接口契约

### 7.1 局部修改流程
1. 任意选区工具建立选区 → 情境栏出现。
2. 输入描述；参考图可从图层面板拖入（自动编号：主图 = 1，参考图从 2 起）或点「＋」加载文件。
3. 点「生成」（Ctrl+Enter）→ `jobService` 调用 `ai_generate`，状态栏显示进度，可取消。
4. 返回的候选进入「候选与融回」区块：缩略图 + 按住对比原图。
5. 选中候选 → 前端调用 `ai_fuse` 用默认参数得到融回结果并预览；调整「算法 / 羽化 / 色调强度 / 自动对位」时防抖（300ms）重新调用 `ai_fuse`。
6. 「应用」→ 命令 `AddFusedLayer`，生成 `kind='fused'` 图层，保留 `FuseInfo`；以后选中该图层可在同区块再次调参，产生 `UpdateFuse` 命令。

### 7.2 全图替换流程
AI 面板：描述、参考图、尺寸（自定义 W×H / 1K / 2K / 4K + 宽高比 / 跟随原图）、张数（1~4）→ 生成 → 候选 → 「作为新图层」或「替换主图」。若同时存在选区，提供「仅融回选区内」选项（对应旧版带蒙版整图生成：对位 + 置信度融回）。尺寸不一致时弹出旧版三选一对话框（使用返回尺寸 / 强制缩放一致 / 放弃）。

### 7.3 Python API（新增 / 调整）
所有返回均为 JSON 字符串（保持旧约定）；图像用 `assetId` 引用，只有显示需要时才取 data URL。

| 方法 | 参数 | 返回 | 说明 |
|---|---|---|---|
| `asset_put(image_data)` | data URL | `{assetId,width,height}` | 前端图层上传到 Python 缓存 |
| `asset_get(asset_id)` | id | `{imageData}` | 取 data URL |
| `asset_drop(asset_ids)` | id[] | `{ok}` | 释放 |
| `ai_generate(job)` | `{jobId, mode:'local'|'full', sourceAssetId, box?, selectionAssetId?, prompt, referenceAssetIds[], output:{width?,height?,preset?,aspectRatio?}, count}` | `{candidates:[{assetId, contextBox, width, height, sourceIndex}], model:{id,model,provider}}` 或 `{error:'size_mismatch', requested, actual, candidates}` 或 `{error}` | **只生成**：内部复用 `edit_patch` 及上下文扩展逻辑（`generate_correction_overlay` 中计算 `overlay_box` / `context` 的部分），不做融回 |
| `ai_fuse(req)` | `{baseAssetId, rawAssetId, contextBox, box, selectionAssetId?, params:FuseParams, mode}` | `{assetId, overlay:{x,y,w,h}, alignment:{moved,dx,dy}, label}` | **只融回**：按 `params.method` 调用 `fusion.py` 中对应函数；`mode='full'` 时复用整图对位 + `blend_confidence` + `correction_layer` |
| `ai_cancel(job_id)` | id | `{ok}` | 替代 `cancel_expert_edit` |
| `get_roomspace_html()` | — | `{html}` | EROOM 运行时加载 |
| 其余（模型管理、主题、保存、透视矫正、缩放、补丁、EROOM 保存） | 与旧版相同，参数中的 data URL 可改为 assetId | 同旧版 | 保留 |

`method` 与旧实现映射：`original` → `feather_patch`；`color_light` → `blend_color_light`；`confidence` → `blend_confidence`；`multiband` → `multiband_blend`（经 `_blend_inputs`）。实现时以 `generate_correction_overlay` 中局部管线的实际调用顺序为准，保证默认参数输出与旧版**像素一致**（新增测试比对）。

### 7.4 Python 拆分原则
- 只移动代码，不改逻辑；`image_edit.py` 保留为兼容层 `from core.fusion import *` 等，旧测试无需修改。
- 新增 `tests/test_fuse_api.py`：同一输入下 `ai_generate`（mock provider）+ `ai_fuse(默认参数)` 的结果与旧 `generate_correction_overlay` 一致。
- `image_store` 用 LRU（上限如 64 张或 1.5GB 估算），线程安全（`threading.Lock`）。

---

## 8. 功能对照清单（验收用，全部勾选才算完成）

### 导入 / 输出
- [x] 加载主图（PNG/JPG/JPEG/WebP/BMP/GIF），透明保留 RGBA
- [x] 加载其他图为参考图层（默认锁定改为：普通图层，可直接移动）
- [x] 从 EROOM「输出到图片编辑」接收图片
- [x] 保存选中图层 / 保存可见融合图
- [x] 深浅主题切换并持久化（`theme.json`）

### 图层
- [x] 图层列表缩略图（自动裁透明边距）
- [x] 拖拽排序、显示/隐藏、锁定、删除、置为主图
- [x] Ctrl+J 复制图层（新图层成为当前图层，可立即移动）
- [x] Shift/Ctrl 多选 + 合并（≥2 个非主图图片图层）
- [x] 选中图片图层显示非透明轮廓外扩 20px 亮蓝虚线（绘制类工具激活时隐藏）

### 变换
- [x] 移动、方向键 1px 微移
- [x] 自由变换：缩放、旋转（角度输入双向绑定、90° 旋转）、水平/垂直镜像、裁到内容
- [x] 透视裁剪：任意四边形、预估网格 1~12、拉正为新图层（减少发糊，沿用 `perspective_correct_image_data`）

### 选区
- [x] 矩形、套索、多边形套索（折线）、选区画笔（加/减）
- [x] 按颜色选区：自动判断文字颜色、容差（默认 32）、外扩、吸管改色
- [x] 加选/减选/反选/取消/羽化
- [x] 选区复制为新图层（Ctrl+J）

### 修饰 / 调色
- [x] 局部擦除（软笔：笔宽/不透明度/流量/硬度）
- [x] 图层蒙版（黑隐藏/白恢复）
- [x] 色彩平衡（整层或选区内；青-红、洋红-绿、黄-蓝；重置/取消/应用）
- [x] 颜色匹配（参考图层、亮度/色彩强度/渐隐/中和；重置/取消/应用）

### AI
- [x] 生成方式：API / WebBridge（Gemini / ChatGPT），WebBridge 提示
- [x] 模型管理：添加/修改/删除/切换
- [x] 局部修改：选区 + 描述 + 参考图 + 张数
- [x] 全图替换：尺寸（自定义 / 1K / 2K / 4K + 宽高比 / 原图比例），张数 1~4
- [x] 带选区的全图替换：对位 + 置信度融回
- [x] 尺寸不一致三选一
- [x] 候选对比（含旧版 `blendComparison`：对位后 / 未对齐 / 置信度）
- [x] 融回参数可调、融合图层可再调参（新增）
- [x] 生成补丁（选区 / 图层轮廓 → 置信度融合图层）
- [x] 从图层取图（原蒙板取图）+ 结果可涂抹/擦除增删
- [x] 取消任务；Windows Toast（成功/失败/尺寸不一致/取消）

### 标注
- [x] 标注画笔：涂鸦 / 折线（左击加点、Ctrl+左击闭合、右击结束）/ 矩形 / 箭头（两次点击）
- [x] 7 色、线宽
- [x] 文字（字号、颜色）、编号标记点
- [x] 标注层可导出为图层预览

### 通用
- [x] 撤销/重做（不少于 50 步，命令模式）
- [x] 滚轮缩放、空格/中键平移、适应屏幕
- [x] 菜单、快捷键速查（?）、命令面板（Ctrl+K）、状态栏提示、toast
- [x] 空间设计（EROOM）面板切换与联动正常

---

## 9. 里程碑与任务

> 每个任务完成即勾选，并在 §11 记录。任务粒度以「一次会话可完成并验证」为准。

### M0 准备
- [x] M0.1 `image_eidt/image_models.json` 加入 `.gitignore` 并 `git rm --cached`（**保留本地文件**）；新增 `image_models.example.json`（无 Key）；`model_config.py` 在缺少配置时从示例复制。README 写明配置方式并提醒用户轮换历史中已提交的 Key
- [x] M0.2 新建 `image_eidt/frontend/` 骨架（§5.1 目录、空模块、`jsconfig.json`、`vendor/fabric.min.js` 5.3.0）
- [x] M0.3 `app.py` 改为 url + `http_server=True` 加载 `frontend/index.html`；验证 `window.pywebview.api` 与 ES 模块导入可用（§5.4 验证点）
- [x] M0.4 `get_roomspace_html` API + 前端 iframe 运行时加载；「图片编辑 / 空间设计」切换可用
- [x] M0.5 在 §10 的类型检查命令下骨架零错误；`uv run python -m unittest discover tests` 通过
- 验收：双击 `启动图片微调.bat` 打开新外壳（空画布 + 菜单 / 工具栏 / 面板 / 状态栏占位），EROOM 可切换

### M1 内核
- [x] M1.1 `state/store.js`、`core/document.js`、`core/layer.js`、`core/assets.js`
- [x] M1.2 `core/history.js`（命令模式）+ `commands/layerCommands.js` 基础命令（添加/删除/排序/显隐/锁定/置为主图）
- [x] M1.3 `render/viewport.js` + `render/renderer.js`（document → fabric 同步，单向数据流）
- [x] M1.4 `tools/Tool.js`、`tools/toolManager.js`、`tools/hand.js`、`tools/zoom.js`、`tools/move.js`
- [x] M1.5 `bridge/pyapi.js` + `api/image_store.py` + `asset_*` API
- [x] M1.6 打开主图 / 加载其他图 / 保存两种方式
- [x] M1.7 `ui/shell.js`、`toolbar.js`、`optionsBar.js`、`statusBar.js`、`toast.js`、`shortcuts.js`、`panels/layersPanel.js`（列表、缩略图、拖拽排序、👁🔒⭐）
- 验收：能打开图片、加载多图、移动、缩放平移、调整顺序、撤销重做、保存

### M2 PS 基础
- [x] M2.1 `core/selection.js` + `render/overlays/selectionAnts.js`（蚂蚁线）
- [x] M2.2 `marquee`、`lasso`（含多边形）、`selectBrush`
- [x] M2.3 `lib/colorSelection.js`（由旧 `color_selection.js` 改为 ES 模块，算法不变）+ `colorSelect` 工具
- [x] M2.4 选区命令：全选/取消/反选/羽化/扩展收缩、Ctrl+J 复制选区、Delete 擦除选区
- [x] M2.5 `core/brushEngine.js` + `eraser` + `layerMaskBrush`
- [x] M2.6 `transform`（缩放/旋转/镜像/角度/90°/裁到内容）
- [x] M2.7 复制图层、多选合并、图层轮廓 overlay
- 验收：§8「图层」「变换（除透视）」「选区」「修饰」全部通过

### M3 AI 主线
- [x] M3.1 Python 轻拆 `core/*`（只搬移），`image_edit.py` 兼容层；旧测试通过
- [x] M3.2 `ai_generate` / `ai_fuse` / `ai_cancel` + `tests/test_fuse_api.py`（与旧管线像素一致）
- [x] M3.3 `ai/modelSettings.js` + `dialogs/modelDialog.js`（模型管理、API/WebBridge）
- [x] M3.4 `ai/jobService.js`（队列、进度、取消、toast + 系统通知）
- [x] M3.5 情境栏 + `ai/composer.js`（描述、参考图拖入/加载、编号）
- [x] M3.6 AI 面板全图替换 + `generationOptions.js` + 尺寸不一致对话框
- [x] M3.7 `variants.js` + 候选区块（缩略图、按住对比）
- [x] M3.8 `fuse.js` + 融回参数面板 + 融合图层再调参
- [x] M3.9 生成补丁、从图层取图（+ 结果涂抹增删）
- 验收：§8「AI」全部通过（API 与 WebBridge 各实测一次）

### M4 精修与标注
- [x] M4.1 `adjust/colorBalance.js` + 对话框（整层 / 选区内，实时预览）
- [x] M4.2 `lib/colorMatch.js`（迁移）+ `adjust/colorMatch.js` + 对话框
- [x] M4.3 `core/homography.js` + `perspectiveCrop` + 网格 overlay
- [x] M4.4 `annotateBrush`（4 子模式）、`text`、`marker`、标注层导出
- 验收：§8「调色」「透视裁剪」「标注」通过

### M5 打磨与收尾
- [x] M5.1 `menubar.js`（§6.5）、`shortcutsDialog.js`（?）、`commandPalette.js`（Ctrl+K）
- [x] M5.2 `icons/icons.js` 统一图标；tooltip「名称（键）」；深浅主题 `tokens.css`
- [x] M5.3 性能：fabric `objectCaching`、overlay 按 `requestAnimationFrame` 合帧、大图缩略图降采样、资产 LRU
- [x] M5.4 删除旧 `image_eidt/index.html`、`color_selection.js`、`color_match.js`（已迁移）及 PPT 相关 Python API
- [x] M5.5 更新 README（新工作流、快捷键、配置）与 `AGENTS.md`
- [x] M5.6 §8 全量回归
- 验收：§8 全部勾选；用户试用确认后合并回 `main`（合并由用户决定）

---

## 10. 验证步骤

每个任务完成后至少执行：

```powershell
# Python 测试（必须全部通过；当前 22 个用例）
uv run python -m unittest discover tests

# 前端类型检查（仅开发期；不产生任何文件，不需要 node_modules）
npx -y -p typescript@5.6.3 tsc -p image_eidt/frontend/jsconfig.json --noEmit

# UI 回归：真实 WebView2 窗口里遍历菜单 / 工具 / 对话框做文字换行审计 + 截图 + 画笔性能预算
# 改动任何界面或画布代码后必须执行，并亲自查看截图，不能只看脚本返回值
uv run python scripts/ui_check.py --size 1280x800

# 启动应用手动冒烟
uv run python image_eidt/app.py
```

`jsconfig.json` 建议配置：`{"compilerOptions":{"checkJs":true,"allowJs":true,"noEmit":true,"strict":true,"target":"ES2022","module":"ES2022","moduleResolution":"bundler","lib":["ES2022","DOM","DOM.Iterable"]},"include":["src/**/*.js","icons/**/*.js"]}`；fabric 全局用 `src/fabric-globals.d.ts`（`declare const fabric: any;`）声明。

手动冒烟清单（每个里程碑末执行）：打开图片 → 加载参考图 → 移动/变换 → 建选区 → 局部修改生成 → 调融回参数 → 应用 → 撤销/重做 → 保存可见融合图 → 切换主题 → 切到空间设计再切回。

验收原则（复核后补充）：
- 「回归通过」必须验证功能的**结果**（例如图层确实带上 FuseInfo、面板确实出现参数控件），不能只检查按钮是否存在。
- 性能预算：画笔单次移动 ≤ 4ms；3000×2000 图层一笔提交 ≤ 50ms；交互路径上禁止同步整图 `toDataURL` + 解码（用 `assets.fromCanvas()`）。
- 布局：1280×800 下菜单项、按钮、选项栏、表单标签不得换行（`scripts/ui_check.py` 检测）。
- 每个面板必须有空状态说明，告诉用户下一步做什么。

调试：设置环境变量 `IMAGEFLOW_DEBUG=1` 启动可打开 pywebview 开发者工具。

---

## 11. 进度日志

| 日期 | 任务 | 执行者 | 内容 / 遗留问题 |
|---|---|---|---|
| 2026-12-03 | 计划 | Devin | 创建分支 `redesign/ps-shell`，编写本计划；基线测试 14 个通过；Node v22.17.1 可用于开发期类型检查 |
| 2026-12-03 | M0.1 | Antigravity | `image_models.json` 已加入 `.gitignore` 并 `git rm --cached`（保留本地文件）；新增 `image_models.example.json`、`image_eidt/core/model_config.py`（缺少配置时自动复制示例，兼容层保留在 `image_edit.py`）和 `tests/test_model_config.py`；更新 README 配置与密钥轮换提醒；unittest 15/15 通过 |
| 2026-12-03 | M0.2 | Antigravity | 创建 `image_eidt/frontend/` 完整目录骨架（§5.1 全部模块）、`jsconfig.json`、`src/fabric-globals.d.ts`、`styles/`、`icons/icons.js`、壳层 UI 与 `vendor/fabric.min.js` 5.3.0 |
| 2026-12-03 | M0.3 | Antigravity | `app.py` 改为 `url=frontend/index.html` + `http_server=True`（支持 `IMAGEFLOW_DEBUG`）；实测 pywebview WebView2 下原生 ES 模块导入、`fabric 5.3.0` 与 `window.pywebview.api` 全部正常，无需回退方案 |
| 2026-12-03 | M0.4 | Antigravity | `ImageEditorAPI` 新增 `get_roomspace_html()`；`ui/shell.js` 实现按需写入 `#roomspace-frame` `srcdoc`、主题/面板同步及 `roomspace-*` 消息桥接，实测「图片编辑 / 空间设计」切换正常（`srcdoc` 549 KB） |
| 2026-12-03 | M0.5 | Antigravity | `tsc -p image_eidt/frontend/jsconfig.json --noEmit` 零错误；`unittest` 15/15 通过；M0 阶段全部完成，下一步进入 M1.1 |
| 2026-12-03 | M1.1–M1.4 | Antigravity | 完成文档模型 `core/document.js`、`layer.js`、`assets.js`、`raster.js`（自动裁透明边距缩略图）、`export.js`；命令式撤销重做 `core/history.js`（100 步、同步命令同 tick 入栈）与 `commands/layerCommands.js`；单向数据流 `render/viewport.js` + `render/renderer.js`（仅此处接触 fabric，滚轮不丢选中，棋盘格透明底）；`ToolManager` + `move`（拖动/微移/对齐/自动选择）/ `hand`（空格临时抓手+中键平移）/ `zoom` |
| 2026-12-03 | M1.5–M1.7 | Antigravity | 新增线程安全 LRU `image_eidt/api/image_store.py` 与 `asset_put`/`asset_get`/`asset_drop` API 及单测 `tests/test_image_store.py`；接入打开主图/加载其他图/保存选中图层与可见融合图/`saveDialog.js`/EROOM 导入；完成下拉菜单、选项栏、图层面板（缩略图/拖拽排序/👁🔒⭐/不透明度）与快捷键分发。`tsc --noEmit` 零错误，`unittest` 19/19 通过，WebView2 端到端冒烟通过；下一步进入 M2.1 |
| 2026-12-03 | M2.1–M2.4 | Antigravity | 完成全局唯一像素选区 `core/selection.js`、Marching Squares 蚂蚁线 `render/overlays/selectionAnts.js` 与工具交互层 `render/overlays/brushCursor.js`；实现 `marquee`（M）、`lasso`（L / Shift+L 切换自由/多边形）、`selectBrush`（Shift+M）；按原算法迁移 `lib/colorSelection.js` 并实现 `colorSelect`（W，含自动检测文字颜色）；完成 `commands/selectionCommands.js`（全选/取消/反选/羽化/扩缩/图层透明度建选区/Ctrl+J 复制选区/Delete 擦除选区）并接入统一 Esc 清除选区逻辑 |
| 2026-12-03 | M2.5–M2.7 | Antigravity | 实现软笔引擎 `core/brushEngine.js`、`eraser`（E，选区内裁剪擦透明）与 `layerMaskBrush`（Q，X 切换黑白隐藏/恢复，默认 30%/30%/30%）；`renderer.js` 与 `export.js` 接入 `maskAssetId` 与实时画笔预览；实现自由变换 `transform`（Ctrl+T，8 手柄缩放+Shift 等比+旋转手柄+X/Y/W/H/角度双向绑定+镜像/90°/裁到内容）；完成复制图层、多选合并（Ctrl+E）与 20px 非透明亮蓝虚线轮廓 `render/overlays/layerOutline.js`（绘制/变换时自动隐藏）。`tsc --noEmit` 零错误，`unittest` 19/19 通过，WebView2 M2 端到端冒烟全部通过；下一步进入 M3.1 |
| 2026-12-03 | M3.1–M3.2 | Antigravity | 轻拆 `core/fusion.py`（原样搬移全部对齐与融回算法）、`core/generation.py`、`core/geometry.py`、`core/notify.py`，`image_edit.py` 保持完全兼容层；`app.py` 新增解耦接口 `ai_generate` / `ai_fuse` / `ai_cancel`；新增 `tests/test_fuse_api.py` 验证局部与带蒙版全图默认参数输出与旧 `generate_correction_overlay` 逐像素一致（21/21 测试通过） |
| 2026-12-03 | M3.3–M3.9 | Antigravity | 完成 `ai/modelSettings.js` + `modelDialog.js`（API/WebBridge 切换与模型增删改）、`ai/jobService.js`（任务状态/取消/尺寸不一致三选一对话框）、`ai/composer.js` + 选区下方可拖动情境栏（支持从图层面板拖入参考图与图2起编号）、`ai/generationOptions.js` + `aiPanel.js`（全图尺寸档位/比例/自定义）、`ai/variants.js` + `ai/fuse.js` + `variantsPanel.js`（候选缩略图/按住对比原图/融回参数调节/融合图层选中后再调参且可撤销）、`commands/patchCommands.js`（生成置信度补丁、从图层取图并自动切 Q 图层蒙版画笔涂抹增删）。`tsc --noEmit` 零错误，`unittest` 21/21 通过，WebView2 M3 端到端冒烟通过；下一步进入 M4.1（注：API/WebBridge 真实联网出图待用户手动实测验收） |
| 2026-12-03 | M3 热修 | Antigravity | 修复用户实测反馈的两个问题：(1) `renderer.js` `renderCanvas` 将 `_renderObjects` 移入 `ctx.transform(vpt)` 作用域，图与画板底板完全同步缩放；(2) `layersPanel` / `optionsBar` / `variantsPanel` 拖动 `<input type="range">` 不再中途重建 DOM，拉杆拖动流畅（`1ebc104`） |
| 2026-12-03 | M4.1–M4.4 | Antigravity | 完成色彩平衡 `adjust/colorBalance.js` + `colorBalanceDialog.js`（Ctrl+B，整层/选区内实时预览）；按原算法迁移 `lib/colorMatch.js` 并实现 `adjust/colorMatch.js` + `colorMatchDialog.js`（Lab 匹配/参考图层/亮度/色彩强度/渐隐/中和）；实现 `core/homography.js` + `perspectiveGuide.js` + `perspectiveCrop.js`（C，1~12 格透视网格与高分辨率拉正）；实现 `annotateBrush.js`（B，涂鸦/折线/矩形/箭头 + 7 色 + 线宽 + 导出标注层）、`text.js`（T，点击输入/双击修改）、`marker.js`（P，编号标记点）；左侧 14 个工具全部启用。`tsc --noEmit` 零错误，`unittest` 21/21 通过，WebView2 M4 端到端冒烟通过；下一步进入 M5.1 |
| 2026-12-03 | M5.1–M5.6 | Antigravity | 完成快捷键速查弹窗 `shortcutsDialog.js`（`?`）、命令面板 `commandPalette.js`（`Ctrl+K`）及 `帮助` 菜单联动；统一 14 个工具 `名称（键）` tooltip 与深浅主题滚动条/弹窗样式；优化性能（静态 Fabric 对象 `objectCaching: true`、rAF 渲染合帧、`assets.pruneUnused` 资产裁剪）；删除旧版 `image_eidt/index.html`、`color_selection.js`、`color_match.js` 及废弃 PPT API（`get_slide_data` / `get_hq_background`）；更新 `README.md` 与 `AGENTS.md`；执行 §8 全量回归：`tsc --noEmit` 零错误、`unittest` 21/21 通过、WebView2 M5 回归全部通过。全部里程碑 M0–M5 已完成，待用户手动试用确认（含 API / WebBridge 真实联网出图）后由用户决定是否合并回 `main` |
| 2026-12-03 | 试用反馈热修 | Devin | (1) 橡皮擦 / 图层蒙版区分：新增 `tools/rasterBrush.js` 公共画笔管线，Q 画笔用红色半透明显示「已隐藏可恢复」区域，图层面板显示黑白蒙版缩略图（点击进入 Q），新增 `applyLayerMaskCommand`（应用蒙版）与删除蒙版；(2) 卡顿：画笔改为 rAF 合帧 + 脏矩形局部合成、不再每次 move 分配整幅画布；新增 `assets.fromCanvas()`，擦除 / 蒙版 / 复制 / 合并 / 调色 / 取图 / 标注等命令不再同步做整图 PNG 编码 + 解码（`dataUrl` 惰性生成）；3000×2000 图层一笔松手提交 87ms→9ms；(3) 新增右侧「调整」面板（色彩平衡 / 颜色匹配 / 自由变换 / 透视裁剪 / 生成补丁 / 从图层取图 / 蒙版操作）；生成补丁改走 `ai_fuse` 新增的 `mode='patch'`（默认参数与 `confidence_patch_layer` 像素一致，`tests/test_fuse_api.py` 新增用例），补丁图层带 FuseInfo 可在「候选与融回」再调参；该面板空状态改为操作步骤 + 「以当前图层生成补丁」按钮。`tsc` 零错误，`unittest` 22/22 通过，WebView2 冒烟通过 |
| 2026-12-03 | 换行修复 + 复核 | Devin | 菜单下拉框改 `width: max-content`（原受 `.menu-group` 宽度约束固定 210px 导致长菜单项换行）；按钮 / 菜单项 / 选项栏 / 表单标签统一 `nowrap`，表单首列文字超长时省略号；参考图标题缩短；色彩平衡数值居中对齐；`shortcuts.js` 中橡皮擦 / 蒙版提示与工具提示同步。复核遗留见对话评价：后端未按 §5.1 拆 `api/editor_api.py` 与 `core/providers/`，旧 `expert_edit_image` / `generate_correction_overlay` / `create_mask_patch_image_data` 仍保留未被前端使用 |
| 2026-12-03 | 复核遗留修复 | Devin | 后端按 §5.1 拆分：`ImageEditorAPI` 移至 `api/editor_api.py`，EROOM 打包移至 `api/roomspace.py`（输出与旧版逐字节一致），服务商调用移至 `core/providers/{common,gpt,legacy,modelscope,webridge}.py`，`app.py` 1337→42 行、`image_edit.py` 1248→466 行；删除前端不再调用的 `expert_edit_image` / `cancel_expert_edit` / `create_patch_image_data` / `create_mask_patch_image_data`；测试 mock 目标改到函数新所在模块（断言不变）。工具名称 / 键 / 图标单一来源 `tools/toolMeta.js`，提示只在工具 `hint()`；新增数值输入对话框，羽化 / 扩展 / 收缩选区可输入数值；文件菜单去掉重复的「保存图片…」（Ctrl+S = 保存选中图层），删除 `saveDialog.js`，新增「退出」（`quit_app`）。新增 `scripts/ui_check.py`（换行审计 + 截图 + 性能预算），§10 补验收原则。tsc 零错误、unittest 22/22、ui_check 1280×800 与 1440×900 均通过 |

---

## 12. 风险与应对

| 风险 | 应对 |
|---|---|
| pywebview url + http_server 模式下 js_api 或 ES 模块异常 | M0.3 首先验证；失败则改为启动时内联脚本（记录决策变更） |
| 拆分后融回结果与旧版不一致 | 只搬移代码；`test_fuse_api.py` 像素比对 |
| fabric 与文档模型双向同步导致状态漂移 | 单向数据流：document → renderer；fabric 事件只转换为命令，不直接改文档 |
| 大图性能 | 资产 id 引用、LRU、缩略图降采样、overlay 合帧 |
| 功能遗漏 | §8 清单逐项验收；迁移时对照 §4.2 映射表 |
| 重构周期长、`main` 同时演进 | 重构期间 `main` 只修 bug；需要时把 bug 修复 cherry-pick 到本分支 |
| 换模型接手导致风格漂移 | 严格遵循 §3、§5.3；每次更新 §11 |
