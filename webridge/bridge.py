import argparse
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import time

import requests

sys.stdout.reconfigure(encoding="utf-8")

DAEMON_URL = "http://127.0.0.1:10086"
IMAGE_PATH = (
    r"C:\Users\Administrator\Desktop\Gemini_Generated_Image_92wruh92wruh92wr.jpg"
)
TEXT = "黑色背景改成暗红色"
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "downloads")


def webbridge_cmd(action, args=None, session="leaderai"):
    payload = {"action": action, "session": session}
    if args:
        payload["args"] = args
    # 直连本机 daemon（127.0.0.1:10086），禁用环境/系统代理，避免被 Clash 等本地代理拦截超时
    with requests.Session() as sess:
        sess.trust_env = False
        resp = sess.post(f"{DAEMON_URL}/command", json=payload, timeout=120)
    data = resp.json()
    print(f"[{action}] {json.dumps(data, ensure_ascii=False)[:600]}", flush=True)
    return data


def evaluate(code, session):
    return webbridge_cmd("evaluate", {"code": code}, session=session)


def click_js(selector, session):
    code = f"""(() => {{
      const el = document.querySelector({json.dumps(selector)});
      if (!el) return JSON.stringify({{ err: 'not found', selector: {json.dumps(selector)} }});
      el.click();
      return JSON.stringify({{ clicked: true, disabled: el.disabled }});
    }})()"""
    return evaluate(code, session)


def wait_until(check_code, session, timeout=30, interval=1, desc="condition"):
    # 轮询页面状态直到条件满足，优于固定 sleep：加载快时立即继续，慢时不会提前失败
    start = time.time()
    last = None
    while time.time() - start < timeout:
        r = evaluate(check_code, session)
        try:
            val = json.loads(r["data"]["value"])
            if val.get("ready"):
                print(f"[wait] {desc} ready ({time.time() - start:.1f}s)")
                return True
            last = val
        except Exception as e:
            print(f"[wait] {e}")
        time.sleep(interval)
    print(f"[wait] timeout waiting for {desc}: {last}")
    return False


def read_b64(path):
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode()


MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


def file_mime(path):
    # JS 里 File 的 type 必须与文件实际扩展名一致，
    # 否则 ChatGPT/Gemini 会因名实不符静默丢弃附件
    return MIME_BY_EXT.get(os.path.splitext(path)[1].lower(), "image/png")


# ============ ChatGPT ============

CHATGPT_EDITOR = "#prompt-textarea"


def chatgpt_wait_ready(session):
    code = """(() => JSON.stringify({ ready: !!document.querySelector('#prompt-textarea') }))()"""
    return wait_until(code, session, timeout=60, desc="chatgpt editor")


def _file_entries(image_paths):
    entries = []
    for image_path in image_paths:
        b64 = read_b64(image_path)
        filename = os.path.basename(image_path)
        mime = file_mime(image_path)
        entries.append((b64, filename, mime))
    return entries


def chatgpt_upload_image(session, image_paths=IMAGE_PATH):
    if isinstance(image_paths, str):
        image_paths = [image_paths]
    files = _file_entries(image_paths)
    expected = len(files)
    # 确认附件缩略图是否已出现在输入区（composer 内非头像的可见图片）
    check_code = """(() => {
      const ed = document.querySelector('#prompt-textarea');
      const form = ed ? ed.closest('form') : document;
      const imgs = Array.from(form.querySelectorAll('img')).filter(i => i.naturalWidth > 0 && !/profile/i.test(i.alt || ''));
      return JSON.stringify({ n: imgs.length });
    })()"""

    def build_code():
        parts = []
        for i, (b64, filename, mime) in enumerate(files):
            parts.append(
                f"""  const bin{i} = atob({json.dumps(b64)});
  const bytes{i} = new Uint8Array(bin{i}.length);
  for (let j = 0; j < bin{i}.length; j++) bytes{i}[j] = bin{i}.charCodeAt(j);
  const file{i} = new File([bytes{i}], {json.dumps(filename)}, {{ type: {json.dumps(mime)} }});"""
            )
        dt_lines = "\n".join(f"  dt.items.add(file{i});" for i in range(expected))
        return f"""(() => {{
{chr(10).join(parts)}
  const dt = new DataTransfer();
{dt_lines}
  const inputs = Array.from(document.querySelectorAll('input[type=file]'));
  const results = inputs.map((input, idx) => {{
    input.files = dt.files;
    input.dispatchEvent(new Event('change', {{ bubbles: true }}));
    return {{ idx, afterSet: input.files ? input.files.length : null }};
  }});
  return JSON.stringify({{ results }});
}})()"""

    # 页面刚就绪时 React 事件处理器可能尚未挂载，重试可兜住偶发丢事件
    for attempt in range(3):
        evaluate(build_code(), session)
        for _ in range(6):
            time.sleep(0.5)
            try:
                val = json.loads(evaluate(check_code, session)["data"]["value"])
                if val.get("n", 0) >= expected:
                    print(f"[upload] attachment mounted (attempt {attempt + 1})")
                    return {"ok": True, "attached": True, "n": val.get("n")}
            except Exception:
                pass
        print(f"[upload] attachment not detected, retry {attempt + 1}/3")
    print("[upload] attachment mount failed after retries")
    return {"ok": False, "attached": False}


def confirm_upload_dialog(session):
    # ChatGPT 重复上传同一图片时会弹“图片已上传过，可以考虑上传其他图片”确认框。
    # 自动点“仍然上传 / 仍要使用 / 继续 / OK / Confirm”等确认按钮；没弹窗则静默
    # 返回，完全不影响正常流程。兼容中英文按钮，并识别“取消/更换”类按钮予以排除。
    code = """(() => {
      const isVisible = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const txt = (b) => (b.textContent || b.getAttribute('aria-label') || '').trim();
      const confirmRe = /仍然|仍要|继续|确\\s*定|ok|confirm/i;
      const cancelRe = /取消|改用|更换|重新选择|don'?t use|not now/i;
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"]')).filter(isVisible);
      let pool = dialogs.flatMap(d => Array.from(d.querySelectorAll('button')));
      if (!pool.length) pool = Array.from(document.querySelectorAll('button'));
      const pick = pool.filter(b => isVisible(b)).find(b => {
        const t = txt(b);
        return confirmRe.test(t) && !cancelRe.test(t);
      });
      if (pick) {
        pick.click();
        return JSON.stringify({ clicked: true, label: txt(pick).slice(0, 30) });
      }
      return JSON.stringify({ clicked: false, dialog: dialogs.length > 0 });
    })()"""
    for _ in range(5):
        r = evaluate(code, session)
        try:
            val = json.loads(r["data"]["value"])
            if val.get("clicked"):
                print(f"[confirm] 已自动确认重复上传提示：{val.get('label')}")
            elif not val.get("dialog"):
                return
        except Exception as e:
            print(f"[confirm] {e}")
        time.sleep(1)
    print("[confirm] dialog still present after retries")


def chatgpt_fill_text(session, text=TEXT):
    return webbridge_cmd(
        "fill", {"selector": CHATGPT_EDITOR, "value": text}, session=session
    )


