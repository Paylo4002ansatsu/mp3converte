"""Servidor local: entrega o front-end e extrai o áudio de vídeos do YouTube."""
import ipaddress
import os
import re
import shutil
import socket
import tempfile
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

import yt_dlp
import requests
import imageio_ffmpeg
from dotenv import load_dotenv
from flask import Flask, Response, jsonify, request, send_file, send_from_directory
from yt_dlp.networking.impersonate import ImpersonateTarget

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BACKEND_DIR.parent
FRONTEND_DIR = PROJECT_DIR / "frontend"
load_dotenv(PROJECT_DIR / ".env")

HOST = os.getenv("HOST", "127.0.0.1")
PORT = int(os.getenv("PORT", "8000"))
MAX_DURATION_SECONDS = int(os.getenv("MAX_DURATION_SECONDS", "1800"))
MAX_FILESIZE_MB = int(os.getenv("MAX_FILESIZE_MB", "200"))
YTDLP_PROXY = os.getenv("YTDLP_PROXY", "").strip()
YTDLP_COOKIES_FILE = os.getenv("YTDLP_COOKIES_FILE", "").strip()
CORS_ORIGINS = {
    "https://mp3converte.vercel.app",
    "https://paylo4002ansatsu.github.io",
    "https://paylo4002ansatsus-projects.vercel.app",
}
CORS_ORIGINS.update(
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
)
RATE_LIMIT_WINDOW_SECONDS = int(os.getenv("RATE_LIMIT_WINDOW_SECONDS", "60"))
RATE_LIMIT_MAX_REQUESTS = int(os.getenv("RATE_LIMIT_MAX_REQUESTS", "20"))
RATE_LIMIT_BUCKETS = defaultdict(deque)
RATE_LIMIT_LOCK = threading.Lock()


def youtube_options():
    options = {
        "noplaylist": True,
        "quiet": True,
        "noprogress": True,
        "impersonate": ImpersonateTarget.from_str("chrome-136"),
    }
    node = shutil.which("node")
    if node:
        options["js_runtimes"] = {"node": {"path": node}}
    if YTDLP_PROXY:
        options["proxy"] = YTDLP_PROXY
    if YTDLP_COOKIES_FILE:
        options["cookiefile"] = YTDLP_COOKIES_FILE
    options["ffmpeg_location"] = imageio_ffmpeg.get_ffmpeg_exe()
    return options

# Só estes arquivos são públicos: o .env nunca é servido.
PUBLIC_FILES = {
    "index.html",
    "privacidade.html",
    "ads.txt",
    "assets/css/style.css",
    "assets/js/app.js",
    "assets/js/melhorias.js",
    "assets/js/cookies.js",
    "assets/js/mp3-worker.js",
}
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")

app = Flask(__name__, static_folder=None)
TRUSTED_HOSTS = {
    "localhost",
    "127.0.0.1",
    "*.vercel.app",
    os.getenv("RENDER_EXTERNAL_HOSTNAME", "").strip(),
    os.getenv("VERCEL_URL", "").strip(),
}
TRUSTED_HOSTS.update(
    host.strip()
    for host in os.getenv("TRUSTED_HOSTS", "").split(",")
    if host.strip()
)
app.config["TRUSTED_HOSTS"] = [
    host
    for host in TRUSTED_HOSTS
    if host and "*" not in host
]
app.config["TRUSTED_HOSTS"].append(
    os.getenv("VERCEL_PROJECT_PRODUCTION_URL", "mp3converte.vercel.app").strip()
)
app.config["TRUSTED_HOSTS"].append(
    os.getenv("RENDER_EXTERNAL_HOSTNAME", "mp3converte.onrender.com").strip()
)
app.config["TRUSTED_HOSTS"] = [host for host in app.config["TRUSTED_HOSTS"] if host]
app.config["MAX_CONTENT_LENGTH"] = 4096


@app.before_request
def handle_api_preflight():
    if request.path.startswith("/api/") and request.method != "OPTIONS":
        now = time.monotonic()
        bucket = RATE_LIMIT_BUCKETS[request.remote_addr or "unknown"]
        with RATE_LIMIT_LOCK:
            while bucket and now - bucket[0] > RATE_LIMIT_WINDOW_SECONDS:
                bucket.popleft()
            if len(bucket) >= RATE_LIMIT_MAX_REQUESTS:
                return jsonify(error="Muitas requisições. Tente novamente em instantes."), 429
            bucket.append(now)
    if request.method == "OPTIONS" and request.path.startswith("/api/"):
        return jsonify(), 204


