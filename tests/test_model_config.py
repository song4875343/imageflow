import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1] / "image_eidt"))
from core import model_config


class ModelConfigTests(unittest.TestCase):
    def test_ensure_model_config_copies_example_when_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            target = tmp_dir / "image_models.json"
            example = Path(__file__).parents[1] / "image_eidt" / "image_models.example.json"
            with (
                patch.object(model_config, "MODEL_CONFIG_PATH", target),
                patch.object(model_config, "MODEL_CONFIG_EXAMPLE_PATH", example),
            ):
                self.assertFalse(target.exists())
                cfg = model_config.load_image_model_config()
                self.assertTrue(target.exists())
                self.assertTrue(len(cfg["models"]) >= 1)
                self.assertEqual(cfg["current_model"], cfg["models"][0]["id"])


if __name__ == "__main__":
    unittest.main()
