import sys
import threading
import unittest
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).parents[1] / "image_eidt"))
from api.image_store import ImageStore, encode_data_url


class ImageStoreTests(unittest.TestCase):
    def test_put_get_and_drop_data_url_preserves_rgba(self):
        store = ImageStore(max_items=8)
        img = Image.new("RGBA", (16, 12), (20, 80, 200, 128))
        meta = store.put_data_url(encode_data_url(img))

        self.assertEqual(16, meta["width"])
        self.assertEqual(12, meta["height"])
        fetched = store.get(meta["assetId"])
        self.assertIsNotNone(fetched)
        assert fetched is not None
        self.assertEqual((20, 80, 200, 128), fetched.getpixel((0, 0)))

        data_url = store.get_data_url(meta["assetId"])
        self.assertIsNotNone(data_url)
        assert data_url is not None
        self.assertTrue(data_url.startswith("data:image/png;base64,"))

        removed = store.drop([meta["assetId"]])
        self.assertEqual(1, removed)
        self.assertIsNone(store.get(meta["assetId"]))

    def test_lru_eviction_by_item_count(self):
        store = ImageStore(max_items=2)
        a = store.put(Image.new("RGBA", (8, 8), (1, 0, 0, 255)))["assetId"]
        b = store.put(Image.new("RGBA", (8, 8), (2, 0, 0, 255)))["assetId"]
        # Touch 'a' so 'b' becomes least-recently used
        self.assertIsNotNone(store.get(a))
        c = store.put(Image.new("RGBA", (8, 8), (3, 0, 0, 255)))["assetId"]

        self.assertIsNotNone(store.get(a))
        self.assertIsNone(store.get(b))
        self.assertIsNotNone(store.get(c))

    def test_lru_eviction_by_byte_budget(self):
        # Each 10x10 RGBA image is 400 bytes; cap at 900 bytes -> max 2 images
        store = ImageStore(max_items=10, max_bytes=900)
        ids = [
            store.put(Image.new("RGBA", (10, 10), (i, 0, 0, 255)))["assetId"]
            for i in range(4)
        ]
        self.assertIsNone(store.get(ids[0]))
        self.assertIsNone(store.get(ids[1]))
        self.assertIsNotNone(store.get(ids[2]))
        self.assertIsNotNone(store.get(ids[3]))

    def test_thread_safe_concurrent_puts(self):
        store = ImageStore(max_items=32)
        errors = []

        def worker(idx):
            try:
                for j in range(10):
                    meta = store.put(Image.new("RGBA", (4, 4), (idx, j, 0, 255)))
                    self.assertIsNotNone(store.get(meta["assetId"]))
            except Exception as exc:
                errors.append(exc)

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual([], errors)
        self.assertLessEqual(store.stats()["count"], 32)


if __name__ == "__main__":
    unittest.main()
