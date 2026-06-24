# Performance Coach OS AI Backend

This is the secure backend path for real OpenAI responses.

## Why It Exists

The website must not contain the OpenAI API key. This backend keeps the key server-side and gives the web app one safe endpoint:

```text
POST /assistant
```

It also handles image reading for the assistant. The website can send image files as temporary Base64 attachments, and the backend forwards them to OpenAI for vision analysis.

## Setup

Detailed setup:

```text
SETUP.md
```

1. Copy `.env.example` to `.env`.
2. Put your OpenAI API key in `.env`.
3. Run the backend with Node:

```text
node server.js
```

It starts at:

```text
http://127.0.0.1:8787
```

## Health Check

Open:

```text
http://127.0.0.1:8787/health
```

You should see whether the OpenAI key is configured.

## Image Upload Notes

The current website limits image uploads to files under 4 MB.

Images are used for the current assistant message. The app only saves lightweight file metadata in captures, not the full image data.

Permanent image storage should be added later through Supabase Storage.

## Frontend Connection

The web app reads:

```text
performance-coach-web/backend-config.js
```

When `enabled` is `true`, questions can use this backend. If the backend is unavailable, the app falls back to local mock responses.

## Hosting On Render

This backend is prepared to run as a Render Web Service.

Use:

```text
Build Command: npm install
Start Command: npm start
Health Check Path: /health
```

Required private environment variables:

```text
OPENAI_API_KEY=your private OpenAI key
OPENAI_MODEL=gpt-5.4
OPENAI_MAX_OUTPUT_TOKENS=300
HOST=0.0.0.0
MAX_REQUEST_BYTES=8000000
ALLOWED_ORIGINS=https://aicoachingassistant.netlify.app
```

After Render gives you a public backend URL, the website should use:

```text
https://your-render-service.onrender.com/assistant
```
