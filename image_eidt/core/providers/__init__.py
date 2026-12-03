"""Image model providers and the edit_patch dispatcher."""

from PIL import Image

try:
    from ..fusion import _clamp_box, feather_patch
except ImportError:
    from core.fusion import _clamp_box, feather_patch
try:
    from ..model_config import get_model_config, load_generation_mode
except ImportError:
    from core.model_config import get_model_config, load_generation_mode
from .common import (
    GEMINI_1K_SIZES,
    PATCH_PROMPT,
    OutputSizeMismatch,
    _check_cancelled,
    _model_client,
    encode_data_url,
    extract_data_image,
    extract_data_images,
    gemini_output_size,
    image_file,
)
from .gpt import aligned_gpt_output_size, edit_patch_gpt, gpt_edit_mask, validate_gpt_output_size
from .legacy import edit_patch_legacy
from .modelscope import _modelscope_image_edit
from .webridge import (
    _CancelAdapter,
    _import_webridge_bridge,
    _webridge_edit_patch,
    _webridge_generate,
    _webridge_prompt,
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
