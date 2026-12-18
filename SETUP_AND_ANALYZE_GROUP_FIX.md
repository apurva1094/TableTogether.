# TableTogether setup and restaurant analysis

This project uses OpenStreetMap rather than Google Places. No Google Places API key or billing account is required.

1. Configure `server/.env` using `.env.example`. MongoDB URI and JWT secret are required. Gemini credentials are optional.
2. Start the backend with `cd server`, `npm install`, `npm run dev`.
3. Start the frontend in a second terminal with `cd client`, `npm install`, `npm run dev`.
4. Register or sign in, create a group, invite members and have each member save preferences with a detected or typed location.
5. Select Analyze group. The backend geocodes typed areas through Nominatim, queries nearby restaurant/cafe/fast-food/food-court features through Overpass, then returns mapped listings.
6. If Gemini is configured, it ranks and explains only the returned OSM candidates. Otherwise the backend uses tag matches and distance.

OpenStreetMap is community-maintained and may omit some businesses or details. It does not supply Google-style ratings, review counts or dependable prices. The app intentionally does not invent those values. Public Nominatim/Overpass endpoints have usage policies and may occasionally be unavailable.
