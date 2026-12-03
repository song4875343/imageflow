"""Bundle the EROOM (roomspace) sources into a single HTML document for the iframe."""

from pathlib import Path

_ROOMSPACE_ROOT = Path(__file__).resolve().parents[2] / "roomspace"
_THREE_VERSION = "0.162.0"

_ROOMSPACE_DARK_THEME = """
/* ---- 深色主题 ---- */
body[data-theme="dark"] { background:#1e2124; color:#d6dce1; }
body[data-theme="dark"] #app { background:linear-gradient(rgba(255,255,255,.04) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.04) 1px,transparent 1px),#1e2124; background-size:24px 24px; }
body[data-theme="dark"] .topbar { background:rgba(30,33,36,.9); border-bottom-color:rgba(255,255,255,.1); }
body[data-theme="dark"] .brand strong { color:#eef2f5; }
body[data-theme="dark"] .brand span:last-child { color:#9aa5ad; }
body[data-theme="dark"] .icon-button, body[data-theme="dark"] .mode-button, body[data-theme="dark"] .legend button { border-color:rgba(255,255,255,.16); color:#d6dce1; background:rgba(255,255,255,.05); }
body[data-theme="dark"] .icon-button:hover, body[data-theme="dark"] .mode-button:hover, body[data-theme="dark"] .legend button:hover { border-color:#2f8a63; background:#262a2e; }
body[data-theme="dark"] .mode-button[aria-pressed="true"] { color:#fff; background:#1f6b4c; border-color:#2f8a63; }
body[data-theme="dark"] .spec-panel { color:#d6dce1; border-color:rgba(255,255,255,.12); background:rgba(36,39,43,.93); box-shadow:0 16px 42px rgba(0,0,0,.5); }
body[data-theme="dark"] .spec-panel h1 { color:#eef2f5; }
body[data-theme="dark"] .spec-panel dt, body[data-theme="dark"] .spec-panel dd { color:#c6cdd3; }
body[data-theme="dark"] .spec-panel dl div { border-top-color:rgba(255,255,255,.1); }
body[data-theme="dark"] .eyebrow { color:#d06a4a; }
body[data-theme="dark"] .model-picker-button { border-color:rgba(255,255,255,.18); color:#d6dce1; background:rgba(255,255,255,.06); }
body[data-theme="dark"] .model-picker-button:hover, body[data-theme="dark"] .model-picker-button[aria-expanded="true"] { border-color:#2f8a63; background:#262a2e; }
body[data-theme="dark"] .model-picker-menu { border-color:rgba(255,255,255,.16); background:#262a2e; box-shadow:0 18px 45px rgba(0,0,0,.5); }
body[data-theme="dark"] .model-picker-option { color:#d6dce1; }
body[data-theme="dark"] .model-picker-option:hover { color:#5fd3a0; }
body[data-theme="dark"] .model-picker-item[aria-selected="true"] { background:rgba(47,138,99,.2); }
body[data-theme="dark"] .model-picker-delete { color:#9aa5ad; }
body[data-theme="dark"] .data-file-button { color:#5fd3a0; }
body[data-theme="dark"] .wall-controls { border-top-color:rgba(255,255,255,.1); color:#9aa5ad; }
body[data-theme="dark"] .wall-controls button { border-color:rgba(255,255,255,.16); color:#d6dce1; background:rgba(255,255,255,.05); }
body[data-theme="dark"] .wall-controls button[aria-pressed="false"] { background:#a34d32; border-color:#a34d32; color:#fff; }
body[data-theme="dark"] .quick-hide-toggle[aria-pressed="false"] { border-color:rgba(255,255,255,.16); background:rgba(255,255,255,.05); color:#d6dce1; }
body[data-theme="dark"] .focal-control, body[data-theme="dark"] .sun-controls, body[data-theme="dark"] .camera-presets { border-top-color:rgba(255,255,255,.1); color:#9aa5ad; }
body[data-theme="dark"] .focal-control output, body[data-theme="dark"] .sun-controls output { color:#eef2f5; }
body[data-theme="dark"] .sun-toggle b, body[data-theme="dark"] .sun-controls .sun-toggle b { color:#d6dce1; }
body[data-theme="dark"] .inline-number, body[data-theme="dark"] .camera-presets select, body[data-theme="dark"] .camera-presets input, body[data-theme="dark"] .output-field select, body[data-theme="dark"] .output-size input { background:#23272b; border-color:rgba(255,255,255,.16); color:#e5eaee; }
body[data-theme="dark"] .camera-presets button, body[data-theme="dark"] .output-location button, body[data-theme="dark"] .close-output { border-color:rgba(255,255,255,.16); background:#262a2e; color:#d6dce1; }
body[data-theme="dark"] .camera-presets>label, body[data-theme="dark"] .output-field span, body[data-theme="dark"] .output-location>span { color:#9aa5ad; }
body[data-theme="dark"] .save-image { border-color:#2f8a63; background:#1f6b4c; color:#fff; }
body[data-theme="dark"] .hint, body[data-theme="dark"] .scale-bar { color:#b8c2c9; }
body[data-theme="dark"] .hint { background:rgba(30,33,36,.86); border-left-color:#2f8a63; }
body[data-theme="dark"] .scale-bar span { border-color:#c6cdd3; }
body[data-theme="dark"] .loading { color:#cfd6db; background:#1e2124; }
body[data-theme="dark"] .loading span { border-color:rgba(95,211,160,.2); border-top-color:#2f8a63; }
body[data-theme="dark"] .space-dialog { color:#d6dce1; background:#2a2e33; border-color:rgba(255,255,255,.16); box-shadow:0 28px 80px rgba(0,0,0,.6); }
body[data-theme="dark"] .space-dialog p { color:#9aa5ad; }
body[data-theme="dark"] .dialog-field, body[data-theme="dark"] .dialog-file { color:#9aa5ad; }
body[data-theme="dark"] .dialog-field input, body[data-theme="dark"] .dialog-file input { background:#23272b; border-color:rgba(255,255,255,.16); color:#e5eaee; }
body[data-theme="dark"] .dialog-field input:focus, body[data-theme="dark"] .dialog-file input:focus { border-color:#2f8a63; box-shadow:0 0 0 3px rgba(47,138,99,.18); }
body[data-theme="dark"] .dialog-divider { color:#9aa5ad; }
body[data-theme="dark"] .dialog-divider::before, body[data-theme="dark"] .dialog-divider::after { background:rgba(255,255,255,.14); }
body[data-theme="dark"] .dialog-actions button { border-color:rgba(255,255,255,.16); background:#262a2e; color:#d6dce1; }
body[data-theme="dark"] .dialog-actions .confirm-button { border-color:#2f8a63; background:#1f6b4c; color:#fff; }
body[data-theme="dark"] .save-choice-list button { border-color:rgba(255,255,255,.16); background:#262a2e; color:#d6dce1; }
body[data-theme="dark"] .save-choice-list button:hover { border-color:#2f8a63; background:#2b3035; }
body[data-theme="dark"] .save-choice-list strong { color:#eef2f5; }
body[data-theme="dark"] .save-choice-list span { color:#9aa5ad; }
body[data-theme="dark"] .editor-head label { color:#9aa5ad; }
body[data-theme="dark"] .editor-head>button { border-color:#2f8a63; background:#262a2e; color:#5fd3a0; }
body[data-theme="dark"] .editor-head>button:last-of-type { color:#fff; background:#1f6b4c; }
body[data-theme="dark"] .editor-categories button { border-color:rgba(255,255,255,.16); background:#262a2e; color:#d6dce1; }
body[data-theme="dark"] .editor-categories button[aria-pressed="true"] { border-color:#a34d32; background:#a34d32; color:#fff; }
body[data-theme="dark"] .editor-categories button[data-mode="select"] { color:#d06a4a; }
body[data-theme="dark"] .editor-mode { background:rgba(47,138,99,.12); }
body[data-theme="dark"] .editor-mode strong { color:#eef2f5; }
body[data-theme="dark"] .editor-mode span { color:#9aa5ad; }
body[data-theme="dark"] .editor-properties label { color:#9aa5ad; }
body[data-theme="dark"] .editor-properties input[type="number"], body[data-theme="dark"] .editor-properties select { background:#23272b; border-color:rgba(255,255,255,.16); color:#e5eaee; }
body[data-theme="dark"] .editor-properties output { color:#eef2f5; }
body[data-theme="dark"] .editor-transform button { border-color:rgba(255,255,255,.16); background:#262a2e; color:#d6dce1; }
body[data-theme="dark"] .editor-transform button[aria-pressed="true"] { border-color:#1f6b4c; background:#1f6b4c; color:#fff; }
body[data-theme="dark"] .editor-delete { border-color:#a34d32; background:#262a2e; color:#e07b5a; }
body[data-theme="dark"] .editor-special-option { border-color:rgba(47,138,99,.35); background:rgba(47,138,99,.08); color:#d6dce1; }
body[data-theme="dark"] .editor-special-option strong { color:#eef2f5; }
body[data-theme="dark"] .editor-special-option small { color:#9aa5ad; }
body[data-theme="dark"] .editor-selection-box { border-color:#6a9ed6; background:rgba(74,131,190,.15); }
body[data-theme="dark"] .editor-selection-box.is-crossing { border-color:#3fa86e; background:rgba(47,138,99,.2); }
body[data-theme="dark"] .editor-mullion-mode { border-color:#2f8a63; background:#262a2e; color:#5fd3a0; }
body[data-theme="dark"] .editor-mullion-mode[aria-pressed="true"] { background:#1f6b4c; color:#fff; }
body[data-theme="dark"] .editor-view-camera { border-color:#2f8a63; background:#1f6b4c; }
body[data-theme="dark"] .output-frame { border-color:rgba(255,255,255,.85); box-shadow:0 0 0 9999px rgba(10,14,12,.72); }
body[data-theme="dark"] .focal-control input, body[data-theme="dark"] .sun-controls input[type="range"] { accent-color:#2f8a63; }
body[data-theme="dark"] .mode-button-primary { background:#a34d32; border-color:#a34d32; }
body[data-theme="dark"] .mode-button-primary:hover { background:#8d3f29; border-color:#8d3f29; }
"""


