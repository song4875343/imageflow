import os

import cv2
import numpy as np
from PIL import Image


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

try:
    from .core.providers import (
        GEMINI_1K_SIZES,
        PATCH_PROMPT,
        OutputSizeMismatch,
        _CancelAdapter,
        _check_cancelled,
        _import_webridge_bridge,
        _model_client,
        _modelscope_image_edit,
        _webridge_edit_patch,
        _webridge_generate,
        _webridge_prompt,
        aligned_gpt_output_size,
        edit_patch,
        edit_patch_gpt,
        edit_patch_legacy,
        encode_data_url,
        extract_data_image,
        extract_data_images,
        gemini_output_size,
        gpt_edit_mask,
        image_file,
        validate_gpt_output_size,
    )
except ImportError:
    from core.providers import (
        GEMINI_1K_SIZES,
        PATCH_PROMPT,
        OutputSizeMismatch,
        _CancelAdapter,
        _check_cancelled,
        _import_webridge_bridge,
        _model_client,
        _modelscope_image_edit,
        _webridge_edit_patch,
        _webridge_generate,
        _webridge_prompt,
        aligned_gpt_output_size,
        edit_patch,
        edit_patch_gpt,
        edit_patch_legacy,
        encode_data_url,
        extract_data_image,
        extract_data_images,
        gemini_output_size,
        gpt_edit_mask,
        image_file,
        validate_gpt_output_size,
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
