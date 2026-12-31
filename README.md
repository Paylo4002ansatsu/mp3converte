# MP3 Convert

O frontend é publicado no GitHub Pages. O backend Python deve ser executado em um serviço externo.

## Backend no Render

1. Abra a página de criação de Blueprint do Render:
   https://dashboard.render.com/blueprint/new?repo=https://github.com/Paylo4002ansatsu/mp3converte
2. Autorize o repositório e crie o serviço `mp3converte-api`.
3. Copie a URL pública gerada pelo Render, por exemplo `https://mp3converte-api.onrender.com`.
4. Edite `frontend/index.html` e coloque essa URL em `meta name="api-base-url"`.
5. Faça commit e push na branch `main`; o GitHub Pages será atualizado automaticamente.

O arquivo `render.yaml` já configura Docker, porta, health check e CORS para o GitHub Pages deste repositório.
