"""Geometry helpers (perspective warp / crop / resize)."""

import cv2
import numpy as np
from PIL import Image


def perspective_correct_image(image: Image.Image, quad, out_width: int, out_height: int) -> Image.Image:
    """Warp a quadrilateral region of an RGBA image into an axis-aligned rectangle."""
    rgba = image.convert("RGBA")
    arr = np.asarray(rgba)
    out_w = max(4, int(round(out_width)))
    out_h = max(4, int(round(out_height)))
    src = np.float32([[float(p["x"]), float(p["y"])] for p in quad])
    dst = np.float32(
        [
            [0.0, 0.0],
            [float(out_w - 1), 0.0],
            [float(out_w - 1), float(out_h - 1)],
            [0.0, float(out_h - 1)],
        ]
    )
    matrix = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(
        arr,
        matrix,
        (out_w, out_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0, 0),
    )
    return Image.fromarray(warped, "RGBA")
