# Supernova Study Party

A space-themed study party game. Upload your notes, and the game turns them into prompts. A dying star is passed around the circle: answer before it collapses into a black hole, or lose a life.

No Claude account and no API keys needed. Everything runs on your own server and in the browser.

## What's inside

| File | What it does |
|---|---|
| `server.js` | The game server. It serves the game and runs the online rooms. Plain Node.js, nothing to install. |
| `public/index.html` | The game itself. |
| `public/studybot.js` | StudyBot, the offline engine that builds decks from notes and grades answers. |
| `public/netroom.js` | Connects players' browsers to the server for online rooms. |

## Run it on your laptop

1. Install Node.js 18 or newer from https://nodejs.org (one time).
2. Open a terminal in this folder and run:
   ```
   node server.js
   ```
   (or `npm start`)
3. Open http://localhost:3000.

The terminal also prints a "Friends on the same Wi-Fi" address, for example `http://192.168.1.23:3000`. Friends on the same network open that address, and everyone can play online with a room code. On some networks, like UBC's eduroam, devices can't reach each other. If that happens, use a hotspot or deploy the game online (below).

## Play over the internet (friends anywhere)

### Option A: quick link from your laptop (free, no account)

Your laptop stays the server. Cloudflare gives you a public `https://` link to it.

1. Install `cloudflared` (one time):
   - Windows: open Command Prompt and run `winget install --id Cloudflare.cloudflared`, then close and reopen Command Prompt.
   - Mac: `brew install cloudflared` (or download it from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).
2. Start the game as usual: `node server.js`, and leave that window open.
3. Open a **second** terminal and run:
   ```
   cloudflared tunnel --url http://localhost:3000
   ```
4. After a few seconds it prints a link like `https://random-words.trycloudflare.com`. Send that to friends. Everyone, including you, plays from that link.

The link works only while both windows are open and your laptop is awake, and you get a new link every time.

### Option B: permanent website (free, always the same link)

Any host that runs Node.js works. For example, on **Render**:

1. Make a free GitHub account and create a new repository. Click **uploading an existing file** and drag in everything from this folder (`server.js`, `package.json`, `README.md` and the `public` folder).
2. Make a free account on https://render.com, choose **New → Web Service**, and pick that repository.
3. Use the build command `npm install` and the start command `node server.js`. Render sets the port for you.
4. Share the `https://….onrender.com` link. It works even when your laptop is off.

Free Render servers fall asleep after about 15 minutes with no visitors, so the first visit after that takes 30–60 seconds to load.

## How online play works

- One player clicks **Online → Create a room** and shares the 4-character code. Others join with the code (2–12 players per room).
- The room creator's browser is the "host": it runs the game, picks the questions and grades the answers. The server only relays messages between players.
- If a player's connection drops, the game keeps trying to reconnect. A player who's gone for about 40 seconds is removed from the room.

## Notes

- Solo and pass & play also work without the server. Just open `public/index.html` in a browser. Uploading PDFs needs an internet connection the first time, because the game downloads its PDF reader (pdf.js) from cdnjs. Text notes and pasting always work offline.
- When the game is opened inside claude.ai, it also offers optional Claude features. When it's opened from this server, those features are hidden and never used.