def chatgpt_send(session):
    return click_js("button[data-testid='send-button']", session)


def _count_selector(session, selector):
    r = evaluate(
        f"(() => document.querySelectorAll({json.dumps(selector)}).length)()", session
    )
    try:
        return int(r["data"]["value"])
    except Exception:
        return -1


def chatgpt_pick_new_gen(session, n0):
    # 发送前记录用户消息数 n0；发送后只认新增的最后一条用户消息为锚点，
    # 取紧随其后的生成图。不做任何文本比对，彻底摆脱渲染改写导致的不匹配。
    code = f"""(() => {{
      const users = Array.from(document.querySelectorAll('[data-message-author-role="user"]'));
      if ({json.dumps(n0)} < 0 || users.length <= {json.dumps(n0)}) return JSON.stringify({{ pending: true }});
      const anchor = users[users.length - 1];
      const imgs = Array.from(document.querySelectorAll('main img'));
      for (const img of imgs) {{
        if (!(anchor.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        const src = img.src || img.getAttribute('src') || '';
        const alt = img.alt || '';
        const isGen = alt.startsWith('Generated image') || alt.startsWith('已生成图片');
        if (src.includes('estuary') && isGen) {{
          return JSON.stringify({{ src, alt, cls: (img.className || '').toString(), w: img.naturalWidth }});
        }}
      }}
      return JSON.stringify({{ pending: true }});
    }})()"""
    r = evaluate(code, session)
    try:
        val = json.loads(r["data"]["value"])
        if "pending" in val or "err" in val:
            return None
        return val
    except Exception:
        return None


def _store_and_fetch_b64(store_code, session):
    # 大图 base64 可达数 MB，单次 evaluate 响应会超出守护进程上限被丢弃（返回空体）；
    # 先在页面里把 base64 存入 window.__wb_b64，再分块小请求取回。
    # 返回 (b64, meta) 或 None
    r = evaluate(store_code, session)
    try:
        val = json.loads(r["data"]["value"])
    except Exception:
        return None
    if not val.get("ok"):
        print(f"[download] failed: {val}")
        return None
    total = val["len"]
    CHUNK = 256 * 1024
    parts = []
    try:
        for off in range(0, total, CHUNK):
            r = evaluate(f"window.__wb_b64.slice({off}, {off + CHUNK})", session)
            part = r["data"]["value"]
            if not isinstance(part, str):
                raise RuntimeError(f"chunk at {off} missing")
            parts.append(part)
            print(
                f"[download] fetched chunk {len(parts)} ({min(off + CHUNK, total)}/{total})"
            )
    finally:
        evaluate("(() => { delete window.__wb_b64; return ''; })()", session)
    b64 = "".join(parts)
    if len(b64) != total:
        print(f"[download] size mismatch: got {len(b64)}, want {total}")
        return None
    return b64, val


def _chatgpt_fullsize_url(src):
    # 实测生成图 img.src 即全尺寸 estuary URL，与图片右下角“分享→下载”按钮实际
    # 请求的地址一致（仅差 v=0 查询参数）；缺 v 参数时补上 v=0 对齐官方下载行为。
    # 不走弹窗路径：小视口下该弹窗整体渲染在屏幕外且合成事件无法关闭，会卡死后续任务
    if re.search(r"[?&]v=\d+", src or ""):
        return src
    return src + ("&" if "?" in src else "?") + "v=0"


def chatgpt_download_full(src, session):
    # 页面内 fetch 全尺寸原图；失败再按原 src 兜底一次
    url = _chatgpt_fullsize_url(src)
    if url != src:
        print("[download] appended v=0 for full-size fetch")
    try:
        return download_via_fetch(url, session)
    except Exception as exc:
        print(f"[download] full-size fetch failed ({exc}), retry with raw src")
        return download_via_fetch(src, session)


def download_via_fetch(src, session):
    # 图片 URL 带鉴权，必须在页面内用浏览器 fetch 下载。Gemini 全尺寸 URL 走 fife 的
    # alr=yes 近似重定向：请求返回 text/plain 文本，内容是下一段地址，需逐跳跟随直到
    # 拿到真实图片字节（实测 2 跳后为 image/jpeg 原图）。base64 经 window 变量分块取回
    code = f"""(async () => {{
      let url = {json.dumps(src)};
      let type = '';
      for (let hop = 0; hop < 8; hop++) {{
        const resp = await fetch(url, {{ credentials: 'include' }});
        if (!resp.ok) return JSON.stringify({{ err: resp.status, hop }});
        type = resp.headers.get('content-type') || '';
        const buf = await resp.arrayBuffer();
        if (type.includes('text/plain') && buf.byteLength < 4096) {{
          const text = new TextDecoder().decode(buf).trim();
          if (/^https?:\\/\\//.test(text)) {{ url = text; continue; }}
          return JSON.stringify({{ err: 'bad redirect', type, len: buf.byteLength, hop }});
        }}
        const bytes = new Uint8Array(buf);
        let bin = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
        window.__wb_b64 = btoa(bin);
        return JSON.stringify({{ ok: true, len: window.__wb_b64.length, mime: type }});
      }}
      return JSON.stringify({{ err: 'too many hops' }});
    }})()"""
    got = _store_and_fetch_b64(code, session)
    if not got:
        return None
    b64, val = got
    mime = val.get("mime") or "image/jpeg"
    return save_image(b64, mime)


def save_image(b64, mime, dest_dir=OUT_DIR):
    os.makedirs(dest_dir, exist_ok=True)
    clean_mime = (mime or "").split(";")[0].strip().lower()
    ext = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}.get(
        clean_mime, ".png"
    )
    path = os.path.join(dest_dir, f"generated_{int(time.time() * 1000)}_fetch{ext}")
    with open(path, "wb") as f:
        f.write(base64.b64decode(b64))
    print(f"[download] saved {path}", flush=True)
    return path


# ============ Gemini ============

GEMINI_EDITOR = '.ql-editor[contenteditable="true"]'


def gemini_wait_ready(session):
    # 等待页面稳定而非仅存在：连续两次(间隔>1s)读到同一 timeOrigin 且编辑器在，
    # 确保没有踩在"导航进行中"的旧 DOM 上传附件/填词后被 reload 清掉
    code = """(() => {
      const ed = document.querySelector('.ql-editor[contenteditable="true"]');
      return JSON.stringify({ ready: !!ed && document.readyState === 'complete', t: ed ? String(performance.timeOrigin) : null });
    })()"""
    start = time.time()
    last_t = None
    while time.time() - start < 60:
        try:
            val = json.loads(evaluate(code, session)["data"]["value"])
            if val.get("ready"):
                t = val.get("t")
                if last_t is not None and t == last_t:
                    print(f"[wait] gemini editor stable ({time.time() - start:.1f}s)")
                    return True
                last_t = t
            else:
                last_t = None
        except Exception:
            last_t = None
        time.sleep(1.5)
    print("[wait] gemini page not stable within 60s")
    return False