@app.after_request
def add_cors_headers(response):
    origin = request.headers.get("Origin", "").rstrip("/")
    if origin and origin in CORS_ORIGINS:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        response.headers["Vary"] = "Origin"
    return response


def validate_public_url(value):
    parsed = urlparse(value)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise UserError("Use apenas um link HTTP ou HTTPS válido.")

    try:
        addresses = socket.getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as err:
        raise UserError("Não foi possível localizar esse arquivo.") from err

    for family, _, _, _, sockaddr in addresses:
        if family not in (socket.AF_INET, socket.AF_INET6):
            continue
        address = ipaddress.ip_address(sockaddr[0])
        if address.is_private or address.is_loopback or address.is_link_local or address.is_reserved or address.is_multicast:
            raise UserError("Links locais ou privados não são permitidos.")
    return parsed


def fetch_direct_media(value):
    current = value
    for _ in range(5):
        parsed = validate_public_url(current)
        upstream = requests.get(
            current,
            stream=True,
            timeout=(10, 60),
            allow_redirects=False,
            headers={"User-Agent": "Mozilla/5.0"},
        )
        if upstream.is_redirect:
            location = upstream.headers.get("Location")
            upstream.close()
            if not location:
                raise UserError("Redirecionamento inválido.")
            current = requests.compat.urljoin(current, location)
            continue
        upstream.raise_for_status()

        content_type = upstream.headers.get("Content-Type", "").lower()
        if "text/html" in content_type or "application/json" in content_type:
            upstream.close()
            raise UserError("Esse link retorna uma página web, não um arquivo direto.")

        size = int(upstream.headers.get("Content-Length") or 0)
        if size > MAX_FILESIZE_MB * 1024 * 1024:
            upstream.close()
            raise UserError(f"O arquivo excede o limite de {MAX_FILESIZE_MB} MB.")

        return upstream, content_type.split(";")[0] or "application/octet-stream", parsed.path.rsplit("/", 1)[-1]

    raise UserError("O link fez muitos redirecionamentos.")


@app.post("/api/search")
def search():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Requisição inválida."), 400

    query = str(data.get("query", "")).strip()
    if not 2 <= len(query) <= 100:
        return jsonify(error="Informe uma busca de 2 a 100 caracteres."), 400

    options = youtube_options()
    options.update({
        "extract_flat": "in_playlist",
        "skip_download": True,
    })

    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            payload = ydl.extract_info(f"ytsearch8:{query}", download=False)
        entries = payload.get("entries") or []
        results = []
        for entry in entries[:8]:
            if not entry:
                continue
            video_id = str(entry.get("id") or "")
            if not VIDEO_ID.fullmatch(video_id):
                continue
            duration = entry.get("duration")
            live_status = str(entry.get("live_status") or entry.get("liveStatus") or "")
            thumbnails = entry.get("thumbnails") or []
            thumbnail = next(
                (
                    item.get("url")
                    for item in reversed(thumbnails)
                    if isinstance(item, dict) and isinstance(item.get("url"), str)
                ),
                "",
            )
            unavailable = (
                bool(entry.get("is_live"))
                or live_status in {"is_live", "is_upcoming"}
                or (isinstance(duration, (int, float)) and duration > MAX_DURATION_SECONDS)
            )
            results.append({
                "id": video_id,
                "title": str(entry.get("title") or ""),
                "channel": str(entry.get("channel") or entry.get("uploader") or ""),
                "duration": duration if isinstance(duration, (int, float)) else None,
                "live": bool(entry.get("is_live")) or live_status == "is_live",
                "unavailable": unavailable,
                "thumbnail": thumbnail,
                "url": f"https://www.youtube.com/watch?v={video_id}",
            })
        return jsonify(results=results)
    except yt_dlp.utils.DownloadError as err:
        app.logger.warning("yt-dlp search: %s", err)
        return jsonify(error="Não foi possível buscar no YouTube. Tente novamente."), 502


