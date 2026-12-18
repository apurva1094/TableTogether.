<img width="1872" height="1012" alt="image" src="https://github.com/user-attachments/assets/0a16f94d-5264-420c-8703-04e6cd3e3aa2" /># TableTogether

**Different tastes. One table.**

TableTogether is a group dining web app. Friends join a group, each person saves their own food preferences and location, and the app finds restaurants that work for everyone, ranked by how well they fit each member and how far everyone has to travel.

Built with React, Vite, Tailwind CSS, Express and MongoDB. Restaurant data comes from OpenStreetMap, with optional Google Gemini explanations.

## Features

- Register and sign in (JWT authentication)
- Create a dining group and invite friends with a code; see all your sessions on the home page
- Each member saves cuisines, dietary needs, restaurant type, ambience, budget, priorities (Must-have / Preferred / Flexible) and a location (browser detection or typed area)
- **Analyze group**: ranked restaurants with a per-member fit score, distances, directions and links
- Optional Gemini summary, trade-offs and explanations
- Free fallback: if OpenStreetMap is busy, Gemini with Google Search suggests real places (clearly labelled as unverified)
- Group chat, and a restaurant poll you can create straight from the results

## How Analyze group works

1. Member locations are resolved (detected coordinates, or typed areas via Nominatim).
2. Nearby restaurants, cafes, fast food and food courts are fetched from OpenStreetMap (Overpass API). The search starts at 3 km and widens to 8 then 15 km only if few places are found. It retries and uses mirror servers when the main server is busy.
3. Each member's preferences are compared with the venue's OpenStreetMap tags and marked **confirmed**, **not a match** or **unverified**.
4. The group score combines average member fit, the least-satisfied member, and average and farthest travel distance. A venue that contradicts someone's must-have is ranked lower.
5. If a Gemini key is set, Gemini re-ranks and explains only the venues found. It is told not to invent facts.

Ratings, prices, menus and opening status are not reliably available from OpenStreetMap, so the app never fabricates them.

## Tech stack

| Part | Technology |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS, Lucide icons |
| Backend | Node.js, Express, Mongoose, JWT, Helmet, rate limiting |
| Database | MongoDB (local or Atlas) |
| Data | OpenStreetMap Nominatim and Overpass |
| AI (optional) | Google Gemini API |

## Requirements

- Node.js 18 or newer (20+ recommended)
- A MongoDB connection string (MongoDB Atlas free tier works)
- A Gemini API key (optional)

## Setup

### Windows quick start
1. Create `server/.env` from `server/.env.example` (see below).
2. Double-click `SETUP_WINDOWS.bat` to install packages.
3. Double-click `CHECK_SETUP.bat`. It tests MongoDB, area search, restaurant search and Gemini, and says what to fix.
4. Double-click `START_TABLETOGETHER.bat`, then open http://localhost:5173.

### Manual
```bash
# terminal 1
cd server
npm install
npm run dev

# terminal 2
cd client
npm install
npm run dev
```
Open http://localhost:5173. API health check: http://localhost:5000/api/health

### Environment variables (`server/.env`)

```env
PORT=5000
MONGODB_URI=your_mongodb_connection_string
JWT_SECRET=a_long_random_secret
CLIENT_ORIGIN=http://localhost:5173
GEMINI_API_KEY=            # optional
GEMINI_MODEL=gemini-2.5-flash
GEOCODE_COUNTRYCODES=in    # optional: limit typed-area search to a country
```
Never commit `.env`. It is already in `.gitignore`.

## Try it

1. Register and create a group.
2. In a private window, register a second user and join with the invite code.
3. Each user clicks **Add my preferences**, chooses options, adds a location, and saves.
4. Click **Analyze group**. The first run can take up to 30 seconds.
5. Tick restaurants and click **Create poll**, then vote.

## Scripts

| Command | What it does |
|---|---|
| `cd server && npm run dev` | Start the API with auto-reload |
| `cd server && npm run check` | Test MongoDB, OpenStreetMap and Gemini connections |
| `cd server && npm test` | Run backend tests (no database or internet needed) |
| `cd client && npm run dev` | Start the frontend |
| `cd client && npm run build` | Production build |

## Project structure

```
client/src/          React app (App.jsx, api.js, style.css)
server/src/
  index.js           Express app, rate limit, error handling
  models.js          Mongoose models (User, Group)
  routes/            auth.js, groups.js (groups, preferences, analysis, chat, poll)
  services/          osm.js, scoring.js, gemini.js, analysis.js
server/test/         Backend tests
server/scripts/      check.mjs (setup self-check)
```

## 📸 Screenshots

### Home Page
![Home Page](home.png)

### Group Page
![Group Page](group.png)

### Preferences Page
![Preferences Page](preferences.png)

### Chat and Poll Page
![Chat and Poll Page](chat-poll.png)

### Restaurant Recommendations
![Restaurant Recommendations](recommendations-result.png)

## Troubleshooting

- Backend exits immediately: `server/.env` is missing or `MONGODB_URI` / `JWT_SECRET` is not set.
- MongoDB fails to connect: in Atlas, add your IP under Network Access and check the URI and password.
- "OpenStreetMap is busy": the app retries automatically. With a Gemini key it falls back to AI web search. Otherwise wait a minute and retry.
- No results: use a more specific locality or "Detect my location". OpenStreetMap coverage varies by area.
- Gemini notes missing: check the key and model name; results still work without Gemini.
- Location detection needs `localhost` or HTTPS and browser permission.

Map data © OpenStreetMap contributors (https://www.openstreetmap.org/copyright). Nominatim and Overpass are free public services with usage policies; do not use this project for high-volume automated queries.

## Limitations

- Chat refreshes by polling every five seconds.
- One active poll per group.
- Restaurant details depend on what OpenStreetMap contributors have mapped.