def gemini_reset(session):
    # 复用同一标签页时页面可能处于"导航中/上次残留"状态，上传前强制清理输入区；
    # 若残留附件清不掉则整页刷新后重等编辑器
    code = """(() => {
      const ed = document.querySelector('.ql-editor[contenteditable="true"]');
      if (!ed) return JSON.stringify({ err: 'no editor' });
      ed.focus();
      document.execCommand('selectAll', false, null);
      document.execCommand('delete');
      const chips = Array.from(document.querySelectorAll('.file-preview-container'));
      let removed = 0;
      for (const chip of chips) {
        const btns = Array.from(chip.querySelectorAll('button')).filter(b => !b.disabled);
        btns.forEach(b => { try { b.click(); removed++; } catch (e) {} });
      }
      return JSON.stringify({ cleared: ed.textContent.trim() === '', chips: chips.length, removed });
    })()"""
    r = evaluate(code, session)
    try:
        val = json.loads(r["data"]["value"])
    except Exception:
        val = {}
    if val.get("chips"):
        time.sleep(1)
        still = evaluate(
            """(() => JSON.stringify({ left: document.querySelectorAll('.file-preview-container').length }))()""",
            session,
        )
        try:
            if json.loads(still["data"]["value"]).get("left", 0) > 0:
                print("[reset] stale attachment stuck, reloading page")
                evaluate(
                    "(() => { location.reload(); return JSON.stringify({ reloaded: true }); })()",
                    session,
                )
                return gemini_wait_ready(session)
        except Exception:
            pass
    print(f"[reset] input cleared ({val})")
    return True


def gemini_upload_image(session, image_paths=IMAGE_PATH):
    # Gemini 没有持久 input[type=file]，且忽略合成 drop 事件；对聚焦的 Quill 编辑器派发 paste 事件可挂载附件，
    # 随后在 JS 内轮询 .file-preview-container img 确认挂载完成
    if isinstance(image_paths, str):
        image_paths = [image_paths]
    files = _file_entries(image_paths)
    expected = len(files)

    def build_code():
        parts = []
        for i, (b64, filename, mime) in enumerate(files):
            parts.append(
                f"""  const bin{i} = atob({json.dumps(b64)});
  const bytes{i} = new Uint8Array(bin{i}.length);
  for (let j = 0; j < bin{i}.length; j++) bytes{i}[j] = bin{i}.charCodeAt(j);
  const file{i} = new File([bytes{i}], {json.dumps(filename)}, {{ type: {json.dumps(mime)} }});"""
            )
        dt_lines = "\n".join(f"  dt.items.add(file{i});" for i in range(expected))
        return f"""(async () => {{
  const ed = document.querySelector('.ql-editor[contenteditable="true"]');
  if (!ed) return JSON.stringify({{ err: 'no editor' }});
{chr(10).join(parts)}
  const dt = new DataTransfer();
{dt_lines}
  ed.focus();
  ed.dispatchEvent(new ClipboardEvent('paste', {{ bubbles: true, cancelable: true, clipboardData: dt }}));
  for (let i = 0; i < 15; i++) {{
    await new Promise(r => setTimeout(r, 1000));
    if (document.querySelectorAll('.file-preview-container img').length >= {expected}) break;
  }}
  const thumbs = Array.from(document.querySelectorAll('.file-preview-container img'));
  return JSON.stringify({{ attached: thumbs.length >= {expected}, n: thumbs.length }});
}})()"""

    return evaluate(build_code(), session)


def gemini_wait_upload_done(session, timeout=60):
    # 上传转圈期间发送按钮是半透明灰色，上传完成变为不透明色（黑/蓝）。
    # color() 不带透明度的检测比自然宽度可靠：预览图一出现宽度就固定，转圈仍会继续。
    code = """(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => /send/i.test(b.getAttribute('aria-label') || ''));
      if (!btn) return JSON.stringify({ ready: true, err: 'no send button' });
      const c = getComputedStyle(btn).color;
      const a1 = c.match(/\\/\\s*([\\d.]+)\\s*\\)/);
      const a2 = c.match(/rgba\\([^)]*,\\s*([\\d.]+)\\s*\\)/);
      const alpha = a1 ? parseFloat(a1[1]) : (a2 ? parseFloat(a2[1]) : 1);
      return JSON.stringify({ ready: alpha >= 0.9, color: c, alpha });
    })()"""
    start = time.time()
    while time.time() - start < timeout:
        try:
            val = json.loads(evaluate(code, session)["data"]["value"])
            if val.get("ready"):
                print(
                    f"[upload] send button solid, upload done ({time.time() - start:.1f}s)"
                )
                return True
        except Exception as e:
            print(f"[upload] {e}")
        time.sleep(1)
    print("[upload] send button still translucent after 60s")
    return False


def gemini_fill_text(session, text=TEXT):
    return webbridge_cmd(
        "fill", {"selector": GEMINI_EDITOR, "value": text}, session=session
    )


GEMINI_ACTIVATE_PS = r"""
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Chrome_WidgetWin_1')
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
foreach ($win in $wins) {
    if ($win.Current.Name -notmatch 'Google Chrome') { continue }
    $tabCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
    $tabs = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabCond)
    foreach ($tab in $tabs) {
        if ($tab.Current.Name -eq 'Google Gemini') {
            $tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
            Start-Sleep -Milliseconds 800
            Add-Type @'
using System;
using System.Runtime.InteropServices;
public class FG {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
            [FG]::SetForegroundWindow([IntPtr]$win.Current.NativeWindowHandle) | Out-Null
            Write-Output 'ACTIVATED'
            exit 0
        }
    }
}
Write-Output 'NOT_FOUND'
"""

GEMINI_ENTER_PS = r"""
$wshell = New-Object -ComObject wscript.shell
Start-Sleep -Milliseconds 300
$wshell.SendKeys('~')
Write-Output 'SENT'
"""


def _run_ps(script, name):
    path = os.path.join(os.environ.get("TEMP", "."), name)
    with open(path, "w", encoding="utf-8-sig") as f:
        f.write(script)
    result = subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path],
        capture_output=True,
        text=True,
        timeout=30,
    )
    lines = [l for l in (result.stdout or "").strip().splitlines() if l.strip()]
    return lines[-1] if lines else ""


def _wait_submitted(session, timeout, cancel_event=None):
    start = time.time()
    while time.time() - start < timeout:
        if cancel_event is not None and cancel_event.is_set():
            print("[wait] cancelled by user")
            return False
        r = evaluate(
            """(() => {
          const ed = document.querySelector('.ql-editor[contenteditable="true"]');
          const userTurn = document.querySelectorAll('.user-query-container, [class*="user-query"]').length;
          return JSON.stringify({ submitted: userTurn > 0 || !ed || ed.textContent.trim() === '' });
        })()""",
            session,
        )
        try:
            if json.loads(r["data"]["value"]).get("submitted"):
                return True
        except Exception:
            pass
        time.sleep(1)
    return False


