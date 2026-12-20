# TableTogether

**Different tastes. One table.**

TableTogether helps a group of friends choose one restaurant. Everyone shares their own tastes, budget and location, the app finds and ranks nearby restaurants for the whole group, and a poll picks the winner automatically.

**Live app:** https://tabletogether-client-git-main-apurvas-projects-f10422b3.vercel.app
**Backend API:** https://tabletogether-lqcg.onrender.com

> The backend runs on a free Render plan, so the first request after a quiet period can take up to a minute.

---

## Screenshots

| Home | Group session |
|------|---------------|
| ![Home](home.png) | ![Group session](group.png) |

| Preferences | Group results |
|-------------|---------------|
| ![Preferences](preferences.png) | ![Results](results.png) |

**Voting poll**

![Voting poll](chat-poll.png)

---

## The problem

Choosing where to eat as a group is slow and frustrating. Friends have different cuisines, diets, budgets and locations, so chats drag on, the loudest voice wins, and someone is always unhappy with the result.

## The solution

TableTogether collects everyone's preferences, ranks nearby restaurants against all of them, and lets the group vote. The poll closes by itself when everyone has voted, so the decision is fair and quick.

---

## Features

- **Accounts:** register and sign in with email and password.
- **Dining sessions:** create a session with an occasion, meal and time, and share an invite code.
- **Individual preferences:** location, cuisines, dietary needs, budget, restaurant type, ambience extras, and a priority level (Must-have, Preferred, Flexible) for each choice.
- **Group analysis:** nearby restaurants are scored against every member and ranked by group fit, with a fit bar for each person.
- **AI explanations:** Gemini writes a short summary and a "why it fits" line for each result. If the AI is unavailable, results are still ranked.
- **Automatic voting poll:** members pick favourites, the poll is created for them, and it finalizes when everyone has voted.
- **Tiebreaker:** a tie starts a revote between the tied restaurants. If it is still tied, the organizer chooses.
- **Group chat:** built into each session.
- **Live updates:** the page refreshes every 5 seconds, so chat, picks and votes appear without reloading.

---

## How it works

1. **Join:** one person creates a session and shares the invite code.
2. **Share tastes:** every member saves their preferences and location.
3. **Analyze group:** the app shows 3 restaurants for 2 members, or 4 for 3 or more.
4. **Pick:** each member picks at least 2 restaurants. Picks are merged and duplicates appear once.
5. **Vote:** the poll is created automatically. When every member has voted, it closes and the restaurant with the most votes wins.

**Poll rules**

- The server decides when everyone has picked and voted, not the browser, so simultaneous votes cannot break it.
- A tie starts a tiebreaker round. If it is still tied, the organizer picks one of the tied restaurants.
- Votes cannot be changed after the result.
- The organizer can use **Start voting now**, **Close voting now** or **Start over** if someone never responds.

---

## Tech stack

| Layer | Technology |
|-------|------------|
| Frontend | React, Vite, Tailwind CSS, lucide-react |
| Backend | Node.js, Express |
| Database | MongoDB Atlas with Mongoose |
| Authentication | bcryptjs (password hashing), JSON Web Tokens |
| Protection | express-rate-limit, server-side validation |
| Restaurant data | OpenStreetMap (Overpass API) |
| Area search | Geoapify |
| AI | Google Gemini API |
| Hosting | Vercel (frontend), Render (backend), MongoDB Atlas (database) |

## Architecture

```
Browser (React on Vercel)
        |  fetch + login token (JWT)
        v
Express API (Render)
   |-- MongoDB Atlas: users, groups, members, chat, polls
   |-- OpenStreetMap / Overpass: restaurant listings
   |-- Geoapify: area search
   '-- Gemini: AI explanations
```

## Project structure

