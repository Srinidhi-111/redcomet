# Putting RedComet online

## Server (Render)
| Setting | Value |
|---|---|
| Language | Python 3 |
| Branch | main |
| Root Directory | backend |
| Build Command | pip install -r requirements.txt |
| Start Command | uvicorn main:app --host 0.0.0.0 --port $PORT |
| Instance Type | Free |

Environment variables: SUPABASE_URL, SUPABASE_SECRET_KEY (copy from backend/.env), and later ALLOWED_ORIGINS (the Vercel address).

## Website (Vercel)
Root Directory: frontend. Framework: Vite.
Environment variable: VITE_API_URL = the Render address.

Never put the secret key in Vercel or in any file that goes to GitHub.
The free server sleeps after 15 minutes without visitors; open it a minute before a demo.