def _build_roomspace_html():
    """Bundle the roomspace (EROOM) web app into one self-contained HTML page.

    roomspace ships as ES-module sources that assume a bundler/server
    (CSS imports, `import 'three'`, fetch('/models.json')). Here we inline
    everything so it can run inside a desktop iframe served by pywebview:
    three.js is loaded from CDN via an import map, models.json is embedded,
    and saving falls back to localStorage.
    """
    root = _ROOMSPACE_ROOT
    index = (root / "index.html").read_text(encoding="utf-8")
    style_css = (root / "style.css").read_text(encoding="utf-8")
    overrides_css = (root / "overrides.css").read_text(encoding="utf-8")
    panel_css = (root / "panel-scroll.css").read_text(encoding="utf-8")
    editor_js = (root / "editor.js").read_text(encoding="utf-8").lstrip("\ufeff")
    main_js = (root / "main.js").read_text(encoding="utf-8").lstrip("\ufeff")
    models = (root / "public" / "models.json").read_text(encoding="utf-8")

    editor_js = "\n".join(
        line
        for line in editor_js.splitlines()
        if "import * as THREE from 'three'" not in line
    ).replace("export function createPlanEditor(", "function createPlanEditor(")

    main_lines = main_js.splitlines()
    while main_lines and main_lines[0].lstrip().startswith("import "):
        main_lines.pop(0)
    main_js = "\n".join(main_lines)

    old_save = (
        "async function saveModelsToSystem() {\n"
        "  const response = await fetch('/api/models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ models: loadedModels }, null, 2) });\n"
        "  if (!response.ok) throw new Error(await response.text() || '系统保存失败');\n"
        "  dataFileButton.textContent = 'models.json';\n"
        "  dataFileButton.title = 'models.json';\n"
        "  document.querySelector('.hint').textContent = '已保存到 public/models.json';\n"
        "}"
    )
    new_save = (
        "function saveModelsToSystem() {\n"
        "  return new Promise((resolve, reject) => {\n"
        "    const id = 'save-' + Date.now() + '-' + Math.random().toString(36).slice(2);\n"
        "    const timeout = setTimeout(() => { window.removeEventListener('message', handler); reject(new Error('保存超时')); }, 15000);\n"
        "    const handler = event => {\n"
        "      if (event.data && event.data.type === 'roomspace-save-models-result' && event.data.id === id) {\n"
        "        clearTimeout(timeout);\n"
        "        window.removeEventListener('message', handler);\n"
        "        if (event.data.ok) { resolve(); }\n"
        "        else reject(new Error(event.data.error || '系统保存失败'));\n"
        "      }\n"
        "    };\n"
        "    window.addEventListener('message', handler);\n"
        "    window.parent.postMessage({ type: 'roomspace-save-models', id, models: loadedModels }, '*');\n"
        "  }).then(() => {\n"
        "    dataFileButton.textContent = 'models.json';\n"
        "    dataFileButton.title = 'models.json';\n"
        "    document.querySelector('.hint').textContent = '已保存到 public/models.json';\n"
        "  });\n"
        "}"
    )
    if old_save in main_js:
        main_js = main_js.replace(old_save, new_save)

    old_fetch = (
        "fetch(`/models.json?v=${Date.now()}`, { cache: 'no-store' })\n"
        "  .then(response => {\n"
        "    if (!response.ok) throw new Error(`模型数据请求失败：${response.status}`);\n"
        "    return response.json();\n"
        "  })\n"
        "  .then(data => {\n"
        "    if (!Array.isArray(data.models) || data.models.length === 0) throw new Error('models.json 中没有可用模型');\n"
        "    populateModels(data.models);\n"
        "    document.querySelector('#loading').classList.add('done');\n"
        "  })\n"
        "  .catch(error => {\n"
        "    console.error(error);\n"
        "    document.querySelector('#loading').textContent = '模型数据加载失败';\n"
        "  });"
    )
    new_fetch = (
        "(function loadInitialModels() {\n"
        "  let source = EMBEDDED_MODELS;\n"
        "  try {\n"
        "    if (!Array.isArray(source.models) || source.models.length === 0) throw new Error('内置模型数据为空');\n"
        "    populateModels(source.models);\n"
        "    document.querySelector('#loading').classList.add('done');\n"
        "  } catch (error) {\n"
        "    console.error(error);\n"
        "    document.querySelector('#loading').textContent = '模型数据加载失败';\n"
        "  }\n"
        "})();"
    )
    if old_fetch in main_js:
        main_js = main_js.replace(old_fetch, new_fetch)

    app_start = index.find('<main id="app">')
    app_end = index.find("</main>")
    if app_start == -1 or app_end == -1:
        raise RuntimeError('roomspace/index.html: 找不到 <main id="app"> 结构')
    app_markup = index[app_start : app_end + len("</main>")]

    export_integration = "\n".join(
        [
            "",
            "/* ---- 输出到图片编辑 ---- */",
            "(function integrateExportToImageEdit() {",
            "  const outputPanel = document.querySelector('#outputPanel');",
            "  if (!outputPanel) return;",
            "  const exportButton = document.createElement('button');",
            "  exportButton.id = 'exportToImageEdit';",
            "  exportButton.type = 'button';",
            "  exportButton.className = 'save-image';",
            "  exportButton.textContent = '输出到图片编辑';",
            "  exportButton.style.marginTop = '7px';",
            "  exportButton.addEventListener('click', async event => {",
            "    const button = event.currentTarget;",
            "    const width = Math.min(8192, Math.max(64, Number(outputWidth.value)));",
            "    const height = Math.min(8192, Math.max(64, Number(outputHeight.value)));",
            "    button.disabled = true;",
            "    button.textContent = '正在导出…';",
            "    try {",
            "      const blob = await renderOutputBlob(width, height);",
            "      const imageData = await new Promise((resolve, reject) => {",
            "        const reader = new FileReader();",
            "        reader.onload = () => resolve(reader.result);",
            "        reader.onerror = () => reject(new Error('图片读取失败'));",
            "        reader.readAsDataURL(blob);",
            "      });",
            "      window.parent.postMessage({ type: 'roomspace-export', imageData, width, height }, '*');",
            "      document.querySelector('.hint').textContent = '已发送到图片编辑';",
            "    } catch (error) {",
            "      console.error(error);",
            "      document.querySelector('.hint').textContent = '导出失败：' + (error.message || error);",
            "    } finally {",
            "      button.disabled = false;",
            "      button.textContent = '输出到图片编辑';",
            "    }",
            "  });",
            "  const closeOutput = document.querySelector('#closeOutput');",
            "  outputPanel.insertBefore(exportButton, closeOutput);",
            "})();",
        ]
    )

    theme_sync = "\n".join(
        [
            "",
            "/* ---- 主题同步 ---- */",
            "function applyRoomspaceTheme(theme) {",
            "  const isDark = theme === 'dark';",
            "  document.body.dataset.theme = isDark ? 'dark' : 'light';",
            "  const background = isDark ? 0x1e2124 : 0xdfe4df;",
            "  scene.background.setHex(background);",
            "  if (scene.fog) scene.fog.color.setHex(background);",
            "  renderer.setClearColor(background, 1);",
            "  renderer.render(scene, activeCamera);",
            "}",
            "window.addEventListener('message', event => {",
            "  const data = event.data;",
            "  if (data && data.type === 'roomspace-theme') {",
            "    applyRoomspaceTheme(data.theme);",
            "  }",
            "});",
            "applyRoomspaceTheme('light');",
            "window.parent.postMessage({ type: 'roomspace-ready' }, '*');",
        ]
    )

    module = "\n".join(
        [
            "import * as THREE from 'three';",
            "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
            "",
            "/* ---- editor.js ---- */",
            editor_js,
            "",
            "/* ---- main.js ---- */",
            main_js,
            export_integration,
            theme_sync,
        ]
    )

    three = "https://unpkg.com/three@%s" % _THREE_VERSION
    return "\n".join(
        [
            "<!doctype html>",
            '<html lang="zh-CN">',
            "<head>",
            '  <meta charset="UTF-8" />',
            '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
            "  <title>roomspace | 空间设计</title>",
            "  <style>"
            + style_css
            + overrides_css
            + panel_css
            + _ROOMSPACE_DARK_THEME
            + "</style>",
            "</head>",
            "<body>",
            "  " + app_markup,
            "  <script>window.EMBEDDED_MODELS = " + models + ";</script>",
            '  <script type="importmap">',
            '    { "imports": { "three": "'
            + three
            + '/build/three.module.js", "three/addons/": "'
            + three
            + '/examples/jsm/" } }',
            "  </script>",
            '  <script type="module">',
            module,
            "  </script>",
            "</body>",
            "</html>",
        ]
    )
