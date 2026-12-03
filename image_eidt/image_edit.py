try:
    from openai import OpenAI
except ImportError:
    OpenAI = None
import base64
import importlib.util
import json
import os
import re
import shutil
import sys
import tempfile
import time
from io import BytesIO
from pathlib import Path

import cv2
import numpy as np
import requests
from PIL import Image, ImageChops


try:
    from .core.fusion import (
        ALIGNMENT_BAND_MAX,
        ALIGNMENT_BAND_MIN,
        ALIGNMENT_BAND_RATIO,
        BLEND_PIPELINES,
        FEATHER_PIXELS,
        MATCH_SCALES,
        MIN_MATCH_CONFIDENCE,
        PYRAMID_LEVELS,
        _adaptive_blend_radius,
        _blend_inputs,
        _clamp_box,
        _inner_alpha,
        _lab_harmonize_patch,
        _linear_to_srgb,
        _normalized_detail_maps,
        _srgb_to_linear,
        align_generated_to_source,
        blend_color_light,
        blend_confidence,
        composite_aligned_selection_result,
        composite_selection_result,
        confidence_patch_layer,
        correction_layer,
        decode_selection_mask,
        feather_patch,
        fuse_candidate,
        gradient_image,
        locate_patch_pyramid,
        match_patch_boundary,
        multiband_blend,
        prepare_local_context,
    )
except ImportError:
    from core.fusion import (
        ALIGNMENT_BAND_MAX,
        ALIGNMENT_BAND_MIN,
        ALIGNMENT_BAND_RATIO,
        BLEND_PIPELINES,
        FEATHER_PIXELS,
        MATCH_SCALES,
        MIN_MATCH_CONFIDENCE,
        PYRAMID_LEVELS,
        _adaptive_blend_radius,
        _blend_inputs,
        _clamp_box,
        _inner_alpha,
        _lab_harmonize_patch,
        _linear_to_srgb,
        _normalized_detail_maps,
        _srgb_to_linear,
        align_generated_to_source,
        blend_color_light,
        blend_confidence,
        composite_aligned_selection_result,
        composite_selection_result,
        confidence_patch_layer,
        correction_layer,
        decode_selection_mask,
        feather_patch,
        fuse_candidate,
        gradient_image,
        locate_patch_pyramid,
        match_patch_boundary,
        multiband_blend,
        prepare_local_context,
    )

INPUT_FOLDER = "img_input"
OUTPUT_FOLDER = "img"
IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif")


class OutputSizeMismatch(RuntimeError):
    def __init__(self, image, requested_size, actual_size, baseurl, images=None):
        self.image = image
        self.images = list(images or [image])
        self.requested_size = tuple(requested_size)
        self.actual_size = tuple(actual_size)
        self.baseurl = baseurl
        super().__init__(
            f"模型接口返回尺寸不一致：请求 {self.requested_size[0]}×{self.requested_size[1]}，"
            f"实际 {self.actual_size[0]}×{self.actual_size[1]}。"
        )


try:
    from .core.model_config import (
        DEFAULT_WEBRIDGE_SITE,
        MODEL_CONFIG_EXAMPLE_PATH,
        MODEL_CONFIG_PATH,
        TEXT_TO_IMAGE_MODELS,
        UNSET_PROVIDER,
        WEBRIDGE_SITES,
        _webridge_config_payload,
        _write_webridge_config,
        add_image_model,
        delete_image_model,
        ensure_model_config,
        get_model_config,
        image_model_capability,
        image_model_id,
        load_generation_mode,
        load_image_model_config,
        load_image_models,
        load_webridge_site,
        save_image_models,
        set_current_image_model,
        set_generation_mode,
        set_webridge_site,
        update_image_model,
    )
