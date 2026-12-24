"""Alignment and fusion algorithms moved verbatim from image_edit.py, plus decoupled fuse_candidate."""

import base64
from io import BytesIO

import cv2
import numpy as np
from PIL import Image, ImageChops

FEATHER_PIXELS = 6
ALIGNMENT_BAND_RATIO = 0.015
ALIGNMENT_BAND_MIN = 8
ALIGNMENT_BAND_MAX = 32
PYRAMID_LEVELS = 4
MATCH_SCALES = (1.0, 0.95, 1.05, 0.90, 1.10, 0.85, 1.15, 0.80, 1.20)
MIN_MATCH_CONFIDENCE = 0.80


def _clamp_box(box, width, height):
    x1, y1, x2, y2 = (int(round(value)) for value in box)
    x1 = max(0, min(width - 1, x1))
    y1 = max(0, min(height - 1, y1))
    x2 = max(x1 + 1, min(width, x2))
    y2 = max(y1 + 1, min(height, y2))
    return x1, y1, x2, y2


def decode_selection_mask(selection_mask, size=None):
    """Return a grayscale selection mask, using alpha for transparent PNG input."""
    if selection_mask is None:
        return None
    if isinstance(selection_mask, str):
        encoded = selection_mask.split(",", 1)[-1]
        selection_mask = base64.b64decode(encoded)
    if isinstance(selection_mask, (bytes, bytearray)):
        selection_mask = Image.open(BytesIO(selection_mask))
    if not isinstance(selection_mask, Image.Image):
        array = np.asarray(selection_mask)
        if array.dtype == np.bool_:
            array = array.astype(np.uint8) * 255
        elif array.dtype != np.uint8:
            array = np.nan_to_num(array)
            if array.size and np.max(array) <= 1:
                array = array * 255
            array = np.clip(array, 0, 255).astype(np.uint8)
        selection_mask = Image.fromarray(array)

    if "A" in selection_mask.getbands():
        alpha = selection_mask.getchannel("A")
        min_alpha, _ = alpha.getextrema()
        # Opaque RGBA masks (e.g. black/white PNGs converted to RGBA by ImageStore)
        # carry the selection in RGB luminance rather than an all-255 alpha channel.
        mask = alpha if min_alpha < 255 else selection_mask.convert("L")
    else:
        mask = selection_mask.convert("L")
    if size is not None and mask.size != tuple(size):
        mask = mask.resize(tuple(size), Image.Resampling.LANCZOS)
    return mask


def gradient_image(gray):
    return cv2.magnitude(
        cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3),
        cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3),
    )


def align_generated_to_source(
    source, generated, selection_mask=None, max_shift=8, return_info=False
):
    """Align using only a narrow band immediately outside the selection mask."""
    source_image = source.convert("RGB")
    generated_image = generated.convert("RGB")
    if generated_image.size != source_image.size:
        generated_image = generated_image.resize(
            source_image.size, Image.Resampling.LANCZOS
        )
    unchanged = {"moved": False, "dx": 0, "dy": 0, "improvement": 0.0}
    if selection_mask is None:
        return (generated_image, unchanged) if return_info else generated_image

    width, height = source_image.size
    mask = np.asarray(decode_selection_mask(selection_mask, (width, height)))
    selected = (mask > 8).astype(np.uint8)
    if not np.any(selected):
        return (generated_image, unchanged) if return_info else generated_image

    band_width = max(
        ALIGNMENT_BAND_MIN,
        min(
            ALIGNMENT_BAND_MAX,
            int(round(min(width, height) * ALIGNMENT_BAND_RATIO)),
        ),
    )
    outside = (~selected.astype(bool)).astype(np.uint8)
    outside_distance = cv2.distanceTransform(outside, cv2.DIST_L2, 5)
    ring = (outside_distance > 0.0) & (outside_distance <= float(band_width))
    if int(np.count_nonzero(ring)) < 64:
        return (generated_image, unchanged) if return_info else generated_image

    source_array = np.asarray(source_image)
    generated_array = np.asarray(generated_image)
    source_gray = cv2.cvtColor(source_array, cv2.COLOR_RGB2GRAY).astype(np.float32)
    generated_gray = cv2.cvtColor(generated_array, cv2.COLOR_RGB2GRAY).astype(
        np.float32
    )
    source_gray = cv2.GaussianBlur(source_gray, (0, 0), 0.8)
    generated_gray = cv2.GaussianBlur(generated_gray, (0, 0), 0.8)
    source_edge = gradient_image(source_gray)
    generated_edge = gradient_image(generated_gray)
    ys, xs = np.nonzero(ring)

    def shift_score(dx, dy):
        sample_x = xs + dx
        sample_y = ys + dy
        valid = (
            (sample_x >= 0) & (sample_x < width) & (sample_y >= 0) & (sample_y < height)
        )
        if int(np.count_nonzero(valid)) < 64:
            return float("inf")
        source_y, source_x = ys[valid], xs[valid]
        target_y, target_x = sample_y[valid], sample_x[valid]
        edge_error = np.median(
            np.abs(source_edge[source_y, source_x] - generated_edge[target_y, target_x])
        )
        intensity_delta = (
            generated_gray[target_y, target_x] - source_gray[source_y, source_x]
        )
        intensity_error = np.median(
            np.abs(intensity_delta - np.median(intensity_delta))
        )
        return float(edge_error + intensity_error * 0.35)

    baseline = shift_score(0, 0)
    best_score, best_dx, best_dy = baseline, 0, 0
    for dy in range(-int(max_shift), int(max_shift) + 1):
        for dx in range(-int(max_shift), int(max_shift) + 1):
            if dx == 0 and dy == 0:
                continue
            score = shift_score(dx, dy)
            if score < best_score:
                best_score, best_dx, best_dy = score, dx, dy

    improvement = (
        0.0
        if not np.isfinite(baseline) or baseline <= 1e-6
        else max(0.0, 1.0 - best_score / baseline)
    )
    if (best_dx == 0 and best_dy == 0) or improvement < 0.10:
        return (generated_image, unchanged) if return_info else generated_image

    warp = np.float32([[1, 0, -best_dx], [0, 1, -best_dy]])
    aligned = cv2.warpAffine(
        generated_array,
        warp,
        (width, height),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_REFLECT_101,
    )
    info = {
        "moved": True,
        "dx": int(-best_dx),
        "dy": int(-best_dy),
        "improvement": float(improvement),
    }
    result = Image.fromarray(aligned, "RGB")
    return (result, info) if return_info else result


