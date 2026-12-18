# Analyze Group: what was fixed

## Why it was failing
1. **Preferences could be saved with no location.** The area box was optional, so Analyze group then returned "No usable location". The error also showed at the top of the page while the Save button is at the bottom, so it looked like nothing happened. Now the form and the server both require a location, and the page scrolls to the message.
2. **The OpenStreetMap query was far too heavy.** It searched 12 km around every member for nodes, ways and relations. In a city like Mumbai that times out or gets refused by Overpass. Now it searches 3 km first, widens to 8 then 15 km only if few places are found, asks only for named venues, and has a result cap.
3. **No fallback when Overpass was busy.** It now has timeouts and automatically tries two mirror servers, then shows a clear "try again in a minute" message.
4. **The API rate limit was hit by chat polling.** The group page made 2 requests every 5 seconds, so the 300 request / 15 minute limit ran out and the plain-text reply broke the client ("Request failed"). Polling is now 1 request, pauses when the tab is hidden, the limit is higher, and the limit reply is JSON.
5. **Preferences were mostly ignored in ranking.** "Fast food", dietary choices, outdoor seating, accessibility and priorities never matched OpenStreetMap tags. Scoring is rewritten (see below).
6. **Gemini failures were silent.** The reason is now shown on the results page, and results still appear without Gemini.

## How ranking works now
Each member's choices are compared with the venue's OpenStreetMap tags and marked confirmed, not a match, or unverified. A venue's score combines the average member fit, the least-satisfied member, and the average and farthest travel distance. A venue that contradicts someone's must-have is demoted. Nothing is invented: ratings and prices stay empty and unverified must-haves are listed.

## Other improvements
- "Your dining sessions" list on the home page, and a refresh keeps you in your current group.
- Preferences form is pre-filled when you edit them.
- Results show per-member fit, directions, website, mapped hours, and "Add to poll" to create the vote from selected restaurants.
- Expired logins sign you out cleanly; invalid group ids return 404 instead of 500.

## Run the tests
`cd server && npm test` (no database or internet needed).

Code layout: `server/src/services/` has `osm.js` (Nominatim and Overpass), `scoring.js` (matching and ranking), `gemini.js` and `analysis.js` (puts them together).
