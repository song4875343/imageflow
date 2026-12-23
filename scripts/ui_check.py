"""WebView2 UI regression check: text wrapping audit, screenshots and brush/command performance budgets.

Usage:  uv run python scripts/ui_check.py [--size 1280x800] [--out DIR]
Opens a real pywebview window (stays on top, closes itself), so do not use the mouse while it runs.
Exit code 1 when any text wraps or a performance budget is exceeded.
"""

import argparse
import json
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "image_eidt"))

import webview  # noqa: E402
from PIL import ImageGrab  # noqa: E402

import app  # noqa: E402

BUDGET_MOVE_MS = 4.0
BUDGET_COMMIT_MS = 50.0

SETUP_JS = r"""
(async () => {
  const D = await import('./src/core/document.js');
  const A = await import('./src/core/assets.js');
  const L = await import('./src/core/layer.js');
  const LC = await import('./src/commands/layerCommands.js');
  const H = await import('./src/core/history.js');
  const V = await import('./src/render/viewport.js');
  const mk = (w, h, c) => { const x = document.createElement('canvas'); x.width = w; x.height = h; const g = x.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, w, h); for (let i = 0; i < 4000; i++) { g.fillStyle = `hsl(${i % 360},60%,${30 + (i % 40)}%)`; g.fillRect((i * 97) % w, (i * 53) % h, 24, 24); } return x; };
  const main = A.assets.fromCanvas(mk(3000, 2000, '#3c8cdc'));
  D.doc.resetDocument({ width: 3000, height: 2000, mainLayer: L.createLayer({ kind: 'raster', name: '主图', assetId: main.id, locked: true }) });
  const ref = L.createLayer({ kind: 'reference', name: '参考图层名称比较长的一个图层', assetId: A.assets.fromCanvas(mk(3000, 2000, '#e0a030')).id, locked: false });
  await H.history.execute(LC.addLayerCommand(ref));
  D.doc.selectLayer(ref.id);
  V.viewport.fitToScreen();
  window.__setup = ref.id;
})();
"""

AUDIT_JS = r"""
(() => {
  const res = [];
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent.trim();
    const el = n.parentElement;
    if (!text || !el || !visible(el)) continue;
    if (el.closest('textarea, .panel-steps, .adjust-hint, .panel-placeholder, .toast, .shortcut-hint, p')) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)));
    if (tops.size > 1) res.push({ where: CTX, text: text.slice(0, 40), lines: tops.size, cls: String(el.className).slice(0, 40) });
  }
  return JSON.stringify(res);
})()
"""

PERF_JS = r"""
(async () => {
  const TM = await import('./src/tools/toolManager.js');
  const D = await import('./src/core/document.js');
  const out = {};
  for (const id of ['eraser', 'layerMaskBrush']) {
    D.doc.selectLayer(window.__setup);
    TM.toolManager.activate(id);
    const t = TM.toolManager.getActive();
    const ev = (x, y) => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false });
    t.pointerDown(ev(600, 600));
    let worst = 0;
    for (let i = 0; i < 80; i++) {
      const s = performance.now();
      t.pointerMove(ev(600 + i * 20, 600 + i * 9));
      worst = Math.max(worst, performance.now() - s);
      if (i % 4 === 0) await new Promise((r) => requestAnimationFrame(() => r()));
    }
    const s = performance.now();
    await t.pointerUp(ev(0, 0));
    out[id] = { moveMaxMs: +worst.toFixed(2), commitMs: +(performance.now() - s).toFixed(1) };
  }
  TM.toolManager.activate('move');
  window.__perf = out;
})();
"""

TRANSFORM_SYNC_JS = r"""
(async () => {
  const D = await import('./src/core/document.js');
  const A = await import('./src/core/assets.js');
  const L = await import('./src/core/layer.js');
  const H = await import('./src/core/history.js');
  const TM = await import('./src/tools/toolManager.js');
  const T = await import('./src/tools/transform.js');
  const canvas = document.createElement('canvas');
  canvas.width = 300;
  canvas.height = 200;
  const layer = L.createLayer({ kind: 'raster', name: '同步旋转测试', assetId: A.assets.fromCanvas(canvas).id });
  const readThumbnailSize = async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const image = document.querySelector(`[data-layer-id="${layer.id}"] .layer-thumb img`);
    if (!image) throw new Error('未找到图层缩略图');
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  };
  H.history.clear();
  D.doc.resetDocument({ width: 300, height: 200, mainLayer: layer });
  const thumbBefore = await readThumbnailSize();
  TM.toolManager.activate('transform');
  T.transformActions.setSyncCanvas(true);
  T.transformActions.rotateBy(90);
  T.transformActions.commit();
  const rotated = { width: D.doc.getState().width, height: D.doc.getState().height };
  const thumbRotated = await readThumbnailSize();
  await H.history.undo();
  const undone = { width: D.doc.getState().width, height: D.doc.getState().height };
  const thumbUndone = await readThumbnailSize();
  await H.history.redo();
  const redone = { width: D.doc.getState().width, height: D.doc.getState().height };
  const thumbRedone = await readThumbnailSize();
  window.__transformSync = { rotated, undone, redone, thumbBefore, thumbRotated, thumbUndone, thumbRedone };
})();
"""


def wait(win, expr, timeout=15.0):
    end = time.time() + timeout
    while time.time() < end:
        value = win.evaluate_js(expr)
        if value:
            return value
        time.sleep(0.2)
    raise TimeoutError(expr)


def audit(win, ctx):
    return json.loads(win.evaluate_js(AUDIT_JS.replace("CTX", json.dumps(ctx, ensure_ascii=False))))