def composite_selection_result(source, generated, selection_mask):
    if selection_mask is None:
        return generated
    protected = source.convert("RGB")
    if protected.size != generated.size:
        protected = protected.resize(generated.size, Image.Resampling.LANCZOS)
    mask = np.asarray(
        decode_selection_mask(selection_mask, generated.size), dtype=np.uint8
    ).copy()
    mask[mask <= 8] = 0
    return Image.composite(
        generated.convert("RGB"), protected, Image.fromarray(mask, "L")
    )


def composite_aligned_selection_result(
    source,
    generated,
    selection_mask,
    target_size=None,
    pixels=FEATHER_PIXELS,
    return_info=False,
):
    """Resize, register, and confidence-composite a generated masked result."""
    source_image = source.convert("RGB")
    generated_image = generated.convert("RGB")
    target_size = tuple(target_size or generated_image.size)
    if source_image.size != target_size:
        source_image = source_image.resize(target_size, Image.Resampling.LANCZOS)
    if generated_image.size != target_size:
        generated_image = generated_image.resize(target_size, Image.Resampling.LANCZOS)
    mask = decode_selection_mask(selection_mask, target_size)
    aligned, alignment = align_generated_to_source(
        source_image, generated_image, mask, return_info=True
    )
    result = blend_confidence(
        source_image,
        aligned,
        (0, 0, target_size[0], target_size[1]),
        pixels=max(1, int(pixels)),
        selection_mask=mask,
    )
    return (result, alignment) if return_info else result


def confidence_patch_layer(base, source_layer, selection_mask, pixels=FEATHER_PIXELS):
    """Return a transparent confidence-fused patch from a positioned source layer."""
    base_image = base.convert("RGB")
    source_image = source_layer.convert("RGBA")
    if source_image.size != base_image.size:
        source_image = source_image.resize(base_image.size, Image.Resampling.LANCZOS)
    mask = decode_selection_mask(selection_mask, base_image.size)
    if mask is None:
        raise ValueError("蒙版为空")
    effective_mask = ImageChops.multiply(mask, source_image.getchannel("A"))
    if effective_mask.getbbox() is None:
        raise ValueError("取图源与蒙版没有重叠区域")
    candidate = Image.composite(
        source_image.convert("RGB"), base_image, source_image.getchannel("A")
    )
    aligned, alignment = align_generated_to_source(
        base_image, candidate, effective_mask, return_info=True
    )
    corrected = blend_confidence(
        base_image,
        aligned,
        (0, 0, base_image.width, base_image.height),
        pixels=max(1, int(pixels)),
        selection_mask=effective_mask,
    )
    patch = correction_layer(base_image, corrected)
    patch.putalpha(ImageChops.multiply(patch.getchannel("A"), effective_mask))
    return patch, alignment


def locate_patch_pyramid(base_rgb, patch_rgb):
    """Locate an exact or resized crop using multi-scale intensity and edge matching."""
    base_gray = cv2.cvtColor(base_rgb, cv2.COLOR_RGB2GRAY)
    base_edge = gradient_image(base_gray)
    best = None

    for scale in MATCH_SCALES:
        width = max(8, int(round(patch_rgb.shape[1] * scale)))
        height = max(8, int(round(patch_rgb.shape[0] * scale)))
        if width > base_rgb.shape[1] or height > base_rgb.shape[0]:
            continue
        interpolation = cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC
        resized = cv2.resize(patch_rgb, (width, height), interpolation=interpolation)
        patch_gray = cv2.cvtColor(resized, cv2.COLOR_RGB2GRAY)
        intensity_scores = cv2.matchTemplate(
            base_gray, patch_gray, cv2.TM_CCOEFF_NORMED
        )
        edge_scores = cv2.matchTemplate(
            base_edge, gradient_image(patch_gray), cv2.TM_CCOEFF_NORMED
        )
        scores = intensity_scores * 0.7 + edge_scores * 0.3
        _, score, _, location = cv2.minMaxLoc(scores)
        if best is None or score > best[0]:
            best = (score, location, (width, height), scale)

    if best is None or best[0] < MIN_MATCH_CONFIDENCE:
        score = 0.0 if best is None else best[0]
        raise ValueError(f"Region match confidence is too low: {score:.3f}")
    score, (x, y), (width, height), scale = best
    return (x, y, x + width, y + height), score, scale


