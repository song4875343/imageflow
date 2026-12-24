import base64
import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parents[1] / "image_eidt"))
import app
import image_edit
from api import editor_api as editor_api_module


def sample_images(size=(96, 96)):
    width, height = size
    x = np.linspace(40, 180, width, dtype=np.float32)
    y = np.linspace(0, 35, height, dtype=np.float32)[:, None]
    base = np.stack(
        [
            np.broadcast_to(x, (height, width)) + y,
            np.broadcast_to(x[::-1], (height, width)) * 0.7 + y,
            np.full((height, width), 105.0) + y,
        ],
        axis=2,
    )
    base = np.clip(base, 0, 255).astype(np.uint8)
    generated = base.copy()
    generated[24:72, 24:72] = np.clip(
        generated[24:72, 24:72].astype(np.int16) + (28, -12, 18), 0, 255
    )
    mask = np.zeros((height, width), dtype=np.uint8)
    mask[28:68, 28:68] = 255
    return Image.fromarray(base), Image.fromarray(generated), Image.fromarray(mask)


def decode_png_data_url(url: str) -> Image.Image:
    encoded = url.split(",", 1)[-1]
    return Image.open(io.BytesIO(base64.b64decode(encoded))).convert("RGBA")


class FuseApiTests(unittest.TestCase):
    def test_local_ai_generate_plus_ai_fuse_matches_legacy_pixel_for_pixel(self):
        base, generated, mask = sample_images()
        target_box = (24, 24, 72, 72)

        with patch.object(image_edit, "edit_patch", return_value=[generated]):
            legacy_results = image_edit.generate_correction_overlay(
                base,
                target_box,
                prompt="replace area",
                model="test-model",
                selection_mask=mask,
            )

        editor_api = app.ImageEditorAPI()
        base_id = editor_api._image_store.put(base)["assetId"]
        mask_rgba = Image.merge("RGBA", (mask, mask, mask, mask))
        mask_id = editor_api._image_store.put(mask_rgba)["assetId"]

        fake_model = {
            "id": "mock::test-model",
            "model": "test-model",
            "provider": "mock",
            "baseurl": "https://example.test/v1",
            "key": "k",
        }
        with (
            patch.object(editor_api_module, "load_generation_mode", return_value="api"),
            patch.object(editor_api_module, "get_model_config", return_value=fake_model),
            patch.object(editor_api_module, "_notify_windows"),
            patch.object(image_edit, "edit_patch", return_value=[generated]),
        ):
            gen_raw = editor_api.ai_generate(
                {
                    "jobId": "job-local-1",
                    "mode": "local",
                    "sourceAssetId": base_id,
                    "box": {"x": 24, "y": 24, "w": 48, "h": 48},
                    "selectionAssetId": mask_id,
                    "prompt": "replace area",
                    "model": "mock::test-model",
                    "count": 1,
                }
            )

        gen = json.loads(gen_raw)
        self.assertNotIn("error", gen)
        self.assertEqual(1, len(gen["candidates"]))
        cand = gen["candidates"][0]

        for legacy_overlay, legacy_box, method, _, _, _, _ in legacy_results:
            with self.subTest(method=method):
                fuse_raw = editor_api.ai_fuse(
                    {
                        "baseAssetId": base_id,
                        "rawAssetId": cand["assetId"],
                        "contextBox": cand["contextBox"],
                        "box": {"x": 24, "y": 24, "w": 48, "h": 48},
                        "selectionAssetId": mask_id,
                        "mode": "local",
                        "params": {
                            "method": method,
                            "feather": 6,
                            "toneStrength": 1.0,
                            "align": True,
                        },
                    }
                )
                fused = json.loads(fuse_raw)
                self.assertNotIn("error", fused)
                fused_img = decode_png_data_url(fused["imageData"])
                self.assertEqual(legacy_overlay.size, fused_img.size)
                self.assertTrue(
                    np.array_equal(np.asarray(legacy_overlay), np.asarray(fused_img)),
                    f"Mismatch for method={method}",
                )
                ox1, oy1, ox2, oy2 = legacy_box
                self.assertEqual(
                    {"x": ox1, "y": oy1, "w": ox2 - ox1, "h": oy2 - oy1},
                    fused["overlay"],
                )

    def test_full_masked_ai_fuse_matches_legacy_and_supports_tunable_params(self):
        base, generated, mask = sample_images()

        with patch.object(image_edit, "edit_patch", return_value=[generated]):
            legacy_results = image_edit.generate_correction_overlay(
                base,
                (0, 0, base.width, base.height),
                prompt="edit masked area",
                model="test-model",
                selection_mask=mask,
                full_image_edit=True,
            )

        editor_api = app.ImageEditorAPI()
        base_id = editor_api._image_store.put(base)["assetId"]
        raw_id = editor_api._image_store.put(generated)["assetId"]
        mask_rgba = Image.merge("RGBA", (mask, mask, mask, mask))
        mask_id = editor_api._image_store.put(mask_rgba)["assetId"]

        for legacy_overlay, _, method, _, _, _, _ in legacy_results:
            with self.subTest(method=method):
                fused = json.loads(
                    editor_api.ai_fuse(
                        {
                            "baseAssetId": base_id,
                            "rawAssetId": raw_id,
                            "selectionAssetId": mask_id,
                            "mode": "full",
                            "params": {
                                "method": method,
                                "feather": 6,
                                "toneStrength": 1.0,
                                "align": True,
                            },
                        }
                    )
                )
                self.assertNotIn("error", fused)
                fused_img = decode_png_data_url(fused["imageData"])
                self.assertTrue(
                    np.array_equal(np.asarray(legacy_overlay), np.asarray(fused_img))
                )

        # Tunable params: multiband + reduced toneStrength + align=False
        tuned = json.loads(
            editor_api.ai_fuse(
                {
                    "baseAssetId": base_id,
                    "rawAssetId": raw_id,
                    "selectionAssetId": mask_id,
                    "mode": "full",
                    "params": {
                        "method": "multiband",
                        "feather": 12,
                        "toneStrength": 0.5,
                        "align": False,
                    },
                }
            )
        )
        self.assertNotIn("error", tuned)
        self.assertFalse(tuned["alignment"]["moved"])
        self.assertEqual(base.size, decode_png_data_url(tuned["imageData"]).size)

    def test_patch_mode_default_params_match_confidence_patch_layer(self):
        base, generated, mask = sample_images()
        source = generated.convert("RGBA")
        alpha = np.zeros((base.height, base.width), dtype=np.uint8)
        alpha[20:76, 20:76] = 255
        source.putalpha(Image.fromarray(alpha))
        legacy, _ = image_edit.confidence_patch_layer(base, source, mask)

        result = image_edit.fuse_candidate(
            base_image=base,
            raw_image=source,
            mode="patch",
            selection_mask=mask,
            params={"method": "confidence", "feather": image_edit.FEATHER_PIXELS, "toneStrength": 1.0, "align": True},
        )
        self.assertTrue(
            np.array_equal(np.asarray(legacy), np.asarray(result["overlayImage"]))
        )

        tuned = image_edit.fuse_candidate(
            base_image=base,
            raw_image=source,
            mode="patch",
            selection_mask=mask,
            params={"method": "color_light", "feather": 8, "toneStrength": 0.5, "align": False},
        )
        self.assertEqual(base.size, tuned["overlayImage"].size)
        self.assertFalse(tuned["alignment"]["moved"])

    def test_raw_method_preserves_unadjusted_pixels_across_all_modes(self):
        base, generated, mask = sample_images()
        gen_arr = np.asarray(generated)
        mask_arr = np.asarray(mask)

        # 1. Patch mode with raw + feather=0 + align=False keeps exact RGB inside mask
        source = generated.convert("RGBA")
        patch_res = image_edit.fuse_candidate(
            base_image=base,
            raw_image=source,
            mode="patch",
            selection_mask=mask,
            params={"method": "raw", "feather": 0, "toneStrength": 1.0, "align": False},
        )
        self.assertEqual("原始未调节", patch_res["label"])
        patch_arr = np.asarray(patch_res["overlayImage"])
        self.assertTrue(np.array_equal(patch_arr[mask_arr > 0, :3], gen_arr[mask_arr > 0]))
        self.assertTrue(np.all(patch_arr[mask_arr == 0, 3] == 0))

        # 2. Full masked mode with raw + feather=0 + align=False keeps exact RGB inside mask
        full_res = image_edit.fuse_candidate(
            base_image=base,
            raw_image=generated,
            mode="full",
            selection_mask=mask,
            params={"method": "raw", "feather": 0, "toneStrength": 1.0, "align": False},
        )
        self.assertEqual("原始未调节", full_res["label"])
        full_arr = np.asarray(full_res["overlayImage"])
        self.assertTrue(np.array_equal(full_arr[mask_arr > 0, :3], gen_arr[mask_arr > 0]))
        self.assertTrue(np.all(full_arr[mask_arr == 0, 3] == 0))

        # 3. Local mode with raw + feather=6 keeps exact RGB while only softening edge alpha
        local_res = image_edit.fuse_candidate(
            base_image=base,
            raw_image=generated,
            mode="local",
            box={"x": 24, "y": 24, "w": 48, "h": 48},
            context_box={"x": 0, "y": 0, "w": 96, "h": 96},
            selection_mask=mask,
            params={"method": "raw", "feather": 6, "toneStrength": 1.0, "align": False},
        )
        self.assertEqual("原始未调节", local_res["label"])
        local_arr = np.asarray(local_res["overlayImage"])
        self.assertTrue(np.array_equal(local_arr[40:56, 40:56, :3], gen_arr[40:56, 40:56]))
        self.assertTrue(np.all(local_arr[mask_arr == 0, 3] == 0))

    def test_opaque_rgba_selection_mask_from_image_store_is_not_treated_as_full_canvas(self):
        base, generated, mask = sample_images()
        mask_arr = np.asarray(mask)
        # Frontend selection.exportMaskDataUrl() produces an opaque black/white PNG,
        # which ImageStore stores as RGBA with alpha=255 everywhere.
        opaque_bw = Image.merge(
            "RGBA",
            (mask, mask, mask, Image.new("L", mask.size, 255)),
        )
        decoded = np.asarray(image_edit.decode_selection_mask(opaque_bw))
        self.assertTrue(np.array_equal(mask_arr, decoded))

        res = image_edit.fuse_candidate(
            base_image=base,
            raw_image=generated,
            mode="full",
            selection_mask=opaque_bw,
            params={"method": "raw", "feather": 0, "toneStrength": 1.0, "align": False},
        )
        out_arr = np.asarray(res["overlayImage"])
        self.assertTrue(np.all(out_arr[mask_arr == 0, 3] == 0))
        self.assertTrue(np.array_equal(out_arr[mask_arr > 0, :3], np.asarray(generated)[mask_arr > 0]))

    def test_webridge_local_edit_preserves_unpolluted_raw_pixels_for_fusion(self):
        from core.providers import webridge as webridge_provider

        base, generated, mask = sample_images()
        context, overlay_box, local_target, context_mask = image_edit.prepare_local_context(
            base, (24, 24, 72, 72), selection_mask=mask
        )
        downloaded = Image.fromarray(
            np.clip(np.asarray(context).astype(np.int16) + (36, -14, -22), 0, 255).astype(np.uint8)
        )
        with (
            patch.object(webridge_provider, "load_webridge_site", return_value="gemini"),
            patch.object(
                webridge_provider,
                "_webridge_generate",
                return_value=[downloaded.convert("RGBA")],
            ),
        ):
            raw_list = webridge_provider._webridge_edit_patch(
                context,
                local_target,
                "test prompt",
                None,
                context_mask,
                None,
                None,
                1,
            )

        self.assertEqual(1, len(raw_list))
        self.assertTrue(np.array_equal(np.asarray(downloaded), np.asarray(raw_list[0])))

        ox1, oy1, ox2, oy2 = overlay_box
        raw_res = image_edit.fuse_candidate(
            base_image=base,
            raw_image=raw_list[0],
            mode="local",
            box={"x": 24, "y": 24, "w": 48, "h": 48},
            context_box={"x": ox1, "y": oy1, "w": ox2 - ox1, "h": oy2 - oy1},
            selection_mask=mask,
            params={"method": "raw", "feather": 0, "toneStrength": 1.0, "align": False},
        )
        raw_arr = np.asarray(raw_res["overlayImage"])
        cmask_arr = np.asarray(context_mask)
        self.assertTrue(
            np.array_equal(raw_arr[cmask_arr > 0, :3], np.asarray(downloaded)[cmask_arr > 0])
        )
        # Other fusion methods should now differ clearly from raw (and from each other)
        orig_res = image_edit.fuse_candidate(
            base_image=base,
            raw_image=raw_list[0],
            mode="local",
            box={"x": 24, "y": 24, "w": 48, "h": 48},
            context_box={"x": ox1, "y": oy1, "w": ox2 - ox1, "h": oy2 - oy1},
            selection_mask=mask,
            params={"method": "original", "feather": 6, "toneStrength": 1.0, "align": False},
        )
        color_res = image_edit.fuse_candidate(
            base_image=base,
            raw_image=raw_list[0],
            mode="local",
            box={"x": 24, "y": 24, "w": 48, "h": 48},
            context_box={"x": ox1, "y": oy1, "w": ox2 - ox1, "h": oy2 - oy1},
            selection_mask=mask,
            params={"method": "color_light", "feather": 6, "toneStrength": 1.0, "align": False},
        )
        orig_arr = np.asarray(orig_res["overlayImage"])
        color_arr = np.asarray(color_res["overlayImage"])
        self.assertGreater(
            float(np.abs(orig_arr[cmask_arr > 0, :3].astype(int) - raw_arr[cmask_arr > 0, :3].astype(int)).mean()),
            5.0,
        )
        self.assertGreater(
            float(np.abs(orig_arr[cmask_arr > 0, :3].astype(int) - color_arr[cmask_arr > 0, :3].astype(int)).mean()),
            3.0,
        )


if __name__ == "__main__":
    unittest.main()
