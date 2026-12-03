# ImageFlow — 图片编辑 + 空间设计（EROOM）桌面应用

基于 `pywebview` 的 Windows 桌面应用，将 **轻型 PS + AI 图像编辑** 与 **3D 空间设计（EROOM）** 集成在同一工作台：

- **图片编辑**：类 Photoshop 交互壳层（顶部菜单栏 + 固定选项栏 + 左侧 14 工具栏 + 右侧可折叠面板 + 选区情境栏 + 状态栏提示），零构建、原生 ES 模块架构；提供全局选区、多图层管理、修饰调色、透视拉正、标注与「生成/融回解耦」的 AI 工作流。
- **空间设计（EROOM）**：基于 three.js 的 3D 房间展示与平面编辑器，支持一键渲染并「输出到图片编辑」。

---

## 核心工作流

### 1. AI 局部修改（选区 → 情境栏 → 候选与融回 → 可再调融合图层）
1. 打开主图（`Ctrl+O`），用任意选区工具（矩形 `M`、套索/多边形 `L` / `Shift+L`、选区画笔 `Shift+M`、按颜色选区 `W`）建立全局选区。
2. 选区下方自动出现可拖动的**情境栏**，输入修改描述（可从右侧图层面板拖入参考图，主图=图1、参考图从图2起编号），按 `Ctrl+Enter` 提交生成。
3. 返回候选进入右侧「候选与融回」区：支持**按住对比原图**，实时调节**融回算法**（置信度自适应 / 色光优先 / 原始多频段 / Lab 多频段）、**羽化半径**、**色调协调强度**与**自动对位**。
4. 点击「应用为融合图层」落成独立图层；后续随时选中该融合图层仍可再次调节融回参数且每步可撤销。

### 2. AI 全图替换
- 在右侧「AI 生成」面板填写描述、选择尺寸模式（跟随原图 / `1K·2K·4K` + 宽高比 / 自定义像素）与张数（1~4），点击「全图替换」。
- 若当前存在选区，可勾选「全图替换时仅融回选区内」（自动对位 + 置信度融回）。尺寸不一致时弹出三选一确认框（强制缩放一致 / 使用返回尺寸 / 放弃）。

### 3. 轻量 PS 功能
- **图层**：缩略图自动裁透明边距、拖拽排序、👁 显隐、🔒 锁定、⭐ 置为主图、不透明度滑块、`Ctrl+J` 复制选区或图层、Shift/Ctrl 多选 + `Ctrl+E` 合并非主图图层、20px 非透明亮蓝虚线轮廓（绘制/变换时自动隐藏）。
- **变换与透视**：移动（`V`，方向键 1px / Shift 10px、六向对齐）、自由变换（`Ctrl+T`，8 手柄缩放、旋转手柄、X/Y/W/H/角度双向绑定、镜像、±90°、裁到非透明内容）、透视裁剪（`C`，1~12 格透视收敛网格 + 高分辨率拉正）。
- **修饰与调色**：软笔橡皮擦（`E`，选区内自动裁剪）、图层蒙版画笔（`Q`，`X` 切换黑隐藏/白恢复）、色彩平衡（`Ctrl+B`，整层/选区内实时预览）、颜色匹配（Reinhard Lab 空间匹配参考图层）。
- **标注**：涂鸦 / 折线 / 矩形 / 箭头（`B`，7 色 + 线宽）、文字（`T`，点击输入/双击修改）、编号标记点（`P`），支持导出标注层为独立位图图层。
- **补丁工具**：生成补丁（选中非主图图层按选区或非透明轮廓做置信度融回）、从图层取图（截取并附带可涂抹增删的图层蒙版）。

---

## 常用快捷键（按 `?` 查看完整速查，按 `Ctrl+K` 打开命令面板）

