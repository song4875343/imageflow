"""Shared helpers for image model providers."""

import base64
import re
from io import BytesIO

from PIL import Image

try:
    from openai import OpenAI
except ImportError:
    OpenAI = None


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


def image_file(image, name):
    stream = BytesIO()
    image.save(stream, "PNG")
    stream.seek(0)
    stream.name = name
    return stream