except ImportError:
    from core.model_config import (
        DEFAULT_WEBRIDGE_SITE,
        MODEL_CONFIG_EXAMPLE_PATH,
        MODEL_CONFIG_PATH,
        TEXT_TO_IMAGE_MODELS,
        UNSET_PROVIDER,
        WEBRIDGE_SITES,
        _webridge_config_payload,
        _write_webridge_config,
        add_image_model,
        delete_image_model,
        ensure_model_config,
        get_model_config,
        image_model_capability,
        image_model_id,
        load_generation_mode,
        load_image_model_config,
        load_image_models,
        load_webridge_site,
        save_image_models,
        set_current_image_model,
        set_generation_mode,
        set_webridge_site,
        update_image_model,
    )

GEMINI_1K_SIZES = {
    "1:1": (1024, 1024),
    "2:3": (848, 1264),
    "3:2": (1264, 848),
    "3:4": (896, 1200),
    "4:3": (1200, 896),
    "9:16": (768, 1376),
    "16:9": (1376, 768),
    "21:9": (1584, 672),
}

PATCH_PROMPT = (
    "Edit this image crop and return the complete crop without any text. Remove every visible "
    "or faint title, body character, number, punctuation mark, and partial glyph. Reconstruct "
    "the exact background behind the text. Preserve the existing panel, blur, colors, lighting, "
    "texture, framing, and sharpness. Do not add text, symbols, lines, objects, gradients, "
    "sharpening, denoising, or redesign the image."
)


def gemini_output_size(image_size, aspect_ratio):
    normalized_size = str(image_size or "1K").strip().upper()
    normalized_ratio = str(aspect_ratio or "1:1").strip()
    if normalized_size not in {"1K", "2K"}:
        raise ValueError(f"Gemini 不支持的生成档位: {normalized_size}")
    if normalized_ratio not in GEMINI_1K_SIZES:
        raise ValueError(f"Gemini 不支持的宽高比: {normalized_ratio}")
    multiplier = 2 if normalized_size == "2K" else 1
    width, height = GEMINI_1K_SIZES[normalized_ratio]
    return width * multiplier, height * multiplier


def _model_client(config):
    if OpenAI is None:
        raise RuntimeError("缺少 openai 依赖，请先安装项目依赖")
    return OpenAI(base_url=config["baseurl"], api_key=config["key"])


def _check_cancelled(cancel_check):
    if cancel_check and cancel_check():
        raise RuntimeError("修改已终止")


def _modelscope_image_edit(
    image,
    prompt,
    config,
    cancel_check=None,
    output_size=None,
    reference_images=None,
    count=1,
):
    """Call ModelScope's asynchronous image generation or editing API.

    ModelScope's OpenAI-compatible image endpoints do not expose a parameter
    to request several images in one call, so we submit ``count`` tasks.
    """
    if image_model_capability(config["model"]) == "text-to-image":
        raise ValueError(
            f"{config['model']} 仅支持文生图，不能用于专家图像修改；ModelScope Base URL 与子路由均正确。"
        )
    _check_cancelled(cancel_check)
    base_url = config["baseurl"].rstrip("/")
    if not base_url.lower().endswith("/v1"):
        base_url += "/v1"
    headers = {
        "Authorization": f"Bearer {config['key']}",
        "Content-Type": "application/json",
        "X-ModelScope-Async-Mode": "true",
    }
    task_headers = {
        "Authorization": f"Bearer {config['key']}",
        "X-ModelScope-Task-Type": "image_generation",
    }
    reference_data = []
    for index, reference in enumerate(reference_images or []):
        reference_stream = image_file(
            reference.convert("RGB"), f"reference-{index}.png"
        )
        try:
            reference_data.append(
                "data:image/png;base64,"
                + base64.b64encode(reference_stream.read()).decode("ascii")
            )
        finally:
            reference_stream.close()
    count = max(1, int(count or 1))
    results = []
    for _ in range(count):
        _check_cancelled(cancel_check)
        image_stream = image_file(image.convert("RGB"), "reference.png")
        image_data = "data:image/png;base64," + base64.b64encode(
            image_stream.read()
        ).decode("ascii")
        image_stream.close()
        payload = {
            "model": config["model"],
            "prompt": prompt,
            "size": f"{output_size[0]}x{output_size[1]}"
            if output_size
            else f"{image.width}x{image.height}",
            "image_url": [image_data, *reference_data],
        }
        response = requests.post(
            f"{base_url}/images/generations", headers=headers, json=payload, timeout=60
        )
        _check_cancelled(cancel_check)
        try:
            response.raise_for_status()
        except requests.HTTPError as exc:
            detail = response.text[:800]
            raise RuntimeError(f"ModelScope 请求失败: {detail}") from exc
        task_id = (response.json() or {}).get("task_id")
        if not task_id:
            raise RuntimeError("ModelScope 未返回 task_id")

        # ModelScope edit models can remain queued for several minutes at busy times.
        for _ in range(180):
            _check_cancelled(cancel_check)
            result = requests.get(
                f"{base_url}/tasks/{task_id}", headers=task_headers, timeout=30
            )
            result.raise_for_status()
            data = result.json() or {}
            status = str(data.get("task_status", "")).upper()
            if status == "SUCCEED":
                outputs = data.get("output_images") or []
                if not outputs:
                    raise RuntimeError("ModelScope 任务成功但没有返回图片")
                output = outputs[0]
                if isinstance(output, str) and output.startswith("data:image/"):
                    encoded = output.split(",", 1)[1]
                    results.append(
                        Image.open(BytesIO(base64.b64decode(encoded))).convert("RGB")
                    )
                else:
                    image_response = requests.get(str(output), timeout=60)
                    image_response.raise_for_status()
                    results.append(
                        Image.open(BytesIO(image_response.content)).convert("RGB")
                    )
                break
            if status == "FAILED":
                raise RuntimeError(
                    f"ModelScope 图像任务失败: {data.get('message') or data.get('error') or data}"
                )
            time.sleep(5)
        else:
            raise TimeoutError("ModelScope 图像任务等待超过 15 分钟")
    return results


