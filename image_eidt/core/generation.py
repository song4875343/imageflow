"""Decoupled AI candidate generation (returns raw outputs + context box without fusion)."""

try:
    from .fusion import FEATHER_PIXELS, decode_selection_mask, prepare_local_context
except ImportError:
    from core.fusion import FEATHER_PIXELS, decode_selection_mask, prepare_local_context


def generate_candidates(
    base_image,
    mode="local",
    box=None,
    selection_mask=None,
    prompt="",
    model=None,
    reference_images=None,
    output_size=None,
    generation_options=None,
    count=1,
    cancel_check=None,
    context_pixels=24,
    feather_pixels=FEATHER_PIXELS,
    edit_patch_fn=None,
):
    """Run generation only and return raw candidate images alongside contextBox metadata."""
    if edit_patch_fn is None:
        import image_edit

        edit_patch_fn = image_edit.edit_patch

    page = base_image.convert("RGB")
    count = max(1, int(count or 1))

    if mode == "full":
        editable_mask = (
            decode_selection_mask(selection_mask, page.size)
            if selection_mask is not None
            else None
        )
        raw_list = edit_patch_fn(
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
        candidates = []
        for idx, raw_img in enumerate(raw_list, start=1):
            candidates.append(
                {
                    "image": raw_img.convert("RGBA"),
                    "contextBox": {
                        "x": 0,
                        "y": 0,
                        "w": raw_img.width,
                        "h": raw_img.height,
                    },
                    "width": raw_img.width,
                    "height": raw_img.height,
                    "sourceIndex": idx,
                }
            )
        return candidates

    # Local mode
    if box is None:
        target_box = (0, 0, page.width, page.height)
    elif isinstance(box, dict):
        target_box = (
            box["x"],
            box["y"],
            box["x"] + box["w"],
            box["y"] + box["h"],
        )
    else:
        target_box = tuple(box)

    context, overlay_box, local_target, context_mask = prepare_local_context(
        page,
        target_box,
        selection_mask=selection_mask,
        context_pixels=context_pixels,
        feather_pixels=feather_pixels,
    )
    ox1, oy1, ox2, oy2 = overlay_box
    raw_list = edit_patch_fn(
        context,
        editable_box=local_target,
        prompt=prompt,
        model=model,
        cancel_check=cancel_check,
        editable_mask=context_mask,
        reference_images=reference_images,
        count=count,
    )
    candidates = []
    for idx, raw_img in enumerate(raw_list, start=1):
        candidates.append(
            {
                "image": raw_img.convert("RGBA"),
                "contextBox": {
                    "x": ox1,
                    "y": oy1,
                    "w": ox2 - ox1,
                    "h": oy2 - oy1,
                },
                "width": raw_img.width,
                "height": raw_img.height,
                "sourceIndex": idx,
            }
        )
    return candidates