```
client/                    React website
  src/App.jsx              pages and main logic
  src/api.js               helper that calls the backend
  src/PollPanel.jsx        picks, voting, tiebreaker and winner
  src/style.css            styling
server/                    Node + Express backend
  src/index.js             app setup and middleware
  src/models.js            database schemas
  src/routes/auth.js       register and login
  src/routes/groups.js     groups, preferences, chat, picks and poll
  src/middleware/auth.js   JWT check
  src/services/            restaurant search, scoring, analysis, Gemini
  scripts/check.mjs        setup checker
CHECK_SETUP.bat            tests keys, database and APIs
START_TABLETOGETHER.bat    runs the app locally on Windows
```

---

## Getting started

### Requirements

- Node.js 18 or newer
- A free MongoDB Atlas database
- A Gemini API key and a Geoapify API key

### 1. Clone and install

```bash
git clone https://github.com/apurva1094/TableTogether.
cd TableTogether
cd server && npm install
cd ../client && npm install
```

### 2. Add environment variables

Copy `server/.env.example` to `server/.env` and fill in the values.

| Variable | Purpose |
|----------|---------|
| `MONGODB_URI` | MongoDB Atlas connection string |
| `JWT_SECRET` | long random text used to sign login tokens |
| `GEMINI_API_KEY` | Gemini API key (AI explanations are optional) |
| `GEMINI_MODEL` | Gemini model name, for example `gemini-2.5-flash` |
| Geoapify key | exact variable name is in `server/.env.example` |

Never commit `server/.env`. Only `.env.example` belongs in the repository.

### 3. Check the setup (optional)

```bash
cd server
npm run check
```

Every line should say PASS.

### 4. Run it

**Windows:** double-click `START_TABLETOGETHER.bat`, or run `.\START_TABLETOGETHER.bat` in PowerShell.

**Manually, in two terminals:**

```bash
# terminal 1
cd server
npm run dev

# terminal 2
cd client
npm run dev
```

Open the address that Vite prints, usually `http://localhost:5173`.

---

## Deployment

- **Backend (Render):** build command `npm install`, start command `npm start`, root directory `server`. Add the same environment variables as `.env` in the Render dashboard. The server sets `trust proxy` so rate limiting works behind Render.
- **Frontend (Vercel):** root directory `client`. Add `VITE_API_URL` set to `https://<your-render-app>.onrender.com/api`, then redeploy, because Vite reads it at build time.
- **Database (MongoDB Atlas):** allow Render in Network Access.

## API overview

| Method | Route | Purpose |
|--------|-------|---------|
| POST | `/auth/register`, `/auth/login` | create an account, sign in |
| GET, POST | `/groups` | list or create sessions |
| POST | `/groups/join` | join with an invite code |
| GET, DELETE | `/groups/:id` | open or delete a session |
| POST | `/groups/:id/preferences` | save my preferences |
| GET | `/groups/:id/recommendations` | ranked restaurants |
| GET, POST | `/groups/:id/messages` | group chat |
| POST | `/groups/:id/selections` | submit my restaurant picks |
| POST | `/groups/:id/poll/vote` | vote or change my vote |
| POST | `/groups/:id/poll/start`, `close`, `decide`, `reset` | organizer controls |

All group routes need a valid login token.

## Security

- Passwords are hashed with bcrypt and never stored in plain text.
- Login uses signed JWTs that expire after 7 days.
- Every group route checks that the user is a member. Only the creator can delete a session or control the poll.
- Email format, names, list sizes and message length are validated on the server.
- Secrets live in environment variables and are not committed.

## Known limitations

- OpenStreetMap does not provide ratings or prices, so none are shown. Opening hours and cuisine tags depend on how well a place is mapped.
- Updates use 5-second polling instead of websockets.
- There is no email verification or password reset yet.

## Future improvements

- Real-time updates with websockets
- Ratings and prices from a richer data source
- Email verification and password reset
- Table reservations and calendar invites

---

## Data credit

Restaurant data is from OpenStreetMap, © OpenStreetMap contributors.

## Author

Built by [apurva1094](https://github.com/apurva1094).