def encode_data_url(image_bytes, image_format):
    image_format = image_format.lower()
    mime = "jpeg" if image_format in ("jpg", "jpeg") else image_format
    encoded = base64.b64encode(image_bytes).decode("ascii")
    return f"data:image/{mime};base64,{encoded}"


def extract_data_image(value):
    if isinstance(value, str):
        match = re.search(
            r"data:image/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/]+={0,2})",
            value,
        )
        if match:
            return Image.open(BytesIO(base64.b64decode(match.group(1)))).convert("RGB")
    elif isinstance(value, dict):
        for child in value.values():
            image = extract_data_image(child)
            if image is not None:
                return image
    elif isinstance(value, (list, tuple)):
        for child in value:
            image = extract_data_image(child)
            if image is not None:
                return image
    return None


def extract_data_images(value):
    """Return every unique data-URL image contained in an API response."""
    encoded_images = []
    seen = set()

    def visit(child):
        if isinstance(child, str):
            for match in re.finditer(
                r"data:image/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/]+={0,2})",
                child,
            ):
                encoded = match.group(1)
                if encoded not in seen:
                    seen.add(encoded)
                    encoded_images.append(encoded)
        elif isinstance(child, dict):
            for nested in child.values():
                visit(nested)
        elif isinstance(child, (list, tuple)):
            for nested in child:
                visit(nested)

    visit(value)
    return [
        Image.open(BytesIO(base64.b64decode(encoded))).convert("RGB")
        for encoded in encoded_images
    ]


def gpt_edit_mask(image, editable_box=None, editable_mask=None):
    width, height = image.size
    rgba_mask = np.zeros((height, width, 4), dtype=np.uint8)
    rgba_mask[:, :, 3] = 255
    if editable_box is None:
        editable_box = (0, 0, width, height)
    x1, y1, x2, y2 = _clamp_box(editable_box, width, height)
    if editable_mask is None:
        rgba_mask[y1:y2, x1:x2, :3] = 255
        rgba_mask[y1:y2, x1:x2, 3] = 0
    else:
        selected = np.asarray(decode_selection_mask(editable_mask, (width, height)))
        selected = selected.copy()
        selected[:y1] = 0
        selected[y2:] = 0
        selected[:, :x1] = 0
        selected[:, x2:] = 0
        rgba_mask[:, :, :3] = selected[:, :, None]
        rgba_mask[:, :, 3] = 255 - selected
    return Image.fromarray(rgba_mask, "RGBA")


