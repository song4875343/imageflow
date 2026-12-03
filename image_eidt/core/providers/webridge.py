"""WebBridge browser-automation image provider."""

import importlib.util
import os
import shutil
import sys
import tempfile
from pathlib import Path

import requests
from PIL import Image

try:
    from ..fusion import _clamp_box, feather_patch
except ImportError:
    from core.fusion import _clamp_box, feather_patch
try:
    from ..model_config import load_webridge_site
except ImportError:
    from core.model_config import load_webridge_site
from .common import _check_cancelled


class _CancelAdapter:
    """Adapt the app's cancel_check callable to the threading.Event API used by webridge."""

    def __init__(self, cancel_check):
        self._check = cancel_check

    def is_set(self):
        return bool(self._check and self._check())


_WEBRIDGE_BRIDGE = None


def _import_webridge_bridge():
    global _WEBRIDGE_BRIDGE
    if _WEBRIDGE_BRIDGE is not None:
        return _WEBRIDGE_BRIDGE
    candidates = [
        Path(__file__).resolve().parents[3] / "webridge" / "bridge.py",
        Path(__file__).resolve().parents[4] / "webridge" / "bridge.py",
    ]
    for candidate in candidates:
        if not candidate.is_file():
            continue
        spec = importlib.util.spec_from_file_location(
            "image_webridge_bridge", candidate
        )
        module = importlib.util.module_from_spec(spec)
        sys.modules["image_webridge_bridge"] = module
        if spec.loader is None:
            continue
        spec.loader.exec_module(module)
        _WEBRIDGE_BRIDGE = module
        return module
    raise RuntimeError("未找到 webridge 模块（bridge.py），无法使用 WebBridge 模式")


def _webridge_prompt(prompt, size):
    width, height = (int(size[0]), int(size[1]))
    return (
        f"{str(prompt).strip()}\n"
        f"要求：生成尺寸 {width}×{height}（主图尺寸），质量：高。"
    )


def _webridge_generate(
    image,
    prompt,
    site,
    cancel_check=None,
    output_size=None,
    reference_images=None,
    count=1,
):
    """Generate an edited image through the WebBridge browser flow.

    The image and any reference images are saved to temp PNG files, uploaded to
    the selected site (Gemini / ChatGPT) via ``bridge.run``, and the downloaded
    result is loaded back as a Pillow image. The prompt is appended with the
    image's own size / aspect ratio / quality, and the result is normalized to
    that size (the browser sites have no explicit size parameters).
    """
    _check_cancelled(cancel_check)
    bridge = _import_webridge_bridge()
    webridge_prompt = _webridge_prompt(prompt, image.size)
    pending_images = [image.convert("RGB")]
    pending_images.extend(
        reference.convert("RGB") for reference in (reference_images or [])
    )
    cancel_adapter = _CancelAdapter(cancel_check)
    count = max(1, int(count or 1))
    target_size = (image.width, image.height)
    temp_dir = tempfile.mkdtemp(prefix="webridge_edit_")
    results = []
    try:
        image_paths = []
        for index, pending in enumerate(pending_images):
            path = os.path.join(temp_dir, f"image-{index}.png")
            pending.save(path, "PNG")
            image_paths.append(path)
        for i in range(count):
            _check_cancelled(cancel_check)
            try:
                out_path = bridge.run(
                    site,
                    image_paths,
                    webridge_prompt,
                    cancel_event=cancel_adapter,
                )
            except requests.exceptions.ConnectionError as exc:
                raise RuntimeError(
                    f"无法连接 WebBridge daemon(127.0.0.1:10086)，请先启动 webridge 服务: {exc}"
                ) from exc
            except Exception as exc:
                raise RuntimeError(f"WebBridge 生图失败: {exc}") from exc
            if not out_path or not os.path.exists(str(out_path)):
                raise RuntimeError("WebBridge 未返回生成结果")
            # 保留 alpha：webridge/浏览器下载的可能是透明 PNG，转 RGB 会把透明区填黑
            generated = Image.open(str(out_path)).convert("RGBA")
            if generated.size != target_size:
                generated = generated.resize(target_size, Image.Resampling.LANCZOS)
            results.append(generated)
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)
    _check_cancelled(cancel_check)
    return results


def _webridge_edit_patch(
    image,
    editable_box,
    prompt,
    cancel_check,
    editable_mask,
    output_size,
    reference_images,
    count,
):
    """WebBridge edit dispatcher: full-image or local crop-and-paste."""
    _check_cancelled(cancel_check)
    site = load_webridge_site()
    count = max(1, int(count or 1))
    if editable_box is not None:
        x1, y1, x2, y2 = _clamp_box(editable_box, image.width, image.height)
        # image is already the cropped local context; upload it to WebBridge.
        generated_list = _webridge_generate(
            image,
            prompt,
            site,
            cancel_check,
            reference_images=reference_images,
            count=count,
        )
        # 生成的局部图可能带透明背景：先合成回原裁剪区（透明处保留原图），
        # 再 feather 拼贴，避免透明区被 RGB 转换填成黑色
        base_rgba = image.convert("RGBA")
        composited = [
            Image.alpha_composite(base_rgba, generated.convert("RGBA")).convert("RGB")
            for generated in generated_list
        ]
        return [
            feather_patch(
                image,
                composed.crop((x1, y1, x2, y2)),
                (x1, y1, x2, y2),
                selection_mask=editable_mask
            )
            for composed in composited
        ]
    return _webridge_generate(
        image,
        prompt,
        site,
        cancel_check,
        output_size,
        reference_images,
        count,
    )
