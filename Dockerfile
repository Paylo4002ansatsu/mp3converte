FROM python:3.12-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY config/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/server.py ./backend/server.py
COPY frontend/ ./frontend/
RUN useradd --system app
USER app
ENV HOST=0.0.0.0 XDG_CACHE_HOME=/tmp/.cache
EXPOSE 8000
CMD ["python", "backend/server.py"]