def aligned_gpt_output_size(size):
    width, height = (int(size[0]), int(size[1]))
    if width <= 0 or height <= 0:
        raise ValueError("\u56fe\u7247\u5bbd\u9ad8\u5fc5\u987b\u5927\u4e8e 0")
    ratio = width / height
    if not 1 / 3 <= ratio <= 3:
        raise ValueError(
            "GPT Image 2 \u7684\u8f93\u5165\u5bbd\u9ad8\u6bd4\u5fc5\u987b\u5728 1:3 \u5230 3:1 \u4e4b\u95f4\uff0c"
            "\u7a0b\u5e8f\u4e0d\u4f1a\u7528\u8865\u8fb9\u6216\u62c9\u4f38\u89c4\u907f"
        )
    scale = min(
        1.0,
        4096 / width,
        4096 / height,
        (16777216 / (width * height)) ** 0.5,
    )
    aligned_width = max(16, int(round(width * scale / 16)) * 16)
    aligned_height = max(16, int(round(height * scale / 16)) * 16)
    return validate_gpt_output_size((aligned_width, aligned_height))


def image_file(image, name):
    stream = BytesIO()
    image.save(stream, "PNG")
    stream.seek(0)
    stream.name = name
    return stream


def validate_gpt_output_size(output_size):
    if output_size is None:
        return None
    width, height = (int(output_size[0]), int(output_size[1]))
    if not 16 <= width <= 4096 or not 16 <= height <= 4096:
        raise ValueError("GPT Image 2 的宽高必须在 16 到 4096 像素之间")
    if width % 16 or height % 16:
        raise ValueError("GPT Image 2 的宽高必须是 16 的倍数")
    if width * height > 16777216:
        raise ValueError("GPT Image 2 的总像素数不能超过 16777216")
    ratio = width / height
    if not 1 / 3 <= ratio <= 3:
        raise ValueError("GPT Image 2 的宽高比必须在 1:3 到 3:1 之间")
    return width, height


def edit_patch_gpt(
    image,
    editable_box=None,
    prompt=PATCH_PROMPT,
    model=None,
    cancel_check=None,
    editable_mask=None,
    output_size=None,
    reference_images=None,
    count=1,
    reference_size=None,
):
    """Edit with a GPT-image model, returning a list of ``count`` images.

    GPT-image endpoints accept an ``n`` parameter so several images can be
    generated in one request; when the endpoint rejects or ignores ``n`` we
    fall back to repeated single-image requests.

    ``reference_size`` overrides the size used for mismatch enforcement with
    the untouched source (main image), so responses that do not match it raise
    ``OutputSizeMismatch``. Full-image edits pass the main image size here.
    """
    _check_cancelled(cancel_check)
    config = get_model_config(model)
    requested_size = (
        validate_gpt_output_size(output_size)
        if output_size
        else aligned_gpt_output_size(image.size)
    )
    enforce_size = tuple(reference_size) if reference_size else requested_size
    enforce_requested_size = output_size is not None or reference_size is not None
    client = _model_client(config)
    source = image.convert("RGB")
    mask = gpt_edit_mask(source, editable_box, editable_mask)
    source_file = image_file(source, "region.png")
    mask_file = image_file(mask, "mask.png")
    reference_files = [
        image_file(reference.convert("RGB"), f"reference-{index}.png")
        for index, reference in enumerate(reference_images or [])
    ]
    count = max(1, int(count or 1))

    def rewind_inputs():
        for stream in (source_file, mask_file, *reference_files):
            stream.seek(0)

    def decode_response(response):
        decoded = []
        for item in list(getattr(response, "data", None) or []):
            encoded = (
                item.get("b64_json")
                if isinstance(item, dict)
                else getattr(item, "b64_json", None)
            )
            if encoded:
                decoded.append(
                    Image.open(BytesIO(base64.b64decode(encoded))).convert("RGB")
                )
        return decoded

    generated_list = []
    try:
        image_input = (
            [source_file, *reference_files] if reference_files else source_file
        )
        if count > 1:
            try:
                rewind_inputs()
                response = client.images.edit(
                    model=config["model"],
                    image=image_input,
                    mask=mask_file,
                    prompt=prompt,
                    quality="high",
                    size=f"{requested_size[0]}x{requested_size[1]}",
                    output_format="png",
                    response_format="b64_json",
                    n=count,
                )
                generated_list.extend(decode_response(response))
            except Exception:
                generated_list = []
        while len(generated_list) < count:
            _check_cancelled(cancel_check)
            before = len(generated_list)
            rewind_inputs()
            response = client.images.edit(
                model=config["model"],
                image=image_input,
                mask=mask_file,
                prompt=prompt,
                quality="high",
                size=f"{requested_size[0]}x{requested_size[1]}",
                output_format="png",
                response_format="b64_json",
                n=1,
            )
            generated_list.extend(decode_response(response))
            if len(generated_list) == before:
                break
    finally:
        source_file.close()
        mask_file.close()
        for reference_file in reference_files:
            reference_file.close()
    _check_cancelled(cancel_check)

    if not generated_list:
        raise ValueError(f"{config['model']} response did not contain b64_json")
    generated_list = generated_list[:count]
    if enforce_requested_size:
        mismatch = next(
            (
                generated
                for generated in generated_list
                if generated.size != enforce_size
            ),
            None,
        )
        if mismatch is not None:
            raise OutputSizeMismatch(
                mismatch,
                enforce_size,
                mismatch.size,
                config["baseurl"],
                images=generated_list,
            )
    results = []
    for generated in generated_list:
        if enforce_requested_size:
            results.append(generated)
        else:
            if generated.size != source.size:
                generated = generated.resize(source.size, Image.Resampling.LANCZOS)
            results.append(generated)
    return results


