// Servidor local: entrega o front-end e extrai o áudio de vídeos do YouTube.
const HOST = Deno.env.get("HOST") || "127.0.0.1";
const PORT = Number(Deno.env.get("PORT") || 8000);
const MAX_DURATION = Number(Deno.env.get("MAX_DURATION_SECONDS") || 1800);
const MAX_MB = Number(Deno.env.get("MAX_FILESIZE_MB") || 200);
const YTDLP = Deno.env.get("YTDLP_PATH") || "yt-dlp";
const PROXY = Deno.env.get("YTDLP_PROXY")?.trim();
const COOKIES = Deno.env.get("YTDLP_COOKIES_FILE")?.trim();
const FRONTEND_DIR = new URL("../frontend/", import.meta.url);

// Só estes arquivos são públicos: o .env nunca é servido.
const PUBLIC_FILES: Record<string, string> = {
  "index.html": "text/html; charset=utf-8",
  "privacidade.html": "text/html; charset=utf-8",
  "ads.txt": "text/plain; charset=utf-8",
  "assets/css/style.css": "text/css; charset=utf-8",
  "assets/js/app.js": "text/javascript; charset=utf-8",
  "assets/js/melhorias.js": "text/javascript; charset=utf-8",
  "assets/js/cookies.js": "text/javascript; charset=utf-8",
  "assets/js/mp3-worker.js": "text/javascript; charset=utf-8",
};

class UserError extends Error {}

const fail = (error: string, status: number) => Response.json({ error }, { status });

function extractVideoId(value: string): string {
  const url = URL.parse(value);
  const host = url?.hostname.replace(/\.$/, "").replace(/^(www|m|music)\./, "");
  const parts = url?.pathname.split("/").filter(Boolean) ?? [];
  let id = "";
  if (url && /^https?:$/.test(url.protocol)) {
    if (host === "youtu.be") id = parts[0] ?? "";
    else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (parts.join("/") === "watch") id = url.searchParams.get("v") ?? "";
      else if (parts.length === 2 && ["shorts", "embed", "live"].includes(parts[0])) id = parts[1];
    }
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new UserError("Cole o link de um único vídeo do YouTube.");
  return id;
}

async function ytdlp(args: string[], extractor = "^youtube$"): Promise<string> {
  const base = ["--ignore-config", "--no-playlist", "--use-extractors", extractor, "--no-progress"];
  if (PROXY) base.push("--proxy", PROXY);
  if (COOKIES) base.push("--cookies", COOKIES);
  const out = await new Deno.Command(YTDLP, { args: [...base, ...args] }).output();
  const text = new TextDecoder();
  if (!out.success) {
    console.warn(text.decode(out.stderr));
    throw new Error("yt-dlp");
  }
  return text.decode(out.stdout);
}

async function search(req: Request): Promise<Response> {
  if (!req.headers.get("content-type")?.startsWith("application/json") ||
      Number(req.headers.get("content-length") ?? Infinity) > 4096) {
    return fail("Requisição inválida.", 400);
  }
  const data = await req.json().catch(() => null);
  const query = String(data?.query ?? "").trim();
  if (query.length < 2 || query.length > 100) {
    return fail("Informe uma busca de 2 a 100 caracteres.", 400);
  }
  try {
    const payload = JSON.parse(await ytdlp(
      ["--flat-playlist", "--dump-single-json", `ytsearch8:${query}`],
      "youtube:search",
    ));
    const entries = Array.isArray(payload.entries) ? payload.entries.slice(0, 8) : [];
    const results = entries.map((entry: Record<string, unknown>) => {
      const duration = typeof entry.duration === "number" ? entry.duration : null;
      const liveStatus = String(entry.live_status ?? entry.liveStatus ?? "");
      const thumbnails = Array.isArray(entry.thumbnails)
        ? entry.thumbnails as Array<Record<string, unknown>>
        : [];
      const thumbnail = [...thumbnails].reverse().find((item) =>
        typeof item.url === "string"
      )?.url;
      return {
        id: String(entry.id ?? ""),
        title: String(entry.title ?? ""),
        channel: String(entry.channel ?? entry.uploader ?? ""),
        duration,
        live: Boolean(entry.is_live) || liveStatus === "is_live",
        unavailable: Boolean(entry.is_live) || liveStatus === "is_live" ||
          liveStatus === "is_upcoming" || (duration !== null && duration > MAX_DURATION),
        thumbnail: typeof thumbnail === "string" ? thumbnail : "",
        url: `https://www.youtube.com/watch?v=${String(entry.id ?? "")}`,
      };
    }).filter((entry: { id: string }) => /^[A-Za-z0-9_-]{11}$/.test(entry.id));
    return Response.json({ results });
  } catch (err) {
    console.warn(err);
    return fail("Não foi possível buscar no YouTube. Tente novamente.", 502);
  }
}

async function youtube(req: Request): Promise<Response> {
  // Exigir JSON impede que outros sites disparem downloads via formulário.
  if (!req.headers.get("content-type")?.startsWith("application/json") ||
      Number(req.headers.get("content-length") ?? Infinity) > 4096) {
    return fail("Requisição inválida.", 400);
  }
  const data = await req.json().catch(() => null);
  let folder = "";
  try {
    const id = extractVideoId(String(data?.url ?? ""));
    folder = await Deno.makeTempDir();
    const info = JSON.parse(await ytdlp(["-J", `https://www.youtube.com/watch?v=${id}`]));
    if (info.is_live) throw new UserError("Transmissões ao vivo não são aceitas.");
    if ((info.duration ?? 0) > MAX_DURATION) {
      throw new UserError(`O vídeo passa do limite de ${Math.floor(MAX_DURATION / 60)} minutos.`);
    }
    await ytdlp([
      "-f", "bestaudio",
      "--extract-audio",
      "--audio-format", "mp3",
      "--audio-quality", "0",
      "--max-filesize", `${MAX_MB}M`,
      "-o", `${folder}/%(id)s.%(ext)s`,
      `https://www.youtube.com/watch?v=${id}`,
    ]);
    for await (const file of Deno.readDir(folder)) {
      const ext = file.name.split(".").pop();
      if (ext !== "mp3") continue;
      return new Response(await Deno.readFile(`${folder}/${file.name}`), {
        headers: {
          "content-type": "audio/mpeg",
          "x-media-title": encodeURIComponent(Array.from(String(info.title || id)).slice(0, 80).join("")),
        },
      });
    }
    throw new UserError(`Nenhum áudio baixado. O limite de tamanho é ${MAX_MB} MB.`);
  } catch (err) {
    if (err instanceof UserError) return fail(err.message, 400);
    console.warn(err);
    return fail("O YouTube não liberou esse vídeo. Veja o erro no terminal.", 502);
  } finally {
    if (folder) await Deno.remove(folder, { recursive: true });
  }
}

Deno.serve({ hostname: HOST, port: PORT }, async (req) => {
  const { hostname, pathname } = new URL(req.url);
  if (!["localhost", "127.0.0.1"].includes(hostname)) return fail("Host não permitido.", 400);
  if (req.method === "POST" && pathname === "/api/youtube") return await youtube(req);
  if (req.method === "POST" && pathname === "/api/search") return await search(req);
  const name = pathname.slice(1) || "index.html";
  if (req.method !== "GET" || !Object.hasOwn(PUBLIC_FILES, name)) {
    return new Response("Não encontrado", { status: 404 });
  }
  return new Response(await Deno.readFile(new URL(name, FRONTEND_DIR)), {
    headers: { "content-type": PUBLIC_FILES[name] },
  });
});
