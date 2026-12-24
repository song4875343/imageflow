"""Chat-completions style image providers (Gemini / nano-banana compatible)."""

from PIL import Image

try:
    from ..fusion import _clamp_box
except ImportError:
    from core.fusion import _clamp_box
try:
    from ..model_config import get_model_config
except ImportError:
    from core.model_config import get_model_config
from .common import (
    PATCH_PROMPT,
    OutputSizeMismatch,
    _check_cancelled,
    _model_client,
    encode_data_url,
    extract_data_images,
    gemini_output_size,
    image_file,
)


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
        base_rgb = image.convert("RGB")
        target_size = (x2 - x1, y2 - y1)
        pasted = []
        for cleaned_image in cleaned:
            patch_rgb = cleaned_image.convert("RGB")
            if patch_rgb.size != target_size:
                patch_rgb = patch_rgb.resize(target_size, Image.Resampling.LANCZOS)
            canvas = base_rgb.copy()
            canvas.paste(patch_rgb, (x1, y1))
            pasted.append(canvas)
        return pasted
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