def gemini_send(session, manual_wait=180, cancel_event=None):
    # 三级降级：合成 click -> OS 级回车(UIA 激活标签页后 SendKeys) -> 提示用户手动按 Enter。
    # Gemini 已对发送动作启用 isTrusted 校验，合成事件随时可能被忽略，故逐级兜底保证流程可完成。
    evaluate(
        """(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => /send/i.test(b.getAttribute('aria-label')||'') && !b.disabled);
      if (!btn) return JSON.stringify({ err: 'no send button' });
      btn.click();
      return JSON.stringify({ clicked: true });
    })()""",
        session,
    )
    print("[send] try 1/3: synthetic click")
    if _wait_submitted(session, 6):
        print("[send] message submitted")
        return {"sent": True}
    print("[send] synthetic click ignored")

    status = _run_ps(GEMINI_ACTIVATE_PS, "gemini_activate.ps1")
    print(f"[send] activate gemini tab ({status})")
    if status == "ACTIVATED":
        evaluate(
            """(() => {
          const ed = document.querySelector('.ql-editor[contenteditable="true"]');
          if (!ed) return JSON.stringify({ err: 'no editor' });
          ed.focus();
          return JSON.stringify({ focused: document.activeElement === ed });
        })()""",
            session,
        )
        status = _run_ps(GEMINI_ENTER_PS, "gemini_enter.ps1")
        print(f"[send] trusted Enter via OS ({status})")
        if _wait_submitted(session, 8):
            print("[send] message submitted")
            return {"sent": True}
    print("[send] OS-level Enter ignored")

    print("[send] " + "=" * 46)
    print("[send] 自动发送失败，需要你手动操作：")
    print("[send]   1. 在浏览器中切换到 Google Gemini 标签页")
    print("[send]   2. 点击输入框（保持光标在里面）")
    print("[send]   3. 按 Enter 发送")
    print(f"[send] 脚本将自动等待提交，最多 {manual_wait} 秒...")
    if _wait_submitted(session, manual_wait, cancel_event):
        print("[send] message submitted")
        return {"sent": True}
    print("[send] 等待超时，未检测到发送动作")
    return None


def gemini_pick_new_gen(session, n0):
    # 发送前记录用户消息数 n0；发送后只认新增的最后一条用户消息为锚点，
    # 取紧随其后的生成图（blob URL 且 alt 含 "ai generated"），不做文本比对。
    code = f"""(() => {{
      const users = Array.from(document.querySelectorAll('.user-query-container'));
      if ({json.dumps(n0)} < 0 || users.length <= {json.dumps(n0)}) return JSON.stringify({{ pending: true }});
      const anchor = users[users.length - 1];
      const imgs = Array.from(document.querySelectorAll('main img'));
      for (const img of imgs) {{
        if (!(anchor.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        const src = img.src || '';
        const alt = (img.alt || '').toLowerCase();
        // 大图时 Gemini 用持久 https URL（lh3/gg-dl），小图用 blob:，两种都要认
        if ((src.startsWith('blob:') || src.startsWith('http')) && alt.includes('ai generated')) {{
          return JSON.stringify({{ src, alt: img.alt, cls: (img.className || '').toString(), w: img.naturalWidth }});
        }}
      }}
      return JSON.stringify({{ pending: true }});
    }})()"""
    r = evaluate(code, session)
    try:
        val = json.loads(r["data"]["value"])
        if "pending" in val or "err" in val:
            return None
        return val
    except Exception:
        return None


def _frame_id(session):
    r = webbridge_cmd(
        "cdp", {"method": "Page.getFrameTree", "params": {}}, session=session
    )
    try:
        return r["data"]["frameTree"]["frame"]["id"]
    except Exception:
        return None


def download_via_network(src, session):
    # lh3/googleusercontent 等持久 https 生成图页面内 fetch 会被 CORS 拦、canvas 会被污染；
    # 用 CDP Network.loadNetworkResource 借浏览器身份（含会话 Cookie）直接拉取资源，
    # 响应体经 stream -> IO.read 分块取回，天然绕过 CORS/认证限制
    fid = _frame_id(session)
    if not fid:
        print("[download] cannot resolve frame id", flush=True)
        return None
    url = src
    for hop in range(6):
        print(f"[download] https source, loading via CDP network (hop {hop}, {url[:50]}…)", flush=True)
        r = webbridge_cmd(
            "cdp",
            {
                "method": "Network.loadNetworkResource",
                "params": {
                    "url": url,
                    "options": {"disableCache": True, "includeCredentials": True},
                    "frameId": fid,
                },
            },
            session=session,
        )
        res = (r.get("data") or {}).get("resource") or {}
        if not res.get("success") or res.get("httpStatusCode") != 200:
            print(f"[download] loadNetworkResource failed: {res.get('httpStatusCode')}", flush=True)
            return None
        handle = res.get("stream")
        mime = (res.get("headers") or {}).get("content-type") or "image/jpeg"
        parts = []
        reads = 0
        while handle and reads < 300:
            reads += 1
            rr = webbridge_cmd(
                "cdp", {"method": "IO.read", "params": {"handle": handle}}, session=session
            )
            data = rr.get("data") or {}
            chunk = data.get("data") or ""
            if chunk:
                parts.append(
                    base64.b64decode(chunk) if data.get("base64Encoded") else chunk.encode()
                )
            if data.get("eof"):
                break
        if reads >= 300:
            print("[download] IO.read 已达 300 次上限未收到 eof，按 eof 处理", flush=True)
        raw = b"".join(parts)
        if not raw:
            print("[download] empty body", flush=True)
            return None
        clean_mime = mime.split(";")[0].strip().lower()
        # Google fife (=d-I?alr=yes) 会返回 text/plain 包裹的下一跳直链，跟随跳转
        if "text/plain" in clean_mime and len(raw) < 4096:
            nxt = raw.decode("utf-8", errors="ignore").strip()
            if nxt.startswith("http://") or nxt.startswith("https://"):
                url = nxt
                continue
            print(f"[download] non-image text body ({len(raw)} bytes), skip", flush=True)
            return None
        if not clean_mime.startswith("image/"):
            print(f"[download] non-image mime={clean_mime}, skip", flush=True)
            return None
        ext = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}.get(
            clean_mime, ".jpg"
        )
        path = os.path.join(OUT_DIR, f"generated_{int(time.time() * 1000)}_net{ext}")
        os.makedirs(OUT_DIR, exist_ok=True)
        with open(path, "wb") as f:
            f.write(raw)
        print(f"[download] saved {path} ({len(raw)} bytes, {mime})", flush=True)
        return path
    print("[download] too many redirects in CDP network", flush=True)
    return None


FULL_MIN_SIDE = 900  # Gemini 原图短边 >=1024，会话预览小图远小于此


def _image_min_side(path):
    # 纯解析 PNG/JPEG 文件头拿像素尺寸（不引第三方依赖）；解析不了返回 None
    try:
        with open(path, "rb") as f:
            head = f.read(65536)
        if head[:8] == b"\x89PNG\r\n\x1a\n":
            w = int.from_bytes(head[16:20], "big")
            h = int.from_bytes(head[20:24], "big")
            return min(w, h)
        if head[:2] == b"\xff\xd8":
            i = 2
            while i + 9 < len(head):
                if head[i] != 0xFF:
                    i += 1
                    continue
                marker = head[i + 1]
                if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                    i += 2
                    continue
                seglen = int.from_bytes(head[i + 2 : i + 4], "big")
                if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                    h = int.from_bytes(head[i + 5 : i + 7], "big")
                    w = int.from_bytes(head[i + 7 : i + 9], "big")
                    return min(w, h)
                i += 2 + seglen
    except Exception:
        pass
    return None


