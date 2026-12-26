# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["mlx-audio==0.6.13", "mlx", "numpy", "soundfile"]
# ///
"""Audioguide Studio on this computer, with natural voices and translation.

    uv run studio.py            then open http://localhost:8750/editor.html

Voices: Qwen3-TTS through mlx-audio (Macs with Apple silicon; about 4 GB downloaded the first time).
Translation: a model installed in Ollama (https://ollama.com), if there is one.
Nothing you write leaves this computer.
"""
import argparse, io, json, os, re, shutil, subprocess, sys, tempfile, urllib.request, webbrowser
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-bf16"
OLLAMA = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
LANGUAGES = {"en": "English", "it": "Italian", "fr": "French", "de": "German", "es": "Spanish",
             "pt": "Portuguese", "ru": "Russian", "zh": "Chinese", "ja": "Japanese", "ko": "Korean"}
# General-purpose models good at translating, best first.
TRANSLATORS = [r"^translategemma", r"^qwen3\.\d+:(2|3)\db", r"^qwen3", r"^gemma[34]", r"^mistral", r"^llama[34]"]

with open(os.path.join(HERE, "voices", "voices.json"), encoding="utf-8") as f:
    VOICES = {v["id"]: v for v in json.load(f)}

worker = ThreadPoolExecutor(1)  # the model runs on one thread, one request at a time
_model = None


def pitch(x, rate):
    """Median pitch of a voice in Hz, or None."""
    import numpy as np
    n, found = int(0.04 * rate), []
    for i in range(0, len(x) - n, n):
        s = x[i:i + n] - x[i:i + n].mean()
        if np.sqrt((s ** 2).mean()) < 0.03:
            continue
        c = np.correlate(s, s, "full")[n - 1:]
        a, b = rate // 400, rate // 65
        k = a + c[a:b].argmax()
        if c[k] > 0.5 * c[0]:
            found.append(rate / k)
    return float(np.median(found)) if found else None


def speak(text, voice, lang):
    """One clip of narration. The model improvises: listen for takes that wander off and try again."""
    global _model
    import numpy as np, soundfile as sf, mlx.core as mx
    if _model is None:
        from mlx_audio.tts.utils import load_model
        print("Loading the voice model...", flush=True)
        _model = load_model(MODEL)
    ref = os.path.join(HERE, "voices", voice["file"])
    if "pitch" not in voice:
        voice["pitch"] = pitch(*sf.read(ref))
    rate, best = _model.sample_rate, None
    slow, fast = (3, 9) if lang in ("zh", "ja", "ko") else (9, 21)
    for seed in (7, 1, 2, 3):
        mx.random.seed(seed)
        x = np.concatenate([np.array(r.audio) for r in _model.generate(
            text=text, ref_audio=ref, ref_text=voice["text"], lang_code=LANGUAGES[lang], max_tokens=int(200 + len(text) * 6))])
        loud = np.where(np.abs(x) > 0.01)[0]
        if len(loud) == 0:
            continue
        x = x[max(0, loud[0] - int(0.05 * rate)):loud[-1] + int(0.15 * rate)]
        pace, tone = len(text) / (len(x) / rate), pitch(x, rate)
        wrong = 0 if slow <= pace <= fast or len(text) < 15 else 1 + min(abs(pace - slow), abs(pace - fast))
        off = abs(np.log2(tone / voice["pitch"])) if tone and voice["pitch"] else 0
        if best is None or (wrong, off) < best[0]:
            best = ((wrong, off), x)
        if wrong == 0 and off < 0.25:
            break
    if best is None:
        raise RuntimeError("The voice model returned silence")
    return best[1], rate


def encode(x, rate):
    """MP3 when ffmpeg is there (ten times smaller), else WAV. Returns bytes and type."""
    import soundfile as sf
    wav = io.BytesIO()
    sf.write(wav, x, rate, format="WAV", subtype="PCM_16")
    if not shutil.which("ffmpeg"):
        return wav.getvalue(), "audio/wav"
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, "clip.mp3")  # a real file, so that the header gives the exact length
        subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "44100",
                        "-b:a", "96k", "-map_metadata", "-1", out], input=wav.getvalue(), check=True)
        with open(out, "rb") as f:
            return f.read(), "audio/mpeg"


