"""AI model configuration, generation mode, and WebBridge site persistence."""

import json
import shutil
from pathlib import Path

MODEL_CONFIG_PATH = Path(__file__).resolve().parent.parent / "image_models.json"
MODEL_CONFIG_EXAMPLE_PATH = (
    Path(__file__).resolve().parent.parent / "image_models.example.json"
)

TEXT_TO_IMAGE_MODELS = {
    "qwen/qwen-image-2512",
    "tongyi-mai/z-image-turbo",
}

UNSET_PROVIDER = "未设置"

WEBRIDGE_SITES = {
    "gemini": "Gemini",
    "chatgpt": "ChatGPT",
}
DEFAULT_WEBRIDGE_SITE = "gemini"


def ensure_model_config():
    """Copy image_models.example.json to image_models.json when missing."""
    if not MODEL_CONFIG_PATH.exists() and MODEL_CONFIG_EXAMPLE_PATH.exists():
        shutil.copy2(MODEL_CONFIG_EXAMPLE_PATH, MODEL_CONFIG_PATH)
    return MODEL_CONFIG_PATH


def _webridge_config_payload():
    ensure_model_config()
    try:
        payload = json.loads(MODEL_CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if isinstance(payload, list):
        payload = {"models": payload}
    return payload if isinstance(payload, dict) else {}


def _write_webridge_config(payload):
    if not payload.get("models"):
        raise ValueError("模型配置中没有可用模型，无法保存生成设置")
    temporary = MODEL_CONFIG_PATH.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    temporary.replace(MODEL_CONFIG_PATH)


def load_generation_mode():
    mode = str(_webridge_config_payload().get("generation_mode", "api")).strip().lower()
    return "webridge" if mode == "webridge" else "api"


def load_webridge_site():
    site = (
        str(_webridge_config_payload().get("webridge_site", DEFAULT_WEBRIDGE_SITE))
        .strip()
        .lower()
    )
    return site if site in WEBRIDGE_SITES else DEFAULT_WEBRIDGE_SITE


def set_generation_mode(mode):
    normalized = "webridge" if str(mode or "").strip().lower() == "webridge" else "api"
    payload = _webridge_config_payload()
    payload["generation_mode"] = normalized
    _write_webridge_config(payload)
    return normalized


def set_webridge_site(site):
    normalized = str(site or DEFAULT_WEBRIDGE_SITE).strip().lower()
    if normalized not in WEBRIDGE_SITES:
        raise ValueError(f"不支持的 WebBridge 站点: {site}")
    payload = _webridge_config_payload()
    payload["webridge_site"] = normalized
    _write_webridge_config(payload)
    return normalized


def image_model_id(model, provider=UNSET_PROVIDER):
    normalized_provider = str(provider).strip() or UNSET_PROVIDER
    return f"{normalized_provider}::{str(model).strip()}"


def load_image_model_config():
    """Load the global current model and configured image endpoints."""
    ensure_model_config()
    try:
        payload = json.loads(MODEL_CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"无法读取模型配置 {MODEL_CONFIG_PATH.name}: {exc}") from exc
    if isinstance(payload, list):
        raw_models = payload
        current_model = ""
    elif isinstance(payload, dict):
        raw_models = payload.get("models", [])
        current_model = str(payload.get("current_model", "")).strip()
    else:
        raise ValueError("模型配置必须是 JSON 对象或数组")
    models = []
    for item in raw_models:
        if not isinstance(item, dict):
            continue
        model = str(item.get("model", "")).strip()
        provider = str(item.get("provider", UNSET_PROVIDER)).strip() or UNSET_PROVIDER
        if provider in {"???", "??????"}:
            provider = UNSET_PROVIDER
        normalized = {
            "id": str(item.get("id", "")).strip() or image_model_id(model, provider),
            "model": model,
            "provider": provider,
            "baseurl": str(item.get("baseurl", "")).strip().rstrip("/"),
            "key": str(item.get("key", "")).strip(),
        }
        if all(normalized.values()):
            models.append(normalized)
    if not models:
        raise ValueError("模型配置中没有可用模型")
    ids = {item["id"] for item in models}
    if current_model not in ids:
        legacy = next((item for item in models if item["model"] == current_model), None)
        current_model = legacy["id"] if legacy else models[0]["id"]
    return {"current_model": current_model, "models": models}


def load_image_models():
    return load_image_model_config()["models"]


def save_image_models(models, current_model=None):
    normalized = []
    seen = set()
    for item in models:
        model = str(item.get("model", "")).strip()
        provider = str(item.get("provider", UNSET_PROVIDER)).strip() or UNSET_PROVIDER
        if provider in {"???", "??????"}:
            provider = UNSET_PROVIDER
        baseurl = str(item.get("baseurl", "")).strip().rstrip("/")
        key = str(item.get("key", "")).strip()
        item_id = str(item.get("id", "")).strip() or image_model_id(model, provider)
        if not model or not baseurl or not key or item_id in seen:
            continue
        seen.add(item_id)
        normalized.append(
            {
                "id": item_id,
                "model": model,
                "provider": provider,
                "baseurl": baseurl,
                "key": key,
            }
        )
    if not normalized:
        raise ValueError("至少需要保留一个模型")
    ids = {item["id"] for item in normalized}
    selected = str(current_model or "").strip()
    if selected not in ids:
        legacy = next((item for item in normalized if item["model"] == selected), None)
        selected = legacy["id"] if legacy else normalized[0]["id"]
    payload = {"current_model": selected, "models": normalized}
    try:
        existing = json.loads(MODEL_CONFIG_PATH.read_text(encoding="utf-8"))
        if isinstance(existing, dict):
            for key in ("generation_mode", "webridge_site"):
                if key in existing:
                    payload[key] = existing[key]
    except (OSError, json.JSONDecodeError):
        pass
    temporary = MODEL_CONFIG_PATH.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    temporary.replace(MODEL_CONFIG_PATH)
    return normalized


def add_image_model(baseurl, key, model, provider=UNSET_PROVIDER):
    values = {
        "model": str(model).strip(),
        "provider": str(provider).strip(),
        "baseurl": str(baseurl).strip(),
        "key": str(key).strip(),
    }
    if not all(values.values()):
        raise ValueError("模型名称、服务商、Base URL 和 Key 均不能为空")
    config = load_image_model_config()
    models = config["models"]
    if any(
        item["model"] == values["model"] and item["provider"] == values["provider"]
        for item in models
    ):
        raise ValueError(f"模型 {values['model']}（{values['provider']}）已存在")
    values["id"] = image_model_id(values["model"], values["provider"])
    models.append(values)
    return save_image_models(models, config["current_model"])


def update_image_model(original_id, baseurl, key, model, provider=UNSET_PROVIDER):
    original = str(original_id).strip()
    config = load_image_model_config()
    target = next((item for item in config["models"] if item["id"] == original), None)
    values = {
        "model": str(model).strip(),
        "provider": str(provider).strip() or UNSET_PROVIDER,
        "baseurl": str(baseurl).strip(),
        "key": str(key).strip() or (target["key"] if target else ""),
    }
    if not original or not all(values.values()):
        raise ValueError("模型名称、服务商、Base URL 和 Key 均不能为空")
    if target is None:
        raise ValueError(f"未找到模型 {original}")
    new_id = image_model_id(values["model"], values["provider"])
    if any(item is not target and item["id"] == new_id for item in config["models"]):
        raise ValueError(f"模型 {values['model']}（{values['provider']}）已存在")
    old_id = target["id"]
    target.update(values)
    target["id"] = new_id
    current = new_id if config["current_model"] == old_id else config["current_model"]
    return save_image_models(config["models"], current)


def delete_image_model(model_id):
    requested = str(model_id).strip()
    config = load_image_model_config()
    remaining = [item for item in config["models"] if item["id"] != requested]
    if len(remaining) == len(config["models"]):
        raise ValueError(f"未找到模型 {requested}")
    return save_image_models(remaining, config["current_model"])


def set_current_image_model(model_id):
    requested = str(model_id or "").strip()
    config = load_image_model_config()
    if requested not in {item["id"] for item in config["models"]}:
        raise ValueError(f"未找到模型: {requested}")
    save_image_models(config["models"], requested)
    return requested


def get_model_config(model=None):
    config = load_image_model_config()
    models = config["models"]
    requested = str(model or config["current_model"]).strip()
    for item in models:
        if item["id"] == requested:
            return item
    legacy = next((item for item in models if item["model"] == requested), None)
    if legacy:
        return legacy
    raise ValueError(f"未找到模型: {requested}")


def image_model_capability(model):
    return (
        "text-to-image"
        if str(model).strip().lower() in TEXT_TO_IMAGE_MODELS
        else "image-edit"
    )