def edit_patch_legacy(
    image,
    editable_box=None,
    prompt=PATCH_PROMPT,
    model=None,
    cancel_check=None,
    output_size=None,
    reference_images=None,
    generation_options=None,
    count=1,
    reference_size=None,
):
    _check_cancelled(cancel_check)
    config = get_model_config(model)
    client = _model_client(config)
    count = max(1, int(count or 1))
    if editable_box is not None:
        x1, y1, x2, y2 = _clamp_box(editable_box, image.width, image.height)
        target = image.crop((x1, y1, x2, y2))
        cleaned = edit_patch_legacy(
            target,
            prompt=prompt,
            model=config["id"],
            cancel_check=cancel_check,
            count=count,
        )
        return [
            feather_patch(image, cleaned_image, (x1, y1, x2, y2))
            for cleaned_image in cleaned
        ]
    source = image_file(image.convert("RGB"), "region.png")
    image_bytes = source.getvalue()
    source.close()
    content = [
        {"type": "image_url", "image_url": {"url": encode_data_url(image_bytes, "png")}}
    ]
    for reference in reference_images or []:
        reference_stream = image_file(reference.convert("RGB"), "reference.png")
        try:
            content.append(
                {
                    "type": "image_url",
                    "image_url": {
                        "url": encode_data_url(reference_stream.getvalue(), "png")
                    },
                }
            )
        finally:
            reference_stream.close()
    request_prompt = prompt
    extra_body = {}
    if "gemini" in config["model"].lower() and generation_options:
        aspect_ratio = generation_options.get("aspect_ratio") or "1:1"
        image_size = generation_options.get("image_size") or "1K"
        expected_output_size = gemini_output_size(image_size, aspect_ratio)
        extra_body = {
            "size": aspect_ratio,
            "imageSize": image_size,
        }
        request_prompt = f"{prompt}\n\nGenerate the edited image at {image_size} resolution with a {aspect_ratio} aspect ratio."
    else:
        expected_output_size = output_size
        extra_body = {
            "size": f"{output_size[0]}x{output_size[1]}"
            if output_size
            else f"{image.width}x{image.height}"
        }
    content.append({"type": "text", "text": request_prompt})
    messages = [
        {
            "role": "user",
            "content": content,
        }
    ]

    def request_images(request_count):
        _check_cancelled(cancel_check)
        response = client.chat.completions.create(
            model=config["model"],
            extra_body=extra_body,
            messages=messages,
            n=request_count,
        )
        payload = response.model_dump() if hasattr(response, "model_dump") else response
        return extract_data_images(payload)

    results = []
    if count > 1:
        try:
            results.extend(request_images(count))
        except Exception:
            results = []
    while len(results) < count:
        before = len(results)
        results.extend(request_images(1))
        if len(results) == before:
            raise ValueError("legacy endpoint response did not contain an image")
    results = results[:count]
    enforce_size = tuple(reference_size) if reference_size else None
    if enforce_size is None:
        if "gemini" in config["model"].lower() and generation_options:
            enforce_size = expected_output_size
    if enforce_size is not None:
        mismatch = next(
            (result for result in results if result.size != enforce_size), None
        )
        if mismatch is not None:
            raise OutputSizeMismatch(
                mismatch,
                enforce_size,
                mismatch.size,
                config["baseurl"],
                images=results,
            )
    normalized_results = []
    for result in results:
        if (
            output_size is not None
            or generation_options is not None
            or reference_size is not None
        ):
            normalized_results.append(result)
        else:
            normalized_results.append(
                result.resize(image.size, Image.Resampling.LANCZOS)
            )
    return normalized_results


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
        Path(__file__).resolve().parents[1] / "webridge" / "bridge.py",
        Path(__file__).resolve().parents[2] / "webridge" / "bridge.py",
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


