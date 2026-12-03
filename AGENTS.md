# AGENTS.md

## 当前工作
- 分支 `redesign/ps-shell` 正在重构图片编辑模块界面与架构。
- 接手前必读：`docs/redesign/PLAN.md`（决策、架构、功能清单、里程碑、进度日志）。完成任务后在该文档勾选并追加进度日志。

## 常用命令
- 启动：`uv run python image_eidt/app.py`（或双击 `启动图片微调.bat`）
- Python 测试：`uv run python -m unittest discover tests`
- 前端类型检查（开发期）：`npx -y -p typescript@5.6.3 tsc -p image_eidt/frontend/jsconfig.json --noEmit`

## 约束
- 运行时不引入构建步骤或 node_modules（原生 ES 模块 + JSDoc）。
- 融回 / 对齐算法只搬移不改行为，`tests/test_blend_variants.py` 必须通过。
- 不提交 API Key（`image_eidt/image_models.json`）。
