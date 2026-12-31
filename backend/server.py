"""Servidor local: entrega o front-end e extrai o áudio de vídeos do YouTube."""
import io
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

import yt_dlp
from dotenv import load_dotenv
from flask import Flask, jsonify, request, send_file, send_from_directory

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
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
}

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
app.config["TRUSTED_HOSTS"] = [
    host
    for host in (
        "localhost",
        "127.0.0.1",
        os.getenv("RENDER_EXTERNAL_HOSTNAME", "").strip(),
    )
    if host
]
app.config["MAX_CONTENT_LENGTH"] = 4096


@app.before_request
def handle_api_preflight():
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
    options = {
        "format": "bestaudio",
        "postprocessors": [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": "mp3",
            "preferredquality": "0",
        }],
        "outtmpl": os.path.join(folder, "%(id)s.%(ext)s"),
        "noplaylist": True,
        "allowed_extractors": ["^youtube$"],
        "max_filesize": MAX_FILESIZE_MB * 1024 * 1024,
        "quiet": True,
        "noprogress": True,
    }
    if YTDLP_PROXY:
        options["proxy"] = YTDLP_PROXY
    if YTDLP_COOKIES_FILE:
        options["cookiefile"] = YTDLP_COOKIES_FILE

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

    try:
        video_id = extract_video_id(str(data.get("url", "")))
        with tempfile.TemporaryDirectory() as folder:
            path, title = download_audio(video_id, folder)
            audio = io.BytesIO(path.read_bytes())
            mime = "audio/mpeg"
    except UserError as err:
        return jsonify(error=str(err)), 400
    except yt_dlp.utils.DownloadError as err:
        app.logger.warning("yt-dlp: %s", err)
        return jsonify(error="O YouTube não liberou esse vídeo. Veja o erro no terminal."), 502

    response = send_file(audio, mimetype=mime)
    response.content_length = audio.getbuffer().nbytes
    response.headers["X-Media-Title"] = quote(title[:80])
    return response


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
