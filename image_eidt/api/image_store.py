"""Thread-safe LRU image asset store for Python-side image caching."""

import base64
import io
import threading
import uuid
from collections import OrderedDict
from PIL import Image


def _estimate_image_bytes(image: Image.Image) -> int:
    bands = max(1, len(image.getbands()))
    return max(1, image.width * image.height * bands)


def encode_data_url(image: Image.Image, fmt: str = "PNG") -> str:
    stream = io.BytesIO()
    image.save(stream, fmt)
    encoded = base64.b64encode(stream.getvalue()).decode("ascii")
    return f"data:image/{fmt.lower()};base64,{encoded}"


def decode_data_url(image_data: str) -> Image.Image:
    encoded = str(image_data or "").split(",", 1)[-1]
    return Image.open(io.BytesIO(base64.b64decode(encoded))).convert("RGBA")


class ImageStore:
    """Thread-safe LRU cache holding PIL RGBA images keyed by asset id."""

    def __init__(self, max_items: int = 64, max_bytes: int = 1536 * 1024 * 1024):
        self._max_items = max(1, int(max_items))
        self._max_bytes = max(1, int(max_bytes))
        self._lock = threading.Lock()
        self._entries: "OrderedDict[str, tuple[Image.Image, int]]" = OrderedDict()
        self._total_bytes = 0

    def _evict_locked(self):
        while len(self._entries) > self._max_items or (
            self._total_bytes > self._max_bytes and len(self._entries) > 1
        ):
            _, (_, size_bytes) = self._entries.popitem(last=False)
            self._total_bytes = max(0, self._total_bytes - size_bytes)

    def put(self, image: Image.Image, asset_id: str | None = None) -> dict:
        rgba = image.convert("RGBA") if image.mode != "RGBA" else image.copy()
        aid = str(asset_id or f"img-{uuid.uuid4().hex[:12]}")
        size_bytes = _estimate_image_bytes(rgba)
        with self._lock:
            if aid in self._entries:
                _, prev_bytes = self._entries.pop(aid)
                self._total_bytes = max(0, self._total_bytes - prev_bytes)
            self._entries[aid] = (rgba, size_bytes)
            self._total_bytes += size_bytes
            self._evict_locked()
        return {"assetId": aid, "width": rgba.width, "height": rgba.height}

    def put_data_url(self, image_data: str) -> dict:
        image = decode_data_url(image_data)
        return self.put(image)

    def get(self, asset_id: str) -> Image.Image | None:
        aid = str(asset_id or "")
        with self._lock:
            entry = self._entries.get(aid)
            if entry is None:
                return None
            self._entries.move_to_end(aid)
            return entry[0]

    def get_data_url(self, asset_id: str, fmt: str = "PNG") -> str | None:
        image = self.get(asset_id)
        if image is None:
            return None
        return encode_data_url(image, fmt=fmt)

    def drop(self, asset_ids) -> int:
        if isinstance(asset_ids, str):
            ids = [asset_ids]
        else:
            ids = list(asset_ids or [])
        removed = 0
        with self._lock:
            for aid in ids:
                entry = self._entries.pop(str(aid), None)
                if entry is not None:
                    self._total_bytes = max(0, self._total_bytes - entry[1])
                    removed += 1
        return removed

    def stats(self) -> dict:
        with self._lock:
            return {
                "count": len(self._entries),
                "totalBytes": self._total_bytes,
                "maxItems": self._max_items,
                "maxBytes": self._max_bytes,
            }
