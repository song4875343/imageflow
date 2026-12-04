"""ModelScope async image-edit provider."""

import base64
import time
from io import BytesIO

import requests
from PIL import Image

try:
    from ..model_config import image_model_capability
except ImportError:
    from core.model_config import image_model_capability
from .common import _check_cancelled, image_file


def _modelscope_image_edit(
    image,
    prompt,
    config,
    cancel_check=None,
    output_size=None,
    reference_images=None,
    count=1,
):
    """Call ModelScope's asynchronous image generation or editing API.

    ModelScope's OpenAI-compatible image endpoints do not expose a parameter
    to request several images in one call, so we submit ``count`` tasks.
    """
    if image_model_capability(config["model"]) == "text-to-image":
        raise ValueError(
            f"{config['model']} 仅支持文生图，不能用于专家图像修改；ModelScope Base URL 与子路由均正确。"
        )
    _check_cancelled(cancel_check)
    base_url = config["baseurl"].rstrip("/")
    if not base_url.lower().endswith("/v1"):
        base_url += "/v1"
    headers = {
        "Authorization": f"Bearer {config['key']}",
        "Content-Type": "application/json",
        "X-ModelScope-Async-Mode": "true",
    }
    task_headers = {
        "Authorization": f"Bearer {config['key']}",
        "X-ModelScope-Task-Type": "image_generation",
    }
    reference_data = []
    for index, reference in enumerate(reference_images or []):
        reference_stream = image_file(
            reference.convert("RGB"), f"reference-{index}.png"
        )
        try:
            reference_data.append(
                "data:image/png;base64,"
                + base64.b64encode(reference_stream.read()).decode("ascii")
            )
        finally:
            reference_stream.close()
    count = max(1, int(count or 1))
    results = []
    for _ in range(count):
        _check_cancelled(cancel_check)
        image_stream = image_file(image.convert("RGB"), "reference.png")
        image_data = "data:image/png;base64," + base64.b64encode(
            image_stream.read()
        ).decode("ascii")
        image_stream.close()
        payload = {
            "model": config["model"],
            "prompt": prompt,
            "size": f"{output_size[0]}x{output_size[1]}"
            if output_size
            else f"{image.width}x{image.height}",
            "image_url": [image_data, *reference_data],
        }
        response = requests.post(
            f"{base_url}/images/generations", headers=headers, json=payload, timeout=60
        )
        _check_cancelled(cancel_check)
        try:
            response.raise_for_status()
        except requests.HTTPError as exc:
            detail = response.text[:800]
            raise RuntimeError(f"ModelScope 请求失败: {detail}") from exc
        task_id = (response.json() or {}).get("task_id")
        if not task_id:
            raise RuntimeError("ModelScope 未返回 task_id")

        # ModelScope edit models can remain queued for several minutes at busy times.
        for _ in range(180):
            _check_cancelled(cancel_check)
            result = requests.get(
                f"{base_url}/tasks/{task_id}", headers=task_headers, timeout=30
            )
            result.raise_for_status()
            data = result.json() or {}
            status = str(data.get("task_status", "")).upper()
            if status == "SUCCEED":
                outputs = data.get("output_images") or []
                if not outputs:
                    raise RuntimeError("ModelScope 任务成功但没有返回图片")
                output = outputs[0]
                if isinstance(output, str) and output.startswith("data:image/"):
                    encoded = output.split(",", 1)[1]
                    results.append(
                        Image.open(BytesIO(base64.b64decode(encoded))).convert("RGB")
                    )
                else:
                    image_response = requests.get(str(output), timeout=60)
                    image_response.raise_for_status()
                    results.append(
                        Image.open(BytesIO(image_response.content)).convert("RGB")
                    )
                break
            if status == "FAILED":
                raise RuntimeError(
                    f"ModelScope 图像任务失败: {data.get('message') or data.get('error') or data}"
                )
            time.sleep(5)
        else:
            raise TimeoutError("ModelScope 图像任务等待超过 15 分钟")
    return results