def edit_patch(
    image,
    editable_box=None,
    prompt=PATCH_PROMPT,
    model=None,
    cancel_check=None,
    editable_mask=None,
    output_size=None,
    reference_images=None,
    generation_options=None,
    count=1,
    reference_size=None,
):
    _check_cancelled(cancel_check)
    count = max(1, int(count or 1))
    if load_generation_mode() == "webridge":
        return _webridge_edit_patch(
            image,
            editable_box,
            prompt,
            cancel_check,
            editable_mask,
            output_size,
            reference_images,
            count,
        )
    config = get_model_config(model)
    if "modelscope.cn" in config["baseurl"].lower():
        if editable_box is not None:
            x1, y1, x2, y2 = _clamp_box(editable_box, image.width, image.height)
            target = image.crop((x1, y1, x2, y2))
            generated_list = _modelscope_image_edit(
                image,
                prompt,
                config,
                cancel_check,
                reference_images=reference_images,
                count=count,
            )
            return [
                feather_patch(image, generated, (x1, y1, x2, y2))
                for generated in generated_list
            ]
        generated_list = _modelscope_image_edit(
            image,
            prompt,
            config,
            cancel_check,
            output_size,
            reference_images,
            count=count,
        )
        if reference_size is not None:
            mismatch = next(
                (
                    generated
                    for generated in generated_list
                    if generated.size != tuple(reference_size)
                ),
                None,
            )
            if mismatch is not None:
                raise OutputSizeMismatch(
                    mismatch,
                    reference_size,
                    mismatch.size,
                    config["baseurl"],
                    images=generated_list,
                )
        results = []
        for generated in generated_list:
            if output_size is not None:
                results.append(generated)
            else:
                results.append(generated.resize(image.size, Image.Resampling.LANCZOS))
        return results
    if config["model"].lower().startswith("gpt-image"):
        return edit_patch_gpt(
            image,
            editable_box,
            prompt,
            config["id"],
            cancel_check,
            editable_mask,
            output_size,
            reference_images,
            count,
            reference_size,
        )
    return edit_patch_legacy(
        image,
        editable_box,
        prompt,
        config["id"],
        cancel_check,
        output_size,
        reference_images,
        generation_options,
        count,
        reference_size,
    )


