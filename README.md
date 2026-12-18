# TableTogether

**Different tastes. One table.**

A group dining coordination app built with React, Vite, Express and MongoDB.

## Included features

- User registration and login with JWT authentication.
- Create dining groups and invite members with a code.
- Individual member preferences: location, cuisines, dietary preferences, budget, restaurant types, extras and priorities.
- Location search by browser geolocation or typed locality/area.
- Restaurant discovery from OpenStreetMap using Nominatim for area lookup and Overpass API for nearby mapped restaurants.
- Preference-based shortlist scoring and optional Gemini-generated group summary, trade-offs and restaurant explanations.
- Group chat and a shared restaurant poll with voting.

## Data-source notes

- Restaurant listings come from OpenStreetMap contributors through public Nominatim and Overpass services. These services are free to access but have usage policies, rate limits and occasional availability constraints. Do not send high-volume or automated bulk traffic.
- OpenStreetMap data may be incomplete. Ratings, review counts, exact prices, menus, dietary suitability, opening status and table availability are not reliably supplied. The app does not fabricate those fields.
- Area search uses Nominatim; detected coordinates can be used directly. Search is limited to a small number of group member locations per request.
- Gemini is optional. Without a Gemini key, the app still returns an OSM shortlist ranked by available cuisine/category tags and distance. With Gemini configured, it adds a summary, trade-offs and explanations based only on supplied listing data. Gemini is not allowed to invent restaurants or unsupported attributes.
- OpenStreetMap data attribution: © OpenStreetMap contributors (https://www.openstreetmap.org/copyright).
- Chat refreshes by polling every five seconds. One active poll is supported per group.

## Requirements

- Node.js 18 or newer (Node 20+ recommended).
- A MongoDB connection string (local MongoDB or MongoDB Atlas).
- A Gemini API key only if AI explanations are wanted.
- Internet access from the backend to the public OpenStreetMap services and Google Gemini API.

## Quick setup on Windows

1. Extract this ZIP into a new folder under Downloads.
2. Double-click `SETUP_WINDOWS.bat`. It will try to copy the existing private `.env` from `Downloads\TableTogether-repaired\tabletogether_work_revised\server\.env`, then install backend and frontend packages. If that old `.env` file is not found, the script opens a template that needs your MongoDB URI and JWT secret.
3. When setup finishes, double-click `START_TABLETOGETHER.bat`. It opens separate backend and frontend terminals and launches the browser.

The setup script never includes or publishes your `.env` in the ZIP.

## Configure the backend

1. Open `server` and copy `.env.example` to `.env`.
2. Set `MONGODB_URI` to your own MongoDB connection string.
3. Set `JWT_SECRET` to a long random secret.
4. Set `GEMINI_API_KEY` and `GEMINI_MODEL` if you want AI explanations. The model name must be enabled for your Gemini API key.
5. Do not share `.env`, passwords, database URLs or API keys.

Example `.env` (replace every placeholder):

```env
PORT=5000
MONGODB_URI=your_mongodb_connection_string
JWT_SECRET=your_long_random_secret
CLIENT_ORIGIN=http://localhost:5173
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
```

## Run locally

Open two terminal windows from the project root.

Backend (terminal 1):

```bash
cd server
npm install
npm run dev
```

Frontend (terminal 2):

```bash
cd client
npm install
npm run dev
```

Open http://localhost:5173. The backend health endpoint is http://localhost:5000/api/health.

## Basic end-to-end test

1. Register an account.
2. Create a dining group.
3. Open a private/incognito browser window and register a second account.
4. Join the group using its invite code.
5. Each member must submit their own preferences and a location (detected or typed).
6. Select **Analyze group**.
7. Confirm restaurant cards show names, mapped categories, distance and OpenStreetMap links. Ratings and prices should not appear as real values.
8. Test group chat, create a poll and vote.

## Troubleshooting

**First, double-click `CHECK_SETUP.bat`** (or run `npm run check` in `server`). It tests MongoDB, area search, restaurant search and Gemini, and tells you exactly what to fix.

See `ANALYZE_GROUP_FIXES.md` for how Analyze group works and the issues fixed in this version.

- Every member must save preferences **with a location** (detect or typed area) before Analyze group.
- Run `cd server && npm test` to check the analysis logic without a database.

- If the backend exits immediately, check that `server/.env` exists and `MONGODB_URI` and `JWT_SECRET` are set.
- If MongoDB fails, verify the connection string, network access rules and database credentials.
- If no restaurants appear, try a more specific locality or browser-detected location. OSM coverage varies by area.
- If OSM returns a temporary HTTP error, wait and retry; public Overpass services can be busy.
- If Gemini explanations are missing but restaurants appear, check the Gemini key, model name and API quota. Basic OSM recommendations do not require Gemini.
- Browser geolocation generally requires localhost or HTTPS and user permission.
