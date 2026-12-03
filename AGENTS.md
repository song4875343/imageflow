# AGENTS.md

## 项目概况
- 分支 `redesign/ps-shell` 已完成图片编辑模块类 PS 界面与模块化架构重构（详见 `docs/redesign/PLAN.md`）。
- 前端位于 `image_eidt/frontend/`（原生 ES 模块 + JSDoc `@ts-check` + 本地内置 `vendor/fabric.min.js` 5.3.0），由 `image_eidt/app.py` 以 `url` + `http_server=True` 加载。
- 后端拆分：`image_eidt/api/image_store.py`（LRU 资产缓存）、`image_eidt/core/{model_config,fusion,generation,geometry,notify}.py`，`image_eidt/image_edit.py` 保留兼容导出。

## 常用命令
- 启动：`uv run python image_eidt/app.py`（或双击 `启动图片微调.bat`；设 `IMAGEFLOW_DEBUG=1` 开 DevTools）
- Python 测试：`uv run python -m unittest discover tests`
- 前端类型检查（开发期）：`npx -y -p typescript@5.6.3 tsc -p image_eidt/frontend/jsconfig.json --noEmit`

## 约束
- 运行时不引入任何构建步骤或 `node_modules`（原生 ES 模块 + JSDoc）。
- `image_eidt/core/fusion.py` 中的融回 / 对齐算法不得随意改变数值行为，`tests/test_blend_variants.py` 与 `tests/test_fuse_api.py` 必须全部通过。
- 只有 `image_eidt/frontend/src/render/renderer.js` 允许直接调用 `fabric`；所有可撤销文档变更走 `core/history.js` 命令模式。
- 不提交 API Key（`image_eidt/image_models.json` 已在 `.gitignore` 中忽略）。