def generate_correction_overlay(
    page_image,
    target_box,
    context_pixels=24,
    feather_pixels=FEATHER_PIXELS,
    prompt=PATCH_PROMPT,
    model=None,
    cancel_check=None,
    selection_mask=None,
    output_size=None,
    reference_images=None,
    generation_options=None,
    full_image_edit=False,
    count=1,
):
    """Generate one or more full images / transparent overlays.

    Local edits return one item per blend pipeline as
    ``(overlay, box, method, label, source_index, comparison, alignment)``. A full-image
    edit with a mask returns the aligned full result, the unaligned full
    result, and a confidence composite; an unmasked full-image edit keeps the
    direct result only.
    """
    page = page_image.convert("RGB")
    x1, y1, x2, y2 = _clamp_box(target_box, page.width, page.height)
    count = max(1, int(count or 1))
    if full_image_edit:
        editable_mask = (
            decode_selection_mask(selection_mask, page.size) if selection_mask else None
        )
        generated_list = edit_patch(
            page,
            editable_box=None,
            prompt=prompt,
            model=model,
            cancel_check=cancel_check,
            editable_mask=editable_mask,
            output_size=output_size,
            reference_images=reference_images,
            generation_options=generation_options,
            count=count,
            reference_size=page.size,
        )
        results = []
        full_box = (0, 0, page.width, page.height)
        for index, generated in enumerate(generated_list, start=1):
            if editable_mask is None:
                results.append(
                    (
                        generated.convert("RGBA"),
                        (0, 0, generated.width, generated.height),
                        "direct",
                        "整图生成",
                        index,
                        False,
                        {"moved": False, "dx": 0, "dy": 0, "improvement": 0.0},
                    )
                )
                continue
            aligned_generated, alignment = align_generated_to_source(
                page, generated, editable_mask, return_info=True
            )
            results.append(
                (
                    aligned_generated.convert("RGBA"),
                    full_box,
                    "full_original",
                    "对位后整图",
                    index,
                    True,
                    alignment,
                )
            )
            # Keep the raw model output available for comparison. The aligned
            # result is useful for judging registration, while the confidence
            # layer is the compositing result used on the canvas.
            results.append(
                (
                    generated.convert("RGBA"),
                    full_box,
                    "pre_alignment",
                    "未对齐生成图",
                    index,
                    True,
                    alignment,
                )
            )
            corrected = blend_confidence(
                page,
                aligned_generated,
                full_box,
                pixels=max(1, int(feather_pixels)),
                selection_mask=editable_mask,
            )
            results.append(
                (
                    correction_layer(page, corrected),
                    full_box,
                    "confidence",
                    "置信度自适应",
                    index,
                    True,
                    alignment,
                )
            )
        return results
    if (
        selection_mask is None
        and x1 == 0
        and y1 == 0
        and x2 == page.width
        and y2 == page.height
    ):
        generated_list = edit_patch(
            page,
            editable_box=None,
            prompt=prompt,
            model=model,
            cancel_check=cancel_check,
            output_size=output_size,
            reference_images=reference_images,
            generation_options=generation_options,
            count=count,
            reference_size=page.size,
        )
        return [
            (
                generated.convert("RGBA"),
                (0, 0, generated.width, generated.height),
                "direct",
                "整图生成",
                index,
                False,
                {"moved": False, "dx": 0, "dy": 0, "improvement": 0.0},
            )
            for index, generated in enumerate(generated_list, start=1)
        ]
    margin = max(int(context_pixels), int(feather_pixels) * 4)
    overlay_box = (
        max(0, x1 - margin),
        max(0, y1 - margin),
        min(page.width, x2 + margin),
        min(page.height, y2 + margin),
    )
    ox1, oy1, ox2, oy2 = overlay_box
    context = page.crop(overlay_box)
    local_target = (x1 - ox1, y1 - oy1, x2 - ox1, y2 - oy1)

    context_mask = None
    if selection_mask is not None:
        page_mask = np.asarray(decode_selection_mask(selection_mask, page.size)).copy()
        page_mask[:y1] = 0
        page_mask[y2:] = 0
        page_mask[:, :x1] = 0
        page_mask[:, x2:] = 0
        if not np.any(page_mask > 8):
            raise ValueError("涂抹选区为空")
        context_mask = Image.fromarray(page_mask[oy1:oy2, ox1:ox2], "L")

    if prompt == PATCH_PROMPT and model is None and context_mask is None:
        kwargs = {"editable_box": local_target}
        if cancel_check is not None:
            kwargs["cancel_check"] = cancel_check
        kwargs["reference_images"] = reference_images
        kwargs["count"] = count
        generated_context_list = edit_patch(context, **kwargs)
    else:
        generated_context_list = edit_patch(
            context,
            editable_box=local_target,
            prompt=prompt,
            model=model,
            cancel_check=cancel_check,
            editable_mask=context_mask,
            reference_images=reference_images,
            count=count,
        )
    results = []
    for source_index, generated_context in enumerate(generated_context_list, start=1):
        aligned_context, alignment = align_generated_to_source(
            context, generated_context, context_mask, return_info=True
        )
        generated_target = aligned_context.crop(local_target)
        computed = {}
        for method, label, pipeline in BLEND_PIPELINES:
            kwargs = {
                "pixels": max(1, int(feather_pixels)),
                "selection_mask": context_mask,
            }
            if method == "confidence":
                kwargs["components"] = computed
            corrected_context = pipeline(
                context, generated_target, local_target, **kwargs
            )
            computed[method] = corrected_context
            results.append(
                (
                    correction_layer(context, corrected_context),
                    overlay_box,
                    method,
                    label,
                    source_index,
                    True,
                    alignment,
                )
            )
    return results


