"""OpenAI gpt-image provider (images.edit with mask)."""

import base64
from io import BytesIO

import numpy as np
from PIL import Image

try:
    from ..fusion import _clamp_box, decode_selection_mask
except ImportError:
    from core.fusion import _clamp_box, decode_selection_mask
try:
    from ..model_config import get_model_config
except ImportError:
    from core.model_config import get_model_config
from .common import (
    PATCH_PROMPT,
    OutputSizeMismatch,
    _check_cancelled,
    _model_client,
    image_file,
)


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
