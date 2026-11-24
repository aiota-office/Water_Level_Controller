"""Quick rebuilds without Arduino CLI's slow start.

On this PC a full `arduino-cli compile` spends most of its time before compiling anything: starting up
(~3 min) and searching for libraries (~2 min), with the anti-virus scanning every header. The compiling
itself is a few commands. So every full build is run with --verbose and its exact commands are saved
(a "recipe"): compile the sketch, link, turn the .elf into the .bin. A later version of the same
device's code then only needs:
  1. the sketch turned into C++ the way Arduino does it (#include <Arduino.h> + function prototypes),
  2. those three commands re-run against the same build folder (libraries and core are already compiled).
If anything doesn't fit (a new library, a compile error), the caller falls back to a full build.
"""
import json
import re
import subprocess
import time
from pathlib import Path

# ---------- live progress, shown on the page ----------
PROGRESS: dict[str, dict] = {}

_PHASES = [
    ("detecting libraries", "Finding the libraries the code uses"),
    ("generating function prototypes", "Preparing the sketch"),
    ("compiling sketch", "Compiling the sketch"),
    ("compiling libraries", "Compiling libraries"),
    ("compiling core", "Compiling the ESP32 core"),
    ("linking everything", "Linking"),
    ("elf2image", "Making the firmware file"),
    ("sketch uses", "Finishing"),
]


def set_phase(key: str | None, text: str, mode: str = "") -> None:
    if not key:
        return
    p = PROGRESS.setdefault(key, {"started": time.time(), "phases": []})
    if mode:
        p["mode"] = mode
    if not p["phases"] or p["phases"][-1]["text"] != text:
        p["phases"].append({"text": text, "at": time.time()})


def clear(key: str | None) -> None:
    if key:
        PROGRESS.pop(key, None)


def progress(key: str) -> dict | None:
    p = PROGRESS.get(key)
    if not p:
        return None
    now = time.time()
    return {"mode": p.get("mode", ""), "elapsed": round(now - p["started"]),
            "phase": p["phases"][-1]["text"] if p["phases"] else "Starting",
            "phases": [{"text": x["text"], "seconds": round((p["phases"][i + 1]["at"] if i + 1 < len(p["phases"]) else now) - x["at"])}
                       for i, x in enumerate(p["phases"])]}


# ---------- full build with --verbose, streaming ----------

def run_full(cmd: list[str], key: str | None, timeout: int) -> tuple[int, list[str]]:
    """Run arduino-cli, follow its phases for the page, return (exit code, output lines)."""
    set_phase(key, "Starting Arduino CLI (slow on this PC)", "full")
    lines: list[str] = []
    start = time.monotonic()
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    assert p.stdout is not None
    for line in p.stdout:
        lines.append(line.rstrip("\n"))
        low = line.lower()
        for needle, text in _PHASES:
            if needle in low:
                set_phase(key, text)
                break
        if time.monotonic() - start > timeout:
            p.kill()
            lines.append(f"Stopped: longer than {timeout // 60} minutes")
            break
    return p.wait(), lines


def record_recipe(lines: list[str], sketch: str, build_path: Path) -> dict | None:
    """Pick the compile / link / elf2image commands for the sketch out of a verbose build log."""
    cpp = f"{sketch}.ino.cpp"
    compile_cmd = next((l for l in lines if " -c " in l and cpp in l and f"{cpp}.o" in l), None)
    link_cmd = next((l for l in lines if f"{sketch}.ino.elf" in l and " -o " in l and ("g++" in l or "gcc" in l)), None)
    image_cmd = next((l for l in lines if "elf2image" in l.replace("-", "_").replace("elf2_image", "elf2image")
                      and f"{sketch}.ino.elf" in l), None)
    if not compile_cmd:
        return None
    # A failed build still gives the compile command: enough for a quick check of the next code
    recipe = {"compile": compile_cmd.strip(), "link": (link_cmd or "").strip(), "image": (image_cmd or "").strip(),
              "cpp": str(build_path / "sketch" / cpp), "app": str(build_path / f"{sketch}.ino.bin"),
              "complete": bool(link_cmd and image_cmd), "saved": time.time()}
    old = load_recipe(build_path)
    if old and old.get("complete", True) and not recipe["complete"]:
        return old  # never replace a full recipe with a partial one
    (build_path / "fast_recipe.json").write_text(json.dumps(recipe, indent=1), encoding="utf-8")
    return recipe


def _dbl(p) -> str:
    """A path the way Arduino CLI prints it in its commands: every backslash doubled."""
    return str(p).replace("\\", "\\\\")


