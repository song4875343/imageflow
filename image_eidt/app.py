"""Desktop entry: create the pywebview window that hosts the image editor frontend."""

import logging
import os
from pathlib import Path

import webview

LOG_PATH = Path(__file__).with_name("image_edit_debug.log")
logging.basicConfig(
    filename=LOG_PATH,
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
    encoding="utf-8",
)

from api.editor_api import ImageEditorAPI

FRONTEND_DIR = Path(__file__).resolve().parent / "frontend"


def main():
    api = ImageEditorAPI()
    index_path = FRONTEND_DIR / "index.html"
    debug = str(os.environ.get("IMAGEFLOW_DEBUG", "")).strip().lower() in {
        "1",
        "true",
        "yes",
    }
    window = webview.create_window(
        "图片编辑",
        url=str(index_path),
        js_api=api,
        width=1440,
        height=900,
    )
    api._window = window
    webview.start(http_server=True, debug=debug)


if __name__ == "__main__":
    main()