def _probe_dims(url, session):
    # 页面内 new Image() 读 naturalWidth/naturalHeight 探测候选 URL 的真实像素；
    # 只读尺寸不画 canvas，不受跨域污染限制。探测失败返回 None（按未知处理，
    # 不能作为采纳依据）
    code = f"""(async () => {{
      const d = await new Promise((resolve) => {{
        const im = new Image();
        im.onload = () => resolve({{ w: im.naturalWidth, h: im.naturalHeight }});
        im.onerror = () => resolve(null);
        setTimeout(() => resolve(null), 15000);
        im.src = {json.dumps(url)};
      }});
      return JSON.stringify(d || {{ err: 'probe failed' }});
    }})()"""
    try:
        val = json.loads(evaluate(code, session)["data"]["value"])
    except Exception:
        return None
    if not isinstance(val, dict) or "w" not in val:
        return None
    try:
        return int(val["w"]), int(val["h"])
    except Exception:
        return None


def _install_download_capture(session):
    # 在页面里挂钩子，拦截生成图的下载动作取回全尺寸 URL，并阻止浏览器原生落盘
    # （避免 Chrome 开启「下载前询问保存位置」时弹出“另存为”系统对话框打断用户）。
    # 需同时覆盖 lh3.google.com/rd-gg、googleusercontent、=s0-d、=d-I 及离屏 a.click/dispatchEvent/iframe。
    code = """(() => {
      window.__wb_dls = [];
      const cap = (url, kind) => {
        if (!url) return;
        const u = String(url);
        if (!window.__wb_dls.some(c => c.u === u)) window.__wb_dls.push({ u, k: kind });
      };
      const isImgUrl = (u) => /gg-dl|rd-gg|googleusercontent|lh3\\.google\\.com|=s\\d*-d|=d-I|(png|jpe?g|webp)(\\?|$)/i.test(String(u || ''));
      const isDlUrl = (u) => isImgUrl(u) || /^blob:/i.test(String(u || ''));
      if (window.__wb_dl_hook_ver !== 3) {
        window.__wb_dl_hook_ver = 3;
        document.addEventListener('click', (e) => {
          const a = e.target && e.target.closest ? e.target.closest('a') : null;
          if (a && a.href && ((a.hasAttribute && a.hasAttribute('download')) || isImgUrl(a.href))) {
            cap(a.href, 'anchor');
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        }, true);
        const origAnchorClick = window.__wb_orig_anchor_click || HTMLAnchorElement.prototype.click;
        window.__wb_orig_anchor_click = origAnchorClick;
        HTMLAnchorElement.prototype.click = function (...args) {
          if (this.href && ((this.hasAttribute && this.hasAttribute('download')) || isImgUrl(this.href))) {
            cap(this.href, 'anchor');
            return;
          }
          return origAnchorClick.apply(this, args);
        };
        const origDispatch = window.__wb_orig_dispatch || EventTarget.prototype.dispatchEvent;
        window.__wb_orig_dispatch = origDispatch;
        EventTarget.prototype.dispatchEvent = function (ev) {
          if (this instanceof HTMLAnchorElement && ev && ev.type === 'click' && this.href && ((this.hasAttribute && this.hasAttribute('download')) || isImgUrl(this.href))) {
            cap(this.href, 'anchor');
            return false;
          }
          return origDispatch.call(this, ev);
        };
        const origOpen = window.__wb_orig_open || window.open;
        window.__wb_orig_open = origOpen;
        window.open = function (u, ...rest) {
          if (typeof u === 'string' && isDlUrl(u)) {
            cap(u, 'soft');
            return null;
          }
          return origOpen ? origOpen.apply(this, [u, ...rest]) : null;
        };
        const iframeDesc = window.__wb_orig_iframe_src || Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
        if (iframeDesc && iframeDesc.set) {
          window.__wb_orig_iframe_src = iframeDesc;
          Object.defineProperty(HTMLIFrameElement.prototype, 'src', {
            get: iframeDesc.get,
            set(v) {
              if (isImgUrl(v)) {
                cap(v, 'soft');
                return;
              }
              return iframeDesc.set.call(this, v);
            },
            configurable: true,
          });
        }
        const origSetAttr = window.__wb_orig_setattr || Element.prototype.setAttribute;
        window.__wb_orig_setattr = origSetAttr;
        Element.prototype.setAttribute = function (name, val) {
          if (this instanceof HTMLIFrameElement && String(name).toLowerCase() === 'src' && isImgUrl(val)) {
            cap(val, 'soft');
            return;
          }
          return origSetAttr.call(this, name, val);
        };
        const origFetch = window.__wb_orig_fetch || window.fetch;
        window.__wb_orig_fetch = origFetch;
        window.fetch = function (...args) {
          try {
            const u = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
            if (isImgUrl(u)) cap(u, 'soft');
          } catch (_) {}
          return origFetch.apply(this, args);
        };
        const origXhrOpen = window.__wb_orig_xhr || XMLHttpRequest.prototype.open;
        window.__wb_orig_xhr = origXhrOpen;
        XMLHttpRequest.prototype.open = function (m, u, ...rest) {
          try {
            if (typeof u === 'string' && isImgUrl(u)) cap(u, 'soft');
          } catch (_) {}
          return origXhrOpen.apply(this, [m, u, ...rest]);
        };
      }
      return JSON.stringify({ hooked: true, ver: 3 });
    })()"""
    return evaluate(code, session)