def _save_recipe(recipe: dict, build_path: Path) -> None:
    (build_path / "fast_recipe.json").write_text(json.dumps(recipe, indent=1), encoding="utf-8")


def _rebase(recipe: dict, build_path: Path) -> dict:
    """A recipe saved in another folder (the project was copied or moved) still names that folder in every
    command. Point it at this build folder, or quick builds would compile inside the other copy and then
    fall back to a slow full build here."""
    old = Path(recipe["cpp"]).parent.parent
    if str(old).lower() == str(build_path).lower():
        return recipe
    old_root, new_root = old.parent, build_path.parent      # .../firmware_builds
    fixed = dict(recipe)
    for k in ("compile", "link", "image", "cpp", "app"):
        v = fixed.get(k) or ""
        fixed[k] = v.replace(_dbl(old_root), _dbl(new_root)).replace(str(old_root), str(new_root))
    _save_recipe(fixed, build_path)
    return fixed


def load_recipe(build_path: Path) -> dict | None:
    try:
        r = json.loads((build_path / "fast_recipe.json").read_text(encoding="utf-8"))
        r = _rebase(r, build_path)
        return r if Path(r["cpp"]).parent.exists() else None
    except (OSError, ValueError, KeyError):
        pass
    # No saved recipe yet: Arduino CLI's own compile_commands.json still gives the sketch compile command,
    # enough for the quick error check
    try:
        entries = json.loads((build_path / "compile_commands.json").read_text(encoding="utf-8"))
        e = next(x for x in entries if x["file"].endswith(".ino.cpp"))
        cmd = subprocess.list2cmdline(e["arguments"]) if e.get("arguments") else e["command"]
        app = Path(e["file"]).name.replace(".ino.cpp", ".ino.bin")
        return {"compile": cmd, "link": "", "image": "", "cpp": e["file"], "app": str(build_path / app),
                "complete": False, "saved": 0}
    except (OSError, ValueError, KeyError, StopIteration):
        return None


# ---------- sketch -> C++ the way Arduino does it ----------
_NOT_FUNCS = {"if", "else", "for", "while", "switch", "return", "case", "do", "sizeof", "typedef", "struct",
              "class", "enum", "union", "namespace", "using", "template", "static_assert", "delete", "new"}
_DEF = re.compile(r"^([A-Za-z_][\w:<>,\*&\s]*?[\s\*&])([A-Za-z_]\w*)\s*\(([^;{}]*)\)\s*(const)?\s*(\{.*)?$")


def _strip_comments(code: str) -> str:
    """Blank out comments and string contents (keeping line breaks), so they can't look like functions."""
    out, i, n = [], 0, len(code)
    while i < n:
        c = code[i]
        if code.startswith("//", i):
            j = code.find("\n", i)
            j = n if j < 0 else j
            out.append(" " * (j - i))
            i = j
        elif code.startswith("/*", i):
            j = code.find("*/", i + 2)
            j = n if j < 0 else j + 2
            out.append("".join(ch if ch == "\n" else " " for ch in code[i:j]))
            i = j
        elif c in "\"'":
            j = i + 1
            while j < n and code[j] != c and code[j] != "\n":
                j += 2 if code[j] == "\\" else 1
            out.append(c + " " * max(0, j - i - 1) + (c if j < n else ""))
            i = j + 1
        else:
            out.append(c)
            i += 1
    return "".join(out)


def sketch_to_cpp(code: str, ino_path: str) -> str:
    """#include <Arduino.h>, then a prototype for every top-level function, placed before the first one,
    with #line directives so compiler messages point at the right lines of the .ino."""
    clean = _strip_comments(code).split("\n")
    lines = code.split("\n")
    protos, first, depth = [], None, 0
    for i, cl in enumerate(clean):
        if depth == 0 and cl and not cl[0].isspace() and not cl.startswith("#"):
            m = _DEF.match(cl.rstrip())
            nxt = next((x.strip() for x in clean[i + 1:i + 3] if x.strip()), "")
            if m and m.group(2) not in _NOT_FUNCS and m.group(1).split()[0] not in _NOT_FUNCS \
                    and (m.group(5) or nxt.startswith("{")):
                params = re.sub(r"\s*=\s*[^,)]+", "", m.group(3))  # default values belong to one declaration only
                protos.append(f"{m.group(1).strip()} {m.group(2)}({params.strip()}){' const' if m.group(4) else ''};")
                if first is None:
                    first = i
        depth += cl.count("{") - cl.count("}")
    esc = ino_path.replace("\\", "\\\\")
    head = f'#include <Arduino.h>\n#line 1 "{esc}"\n'
    if first is None:
        return head + code
    return (head + "\n".join(lines[:first]) + "\n" + "\n".join(protos) +
            f'\n#line {first + 1} "{esc}"\n' + "\n".join(lines[first:]))


