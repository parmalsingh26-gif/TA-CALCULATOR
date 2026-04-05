# TA & Contingency Bill Automator

Web app for preparing **Travelling Allowance (TA)** and **contingency** bills: profile and journey data, PDF/Excel exports (including **Western Railway** journal layout), optional **Firebase** sign-in, **MongoDB** for settings and history, and **Gemini** for assisted flows where configured.

## Prerequisites

- **Node.js** 20 or newer

## Run locally

1. Install dependencies:

   ```bash
   npm install
   ```

2. Environment: copy `.env.example` to `.env.local` and fill in what you need (see `.env.example` for `GEMINI_API_KEY`, `MONGODB_URI`, `VITE_FIREBASE_*`, etc.). Do not commit secrets.

3. Start the dev server (Express + Vite):

   ```bash
   npm run dev
   ```

   Open the URL logged in the terminal (default base port is **3005**, or `PORT` from the environment).

## Scripts

| Command        | Description                    |
| -------------- | ------------------------------ |
| `npm run dev`  | Development server             |
| `npm start`    | Same entry as dev (production-style run) |
| `npm run build`| Vite production build (`dist/`) |
| `npm run preview` | Preview production build      |
| `npm run lint` | Typecheck (`tsc --noEmit`)   |

## Deploy

Use your host’s Node 20+ runtime. For **Render**, see `render.yaml` and set the same environment variables as in `.env.example` (including Firebase admin JSON for token verification where required).

## License

Private project unless you add an explicit license file.