def ollama(path, body=None, timeout=600):
    data = json.dumps(body).encode() if body else None
    req = urllib.request.Request(OLLAMA + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def translator():
    """Name of the model to translate with, or None."""
    try:
        names = [m["name"] for m in ollama("/api/tags", timeout=2)["models"]]
    except Exception:
        return None
    if options.translator:
        return options.translator if options.translator in names else None
    return next((n for want in TRANSLATORS for n in names if re.match(want, n)), None)


def translate(texts, source, target):
    model = translator()
    if not model:
        raise RuntimeError("No translation model found in Ollama")
    names = [LANGUAGES.get(c, c) for c in (source, target)]
    size = len(texts)
    schema = {"type": "object", "required": ["translations"], "properties": {
        "translations": {"type": "array", "minItems": size, "maxItems": size, "items": {"type": "string"}}}}
    prompt = (f"Translate a museum audio guide from {names[0]} into {names[1]}. Below is a JSON list of {size} texts: the title, author line, "
              "description, on-screen captions and narration, in order. They belong together, so keep names and terms consistent.\n"
              "The narration is read aloud: write natural, spoken, idiomatic sentences as a native museum guide would, about as long as the original. "
              "Keep the meaning, and add or explain nothing. Use the established name of artworks, places and people in the target language, "
              f"and the polite form of address if that is usual for museums. Answer with a JSON object whose \"translations\" list has exactly {size} texts in the same order.\n\n"
              + json.dumps(texts, ensure_ascii=False, indent=1))
    for attempt in range(2):
        answer = ollama("/api/chat", {"model": model, "stream": False, "think": False, "format": schema,
                                      "options": {"temperature": 0.2 + attempt * 0.3, "seed": attempt, "num_ctx": 16384},
                                      "messages": [{"role": "user", "content": prompt}]})
        try:
            out = [str(t).strip() for t in json.loads(answer["message"]["content"])["translations"]]
        except (ValueError, KeyError, TypeError):
            continue
        if len(out) == size and all(bool(a.strip()) == bool(b) for a, b in zip(texts, out)):
            return out
    raise RuntimeError("The translation model gave an unusable answer")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=HERE)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def is_local(self):
        """Only pages served from here may use the helper, whatever name a web page gives this address."""
        hosts = {f"{h}:{self.server.server_port}" for h in ("localhost", "127.0.0.1")}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in hosts and (origin is None or origin in {"http://" + h for h in hosts})

    def reply(self, code, body, kind="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.is_local():
            return self.reply(403, {"error": "Not allowed"})
        if self.path == "/api/studio":
            return self.reply(200, {"voices": [{k: v[k] for k in ("id", "label", "lang")} for v in VOICES.values()],
                                    "translator": translator()})
        ranged = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        path = self.translate_path(self.path)
        if not ranged or not os.path.isfile(path):
            return super().do_GET()
        # Browsers need parts of a file to move around in audio and video.
        size = os.path.getsize(path)
        start, end = int(ranged[1]), min(int(ranged[2] or size - 1), size - 1)
        if start > end:
            return self.reply(416, {"error": "Out of range"})
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0 and (part := f.read(min(left, 65536))):
                self.wfile.write(part)
                left -= len(part)

    def do_POST(self):
        if not self.is_local() or not self.headers.get("Content-Type", "").startswith("application/json"):
            return self.reply(403, {"error": "Not allowed"})
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            if self.path == "/api/translate":
                texts = data["texts"]
                if not isinstance(texts, list) or not all(isinstance(t, str) for t in texts):
                    return self.reply(400, {"error": "texts must be a list of strings"})
                return self.reply(200, {"texts": translate(texts, data["from"], data["to"])})
            if self.path == "/api/speak":
                voice, lang, text = VOICES.get(data["voice"]), data["lang"].split("-")[0], data["text"].strip()
                if not voice or lang not in LANGUAGES or not text:
                    return self.reply(400, {"error": "Unknown voice or language, or no text"})
                return self.reply(200, *worker.submit(lambda: encode(*speak(text, voice, lang))).result())
            self.reply(404, {"error": "Not found"})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (KeyError, ValueError, AttributeError) as err:
            self.reply(400, {"error": f"Bad request: {err}"})
        except Exception as err:
            print("Error:", err, file=sys.stderr, flush=True)
            self.reply(500, {"error": str(err)})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Audioguide Studio with natural voices and translation")
    parser.add_argument("--port", type=int, default=8750)
    parser.add_argument("--translator", help="Ollama model to translate with")
    parser.add_argument("--no-browser", action="store_true", help="do not open the editor")
    options = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", options.port), Handler)
    url = f"http://localhost:{options.port}/editor.html"
    print(f"Audioguide Studio: {url}\nTranslation: {translator() or 'no model found in Ollama, the browser translates if it can'}\nStop with Ctrl+C.", flush=True)
    if not options.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