def check_compile(recipe: dict, code: str, ino_path: str, key: str | None) -> tuple[str, str]:
    """Compile only the sketch with the saved command: finds C++ errors in a minute or two.
    Returns ("ok" | "error" | "unknown", log). "unknown" = a header is missing (maybe a new library),
    which only a full build can sort out."""
    set_phase(key, "Checking the code for errors (quick)", "fast")
    Path(recipe["cpp"]).write_text(sketch_to_cpp(code, ino_path), encoding="utf-8")
    if recipe.get("link"):
        ensure_libraries(recipe, code, key)
    try:
        r = _run_compile(recipe, code, key, 900)
    except subprocess.TimeoutExpired:
        return "unknown", "quick check took too long"
    out = (r.stdout + r.stderr).strip()
    if r.returncode == 0:
        return "ok", out
    if re.search(r"No such file or directory|fatal error: .*: No such file", out):
        return "unknown", out
    return "error", out


# ---------- a library the saved commands don't know yet ----------
_MISSING = re.compile(r"fatal error: ([\w./+-]+\.h(?:pp)?): No such file or directory")


def _library_roots(build_path: Path) -> list[Path]:
    """Where Arduino CLI looks for libraries: the sketchbook's, then the ESP32 core's own."""
    try:
        opts = json.loads((build_path / "build.options.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    roots = [Path(p) for p in opts.get("otherLibrariesFolders", "").split(",") if p]
    roots += [Path(p) / "libraries" for p in dict.fromkeys(opts.get("hardwareFolders", "").split(",")) if p]
    return [r for r in roots if r.is_dir()]


def _find_library(build_path: Path, header: str) -> tuple[Path, Path] | None:
    """(library folder, folder holding its sources) for the library that provides this header."""
    for root in _library_roots(build_path):
        for lib in sorted(root.iterdir()):
            for src in (lib / "src", lib):
                if (src / header).is_file():
                    return lib, src
    return None


def add_library(recipe: dict, header: str, key: str | None, depth: int = 0) -> tuple[bool, str]:
    """The code includes a library the saved commands were not made for. Compile just that library with
    the saved compiler command and add it to the compile and link commands, instead of a full build.
    A library it needs in turn (HTTPUpdate needs Update) is added the same way.
    Returns (ok, log); not ok = the caller falls back to the full build."""
    build_path = Path(recipe["app"]).parent
    found = _find_library(build_path, header)
    tail = f'"{_dbl(recipe["cpp"])}" -o "{_dbl(recipe["cpp"])}.o"'
    if not found or recipe["compile"].rfind(tail) < 0 or not recipe.get("link"):
        return False, f"{header}: library not found in the usual folders"
    lib, src = found
    include = f'"-I{_dbl(src)}"'
    if include in recipe["compile"]:
        return False, f"{header}: its library is already on the include path"
    files = sorted(src.rglob("*") if src.name == "src" else list(src.glob("*")) + list((src / "utility").glob("*")))
    sources = [f for f in files if f.suffix.lower() in (".cpp", ".c", ".s")]
    if not sources or any(f.suffix.lower() != ".cpp" for f in sources):
        return False, f"{lib.name}: has C or assembly sources, which need the full build"
    # Libraries this one includes (HTTPUpdate -> Update): add those first, instead of finding out from a
    # compile that fails after a minute or two
    if depth < 3:
        dirs = [Path(m.replace("\\\\", "\\")) for m in re.findall(r'"-I([^"]+)"', recipe["compile"])] + [src]
        own = sorted(f for f in src.rglob("*") if f.suffix.lower() in (".h", ".hpp", ".cpp"))
        needed = dict.fromkeys(h for f in own for h in _INCLUDE.findall(_strip_comments(f.read_text("utf-8", "replace"))))
        for h in needed:
            other = None if any((d / h).is_file() for d in dirs) else _find_library(build_path, h)
            if other and other[0] != lib:
                add_library(recipe, h, key, depth + 1)
                dirs = [Path(m.replace("\\\\", "\\")) for m in re.findall(r'"-I([^"]+)"', recipe["compile"])] + [src]
    set_phase(key, f"Compiling the {lib.name} library (new in this code)")
    out_dir = build_path / "libraries" / lib.name
    objects, log = [], []
    for f in sources:
        obj = out_dir / (str(f.relative_to(src)).replace("\\", "_").replace("/", "_") + ".o")
        obj.parent.mkdir(parents=True, exist_ok=True)
        if not obj.exists() or obj.stat().st_mtime < f.stat().st_mtime:
            for _try in range(4):
                compile_cmd = recipe["compile"]
                head = compile_cmd[:compile_cmd.rfind(tail)] + include + " "
                try:
                    r = subprocess.run(f'{head}"{_dbl(f)}" -o "{_dbl(obj)}"', capture_output=True, text=True, timeout=900)
                except subprocess.TimeoutExpired:
                    return False, f"{lib.name}: compiling {f.name} took too long"
                out = (r.stdout + r.stderr).strip()
                if r.returncode == 0:
                    log.append(out)
                    break
                missing = _MISSING.search(out)
                if missing and depth < 3:
                    ok, note = add_library(recipe, Path(missing.group(1)).name, key, depth + 1)
                    log.append(note)
                    if ok:
                        set_phase(key, f"Compiling the {lib.name} library (new in this code)")
                        continue
                log.append(out)
                return False, "\n".join(log)
            else:
                return False, "\n".join(log + [f"{lib.name}: needs too many other libraries"])
        objects.append(f'"{_dbl(obj)}"')
    sketch_obj = f'"{_dbl(recipe["cpp"])}.o"'
    if sketch_obj not in recipe["link"]:
        return False, "the saved link command has an unexpected form"
    compile_cmd = recipe["compile"]
    recipe["compile"] = compile_cmd[:compile_cmd.rfind(tail)] + include + " " + tail
    recipe["link"] = recipe["link"].replace(sketch_obj, " ".join([sketch_obj] + [o for o in objects if o not in recipe["link"]]), 1)
    _save_recipe(recipe, build_path)
    return True, "\n".join([f"Added the {lib.name} library to the quick build"] + [x for x in log if x])


def ensure_libraries(recipe: dict, code: str, key: str | None) -> str:
    """Before compiling: add every library the code includes that the saved commands don't know yet.
    Doing it first avoids a slow compile that only ends in "No such file"."""
    dirs = [Path(m.replace("\\\\", "\\")) for m in re.findall(r'"-I([^"]+)"', recipe["compile"])]
    build_path = Path(recipe["app"]).parent
    notes = []
    for h in dict.fromkeys(_INCLUDE.findall(_strip_comments(code))):
        if any((d / h).is_file() for d in dirs) or not _find_library(build_path, h):
            continue  # already reachable, or not a library header (the ESP32 core's own)
        ok, note = add_library(recipe, h, key)
        notes.append(note)
        if ok:
            dirs = [Path(m.replace("\\\\", "\\")) for m in re.findall(r'"-I([^"]+)"', recipe["compile"])]
    return "\n".join(notes)


# (A precompiled header for the ESP32 headers was tried: this Windows build of GCC crashes loading it,
#  "PCH allocation failure", so the sketch compile runs the plain saved command.)
_INCLUDE = re.compile(r"^\s*#\s*include\s*<([^>]+)>", re.MULTILINE)


def _run_compile(recipe: dict, code: str, key: str | None, limit: int) -> subprocess.CompletedProcess:
    return subprocess.run(recipe["compile"], capture_output=True, text=True, timeout=limit)


def replay(recipe: dict, code: str, ino_path: str, key: str | None) -> tuple[bool, str]:
    """Compile + link + make the .bin with the saved commands. Returns (ok, log)."""
    set_phase(key, "Preparing the sketch", "fast")
    Path(recipe["cpp"]).write_text(sketch_to_cpp(code, ino_path), encoding="utf-8")
    log = [ensure_libraries(recipe, code, key)]
    for step, text, limit in (("compile", "Compiling the sketch", 900), ("link", "Linking", 600),
                              ("image", "Making the firmware file", 300)):
        for _try in range(4):  # the compile is repeated once per library that had to be added
            set_phase(key, text)
            try:
                r = _run_compile(recipe, code, key, limit) if step == "compile" else \
                    subprocess.run(recipe[step], capture_output=True, text=True, timeout=limit, shell=False)
            except subprocess.TimeoutExpired:
                return False, "\n".join(log + [f"{step} took too long"])
            out = (r.stdout + r.stderr).strip()
            missing = _MISSING.search(out) if step == "compile" and r.returncode != 0 else None
            if not missing:
                log.append(out)
                break
            ok, note = add_library(recipe, Path(missing.group(1)).name, key)
            log.append(note)
            if not ok:
                return False, "\n".join(log + [out])
        if r.returncode != 0:
            return False, "\n".join(log)
    return Path(recipe["app"]).exists(), "\n".join(x for x in log if x)