def _click_image_download(session, src):
    # 通用语义 + 空间邻近定位下载操作，避免绑定具体站点的 class/菜单 DOM 结构：
    # 1. 在目标图片容器（遇到多个大图即止）及几何覆盖/紧邻区域找直达“下载”按钮
    # 2. 找不到则找“更多/菜单”按钮（aria-haspopup=menu / more_horiz / 更多等），点开后在
    #    新出现的可见浮层菜单（可能渲染在图片子树外）里找“下载”项
    # 3. 仍无果则尝试点击图片打开灯箱预览，在预览层里重复上述两步，失败则按 Escape 关闭
    code = """(async () => {
      const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const isVisible = (el) => {
        if (!el || !el.getBoundingClientRect) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
      };
      const labelOf = (el) => {
        const parts = [
          el.getAttribute && el.getAttribute('aria-label'),
          el.getAttribute && el.getAttribute('title'),
          el.getAttribute && el.getAttribute('data-tooltip'),
          el.getAttribute && el.getAttribute('data-testid'),
          el.innerText,
        ];
        return norm(parts.filter(Boolean).join(' | '));
      };
      const iconsOf = (el) => {
        if (!el || !el.querySelectorAll) return '';
        const vals = [];
        for (const ic of el.querySelectorAll('mat-icon, [class*="icon"], [class*="symbol"]')) {
          const fi = ic.getAttribute('fonticon') || ic.getAttribute('data-mat-icon-name') || ic.getAttribute('aria-label') || '';
          if (fi) vals.push(fi);
          const txt = norm(ic.textContent);
          if (txt && txt.length <= 32) vals.push(txt);
        }
        return vals.join(' | ');
      };
      const isDownload = (el) => {
        if (el.tagName === 'A' && el.hasAttribute('download')) return true;
        const meta = labelOf(el) + ' | ' + iconsOf(el);
        return /\\bdownload\\b|file_download|cloud_download|download_for_offline|下载|保存图片|save\\s*image/i.test(meta);
      };
      const isMoreMenu = (el) => {
        const popup = (el.getAttribute && el.getAttribute('aria-haspopup')) || '';
        const label = labelOf(el);
        const icons = iconsOf(el);
        const hasMenuHint = popup === 'menu' || popup === 'true';
        const hasDotsIcon = /more_horiz|more_vert|ellipsis|overflow|dots/i.test(icons);
        const hasMoreText = /\\bmore\\b|\\boptions?\\b|\\bactions?\\b|更多|选项/i.test(label);
        if (!hasMenuHint && !hasDotsIcon && !hasMoreText) return false;
        // 排除明显是其他动作的按钮
        if (/^(edit|编辑|share|分享|copy|复制|delete|删除|like|dislike|animate|制作动画)\\b/i.test(label)) return false;
        return true;
      };
      const isLargeImg = (i) => {
        const r = i.getBoundingClientRect();
        return Math.max(i.naturalWidth || 0, r.width) >= 200 || Math.max(i.naturalHeight || 0, r.height) >= 200;
      };
      const clickables = 'button, a, [role="button"], [role="menuitem"]';
      const nearImage = (el, imgRect, pad = 28) => {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        return !(r.right < imgRect.left - pad || r.left > imgRect.right + pad || r.bottom < imgRect.top - pad || r.top > imgRect.bottom + pad);
      };
      const isFullCoverBtn = (el, imgRect) => {
        const r = el.getBoundingClientRect();
        const imgArea = Math.max(1, imgRect.width * imgRect.height);
        return (r.width * r.height) > imgArea * 0.5;
      };
      const scoreBtn = (el, imgRect) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        let s = 0;
        if (cx >= imgRect.left && cx <= imgRect.right && cy >= imgRect.top && cy <= imgRect.bottom) s += 50;
        // 倾向右上角/右下角的小图标按钮
        const distRight = Math.abs(imgRect.right - r.right);
        const distTop = Math.abs(r.top - imgRect.top);
        s -= (distRight + distTop) * 0.05;
        if (el.getAttribute('aria-haspopup') === 'menu') s += 40;
        if (/more_horiz|more_vert|ellipsis|overflow|dots/i.test(iconsOf(el))) s += 30;
        if (/\\bmore\\b|\\boptions?\\b|更多|选项/i.test(labelOf(el))) s += 20;
        return s;
      };
      const collectCandidates = (img) => {
        const imgRect = img.getBoundingClientRect();
        const seen = new Set();
        const out = [];
        const add = (el) => {
          if (!el || seen.has(el) || !isVisible(el)) return;
          if (isFullCoverBtn(el, imgRect)) return;
          seen.add(el);
          out.push(el);
        };
        // DOM 祖先逐层收集，但遇到包含多张大图的容器即停止，防止误点上一轮的按钮
        let node = img;
        for (let d = 0; node && node !== document.body && d < 8; d++, node = node.parentElement) {
          const largeCount = Array.from(node.querySelectorAll('img')).filter(isLargeImg).length;
          if (largeCount > 1) break;
          node.querySelectorAll(clickables).forEach(add);
        }
        // 空间邻近兜底：若工具条通过 portal 挂在图片 DOM 子树之外
        document.querySelectorAll(clickables).forEach(el => {
          if (nearImage(el, imgRect)) add(el);
        });
        return { imgRect, items: out };
      };
      const hoverReveal = (img) => {
        let node = img;
        for (let d = 0; node && node !== document.body && d < 4; d++, node = node.parentElement) {
          for (const ev of ['pointerenter', 'mouseenter', 'mouseover', 'mousemove']) {
            try { node.dispatchEvent(new MouseEvent(ev, { bubbles: true, cancelable: true })); } catch (_) {}
          }
        }
      };
      const overlaySelector = '[role="menu"], [role="listbox"], [role="dialog"], .mat-mdc-menu-panel, .cdk-overlay-pane, [popover]';
      const visibleOverlays = () => Array.from(document.querySelectorAll(overlaySelector)).filter(isVisible);
      const closeOverlay = async () => {
        const bd = document.querySelector('.cdk-overlay-backdrop');
        if (bd && isVisible(bd)) { bd.click(); await sleep(150); return; }
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(150);
      };
      const tryDirectOrMenu = async (scopeItems, imgRect, prefix) => {
        // 1) 直达下载按钮
        const direct = scopeItems.filter(isDownload).sort((a, b) => scoreBtn(b, imgRect) - scoreBtn(a, imgRect));
        if (direct.length) {
          direct[0].click();
          return { clicked: true, via: prefix + 'direct', label: labelOf(direct[0]).slice(0, 60) };
        }
        // 2) “更多/菜单”按钮 -> 新出现的浮层菜单 -> 下载项
        const menus = scopeItems.filter(isMoreMenu).sort((a, b) => scoreBtn(b, imgRect) - scoreBtn(a, imgRect));
        for (const trigger of menus.slice(0, 3)) {
          const before = new Set(visibleOverlays());
          trigger.click();
          let dlItem = null;
          for (let i = 0; i < 16; i++) {
            await sleep(100);
            const fresh = visibleOverlays().filter(o => !before.has(o));
            for (const panel of fresh) {
              const found = Array.from(panel.querySelectorAll(clickables)).find(el => isVisible(el) && isDownload(el));
              if (found) { dlItem = found; break; }
            }
            if (dlItem) break;
          }
          if (dlItem) {
            dlItem.click();
            return {
              clicked: true,
              via: prefix + 'menu',
              trigger: labelOf(trigger).slice(0, 40) || iconsOf(trigger).slice(0, 40),
              label: labelOf(dlItem).slice(0, 60),
            };
          }
          // 菜单里没找到下载项，收起菜单再试下一个候选
          if (visibleOverlays().some(o => !before.has(o))) await closeOverlay();
        }
        return null;
      };

      const targetSrc = __SRC__;
      const img = Array.from(document.querySelectorAll('main img')).find(i => (i.src || '') === targetSrc)
        || Array.from(document.querySelectorAll('img')).find(i => (i.src || '') === targetSrc);
      if (!img) return JSON.stringify({ err: 'img gone' });

      const initRect = img.getBoundingClientRect();
      if (initRect.bottom < 0 || initRect.top > window.innerHeight) {
        try { img.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) {}
        await sleep(150);
      }
      hoverReveal(img);
      await sleep(120);

      const { imgRect, items } = collectCandidates(img);
      const hit = await tryDirectOrMenu(items, imgRect, '');
      if (hit) return JSON.stringify(hit);

      // 3) 兜底：若卡片上既无下载按钮也无菜单按钮，尝试点开图片查看器/灯箱后再找
      const coverBtn = Array.from((img.parentElement || document).querySelectorAll('button, [role="button"]'))
        .find(b => isVisible(b) && isFullCoverBtn(b, imgRect));
      const beforeDialogs = new Set(visibleOverlays());
      (coverBtn || img).click();
      let dialog = null;
      for (let i = 0; i < 15; i++) {
        await sleep(100);
        const fresh = visibleOverlays().filter(o => !beforeDialogs.has(o));
        if (fresh.length) { dialog = fresh[fresh.length - 1]; break; }
      }
      if (dialog) {
        const dRect = dialog.getBoundingClientRect();
        const dItems = Array.from(dialog.querySelectorAll(clickables)).filter(isVisible);
        const dHit = await tryDirectOrMenu(dItems, dRect, 'lightbox-');
        if (dHit) return JSON.stringify(dHit);
        await closeOverlay();
      }
      return JSON.stringify({ err: 'no download button', checked: items.length });
    })()"""
    return evaluate(code.replace("__SRC__", json.dumps(src)), session)


