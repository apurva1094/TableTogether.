# TableTogether project review — OpenStreetMap edition

## Stack

- Frontend: React 18, Vite, Tailwind CSS and Lucide icons.
- Backend: Node.js, Express, Mongoose and JWT authentication.
- Database: MongoDB.
- Restaurant discovery: OpenStreetMap Nominatim (typed-area geocoding) and Overpass API (nearby mapped food venues).
- Optional AI: Google Gemini API for shortlist ranking, group summary, trade-offs and explanations.

## Main workflows retained

- Register and sign in.
- Create a dining group and join with an invite code.
- Save each member's location and food preferences.
- Analyze the group and display nearby OSM restaurant listings.
- Group chat, one active poll and member voting.

## Restaurant-analysis behavior

- Each submitted member contributes a detected coordinate or a typed area. Typed areas are geocoded through Nominatim.
- The backend queries mapped restaurants, cafes, fast-food venues and food courts within approximately 12 km of up to five unique group locations.
- Results are deduplicated by OpenStreetMap element ID and sorted using mapped cuisine/category matches and distance.
- Gemini, when configured, receives only the returned candidate facts and group preferences. It is instructed not to invent venue facts.
- OSM data coverage varies. Ratings, review counts, exact prices, menus, dietary suitability, opening status and table availability are not assumed. Unverified must-have preferences are disclosed.

## Configuration and limitations

- `server/.env` is intentionally not included. Create it from `server/.env.example`; configure MongoDB URI and JWT secret. Gemini is optional.
- No Google Places key or billing setup is required.
- Nominatim and Overpass are public services with usage policies, rate limits and occasional outages. This project keeps area lookups sequential and searches a bounded number of locations; do not use it for high-volume automated queries.
- End-to-end behavior still depends on the user's own MongoDB connection, Gemini key/model (if used), browser location permissions and external OSM service availability.
- Chat uses five-second polling. The poll implementation supports one active poll per group.