def save_png(image, output_path, source_info):
    options = {}
    for key in ("icc_profile", "exif", "dpi"):
        if key in source_info:
            options[key] = source_info[key]
    image.save(output_path, "PNG", **options)


def save_correction_layer(original, corrected, output_path):
    """Save an RGBA overlay that reproduces the corrected image at position (0, 0)."""
    layer = correction_layer(original, corrected)
    layer.save(output_path, "PNG")

    reconstructed = Image.alpha_composite(original.convert("RGBA"), layer).convert(
        "RGB"
    )
    if not np.array_equal(
        np.asarray(reconstructed), np.asarray(corrected.convert("RGB"))
    ):
        raise RuntimeError("correction layer verification failed")


def main():
    os.makedirs(OUTPUT_FOLDER, exist_ok=True)
    image_paths = [
        os.path.join(INPUT_FOLDER, name)
        for name in sorted(os.listdir(INPUT_FOLDER))
        if name.lower().endswith(IMAGE_EXTENSIONS)
    ]
    if len(image_paths) < 2:
        raise SystemExit("img_input must contain one base image and at least one crop")

    sizes = {}
    for path in image_paths:
        with Image.open(path) as image:
            sizes[path] = image.size
    base_path = max(image_paths, key=lambda path: sizes[path][0] * sizes[path][1])
    crop_paths = [path for path in image_paths if path != base_path]

    with Image.open(base_path) as source:
        source.load()
        result = source.convert("RGB")
        original = result.copy()
        reference = np.asarray(result).copy()
        source_info = source.info.copy()

    print(f"Model: {get_model_config()['model']}")
    print(f"Base image: {os.path.basename(base_path)}")
    for index, crop_path in enumerate(crop_paths, 1):
        with Image.open(crop_path) as crop_source:
            crop_source.load()
            crop = crop_source.convert("RGB")
        box, score, scale = locate_patch_pyramid(reference, np.asarray(crop))
        print(
            f"[{index}/{len(crop_paths)}] {os.path.basename(crop_path)}: "
            f"box={box}, confidence={score:.4f}, scale={scale:.2f}"
        )
        clean_crop = edit_patch(crop)[0]
        result = feather_patch(result, clean_crop, box)

    stem = os.path.splitext(os.path.basename(base_path))[0]
    output_path = os.path.join(OUTPUT_FOLDER, f"{stem}_no_text.png")
    layer_path = os.path.join(OUTPUT_FOLDER, f"{stem}_correction_layer.png")
    save_png(result, output_path, source_info)
    save_correction_layer(original, result, layer_path)
    print(f"Saved: {output_path} ({result.width}x{result.height})")
    print(f"Saved correction layer: {layer_path}")


if __name__ == "__main__":
    main()
