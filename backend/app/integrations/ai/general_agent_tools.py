import ast
import operator
import re
from typing import Optional
from urllib.parse import quote

import httpx

from app.core.logging import get_logger

logger = get_logger("umrn.integrations.general_tools")

_DEVICE_RECOVERY_KEYWORDS = (
    "where is my phone",
    "where is my mobile",
    "where is phone",
    "phone location",
    "live location",
    "current location",
    "loaction",
    "locaton",
    "location cheppu",
    "location send",
    "send location",
    "phone status",
    "my phone",
    "my mobile",
    "my device",
    "na phone",
    "naa phone",
    "na mobile",
    "ekkada",
    "ekada",
    "poyindhi",
    "poindi",
    "lost mode",
    "lost phone",
    "stolen",
    "sim",
    "gps",
    "track my",
    "locate",
    "ping",
    "bluetooth",
    "ble",
    "offline sms",
    "last location",
    "battery",
    "switch off",
    "thief",
    "find my",
    "recovery code",
)

_SAFE_BINOPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
_SAFE_UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}


_DEVICE_RECOVERY_PATTERN = re.compile(
    r"\b(" + "|".join(re.escape(k) for k in _DEVICE_RECOVERY_KEYWORDS) + r")\b",
    flags=re.IGNORECASE,
)


def is_device_recovery_query(text: str, history: Optional[list[dict]] = None) -> bool:
    """Return True when the user asks about their phone/location or continues a device location thread."""
    low = (text or "").lower()
    if _DEVICE_RECOVERY_PATTERN.search(low):
        return True
    if re.search(
        r"\b(device|phone|mobile)\b.*\b(where|location|loaction|locaton|offline|online|track|find|lost|status|live|eppudu|ippudu|send)\b",
        low,
    ):
        return True
    if history and re.search(r"\b(eppudu|ippudu|now|live|refresh|send|malli|cheppu)\b", low) and len(low) <= 60:
        recent = " ".join(str(t.get("content", "")) for t in history[-4:]).lower()
        if any(w in recent for w in ("phone", "device", "location", "maps.google.com", "lost mode", "gps")):
            return True
    return False


def _eval_math_node(node: ast.AST) -> float:
    if isinstance(node, ast.Expression):
        return _eval_math_node(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return float(node.value)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_UNARY:
        return _SAFE_UNARY[type(node.op)](_eval_math_node(node.operand))
    if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_BINOPS:
        left = _eval_math_node(node.left)
        right = _eval_math_node(node.right)
        if isinstance(node.op, ast.Pow) and abs(right) > 100:
            raise ValueError("Exponent too large")
        return _SAFE_BINOPS[type(node.op)](left, right)
    raise ValueError("Unsupported math expression")


def try_safe_math(text: str) -> Optional[str]:
    """Safely evaluate basic arithmetic or percentage questions without eval()."""
    raw = (text or "").strip()
    pct = re.search(r"(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)", raw, flags=re.IGNORECASE)
    if pct:
        p = float(pct.group(1))
        base = float(pct.group(2))
        ans = (p / 100.0) * base
        formatted = int(ans) if ans.is_integer() else round(ans, 4)
        return f"{p:g}% of {base:g} is **{formatted}**."

    cleaned = raw.lower()
    cleaned = re.sub(r"^(what is|calculate|calc|solve|eval|entha|value of)\s+", "", cleaned)
    cleaned = cleaned.replace("x", "*").replace("×", "*").replace("÷", "/").rstrip("?=. ")
    if not re.fullmatch(r"[\d\s+\-*/().%]+", cleaned) or not re.search(r"\d", cleaned) or not re.search(r"[+\-*/%]", cleaned):
        return None
    try:
        tree = ast.parse(cleaned, mode="eval")
        ans = _eval_math_node(tree)
        formatted = int(ans) if float(ans).is_integer() else round(ans, 6)
        return f"Answer: **{cleaned} = {formatted}**"
    except Exception:
        return None


def _extract_topic(text: str) -> str:
    cleaned = re.sub(
        r"^(what is|what are|who is|who was|explain|tell me about|define|search|about|meaning of|enti|gurinchi cheppu)\s+",
        "",
        (text or "").strip(),
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"\b(gurinchi cheppu|ante enti|about|in simple words|shortly)\b", "", cleaned, flags=re.IGNORECASE)
    return re.sub(r"[?!.]+$", "", cleaned).strip()[:120]


async def try_live_knowledge_lookup(text: str) -> Optional[str]:
    """Query Wikipedia & DuckDuckGo instant summary when LLM API quota is unavailable."""
    topic = _extract_topic(text)
    if len(topic) < 2:
        return None
    headers = {"User-Agent": "UMRN-AI-Agent/1.0"}
    try:
        async with httpx.AsyncClient(timeout=6.0, headers=headers) as client:
            ddg = await client.get(
                "https://api.duckduckgo.com/",
                params={"q": topic, "format": "json", "no_html": 1, "skip_disambig": 1},
            )
            if ddg.status_code == 200:
                d = ddg.json()
                abstract = (d.get("AbstractText") or "").strip()
                if abstract:
                    src = d.get("AbstractURL") or ""
                    return f"{abstract}\n\nSource: {src}".strip() if src else abstract

            search = await client.get(
                "https://en.wikipedia.org/w/api.php",
                params={"action": "opensearch", "search": topic, "limit": 1, "namespace": 0, "format": "json"},
            )
            title = topic
            if search.status_code == 200:
                arr = search.json()
                if isinstance(arr, list) and len(arr) >= 2 and arr[1]:
                    title = arr[1][0]

            wiki = await client.get(f"https://en.wikipedia.org/api/rest_v1/page/summary/{quote(title)}")
            if wiki.status_code == 200:
                w = wiki.json()
                extract = (w.get("extract") or "").strip()
                url = (w.get("content_urls") or {}).get("desktop", {}).get("page")
                if extract and "may refer to:" not in extract:
                    return f"{extract}\n\nMore: {url}".strip() if url else extract
    except Exception as exc:
        logger.debug("Live knowledge lookup skipped (%s)", type(exc).__name__)
    return None