def _file_bigness(path):
    # 两通道取大用：优先按文件头像素短边，解析不了退而按字节大小
    dims = _image_min_side(path)
    size = os.path.getsize(path) if os.path.exists(path) else 0
    if dims is not None:
        return (1, dims, size)
    return (0, size, size)


# ============ 原生下载收编（真图基准） ============


NATIVE_DIR = os.path.join(OUT_DIR, "native")


def _suppress_native_download(session):
    # 禁止浏览器原生落盘弹窗（防止 Chrome 开启「下载前询问保存位置」时弹出系统“另存为”对话框）；
    # 图片改由页面 fetch / CDP Network 双通道静默取回，无需用户手动点对话框。
    for method in ("Page.setDownloadBehavior", "Browser.setDownloadBehavior"):
        try:
            r = webbridge_cmd(
                "cdp",
                {
                    "method": method,
                    "params": {"behavior": "deny"},
                },
                session=session,
            )
        except Exception:
            continue
        data = r.get("data") or {}
        if "result" in data or r.get("ok"):
            print(f"[download] 已静默拦截浏览器原生下载弹窗：{method}")
            return True
    print(
        "[download] 当前 WebBridge 扩展不支持屏蔽浏览器原生下载，将靠页面钩子捕获 URL（可能同时落盘到默认下载目录）",
        flush=True,
    )
    return False


def _download_dirs():
    dirs = [NATIVE_DIR]
    home_dl = os.path.join(os.path.expanduser("~"), "Downloads")
    if os.path.isdir(home_dl):
        dirs.append(home_dl)
    return dirs


def _native_snapshot():
    # 起始时刻各下载目录已存在的文件名，用于识别“本次点击新落盘”的文件
    names = set()
    for d in _download_dirs():
        try:
            names.update(os.listdir(d))
        except OSError:
            pass
    return names


def _pick_native_new(before_names):
    # 新文件 = 起始快照里没有的名字，且 120s 内落盘、>=50KB（过滤历史文件和零碎文件）
    floor = time.time() - 120
    best = None
    for d in _download_dirs():
        try:
            names = os.listdir(d)
        except OSError:
            continue
        for n in names:
            if n in before_names:
                continue
            p = os.path.join(d, n)
            try:
                size = os.path.getsize(p)
                mt = os.path.getmtime(p)
            except OSError:
                continue
            if size < 50 * 1024 or mt < floor:
                continue
            if best is None or mt > best[1]:
                best = (p, mt)
    return best[0] if best else None


def _sniff_image_ext(path):
    try:
        with open(path, "rb") as f:
            return ".png" if f.read(8).startswith(b"\x89PNG") else ".jpg"
    except OSError:
        return ".jpg"


def _adopt_native(path):
    # 把浏览器原生落盘的真图收编到 OUT_DIR（大小与用户默认下载目录那份一致）
    dest = os.path.join(
        OUT_DIR, f"generated_{int(time.time())}{_sniff_image_ext(path)}"
    )
    os.makedirs(OUT_DIR, exist_ok=True)
    try:
        os.replace(path, dest)
    except OSError:
        shutil.copy2(path, dest)
        try:
            os.remove(path)
        except OSError:
            pass
    try:
        print(
            f"[download] 采用浏览器原生下载真图（基准=默认下载目录）{dest} ({os.path.getsize(dest)} bytes)"
        )
    except OSError:
        pass
    return dest


def gemini_download_full(src, session):
    # 全尺寸下载，真图基准 = 浏览器原生下载（大小与用户默认下载目录那份一致）：
    # 点下载按钮时不拦截原生落盘，把下载目录接管到受控目录，轮询收编原生真图——
    # 它不被 fife 加水印/降级，最接近用户要的“原图”。
    # 原生始终没来（接管失败/非 a[download] 路径）才退回：捕获候选 URL → 页面内
    # 探测每个候选分辨率，全候选取短边最大；随后页面 fetch / CDP 网络两通道各自
    # 取回，落盘后解析文件头比较保留更大那份。探测/终审只用于择优，不按阈值删除。

    def ordered_urls(cands):
        # anchor（a[download] 点击）最可信，同类取最新捕获优先
        return [c["u"] for c in reversed(cands) if c.get("k") == "anchor"] + [
            c["u"] for c in reversed(cands) if c.get("k") == "soft"
        ]

    try:
        _install_download_capture(session)
        _suppress_native_download(session)
        r = _click_image_download(session, src)
        print(
            f"[download] image download button: {json.dumps(r.get('data') or {}, ensure_ascii=False)[:200]}"
        )
        probed = {}
        retry_at = {}
        best_url = None
        best_side = 0
        start = time.time()
        next_click = start + 15
        last_new = time.time()
        while time.time() - start < 90:
            try:
                val = evaluate("JSON.stringify(window.__wb_dls || [])", session)[
                    "data"
                ]["value"]
                cands = json.loads(val) if isinstance(val, str) and val else []
            except Exception:
                cands = []
            for u in ordered_urls(cands):
                if u in probed:
                    continue
                d = _probe_dims(u, session)
                probed[u] = d
                if not d:
                    # 大图解码/加载可能超时，先标记，稍后重试一次
                    retry_at[u] = time.time()
                    continue
                last_new = time.time()
                side = min(d)
                if side > best_side:
                    best_side = side
                    best_url = u
                    print(f"[download] new best probe {(u or '')[:80]} -> {d}")
            # 对一次探测失败的候选延迟重试
            for u, t0 in list(retry_at.items()):
                if time.time() - t0 < 5 or probed.get(u):
                    continue
                del retry_at[u]
                d = _probe_dims(u, session)
                if not d:
                    continue
                probed[u] = d
                last_new = time.time()
                side = min(d)
                if side > best_side:
                    best_side = side
                    best_url = u
                    print(f"[download] retry probe ok {(u or '')[:80]} -> {d}")
            # 已捕获到全尺寸候选且候选列表稳定，直接进入双通道静默拉取
            if best_url and (
                (best_side >= FULL_MIN_SIDE and time.time() - last_new > 3)
                or (time.time() - last_new > 6 and time.time() - start > 10)
            ):
                print("[download] 候选已稳定 -> 双通道静默拉取")
                break
            # 图片卡片刚生成时下载按钮可能尚未挂好导致点击落空，定期补点
            if not best_url and time.time() > next_click:
                next_click += 15
                print("[download] still waiting, re-click download button")
                _click_image_download(session, src)
            time.sleep(0.5)
        if not best_url:
            print("[download] 未捕获任何候选 URL，放弃")
            return None
        print(f"[download] 兜底：best candidate {best_side}px {(best_url or '')[:100]}")
        if best_side < FULL_MIN_SIDE:
            print(
                f"[download] 最大候选仅 {best_side}px（< {FULL_MIN_SIDE}px），"
                "不删除，两通道取回后按像素取大"
            )
        # 同一个全尺寸 URL 的两种传输通道（页面 fetch / CDP 网络），不是换图源；
        # 两通道都跑，落盘后比较像素保留大的，避免单通道被 fife 重定向/缓存降级
        outs = []
        for fetcher in (download_via_fetch, download_via_network):
            out = fetcher(best_url, session)
            if out:
                outs.append(out)
        if not outs:
            print("[download] 两个传输通道都失败，放弃")
            return None
        if len(outs) == 1:
            print(f"[download] 仅单通道成功，直接采用 {outs[0]}")
            return outs[0]
        a, b = outs
        keep, drop = (a, b) if _file_bigness(a) >= _file_bigness(b) else (b, a)
        if drop != keep:
            drop_info = _file_bigness(drop)
            keep_info = _file_bigness(keep)
            try:
                os.remove(drop)
                print(
                    f"[download] 两通道取大：保留 {keep} {keep_info}，删除较小 {drop} {drop_info}",
                    flush=True,
                )
            except OSError:
                print(
                    f"[download] 两通道取大：保留 {keep}（删除 {drop} 失败，忽略）",
                    flush=True,
                )
        return keep
    except Exception as exc:
        print(f"[download] 全尺寸下载失败：{exc}")
        return None