def match_patch_boundary(patch, target, selection_mask=None):
    """Match patch color and contrast using robust samples along the edited boundary."""
    patch_array = patch.astype(np.float32)
    target_array = target.astype(np.float32)
    height, width = patch.shape[:2]
    thickness = max(2, min(8, min(width, height) // 4))

    if selection_mask is None:
        ring = np.zeros((height, width), dtype=bool)
        ring[:thickness] = True
        ring[-thickness:] = True
        ring[:, :thickness] = True
        ring[:, -thickness:] = True
    else:
        selected = (
            np.asarray(decode_selection_mask(selection_mask, (width, height))) > 8
        )
        kernel = np.ones((3, 3), dtype=np.uint8)
        eroded = cv2.erode(selected.astype(np.uint8), kernel, iterations=thickness)
        ring = selected & ~eroded.astype(bool)
        if np.count_nonzero(ring) < 8:
            ring = selected

    difference = np.abs(patch_array - target_array).mean(axis=2)
    cutoff = float(np.percentile(difference[ring], 60))
    sample = ring & (difference <= cutoff)

    matched = patch_array.copy()
    for channel in range(3):
        source = patch_array[:, :, channel][sample]
        destination = target_array[:, :, channel][sample]
        source_iqr = float(np.percentile(source, 75) - np.percentile(source, 25))
        destination_iqr = float(
            np.percentile(destination, 75) - np.percentile(destination, 25)
        )
        gain = min(1.15, max(0.85, destination_iqr / max(source_iqr, 1.0)))
        matched[:, :, channel] = (
            patch_array[:, :, channel] - float(np.median(source))
        ) * gain + float(np.median(destination))
    return np.clip(matched, 0, 255).astype(np.uint8)


def multiband_blend(base, candidate, alpha, levels=PYRAMID_LEVELS):
    base_pyramid = [base.astype(np.float32)]
    candidate_pyramid = [candidate.astype(np.float32)]
    mask_pyramid = [alpha.astype(np.float32)]
    for _ in range(levels):
        base_pyramid.append(cv2.pyrDown(base_pyramid[-1]))
        candidate_pyramid.append(cv2.pyrDown(candidate_pyramid[-1]))
        mask_pyramid.append(cv2.pyrDown(mask_pyramid[-1]))

    base_laplacian = []
    candidate_laplacian = []
    for level in range(levels):
        size = (base_pyramid[level].shape[1], base_pyramid[level].shape[0])
        base_laplacian.append(
            base_pyramid[level] - cv2.pyrUp(base_pyramid[level + 1], dstsize=size)
        )
        candidate_laplacian.append(
            candidate_pyramid[level]
            - cv2.pyrUp(candidate_pyramid[level + 1], dstsize=size)
        )
    base_laplacian.append(base_pyramid[-1])
    candidate_laplacian.append(candidate_pyramid[-1])

    blended_levels = []
    for base_level, candidate_level, mask_level in zip(
        base_laplacian, candidate_laplacian, mask_pyramid
    ):
        mask_level = mask_level[:, :, None]
        blended_levels.append(
            base_level * (1.0 - mask_level) + candidate_level * mask_level
        )
    result = blended_levels[-1]
    for level in range(levels - 1, -1, -1):
        size = (blended_levels[level].shape[1], blended_levels[level].shape[0])
        result = cv2.pyrUp(result, dstsize=size) + blended_levels[level]
    return np.clip(result, 0, 255).astype(np.uint8)


def feather_patch(base, patch, box, pixels=FEATHER_PIXELS, selection_mask=None):
    """Paste a crop using boundary matching and multi-band blending."""
    x1, y1, x2, y2 = box
    target_width = x2 - x1
    target_height = y2 - y1
    if patch.size != (target_width, target_height):
        patch = patch.resize((target_width, target_height), Image.Resampling.LANCZOS)

    if selection_mask is None:
        patch_rgb = np.asarray(patch.convert("RGB"))
        base_array = np.asarray(base.convert("RGB")).copy()
        height, width = base_array.shape[:2]
        target_patch = base_array[y1:y2, x1:x2]
        patch_rgb = match_patch_boundary(patch_rgb, target_patch)

        border = pixels * 2
        extended = cv2.copyMakeBorder(
            patch_rgb, border, border, border, border, cv2.BORDER_REFLECT_101
        )
        ex1 = max(0, x1 - border)
        ey1 = max(0, y1 - border)
        ex2 = min(width, x2 + border)
        ey2 = min(height, y2 + border)
        sx1 = ex1 - (x1 - border)
        sy1 = ey1 - (y1 - border)
        sx2 = sx1 + (ex2 - ex1)
        sy2 = sy1 + (ey2 - ey1)
        source = extended[sy1:sy2, sx1:sx2]

        alpha_full = np.zeros((height, width), dtype=np.float32)
        for distance in range(pixels, 0, -1):
            weight = (pixels - distance + 1) / (pixels + 1)
            ax1 = max(0, x1 - distance)
            ay1 = max(0, y1 - distance)
            ax2 = min(width, x2 + distance)
            ay2 = min(height, y2 + distance)
            alpha_full[ay1:ay2, ax1:ax2] = weight
        alpha_full[y1:y2, x1:x2] = 1.0
        candidate = base_array.copy()
        candidate[ey1:ey2, ex1:ex2] = source
        result = multiband_blend(base_array, candidate, alpha_full)

        support = pixels * 4
        keep = np.zeros((height, width), dtype=bool)
        keep[
            max(0, y1 - support) : min(height, y2 + support),
            max(0, x1 - support) : min(width, x2 + support),
        ] = True
        result[~keep] = base_array[~keep]
        return Image.fromarray(result, "RGB")

    base_array = np.asarray(base.convert("RGB")).copy()
    height, width = base_array.shape[:2]
    selected_level = (
        np.asarray(
            decode_selection_mask(selection_mask, (width, height)), dtype=np.float32
        )
        / 255.0
    )
    selected = selected_level > (8.0 / 255.0)
    if not np.any(selected):
        raise ValueError("涂抹选区为空")

    target_selected = selected[y1:y2, x1:x2]
    if not np.any(target_selected):
        raise ValueError("涂抹选区不在修改区域内")
    patch_rgb = np.asarray(patch.convert("RGB"))
    target_patch = base_array[y1:y2, x1:x2]
    patch_rgb = match_patch_boundary(
        patch_rgb, target_patch, target_selected.astype(np.uint8) * 255
    )

    candidate = base_array.copy()
    candidate_target = candidate[y1:y2, x1:x2]
    candidate_target[target_selected] = patch_rgb[target_selected]

    outside = (~selected).astype(np.uint8)
    distance = cv2.distanceTransform(outside, cv2.DIST_L2, 3)
    alpha_full = np.maximum(
        selected_level,
        np.clip(1.0 - distance / (max(1, int(pixels)) + 1.0), 0.0, 1.0),
    )
    result = multiband_blend(base_array, candidate, alpha_full)

    support_pixels = max(1, int(pixels)) * 4
    kernel_size = support_pixels * 2 + 1
    support = cv2.dilate(
        selected.astype(np.uint8),
        np.ones((kernel_size, kernel_size), dtype=np.uint8),
    ).astype(bool)
    result[~support] = base_array[~support]
    return Image.fromarray(result, "RGB")


def _adaptive_blend_radius(box, pixels, selection_mask=None):
    x1, y1, x2, y2 = box
    effective_width, effective_height = x2 - x1, y2 - y1
    if selection_mask is not None:
        mask_array = np.asarray(decode_selection_mask(selection_mask))
        points = cv2.findNonZero((mask_array > 8).astype(np.uint8))
        if points is not None:
            _, _, mask_width, mask_height = cv2.boundingRect(points)
            effective_width = min(effective_width, mask_width)
            effective_height = min(effective_height, mask_height)
    region_scale = round(min(effective_width, effective_height) * 0.015)
    return max(3, min(32, max(int(pixels), region_scale)))


def _blend_inputs(base, patch, box, selection_mask):
    """Return aligned RGB arrays and a full-size editable alpha mask."""
    x1, y1, x2, y2 = box
    target_size = (x2 - x1, y2 - y1)
    if patch.size != target_size:
        patch = patch.resize(target_size, Image.Resampling.LANCZOS)

    base_array = np.asarray(base.convert("RGB")).copy()
    patch_array = np.asarray(patch.convert("RGB"))
    height, width = base_array.shape[:2]
    alpha = np.zeros((height, width), dtype=np.float32)
    if selection_mask is None:
        alpha[y1:y2, x1:x2] = 1.0
        local_mask = None
    else:
        alpha = (
            np.asarray(
                decode_selection_mask(selection_mask, (width, height)),
                dtype=np.float32,
            )
            / 255.0
        )
        alpha[:y1] = 0.0
        alpha[y2:] = 0.0
        alpha[:, :x1] = 0.0
        alpha[:, x2:] = 0.0
        local_mask = alpha[y1:y2, x1:x2]
    if not np.any(alpha > (8.0 / 255.0)):
        raise ValueError("涂抹选区为空")

    target = base_array[y1:y2, x1:x2]
    patch_array = _lab_harmonize_patch(patch_array, target, local_mask)
    candidate = base_array.copy()
    candidate[y1:y2, x1:x2] = patch_array
    return base_array, candidate, np.clip(alpha, 0.0, 1.0)


def _lab_harmonize_patch(patch, target, selection_level=None):
    """Apply a bounded Lab correction near the editable boundary only."""
    height, width = patch.shape[:2]
    if selection_level is None:
        selected = np.ones((height, width), dtype=np.uint8)
    else:
        selected = (selection_level > (8.0 / 255.0)).astype(np.uint8)
    thickness = max(2, min(8, min(width, height) // 8))
    eroded = cv2.erode(selected, np.ones((3, 3), np.uint8), iterations=thickness)
    ring = selected.astype(bool) & ~eroded.astype(bool)
    if np.count_nonzero(ring) < 12:
        ring = selected.astype(bool)

    patch_lab = cv2.cvtColor(patch, cv2.COLOR_RGB2LAB).astype(np.float32)
    target_lab = cv2.cvtColor(target, cv2.COLOR_RGB2LAB).astype(np.float32)
    difference = np.linalg.norm(patch_lab - target_lab, axis=2)
    cutoff = float(np.percentile(difference[ring], 65))
    samples = ring & (difference <= cutoff)
    if np.count_nonzero(samples) < 8:
        samples = ring

    patch_l = patch_lab[:, :, 0][samples]
    target_l = target_lab[:, :, 0][samples]
    patch_iqr = float(np.percentile(patch_l, 75) - np.percentile(patch_l, 25))
    target_iqr = float(np.percentile(target_l, 75) - np.percentile(target_l, 25))
    gain = np.clip(target_iqr / max(patch_iqr, 1.0), 0.88, 1.12)
    offsets = np.median(target_lab[samples] - patch_lab[samples], axis=0)
    offsets[0] = np.clip(offsets[0], -24.0, 24.0)
    offsets[1:] = np.clip(offsets[1:], -12.0, 12.0)

    distance = cv2.distanceTransform(selected, cv2.DIST_L2, 5)
    decay = np.exp(-distance / max(4.0, min(width, height) * 0.08))
    decay = np.maximum(decay, ring.astype(np.float32))[:, :, None]
    corrected = patch_lab.copy()
    corrected_l = (patch_lab[:, :, 0] - np.median(patch_l)) * gain + np.median(target_l)
    corrected[:, :, 0] += (corrected_l - patch_lab[:, :, 0]) * decay[:, :, 0]
    corrected[:, :, 1:] += offsets[None, None, 1:] * decay
    return cv2.cvtColor(np.clip(corrected, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)


def _srgb_to_linear(array):
    value = array.astype(np.float32) / 255.0
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


def _linear_to_srgb(array):
    value = np.clip(array, 0.0, 1.0)
    encoded = np.where(
        value <= 0.0031308,
        value * 12.92,
        1.055 * np.power(value, 1.0 / 2.4) - 0.055,
    )
    return np.clip(encoded * 255.0 + 0.5, 0, 255).astype(np.uint8)


def _normalized_detail_maps(base_array):
    gray = cv2.cvtColor(base_array, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
    gradient = gradient_image(gray)
    mean = cv2.GaussianBlur(gray, (0, 0), 2.0)
    variance = np.maximum(cv2.GaussianBlur(gray * gray, (0, 0), 2.0) - mean * mean, 0.0)
    texture = np.sqrt(variance)

    def normalize(values):
        scale = max(float(np.percentile(values, 95)), 1e-4)
        return np.clip(values / scale, 0.0, 1.0)

    return normalize(gradient), normalize(texture)


def _inner_alpha(mask_level, radius, edge_map=None):
    selected = (mask_level > (8.0 / 255.0)).astype(np.uint8)
    distance = cv2.distanceTransform(selected, cv2.DIST_L2, 5)
    if edge_map is None:
        local_radius = float(radius)
    else:
        local_radius = np.maximum(1.5, radius * (1.0 - 0.72 * edge_map))
    progress = np.clip(distance / local_radius, 0.0, 1.0)
    smooth = progress * progress * (3.0 - 2.0 * progress)
    return np.minimum(smooth, mask_level)


def blend_color_light(base, patch, box, pixels=FEATHER_PIXELS, selection_mask=None):
    """Lab harmonization + linear-light, edge-aware dual-frequency blending."""
    base_array, candidate, mask_level = _blend_inputs(base, patch, box, selection_mask)
    radius = _adaptive_blend_radius(box, pixels, selection_mask)
    edge, _ = _normalized_detail_maps(base_array)
    alpha_low = _inner_alpha(mask_level, radius * 1.8, edge * 0.45)[:, :, None]
    alpha_high = _inner_alpha(mask_level, max(2.0, radius * 0.65), edge)[:, :, None]

    base_linear = _srgb_to_linear(base_array)
    candidate_linear = _srgb_to_linear(candidate)
    sigma = max(1.5, radius * 1.35)
    base_low = cv2.GaussianBlur(base_linear, (0, 0), sigma)
    candidate_low = cv2.GaussianBlur(candidate_linear, (0, 0), sigma)
    base_high = base_linear - base_low
    candidate_high = candidate_linear - candidate_low
    result = (
        base_low * (1.0 - alpha_low)
        + candidate_low * alpha_low
        + base_high * (1.0 - alpha_high)
        + candidate_high * alpha_high
    )
    return Image.fromarray(_linear_to_srgb(result), "RGB")


def blend_confidence(
    base,
    patch,
    box,
    pixels=FEATHER_PIXELS,
    selection_mask=None,
    components=None,
):
    """Choose between stable blends using measured boundary residuals."""
    base_array, _, mask_level = _blend_inputs(base, patch, box, selection_mask)
    radius = _adaptive_blend_radius(box, pixels, selection_mask)
    components = components or {}
    color_image = components.get("color_light") or blend_color_light(
        base, patch, box, pixels, selection_mask
    )
    original_image = components.get("original") or feather_patch(
        base, patch, box, pixels, selection_mask
    )
    color = np.asarray(color_image, dtype=np.uint8)
    original = np.asarray(original_image, dtype=np.uint8)
    base_gray = cv2.cvtColor(base_array, cv2.COLOR_RGB2GRAY).astype(np.float32)
    selected = (mask_level > (8.0 / 255.0)).astype(np.uint8)
    ring_kernel = np.ones(
        (max(3, radius // 2) * 2 + 1, max(3, radius // 2) * 2 + 1), np.uint8
    )
    ring = cv2.dilate(selected, ring_kernel).astype(bool)
    ring &= ~cv2.erode(selected, ring_kernel).astype(bool)
    base_lab = cv2.cvtColor(base_array, cv2.COLOR_RGB2LAB).astype(np.float32)
    ring_scores = []
    for candidate_image in (original, color):
        candidate_lab = cv2.cvtColor(candidate_image, cv2.COLOR_RGB2LAB).astype(
            np.float32
        )
        color_error = np.linalg.norm(candidate_lab - base_lab, axis=2) / 40.0
        candidate_gray = cv2.cvtColor(candidate_image, cv2.COLOR_RGB2GRAY).astype(
            np.float32
        )
        gradient_error = (
            np.abs(
                cv2.Laplacian(candidate_gray, cv2.CV_32F)
                - cv2.Laplacian(base_gray, cv2.CV_32F)
            )
            / 64.0
        )
        score = np.clip(0.62 * color_error + 0.38 * gradient_error, 0.0, 4.0)
        values = score[ring]
        ring_scores.append(float(np.median(values)) if values.size else 1.0)

    scores = np.asarray(ring_scores, dtype=np.float32)
    quality = np.exp(-np.clip(scores - scores.min(), 0.0, 3.0) * 1.8)
    quality = quality / max(float(quality.sum()), 1e-6)
    candidate_stack = np.stack(
        [_srgb_to_linear(original), _srgb_to_linear(color)],
        axis=0,
    )
    weighted = np.tensordot(quality, candidate_stack, axes=(0, 0))
    local_edge = _normalized_detail_maps(base_array)[0]
    boundary_blend = _inner_alpha(mask_level, radius * 1.25, local_edge * 0.65)
    boundary_blend = cv2.GaussianBlur(boundary_blend, (0, 0), max(1.0, radius * 0.25))
    boundary_blend = np.clip(boundary_blend, 0.0, 1.0)[:, :, None]
    result = (
        _srgb_to_linear(base_array) * (1.0 - boundary_blend) + weighted * boundary_blend
    )
    return Image.fromarray(_linear_to_srgb(result), "RGB")


BLEND_PIPELINES = (
    ("original", "原始多频段", feather_patch),
    ("color_light", "色光优先", blend_color_light),
    ("confidence", "置信度自适应", blend_confidence),
)


def correction_layer(original, corrected, threshold=0):
    """Return an RGBA layer that reproduces corrected over original."""
    original_array = np.asarray(original.convert("RGB"))
    corrected_array = np.asarray(corrected.convert("RGB"))
    delta = np.max(
        np.abs(corrected_array.astype(np.int16) - original_array.astype(np.int16)),
        axis=2,
    )
    changed = delta > int(threshold)
    overlay = np.zeros((*original_array.shape[:2], 4), dtype=np.uint8)
    overlay[:, :, :3] = corrected_array
    overlay[changed, 3] = 255
    return Image.fromarray(overlay, "RGBA")


def prepare_local_context(
    page,
    target_box,
    selection_mask=None,
    context_pixels=24,
    feather_pixels=FEATHER_PIXELS,
):
    """Compute local context crop box, local target box, and cropped context mask."""
    rgb_page = page.convert("RGB")
    x1, y1, x2, y2 = _clamp_box(target_box, rgb_page.width, rgb_page.height)
    margin = max(int(context_pixels), int(feather_pixels) * 4)
    overlay_box = (
        max(0, x1 - margin),
        max(0, y1 - margin),
        min(rgb_page.width, x2 + margin),
        min(rgb_page.height, y2 + margin),
    )
    ox1, oy1, ox2, oy2 = overlay_box
    context = rgb_page.crop(overlay_box)
    local_target = (x1 - ox1, y1 - oy1, x2 - ox1, y2 - oy1)

    context_mask = None
    if selection_mask is not None:
        page_mask = np.asarray(
            decode_selection_mask(selection_mask, rgb_page.size)
        ).copy()
        page_mask[:y1] = 0
        page_mask[y2:] = 0
        page_mask[:, :x1] = 0
        page_mask[:, x2:] = 0
        if not np.any(page_mask > 8):
            raise ValueError("涂抹选区为空")
        context_mask = Image.fromarray(page_mask[oy1:oy2, ox1:ox2], "L")

    return context, overlay_box, local_target, context_mask


FUSE_METHOD_LABELS = {
    "raw": "原始未调节",
    "original": "原始多频段",
    "color_light": "色光优先",
    "confidence": "置信度自适应",
    "multiband": "Lab 多频段",
    "full_original": "对位后整图",
    "pre_alignment": "未对齐生成图",
    "direct": "整图生成",
}


def _raw_masked_overlay(source_rgb, mask_l, feather):
    """Return an RGBA overlay with untouched source_rgb pixels and optional edge-only alpha feathering."""
    rgb = np.asarray(source_rgb.convert("RGB"), dtype=np.uint8)
    mask_arr = np.asarray(mask_l.convert("L"), dtype=np.uint8)
    if feather > 0:
        mask_level = mask_arr.astype(np.float32) / 255.0
        soft = _inner_alpha(mask_level, float(feather))
        soft = np.clip(soft, 0.0, 1.0) * (mask_arr > 0)
        alpha = np.clip(soft * 255.0 + 0.5, 0, 255).astype(np.uint8)
    else:
        alpha = mask_arr
    rgba = np.dstack([rgb, alpha])
    return Image.fromarray(rgba, "RGBA")


def _run_local_method(method, context, generated_target, local_target, feather, context_mask):
    if method == "original":
        return feather_patch(
            context,
            generated_target,
            local_target,
            pixels=feather,
            selection_mask=context_mask,
        )
    if method == "color_light":
        return blend_color_light(
            context,
            generated_target,
            local_target,
            pixels=feather,
            selection_mask=context_mask,
        )
    if method == "multiband":
        base_array, candidate, mask_level = _blend_inputs(
            context, generated_target, local_target, context_mask
        )
        radius = _adaptive_blend_radius(local_target, feather, context_mask)
        alpha = _inner_alpha(mask_level, radius)
        return Image.fromarray(multiband_blend(base_array, candidate, alpha), "RGB")
    # Default: confidence
    return blend_confidence(
        context,
        generated_target,
        local_target,
        pixels=feather,
        selection_mask=context_mask,
    )


def fuse_candidate(
    base_image,
    raw_image,
    mode="local",
    box=None,
    context_box=None,
    selection_mask=None,
    params=None,
):
    """Decoupled fusion step (D10): fuse one raw candidate into base_image with tunable params."""
    params = dict(params or {})
    method = str(params.get("method") or "confidence").strip().lower()
    raw_feather = max(0, int(params.get("feather", FEATHER_PIXELS)))
    feather = max(1, raw_feather)
    tone_strength = float(params.get("toneStrength", 1.0))
    tone_strength = max(0.0, min(1.0, tone_strength))
    align = bool(params.get("align", True))

    page = base_image.convert("RGB")
    unchanged_align = {"moved": False, "dx": 0, "dy": 0, "improvement": 0.0}

    if mode == "patch":
        source = raw_image.convert("RGBA")
        if source.size != page.size:
            source = source.resize(page.size, Image.Resampling.LANCZOS)
        mask = (
            decode_selection_mask(selection_mask, page.size)
            if selection_mask is not None
            else None
        )
        if mask is None:
            raise ValueError("蒙版为空")
        effective_mask = ImageChops.multiply(mask, source.getchannel("A"))
        if effective_mask.getbbox() is None:
            raise ValueError("取图源与蒙版没有重叠区域")
        candidate = Image.composite(source.convert("RGB"), page, source.getchannel("A"))
        if align:
            aligned, alignment = align_generated_to_source(
                page, candidate, effective_mask, return_info=True
            )
        else:
            aligned, alignment = candidate, unchanged_align
        if method == "raw":
            patch = _raw_masked_overlay(aligned, effective_mask, raw_feather)
            return {
                "overlayImage": patch,
                "overlay": {"x": 0, "y": 0, "w": page.width, "h": page.height},
                "alignment": alignment,
                "label": FUSE_METHOD_LABELS["raw"],
            }
        full_box = (0, 0, page.width, page.height)
        corrected = _run_local_method(
            method, page, aligned, full_box, feather, effective_mask
        )
        if tone_strength < 1.0 and method != "original":
            neutral = feather_patch(
                page, aligned, full_box, pixels=feather, selection_mask=effective_mask
            )
            blended = (
                np.asarray(neutral, dtype=np.float32) * (1.0 - tone_strength)
                + np.asarray(corrected, dtype=np.float32) * tone_strength
            )
            corrected = Image.fromarray(np.clip(blended + 0.5, 0, 255).astype(np.uint8), "RGB")
        patch = correction_layer(page, corrected)
        patch.putalpha(ImageChops.multiply(patch.getchannel("A"), effective_mask))
        return {
            "overlayImage": patch,
            "overlay": {"x": 0, "y": 0, "w": page.width, "h": page.height},
            "alignment": alignment,
            "label": FUSE_METHOD_LABELS.get(method, method),
        }

    if mode == "full":
        editable_mask = (
            decode_selection_mask(selection_mask, page.size)
            if selection_mask is not None
            else None
        )
        if editable_mask is None:
            return {
                "overlayImage": raw_image.convert("RGBA"),
                "overlay": {
                    "x": 0,
                    "y": 0,
                    "w": raw_image.width,
                    "h": raw_image.height,
                },
                "alignment": unchanged_align,
                "label": FUSE_METHOD_LABELS.get("direct", "整图生成"),
            }
        full_box = (0, 0, page.width, page.height)
        if align:
            aligned, alignment = align_generated_to_source(
                page, raw_image, editable_mask, return_info=True
            )
        else:
            aligned = raw_image.convert("RGB")
            if aligned.size != page.size:
                aligned = aligned.resize(page.size, Image.Resampling.LANCZOS)
            alignment = unchanged_align

        if method == "full_original":
            return {
                "overlayImage": aligned.convert("RGBA"),
                "overlay": {"x": 0, "y": 0, "w": page.width, "h": page.height},
                "alignment": alignment,
                "label": FUSE_METHOD_LABELS["full_original"],
            }
        if method == "pre_alignment":
            raw_resized = raw_image.convert("RGBA")
            if raw_resized.size != page.size:
                raw_resized = raw_resized.resize(page.size, Image.Resampling.LANCZOS)
            return {
                "overlayImage": raw_resized,
                "overlay": {"x": 0, "y": 0, "w": page.width, "h": page.height},
                "alignment": alignment,
                "label": FUSE_METHOD_LABELS["pre_alignment"],
            }
        if method == "raw":
            return {
                "overlayImage": _raw_masked_overlay(aligned, editable_mask, raw_feather),
                "overlay": {"x": 0, "y": 0, "w": page.width, "h": page.height},
                "alignment": alignment,
                "label": FUSE_METHOD_LABELS["raw"],
            }

        corrected = _run_local_method(
            method, page, aligned, full_box, feather, editable_mask
        )
        if tone_strength < 1.0 and method != "original":
            neutral = feather_patch(
                page, aligned, full_box, pixels=feather, selection_mask=editable_mask
            )
            blended = (
                np.asarray(neutral, dtype=np.float32) * (1.0 - tone_strength)
                + np.asarray(corrected, dtype=np.float32) * tone_strength
            )
            corrected = Image.fromarray(np.clip(blended + 0.5, 0, 255).astype(np.uint8), "RGB")

        return {
            "overlayImage": correction_layer(page, corrected),
            "overlay": {"x": 0, "y": 0, "w": page.width, "h": page.height},
            "alignment": alignment,
            "label": FUSE_METHOD_LABELS.get(method, method),
        }

    # Local mode
    if box is None:
        box = (0, 0, page.width, page.height)
    if isinstance(box, dict):
        x1 = int(round(box["x"]))
        y1 = int(round(box["y"]))
        x2 = int(round(box["x"] + box["w"]))
        y2 = int(round(box["y"] + box["h"]))
    else:
        x1, y1, x2, y2 = (int(round(v)) for v in box)
    x1, y1, x2, y2 = _clamp_box((x1, y1, x2, y2), page.width, page.height)

    if context_box is not None:
        if isinstance(context_box, dict):
            ox1 = int(round(context_box["x"]))
            oy1 = int(round(context_box["y"]))
            ox2 = int(round(context_box["x"] + context_box["w"]))
            oy2 = int(round(context_box["y"] + context_box["h"]))
        else:
            ox1, oy1, ox2, oy2 = (int(round(v)) for v in context_box)
        overlay_box = _clamp_box((ox1, oy1, ox2, oy2), page.width, page.height)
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
    else:
        context, overlay_box, local_target, context_mask = prepare_local_context(
            page, (x1, y1, x2, y2), selection_mask=selection_mask, feather_pixels=feather
        )
        ox1, oy1, ox2, oy2 = overlay_box

    if align:
        aligned_context, alignment = align_generated_to_source(
            context, raw_image, context_mask, return_info=True
        )
    else:
        aligned_context = raw_image.convert("RGB")
        if aligned_context.size != context.size:
            aligned_context = aligned_context.resize(context.size, Image.Resampling.LANCZOS)
        alignment = unchanged_align

    if method == "raw":
        if context_mask is not None:
            local_mask = context_mask
        else:
            lx1, ly1, lx2, ly2 = _clamp_box(local_target, context.width, context.height)
            mask_arr = np.zeros((context.height, context.width), dtype=np.uint8)
            mask_arr[ly1:ly2, lx1:lx2] = 255
            local_mask = Image.fromarray(mask_arr, "L")
        return {
            "overlayImage": _raw_masked_overlay(aligned_context, local_mask, raw_feather),
            "overlay": {"x": ox1, "y": oy1, "w": ox2 - ox1, "h": oy2 - oy1},
            "alignment": alignment,
            "label": FUSE_METHOD_LABELS["raw"],
        }

    generated_target = aligned_context.crop(local_target)
    corrected_context = _run_local_method(
        method, context, generated_target, local_target, feather, context_mask
    )
    if tone_strength < 1.0 and method != "original":
        neutral_context = feather_patch(
            context, generated_target, local_target, pixels=feather, selection_mask=context_mask
        )
        blended = (
            np.asarray(neutral_context, dtype=np.float32) * (1.0 - tone_strength)
            + np.asarray(corrected_context, dtype=np.float32) * tone_strength
        )
        corrected_context = Image.fromarray(
            np.clip(blended + 0.5, 0, 255).astype(np.uint8), "RGB"
        )

    return {
        "overlayImage": correction_layer(context, corrected_context),
        "overlay": {"x": ox1, "y": oy1, "w": ox2 - ox1, "h": oy2 - oy1},
        "alignment": alignment,
        "label": FUSE_METHOD_LABELS.get(method, method),
    }
