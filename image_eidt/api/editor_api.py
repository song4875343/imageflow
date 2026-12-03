"""pywebview JS API exposed to the frontend (window.pywebview.api)."""

import base64
import io
import json
import logging
import threading
import uuid
from pathlib import Path

import cv2
import numpy as np
import webview
from PIL import Image, ImageChops

try:
    from ..core.fusion import fuse_candidate
    from ..core.generation import generate_candidates
    from ..core.notify import notify_windows as _notify_windows
    from .image_store import ImageStore
    from .roomspace import _ROOMSPACE_ROOT, _build_roomspace_html
except ImportError:
    from api.image_store import ImageStore
    from api.roomspace import _ROOMSPACE_ROOT, _build_roomspace_html
    from core.fusion import fuse_candidate
    from core.generation import generate_candidates
    from core.notify import notify_windows as _notify_windows
from image_edit import (
    OutputSizeMismatch,
    WEBRIDGE_SITES,
    add_image_model,
    align_generated_to_source,
    blend_confidence,
    correction_layer,
    decode_selection_mask,
    delete_image_model,
    get_model_config,
    image_model_capability,
    load_generation_mode,
    load_image_model_config,
    load_webridge_site,
    set_current_image_model,
    set_generation_mode,
    set_webridge_site,
    update_image_model,
)

logger = logging.getLogger("app")


def _data_url(image: Image.Image, fmt="PNG"):
    stream = io.BytesIO()
    image.save(stream, fmt)
    encoded = base64.b64encode(stream.getvalue()).decode("ascii")
    return f"data:image/{fmt.lower()};base64,{encoded}"