@app.post("/api/media")
def media_proxy():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Requisição inválida."), 400
    try:
        upstream, content_type, filename = fetch_direct_media(str(data.get("url", "")))
        response = Response(
            upstream.iter_content(1024 * 1024),
            status=200,
            mimetype=content_type,
            direct_passthrough=True,
        )
        response.call_on_close(upstream.close)
        response.headers["X-Media-Title"] = quote(filename[:80])
        return response
    except UserError as err:
        return jsonify(error=str(err)), 400
    except requests.RequestException as err:
        app.logger.warning("download direto: %s", err)
        return jsonify(error="Não foi possível baixar esse arquivo."), 502


class UserError(Exception):
    pass


def extract_video_id(url):
    """Aceita somente links de um vídeo do YouTube e devolve o ID."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().rstrip(".")
    host = re.sub(r"^(www|m|music)\.", "", host)
    parts = [p for p in parsed.path.split("/") if p]
    candidate = ""

    if parsed.scheme in ("http", "https"):
        if host == "youtu.be" and parts:
            candidate = parts[0]
        elif host in ("youtube.com", "youtube-nocookie.com"):
            if parts == ["watch"]:
                candidate = parse_qs(parsed.query).get("v", [""])[0]
            elif len(parts) == 2 and parts[0] in ("shorts", "embed", "live"):
                candidate = parts[1]

    if not VIDEO_ID.fullmatch(candidate):
        raise UserError("Cole o link de um único vídeo do YouTube.")
    return candidate


def download_audio(video_id, folder):
    options = youtube_options()
    options.update({
        "format": "bestaudio",
        "postprocessors": [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": "mp3",
            "preferredquality": "0",
        }],
        "outtmpl": os.path.join(folder, "%(id)s.%(ext)s"),
        "allowed_extractors": ["^youtube$"],
        "max_filesize": MAX_FILESIZE_MB * 1024 * 1024,
    })

    with yt_dlp.YoutubeDL(options) as ydl:
        info = ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
        if info.get("is_live"):
            raise UserError("Transmissões ao vivo não são aceitas.")
        if (info.get("duration") or 0) > MAX_DURATION_SECONDS:
            raise UserError(f"O vídeo passa do limite de {MAX_DURATION_SECONDS // 60} minutos.")
        ydl.process_ie_result(info, download=True)

    files = [p for p in Path(folder).iterdir() if p.suffix == ".mp3"]
    if not files:
        raise UserError(f"Nenhum áudio baixado. O limite de tamanho é {MAX_FILESIZE_MB} MB.")
    return files[0], info.get("title") or video_id


@app.post("/api/youtube")
def youtube():
    # Exigir JSON impede que outros sites disparem downloads via formulário.
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Requisição inválida."), 400

    folder = None
    try:
        video_id = extract_video_id(str(data.get("url", "")))
        folder = tempfile.mkdtemp(prefix="mp3-convert-")
        path, title = download_audio(video_id, folder)
        response = send_file(path, mimetype="audio/mpeg", download_name=f"{title}.mp3")
        response.call_on_close(lambda: shutil.rmtree(folder, ignore_errors=True))
        response.headers["X-Media-Title"] = quote(title[:80])
        return response
    except UserError as err:
        if folder:
            shutil.rmtree(folder, ignore_errors=True)
        return jsonify(error=str(err)), 400
    except yt_dlp.utils.DownloadError as err:
        if folder:
            shutil.rmtree(folder, ignore_errors=True)
        app.logger.warning("yt-dlp: %s", err)
        message = " ".join(str(err).split())
        return jsonify(error=f"O YouTube não liberou esse vídeo: {message[:500]}"), 502
    except Exception:
        if folder:
            shutil.rmtree(folder, ignore_errors=True)
        app.logger.exception("Erro interno ao processar YouTube")
        return jsonify(error="Não foi possível processar esse vídeo."), 500


@app.get("/api/health")
def health():
    ffmpeg = shutil.which("ffmpeg") or imageio_ffmpeg.get_ffmpeg_exe()
    return jsonify(
        status="ok",
        ffmpeg=bool(ffmpeg),
        ffmpeg_path=ffmpeg,
        yt_dlp=yt_dlp.version.__version__,
    )


@app.get("/")
@app.get("/<path:name>")
def static_files(name="index.html"):
    if name not in PUBLIC_FILES:
        return "Não encontrado", 404
    return send_from_directory(FRONTEND_DIR, name)


if __name__ == "__main__":
    from waitress import serve

    print(f"Abra http://localhost:{PORT}")
    serve(app, host=HOST, port=PORT)