def gemini_download(src, session):
    return gemini_download_full(src, session)


# ============ 流程编排 ============

SITES = {
    "chatgpt": {
        "url": "https://chatgpt.com/",
        "session": "leaderai-chatgpt",
        "pre_navigate": lambda s: None,
        "wait_ready": chatgpt_wait_ready,
        "reset": lambda s: True,
        "upload": chatgpt_upload_image,
        "after_upload": confirm_upload_dialog,
        "fill": chatgpt_fill_text,
        "send": chatgpt_send,
        "pick_new_gen": chatgpt_pick_new_gen,
        "user_selector": '[data-message-author-role="user"]',
        "download": chatgpt_download_full,
    },
    "gemini": {
        "url": "https://gemini.google.com/app",
        "session": "leaderai-gemini",
        "pre_navigate": lambda s: None,
        "wait_ready": gemini_wait_ready,
        "reset": gemini_reset,
        "upload": gemini_upload_image,
        "after_upload": lambda s: None,
        "fill": gemini_fill_text,
        "send": gemini_send,
        "pick_new_gen": gemini_pick_new_gen,
        "user_selector": ".user-query-container",
        "download": gemini_download,
    },
}


def wait_for_generation(site, session, n0, timeout=300, cancel_event=None):
    pick = SITES[site]["pick_new_gen"]
    start = time.time()
    while time.time() - start < timeout:
        if cancel_event is not None and cancel_event.is_set():
            print("[wait] cancelled by user")
            return None
        gen = pick(session, n0)
        if gen:
            print(
                f"[wait] new image ready after user message: {(gen.get('alt') or '')[:40]}"
            )
            return gen
        time.sleep(5)
    print("[wait] timeout, no new image generated")
    return None


def run(site, image_paths, text, manual_wait=180, cancel_event=None):
    print("[cfg] DAEMON_URL =", DAEMON_URL)
    print("[cfg] IMAGE_PATH  =", IMAGE_PATH)
    print("[cfg] TEXT        =", TEXT)
    print("[cfg] OUT_DIR     =", OUT_DIR)
    if isinstance(image_paths, str):
        image_paths = [image_paths]
    image_paths = [p for p in (image_paths or []) if p and os.path.exists(p)]
    text_only = not image_paths
    print(
        "[cfg] 本次实际使用 image_paths =",
        image_paths,
        "(纯文生图)" if text_only else "",
    )
    cfg = SITES[site]
    session = cfg["session"]

    # 优先复用已控制的标签页（不重新导航刷新）；find_tab 仅匹配本会话打开的标签页
    cfg["pre_navigate"](session)
    reused = bool(
        (
            webbridge_cmd("find_tab", {"url": cfg["url"]}, session=session).get("data")
            or {}
        ).get("success")
    )
    if reused:
        print(f"[main] {site} tab reused (no reload)")
    else:
        webbridge_cmd("navigate", {"url": cfg["url"]}, session=session)
    if not cfg["wait_ready"](session):
        if reused:
            # 复用的标签页未就绪（可能被用户导航走/页面崩溃），回退为重新导航
            print(f"[main] {site} reused tab not ready, navigating fresh")
            webbridge_cmd("navigate", {"url": cfg["url"]}, session=session)
            if not cfg["wait_ready"](session):
                print(f"[main] {site} page not ready, abort")
                return
        else:
            print(f"[main] {site} page not ready, abort")
            return

    # 这行好像没啥用
    # cfg["reset"](session)

    if text_only:
        print(f"[main] 未提供图片，跳过上传，直接文生图")
    else:
        # 页面就绪到上传之间留 1 秒，等 React 挂好文件输入的事件处理器，避免合成 change 被丢弃
        time.sleep(1.0)
        cfg["upload"](session, image_paths)
        cfg["after_upload"](session)
        # Gemini 转圈期间发送按钮半透明，等它变实色即上传完成（比写死 sleep 更快更稳）
        if site == "gemini" and not gemini_wait_upload_done(session):
            print("[main] upload not ready, continuing with 1s grace anyway")
        time.sleep(1.0)
    cfg["fill"](session, text)

    # ChatGPT 的重复上传确认框可能推迟出现并挡住发送按钮，发送前再自动确认一次
    if site == "chatgpt":
        confirm_upload_dialog(session)

    # 发送前记录用户消息数，发送后据此定位"本次新消息"的位置来抓图，不做文本比对
    n0 = _count_selector(session, cfg["user_selector"])
    print(f"[main] 发送前用户消息数 = {n0}")

    send = cfg["send"]
    if site == "gemini":
        result = send(session, manual_wait, cancel_event)
    else:
        result = send(session)
    if not result:
        print("[main] message not sent, abort")
        return

    gen = wait_for_generation(site, session, n0, cancel_event=cancel_event)
    if not gen:
        print("[main] no generated image to download")
        return None
    return cfg["download"](gen["src"], session)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", choices=list(SITES), default="gemini")
    ap.add_argument("--image", default=IMAGE_PATH, nargs="*")
    ap.add_argument("--text", default=TEXT)
    ap.add_argument(
        "--manual-wait", type=int, default=180, help="Gemini 手动发送兜底的等待秒数"
    )
    args = ap.parse_args()
    run(args.site, args.image, args.text, args.manual_wait)


if __name__ == "__main__":
    main()
