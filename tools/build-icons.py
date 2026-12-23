"""Builds static/icons.json (name → SVG path) and static/icon-words-<lang>.json (name → search words).

mkdir /tmp/icons && cd /tmp/icons && npm install @iconify-json/fluent-emoji-high-contrast@1.2.6 emojibase-data@18.0.0
python3 tools/build-icons.py /tmp/icons/node_modules
"""
import json
import re
import sys
from pathlib import Path

modules = Path(sys.argv[1])
static = Path(__file__).parents[1] / "niimbot_label/static"
# The app fills every icon with the even-odd rule; compared with the original SVGs, only these come out wrong.
BROKEN = {"person-taking-bath", "four-leaf-clover", "mahjong-red-dragon", "label", "chart-decreasing", "check-mark-button", "bus-stop",
          "carp-streamer", "curry-rice", "full-moon", "socks"}
NUMBER = r"[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?"
FIRST_MOVE = re.compile(rf"^m\s*({NUMBER})[\s,]*({NUMBER})\s*(,?)(?=(.?))")


def load(path):
    return json.loads((modules / path).read_text(encoding="utf-8"))


def absolute(d):
    """A joined path continues from the previous one, so its first relative move must become absolute."""
    return FIRST_MOVE.sub(lambda m: f"M{m[1]} {m[2]}" + ("l" if re.match(r"[-+.\d]", m[4]) else ""), d.strip())


def join(body):
    """One path for the whole icon, or None if it needs more than plain black fills."""
    body = re.sub(r"<defs>.*?</defs>", "", body).replace(' stroke="currentColor" stroke-width=".1"', "")  # invisible hairline
    if re.search(r'<(?!/?(?:g|path)\b)|stroke|mask|transform|opacity|fill="#', body):
        return None
    return " ".join(absolute(d) for d in re.findall(r'\sd="([^"]+)"', body))


icons = load("@iconify-json/fluent-emoji-high-contrast/icons.json")["icons"]
chars = load("@iconify-json/fluent-emoji-high-contrast/chars.json")
plain = lambda code: code.lower().replace("-fe0f", "")
emoji = {lang: {plain(e["hexcode"]): e for e in load(f"emojibase-data/{lang}/data.json")} for lang in ("hu", "en", "de", "fr", "es")}

found = []
for code, name in chars.items():
    e = emoji["en"][plain(code)]
    if e.get("group") == 1 and "200d" in code:  # gender and profession variants of the same people
        continue
    if name not in BROKEN and (path := join(icons[name]["body"])):
        found.append((e.get("order", 1e9), name, plain(code), path))
found.sort()


def write(name, data):
    (static / name).write_text(json.dumps(data, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")


write("icons.json", {name: path for _, name, _, path in found})
for lang, entries in emoji.items():
    write(f"icon-words-{lang}.json", {name: ", ".join(dict.fromkeys([entries[code]["label"], *entries[code].get("tags", [])])) for _, name, code, _ in found})
print(len(found), "icons")