def run(win, out_dir, report):
    try:
        wait(win, "Boolean(window.pywebview && window.pywebview.api && document.querySelector('#panel-adjust'))")
        win.evaluate_js(SETUP_JS)
        wait(win, "window.__setup || null")
        time.sleep(0.8)
        wraps = audit(win, "主界面")
        ImageGrab.grab().save(out_dir / "main.png")
        win.evaluate_js("document.querySelector('#right-sidebar').scrollTop = 99999")
        time.sleep(0.3)
        wraps += audit(win, "右侧面板底部")
        ImageGrab.grab().save(out_dir / "sidebar_bottom.png")
        win.evaluate_js("document.querySelector('#right-sidebar').scrollTop = 0")

        count = win.evaluate_js("document.querySelectorAll('.menu-group').length")
        for i in range(count):
            name = win.evaluate_js(
                f"(() => {{ document.body.click(); const g = document.querySelectorAll('.menu-group')[{i}]; g.querySelector('.menu-trigger').click(); return g.querySelector('.menu-trigger').innerText; }})()"
            )
            time.sleep(0.25)
            wraps += audit(win, f"菜单:{name}")
            ImageGrab.grab().save(out_dir / f"menu_{i}.png")
        win.evaluate_js("document.body.click()")

        tools = win.evaluate_js("[...document.querySelectorAll('#toolbar .tool-btn')].map((b) => b.dataset.toolId)")
        for tool_id in tools:
            win.evaluate_js(f"import('./src/tools/toolManager.js').then((m) => m.toolManager.activate({json.dumps(tool_id)}))")
            time.sleep(0.25)
            wraps += audit(win, f"工具:{tool_id}")
        win.evaluate_js("import('./src/tools/toolManager.js').then((m) => m.toolManager.activate('move'))")

        dialogs = [
            ("色彩平衡", "./src/ui/dialogs/colorBalanceDialog.js", "openColorBalanceDialog()"),
            ("颜色匹配", "./src/ui/dialogs/colorMatchDialog.js", "openColorMatchDialog()"),
            ("快捷键速查", "./src/ui/dialogs/shortcutsDialog.js", "openShortcutsDialog()"),
            ("模型管理", "./src/ui/dialogs/modelDialog.js", "openModelDialog()"),
            ("数值输入", "./src/ui/dialogs/numberDialog.js", "requestNumber({title: '羽化选区', label: '羽化半径', value: 8, min: 1, max: 64})"),
        ]
        for idx, (label, module, call) in enumerate(dialogs):
            win.evaluate_js(f"import({json.dumps(module)}).then((m) => {{ m.{call}; }})")
            time.sleep(0.8)
            wraps += audit(win, f"对话框:{label}")
            ImageGrab.grab().save(out_dir / f"dialog_{idx}.png")
            win.evaluate_js("document.querySelectorAll('.dialog-backdrop [data-cancel], .dialog-backdrop [data-close]').forEach((b) => b.click()); window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))")
            time.sleep(0.3)

        win.evaluate_js(PERF_JS)
        perf = json.loads(wait(win, "window.__perf ? JSON.stringify(window.__perf) : null", 60))
        win.evaluate_js(TRANSFORM_SYNC_JS)
        transform_sync = json.loads(
            wait(win, "window.__transformSync ? JSON.stringify(window.__transformSync) : null", 15)
        )
        report.update({"wraps": wraps, "perf": perf, "transformSync": transform_sync})
    except Exception as exc:
        report["error"] = repr(exc)
    finally:
        win.destroy()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--size", default="1280x800")
    parser.add_argument("--out", default=str(Path(tempfile.gettempdir()) / "imageflow_ui_check"))
    args = parser.parse_args()
    width, height = (int(v) for v in args.size.lower().split("x"))
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    report = {}
    api = app.ImageEditorAPI()
    win = webview.create_window(
        "图片编辑 UI 检查", url=str(app.FRONTEND_DIR / "index.html"), js_api=api,
        width=width, height=height, x=0, y=0, on_top=True,
    )
    api._window = win
    webview.start(run, (win, out_dir, report), http_server=True)

    failures = []
    if "error" in report:
        failures.append(f"脚本出错：{report['error']}")
    for w in report.get("wraps", []):
        failures.append(f"换行 [{w['where']}] 「{w['text']}」 {w['lines']} 行 ({w['cls']})")
    for tool_id, p in report.get("perf", {}).items():
        move_ms, commit_ms = p["moveMaxMs"], p["commitMs"]
        line = f"性能 {tool_id}: 单次移动最长 {move_ms}ms（预算 {BUDGET_MOVE_MS}）, 提交 {commit_ms}ms（预算 {BUDGET_COMMIT_MS}）"
        print(line)
        if move_ms > BUDGET_MOVE_MS or commit_ms > BUDGET_COMMIT_MS:
            failures.append(line)
    expected_transform_sync = {
        "rotated": {"width": 200, "height": 300},
        "undone": {"width": 300, "height": 200},
        "redone": {"width": 200, "height": 300},
      "thumbBefore": {"width": 72, "height": 48},
      "thumbRotated": {"width": 48, "height": 72},
      "thumbUndone": {"width": 72, "height": 48},
      "thumbRedone": {"width": 48, "height": 72},
    }
    if report.get("transformSync") != expected_transform_sync:
        failures.append(f"画布同步旋转结果不符：{report.get('transformSync')}")
    (out_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"截图与报告：{out_dir}")
    for f in failures:
        print("FAIL", f)
    print("UI 检查通过" if not failures else f"UI 检查失败：{len(failures)} 项")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