| 快捷键 | 功能 | 快捷键 | 功能 |
|---|---|---|---|
| `V` | 移动 | `Ctrl+O` / `Ctrl+Shift+O` | 打开主图 / 加载其他图层 |
| `Ctrl+T` | 自由变换 | `Ctrl+S` / `Ctrl+Shift+S` | 保存选中图层 / 保存可见融合图 |
| `M` / `Shift+M` | 矩形选框 / 选区画笔 | `Ctrl+Z` / `Ctrl+Shift+Z` | 撤销 / 重做（100 步命令模式） |
| `L` / `Shift+L` | 套索 / 切换多边形套索 | `Ctrl+J` / `Ctrl+E` | 复制选区或图层 / 合并选中图层 |
| `W` | 按颜色选区（含自动文字色） | `Ctrl+A` / `Ctrl+D` / `Ctrl+Shift+I` | 全选 / 取消选区 / 反选 |
| `E` / `Q` (`X`) | 橡皮擦 / 图层蒙版画笔（切黑白） | `Delete` | 擦除选区内像素 / 删除图层 |
| `C` | 透视裁剪 | `Ctrl+B` | 色彩平衡 |
| `B` / `T` / `P` | 标注画笔 / 文字 / 标记点 | `Ctrl+Enter` | 提交 AI 生成 |
| `H` / 按住空格 / 中键 | 抓手平移 | `Ctrl+0` / `Ctrl+1` | 适应屏幕 / 100% |
| `Z` / 滚轮 | 缩放（不丢选中） | `[` / `]` | 调小 / 调大笔宽 |
| `Esc` / `Enter` | 统一取消(→清选区→移动) / 确认 | `Tab` / `Ctrl+K` / `?` | 隐藏右侧面板 / 命令面板 / 快捷键速查 |

---

## 目录结构

```text
imageflow/
├── image_eidt/
│   ├── app.py                     # pywebview 桌面入口（创建窗口、启动）
│   ├── api/
│   │   ├── editor_api.py          # ImageEditorAPI（前端 window.pywebview.api）
│   │   ├── image_store.py         # 线程安全 LRU 图像资产缓存
│   │   └── roomspace.py           # 空间设计（EROOM）页面打包
│   ├── core/                      # 后端核心模块
│   │   ├── model_config.py        # 模型配置读写与缺失自动从示例复制
│   │   ├── fusion.py              # 对齐与融回算法 + 解耦 fuse_candidate
│   │   ├── generation.py          # 解耦候选生成 generate_candidates
│   │   ├── geometry.py            # 透视矫正几何工具
│   │   ├── notify.py              # Windows Toast 通知
│   │   └── providers/             # 各服务商调用（gpt / legacy / modelscope / webridge）+ edit_patch 分发
│   ├── image_edit.py              # 兼容导出层 + 旧版整合管线（测试基准）
│   ├── image_models.example.json  # 示例模型配置（不含真实 Key）
│   ├── image_models.json          # 本地模型配置（已忽略，不入库）
│   └── frontend/                  # 零构建原生 ES 模块前端（无 node_modules）
│       ├── index.html
│       ├── jsconfig.json          # 开发期 JSDoc 类型检查配置
│       ├── vendor/fabric.min.js   # 本地内置 fabric.js 5.3.0
│       ├── icons/icons.js         # 统一 Lucide 风格 SVG 图标
│       ├── styles/                # tokens.css / shell.css / components.css
│       └── src/                   # core / commands / render / tools / adjust / ai / lib / ui
├── roomspace/                     # 空间设计（EROOM）three.js 应用
├── webridge/                      # WebBridge 浏览器生图桥接
├── tests/                         # Python unittest 测试套件
└── 启动图片微调.bat                # Windows 一键启动脚本
```

---

## 启动与开发

```powershell
# 启动应用（或直接双击根目录 启动图片微调.bat）
uv run python image_eidt/app.py

# 开启 WebView2 开发者工具调试
$env:IMAGEFLOW_DEBUG="1"; uv run python image_eidt/app.py

# 运行 Python 单元测试
uv run python -m unittest discover tests

# 运行前端 JSDoc 类型检查（仅开发期，运行时零依赖）
npx -y -p typescript@5.6.3 tsc -p image_eidt/frontend/jsconfig.json --noEmit
```

---

## 模型配置与安全提醒

- `image_eidt/image_models.example.json`：随仓库提交的示例模板（无真实 Key）。
- `image_eidt/image_models.json`：本地实际使用的配置文件，已加入 `.gitignore`。首次启动缺少该文件时会自动从示例复制；可在应用内「AI → 模型与生成方式管理」中配置 API 模型或切换为 WebBridge 模式（Gemini / ChatGPT，需先启动本地 `127.0.0.1:10086` 桥接服务）。
- **安全提醒**：`image_eidt/image_models.json` 包含真实 API Key，切勿强制提交到仓库；如早期提交历史中曾包含真实 Key，请前往对应服务商后台及时轮换/吊销。