class ImageEditorAPI:
    def __init__(self):
        self._window = None
        self.image = None
        self.image_path = None
        self._cancel_events = {}
        self._image_store = ImageStore()

    def asset_put(self, image_data):
        try:
            meta = self._image_store.put_data_url(image_data)
            return json.dumps(meta, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def asset_get(self, asset_id):
        try:
            image_data = self._image_store.get_data_url(asset_id)
            if image_data is None:
                return json.dumps({"error": f"未找到图像资产: {asset_id}"}, ensure_ascii=False)
            return json.dumps({"imageData": image_data}, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def asset_drop(self, asset_ids):
        try:
            removed = self._image_store.drop(asset_ids)
            return json.dumps({"ok": True, "removed": removed}, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def open_image(self):
        result = self._window.create_file_dialog(
            webview.FileDialog.OPEN,
            file_types=(
                "Images (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif)",
                "All files (*.*)",
            ),
        )
        if not result:
            return json.dumps({"cancelled": True})
        path = Path(result[0])
        self.image = Image.open(path).convert("RGBA")
        self.image_path = path
        stored = self._image_store.put(self.image)
        return json.dumps(
            {
                "width": self.image.width,
                "height": self.image.height,
                "bg_image": _data_url(self.image),
                "assetId": stored["assetId"],
                "name": path.name,
                "path": str(path),
            },
            ensure_ascii=False,
        )

    def load_other_image(self):
        """Pick a secondary image and return it as a data URL for the preview bar."""
        try:
            result = self._window.create_file_dialog(
                webview.FileDialog.OPEN,
                file_types=(
                    "Images (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif)",
                    "All files (*.*)",
                ),
            )
            if not result:
                return json.dumps({"cancelled": True})
            path = Path(result[0])
            image = Image.open(path).convert("RGBA")
            stored = self._image_store.put(image)
            return json.dumps(
                {
                    "data_url": _data_url(image),
                    "width": image.width,
                    "height": image.height,
                    "path": str(path),
                    "name": path.name,
                    "assetId": stored["assetId"],
                },
                ensure_ascii=False,
            )
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def open_image_data(self, image_data):
        """Open an image passed directly as a data URL (e.g. exported from the roomspace view)."""
        try:
            encoded = str(image_data).split(",", 1)[-1]
            image = Image.open(io.BytesIO(base64.b64decode(encoded))).convert("RGBA")
            self.image = image
            self.image_path = None
            stored = self._image_store.put(image)
            return json.dumps(
                {
                    "width": image.width,
                    "height": image.height,
                    "bg_image": _data_url(image),
                    "assetId": stored["assetId"],
                    "name": "空间设计输出",
                },
                ensure_ascii=False,
            )
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def save_image(self, image_data):
        if not image_data:
            return json.dumps({"error": "没有可保存的图片内容"}, ensure_ascii=False)
        try:
            encoded = str(image_data).split(",", 1)[-1]
            image = Image.open(io.BytesIO(base64.b64decode(encoded)))
            default_name = (
                f"{self.image_path.stem}_edited.png"
                if self.image_path
                else "edited.png"
            )
            result = self._window.create_file_dialog(
                webview.FileDialog.SAVE,
                save_filename=default_name,
                file_types=(
                    "PNG image (*.png)",
                    "JPEG image (*.jpg;*.jpeg)",
                    "WebP image (*.webp)",
                ),
            )
            if not result:
                return json.dumps({"cancelled": True})
            path = Path(result[0] if isinstance(result, (list, tuple)) else result)
            if not path.suffix:
                path = path.with_suffix(".png")
            suffix = path.suffix.lower()
            if suffix in {".jpg", ".jpeg"}:
                image.convert("RGB").save(path, "JPEG", quality=95)
            elif suffix == ".webp":
                image.save(path, "WEBP", quality=95)
            else:
                image.save(path, "PNG")
            return json.dumps({"success": True, "path": str(path)}, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def resize_image_data(
        self,
        image_data,
        width,
        height,
        source_image=None,
        selection_mask=None,
        fit_to_source=False,
    ):
        request_id = uuid.uuid4().hex[:8]
        logger.info(
            "resize start id=%s input=%s target=%sx%s source=%s mask=%s",
            request_id,
            len(str(image_data or "")),
            width,
            height,
            bool(source_image),
            bool(selection_mask),
        )
        try:
            encoded = str(image_data).split(",", 1)[-1]
            # 保留 alpha：模型可能返回透明背景 PNG，转 RGB 会把透明区填成黑色
            image = Image.open(io.BytesIO(base64.b64decode(encoded))).convert("RGBA")
            requested_size = (max(1, int(width)), max(1, int(height)))
            source = None
            if source_image:
                try:
                    source_encoded = str(source_image).split(",", 1)[-1]
                    source = Image.open(
                        io.BytesIO(base64.b64decode(source_encoded))
                    ).convert("RGB")
                    logger.info(
                        "resize source decoded id=%s source=%sx%s",
                        request_id,
                        source.width,
                        source.height,
                    )
                except Exception:
                    logger.exception("resize source decode failed id=%s", request_id)
                    source = None
            target_size = (
                source.size if fit_to_source and source is not None else requested_size
            )
            resized = image.resize(target_size, Image.Resampling.LANCZOS)
            logger.info(
                "resize target id=%s requested=%sx%s effective=%sx%s fit_to_source=%s",
                request_id,
                requested_size[0],
                requested_size[1],
                target_size[0],
                target_size[1],
                bool(fit_to_source),
            )
            mask_protected = bool(source_image and selection_mask)
            patch_image = None
            pre_alignment = resized.copy() if mask_protected else None
            # 保留生成图的透明通道，配准/融合后仍把 alpha 贴回，避免透明背景被填黑
            generated_alpha = (
                resized.getchannel("A") if "A" in resized.getbands() else None
            )
            if mask_protected:
                # Match the normal full-image flow: resize first, then align the
                # generated image, then produce the confidence-fused patch.
                source_target = source.resize(target_size, Image.Resampling.LANCZOS)
                aligned, alignment = align_generated_to_source(
                    source_target, resized, selection_mask, return_info=True
                )
                corrected = blend_confidence(
                    source_target,
                    aligned,
                    (0, 0, target_size[0], target_size[1]),
                    selection_mask=selection_mask,
                )
                resized = aligned
                if generated_alpha is not None and resized.size == generated_alpha.size:
                    resized = resized.convert("RGBA")
                    resized.putalpha(generated_alpha)
                patch_image = correction_layer(source_target, corrected)
                # correction_layer detects pixel differences, while confidence
                # blending feathers across the boundary. Keep that blend, but
                # constrain the returned patch to the actual selection mask.
                patch_mask = decode_selection_mask(selection_mask, target_size)
                patch_image.putalpha(
                    ImageChops.multiply(patch_image.getchannel("A"), patch_mask)
                )
            else:
                alignment = {"moved": False, "dx": 0, "dy": 0}
            payload = {
                "imageData": _data_url(resized),
                "width": resized.width,
                "height": resized.height,
                "maskProtected": mask_protected,
                "alignmentMoved": bool(alignment.get("moved")),
                "alignmentDx": int(alignment.get("dx", 0)),
                "alignmentDy": int(alignment.get("dy", 0)),
            }
            if pre_alignment is not None:
                payload["preAlignmentImageData"] = _data_url(pre_alignment)
            if patch_image is not None:
                payload["patchImageData"] = _data_url(patch_image)
                payload["patchWidth"] = patch_image.width
                payload["patchHeight"] = patch_image.height
            result = json.dumps(payload, ensure_ascii=False)
            logger.info(
                "resize success id=%s output=%sx%s patch=%s",
                request_id,
                resized.width,
                resized.height,
                "patchImageData" in payload,
            )
            return result
        except Exception as exc:
            logger.exception("resize failed id=%s", request_id)
            return json.dumps(
                {"error": str(exc), "requestId": request_id}, ensure_ascii=False
            )

    def perspective_correct_image_data(self, image_data, quad, out_width, out_height):
        """Warp a quadrilateral region of a layer into an axis-aligned rectangle."""
        request_id = uuid.uuid4().hex[:8]
        logger.info(
            "perspective start id=%s quad=%s out=%sx%s",
            request_id,
            quad,
            out_width,
            out_height,
        )
        try:
            encoded = str(image_data).split(",", 1)[-1]
            image = Image.open(io.BytesIO(base64.b64decode(encoded))).convert("RGBA")
            points = json.loads(quad) if isinstance(quad, str) else quad
            if not isinstance(points, (list, tuple)) or len(points) != 4:
                raise ValueError("透视裁剪需要 4 个角点")
            src = np.array(
                [[float(point["x"]), float(point["y"])] for point in points],
                dtype=np.float32,
            )
            out_w = max(1, int(out_width))
            out_h = max(1, int(out_height))
            dst = np.array(
                [
                    [0, 0],
                    [out_w - 1, 0],
                    [out_w - 1, out_h - 1],
                    [0, out_h - 1],
                ],
                dtype=np.float32,
            )
            matrix = cv2.getPerspectiveTransform(src, dst)
            # 透视校正是重采样操作，用三次插值比线性更锐利，减少放大后的发糊。
            warped = cv2.warpPerspective(
                np.array(image),
                matrix,
                (out_w, out_h),
                flags=cv2.INTER_CUBIC,
                borderMode=cv2.BORDER_CONSTANT,
                borderValue=(0, 0, 0, 0),
            )
            result = Image.fromarray(warped, "RGBA")
            return json.dumps(
                {
                    "imageData": _data_url(result),
                    "width": out_w,
                    "height": out_h,
                },
                ensure_ascii=False,
            )
        except Exception as exc:
            logger.exception("perspective failed id=%s", request_id)
            return json.dumps(
                {"error": str(exc), "requestId": request_id}, ensure_ascii=False
            )

    def debug_log(self, event, details=None):
        try:
            logger.info(
                "frontend event=%s details=%s",
                str(event),
                json.dumps(details or {}, ensure_ascii=False, default=str),
            )
            return json.dumps({"success": True})
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def get_image_models(self):
        try:
            config = load_image_model_config()
            return json.dumps(
                {
                    "current_model": config["current_model"],
                    "models": [
                        {
                            "id": m["id"],
                            "baseurl": m["baseurl"],
                            "model": m["model"],
                            "provider": m.get("provider", "未设置"),
                            "capability": image_model_capability(m["model"]),
                        }
                        for m in config["models"]
                    ],
                },
                ensure_ascii=False,
            )
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def set_current_image_model(self, model):
        try:
            return json.dumps(
                {"success": True, "current_model": set_current_image_model(model)},
                ensure_ascii=False,
            )
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def add_image_model(self, baseurl, key, model, provider="未设置"):
        try:
            models = add_image_model(baseurl, key, model, provider)
            return json.dumps({"success": True, "models": models}, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def update_image_model(
        self, original_model, baseurl, key, model, provider="未设置"
    ):
        try:
            models = update_image_model(original_model, baseurl, key, model, provider)
            return json.dumps({"success": True, "models": models}, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def delete_image_model(self, model):
        try:
            models = delete_image_model(model)
            return json.dumps({"success": True, "models": models}, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def get_webridge_settings(self):
        try:
            return json.dumps(
                {
                    "mode": load_generation_mode(),
                    "site": load_webridge_site(),
                },
                ensure_ascii=False,
            )
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def set_generation_mode(self, mode):
        try:
            return json.dumps(
                {"success": True, "mode": set_generation_mode(mode)},
                ensure_ascii=False,
            )
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def set_webridge_site(self, site):
        try:
            return json.dumps(
                {"success": True, "site": set_webridge_site(site)},
                ensure_ascii=False,
            )
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def ai_cancel(self, job_id):
        event = self._cancel_events.get(str(job_id or ""))
        if event:
            event.set()
        return json.dumps({"ok": True, "found": bool(event)})

    def ai_generate(self, job):
        """Decoupled generation API (§7.3): runs model only, caches raw candidates in image_store."""
        req = json.loads(job) if isinstance(job, str) else dict(job or {})
        job_id = str(req.get("jobId") or uuid.uuid4().hex)
        event = threading.Event()
        self._cancel_events[job_id] = event
        mode = str(req.get("mode") or "local").strip().lower()
        model = req.get("model")
        prompt = str(req.get("prompt") or "")
        count = max(1, min(4, int(req.get("count") or 1)))
        box = req.get("box")
        output = req.get("output") or {}

        selected_model = {"id": "", "model": str(model or ""), "provider": ""}
        try:
            if load_generation_mode() == "webridge":
                webridge_site = load_webridge_site()
                selected_model = {
                    "id": f"webridge::{webridge_site}",
                    "model": "WebBridge",
                    "provider": WEBRIDGE_SITES.get(webridge_site, webridge_site),
                }
            else:
                selected_model = get_model_config(model)

            source_id = req.get("sourceAssetId")
            source_image = (
                self._image_store.get(source_id) if source_id else self.image
            )
            if source_image is None:
                return json.dumps({"error": "未找到源图像资产，请重新打开图片"}, ensure_ascii=False)

            sel_id = req.get("selectionAssetId")
            selection_mask = self._image_store.get(sel_id) if sel_id else None

            ref_images = []
            for ref_id in req.get("referenceAssetIds") or []:
                ref_img = self._image_store.get(ref_id)
                if ref_img is not None:
                    ref_images.append(ref_img.convert("RGB"))

            output_size = None
            generation_options = None
            if mode == "full":
                ow = output.get("width")
                oh = output.get("height")
                if ow and oh:
                    output_size = (int(ow), int(oh))
                preset = output.get("preset")
                ratio = output.get("aspectRatio")
                if preset and ratio:
                    generation_options = {
                        "image_size": str(preset).upper(),
                        "aspect_ratio": str(ratio),
                    }

            raw_candidates = generate_candidates(
                source_image,
                mode=mode,
                box=box,
                selection_mask=selection_mask,
                prompt=prompt,
                model=model,
                reference_images=ref_images or None,
                output_size=output_size,
                generation_options=generation_options,
                count=count,
                cancel_check=event.is_set,
            )

            out_candidates = []
            for item in raw_candidates:
                stored = self._image_store.put(item["image"])
                out_candidates.append(
                    {
                        "assetId": stored["assetId"],
                        "contextBox": item["contextBox"],
                        "width": stored["width"],
                        "height": stored["height"],
                        "sourceIndex": item["sourceIndex"],
                        "imageData": _data_url(item["image"]),
                    }
                )

            _notify_windows(
                "AI 生成完成",
                f"生成 {len(out_candidates)} 张候选 · {selected_model.get('model', '')}",
            )
            return json.dumps(
                {
                    "jobId": job_id,
                    "mode": mode,
                    "candidates": out_candidates,
                    "model": {
                        "id": selected_model["id"],
                        "model": selected_model["model"],
                        "provider": selected_model["provider"],
                    },
                },
                ensure_ascii=False,
            )
        except OutputSizeMismatch as exc:
            _notify_windows(
                "生图完成（需确认尺寸）",
                f"请求 {exc.requested_size[0]}×{exc.requested_size[1]}，实际 {exc.actual_size[0]}×{exc.actual_size[1]}",
            )
            mismatch_candidates = []
            for idx, img in enumerate(exc.images, start=1):
                rgba = img.convert("RGBA")
                stored = self._image_store.put(rgba)
                mismatch_candidates.append(
                    {
                        "assetId": stored["assetId"],
                        "contextBox": {"x": 0, "y": 0, "w": rgba.width, "h": rgba.height},
                        "width": rgba.width,
                        "height": rgba.height,
                        "sourceIndex": idx,
                        "imageData": _data_url(rgba),
                    }
                )
            return json.dumps(
                {
                    "error": "size_mismatch",
                    "message": str(exc),
                    "requested": {
                        "width": exc.requested_size[0],
                        "height": exc.requested_size[1],
                    },
                    "actual": {
                        "width": exc.actual_size[0],
                        "height": exc.actual_size[1],
                    },
                    "candidates": mismatch_candidates,
                    "model": {
                        "id": selected_model["id"],
                        "model": selected_model["model"],
                        "provider": selected_model["provider"],
                    },
                },
                ensure_ascii=False,
            )
        except Exception as exc:
            msg = str(exc)
            if "已终止" in msg or "cancel" in msg.lower():
                _notify_windows("生图已取消", msg[:120])
            else:
                _notify_windows("生图失败", msg[:180])
            return json.dumps({"error": msg}, ensure_ascii=False)
        finally:
            self._cancel_events.pop(job_id, None)

    def ai_fuse(self, req):
        """Decoupled fusion API (§7.3): fuse a raw candidate into base with tunable FuseParams."""
        try:
            payload = json.loads(req) if isinstance(req, str) else dict(req or {})
            base_id = payload.get("baseAssetId")
            raw_id = payload.get("rawAssetId")
            sel_id = payload.get("selectionAssetId")
            base_image = self._image_store.get(base_id) if base_id else self.image
            raw_image = self._image_store.get(raw_id) if raw_id else None
            if base_image is None:
                return json.dumps({"error": "未找到底图资产"}, ensure_ascii=False)
            if raw_image is None:
                return json.dumps({"error": "未找到候选图资产"}, ensure_ascii=False)
            selection_mask = self._image_store.get(sel_id) if sel_id else None

            result = fuse_candidate(
                base_image=base_image,
                raw_image=raw_image,
                mode=str(payload.get("mode") or "local"),
                box=payload.get("box"),
                context_box=payload.get("contextBox"),
                selection_mask=selection_mask,
                params=payload.get("params") or {},
            )
            overlay_img = result["overlayImage"]
            stored = self._image_store.put(overlay_img)
            return json.dumps(
                {
                    "assetId": stored["assetId"],
                    "imageData": _data_url(overlay_img),
                    "overlay": result["overlay"],
                    "alignment": {
                        "moved": bool(result["alignment"].get("moved")),
                        "dx": int(result["alignment"].get("dx", 0)),
                        "dy": int(result["alignment"].get("dy", 0)),
                    },
                    "label": result["label"],
                },
                ensure_ascii=False,
            )
        except Exception as exc:
            logger.exception("ai_fuse failed")
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def save_roomspace_models(self, models_json):
        """Persist the roomspace model list to roomspace/public/models.json."""
        try:
            parsed = json.loads(models_json)
            if isinstance(parsed, list):
                parsed = {"models": parsed}
            if not isinstance(parsed, dict) or not isinstance(
                parsed.get("models"), list
            ):
                raise ValueError("模型数据格式错误")
            target = _ROOMSPACE_ROOT / "public" / "models.json"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(
                json.dumps(parsed, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            return json.dumps(
                {"success": True, "path": str(target)}, ensure_ascii=False
            )
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def save_roomspace_json(self, content, default_name="space.json"):
        """Save an exported roomspace JSON through the native file dialog."""
        try:
            result = self._window.create_file_dialog(
                webview.FileDialog.SAVE,
                save_filename=str(default_name or "space.json"),
                file_types=("JSON files (*.json)", "All files (*.*)"),
            )
            if not result:
                return json.dumps({"cancelled": True})
            path = Path(result[0] if isinstance(result, (list, tuple)) else result)
            if not path.suffix:
                path = path.with_suffix(".json")
            path.write_text(str(content), encoding="utf-8")
            return json.dumps({"success": True, "path": str(path)}, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    @staticmethod
    def _theme_file():
        return Path(__file__).with_name("theme.json")

    def get_theme(self):
        try:
            config = json.loads(self._theme_file().read_text(encoding="utf-8"))
            return json.dumps(
                {"theme": config.get("theme", "light")}, ensure_ascii=False
            )
        except Exception:
            return json.dumps({"theme": "light"}, ensure_ascii=False)

    def set_theme(self, theme):
        theme = "dark" if str(theme).lower() == "dark" else "light"
        try:
            self._theme_file().write_text(
                json.dumps({"theme": theme}), encoding="utf-8"
            )
            return json.dumps({"success": True, "theme": theme}, ensure_ascii=False)
        except Exception as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)

    def quit_app(self):
        if self._window is not None:
            threading.Timer(0.05, self._window.destroy).start()
        return json.dumps({"ok": True})

    def get_roomspace_html(self):
        try:
            return json.dumps({"html": _build_roomspace_html()}, ensure_ascii=False)
        except Exception as exc:
            logger.exception("get_roomspace_html failed")
            return json.dumps({"error": str(exc)}, ensure_ascii=False)
