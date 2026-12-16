# stanleystsocial.com

The Stanley St. Social website: a fast, static site that updates itself with new episodes, plus an article-style page for each interview.

## How it works

- `src/layout.html` is the shared frame: ticker, menu bar, footer and the search tags.
- `src/home.html`, `src/interviews.html` and `src/interview.html` are the homepage, the interviews list and the template for one interview page.
- `site-config.json` holds the podcast feed URL, the Spotify, Apple, YouTube, Instagram, membership and ticket links, and the other domains that should redirect here.
- `data/interviews/<guest>.json` holds one interview write-up per file: headline, standfirst, Google description, and sections, each with a heading, paragraphs and an optional pull quote.
- `scripts/build.mjs` reads the podcast feed, saves the episodes to `data/episodes.json`, and writes the finished site to `public/`. A homepage episode whose title names an interview's guest links to that interview page, and the interview page's "Listen" button links to that episode.
- `.github/workflows/update-site.yml` runs that build on GitHub every 3 hours and on every change, so a new episode shows up on the site within a few hours of release.
- The host (Netlify) serves the `public/` folder and redeploys whenever it changes.

## Adding an interview

Copy one of the files in `data/interviews/`, rename it and fill it in. `matchNames` should be the guest's full name as it appears in episode titles. `reviewNote` is for notes to yourself and never appears on the page. Then run the tests and the build.

## Search: "Stanley St" and "Stanley Street"

- Every page tells Google the brand's other names ("Stanley Street Social", "Stanley St Social") in its structured data. The homepage title and description, and the footer on every page, also say "Stanley Street Social".
- `public/_redirects` sends stanleystreetsocial.com and both www addresses to stanleystsocial.com with a permanent (301) redirect, keeping the rest of the address. On Netlify, add those domains to the site as domain aliases, then point their web (A/CNAME) records at Netlify in GoDaddy. Leave the MX records alone so alex@stanleystreetsocial.com keeps working.
- After launch, add both domains in Google Search Console and submit `https://stanleystsocial.com/sitemap.xml`.

## Signups (register interest)
The "Get on the list" form on the homepage uses Netlify Forms: no extra service needed. Signups appear in
Netlify under **Forms → join**, where you can export a CSV or set up an email notification for each new one.
Each signup records name, email and which of Membership / Live shows / Newsletter they ticked.
When tickets or membership go on sale, put the links in `site-config.json` (`links.tickets`, `links.membership`)
and the buttons switch from "Register interest" to "Get tickets" / "Become a member" by themselves.

## YouTube videos on write-ups
Each build checks the channel's latest videos (`youtubeChannelId` in `site-config.json`) and saves them to
`data/videos.json`. A write-up shows the full video whose title names the guest. For older videos, or to pick a
different one, add `"youtube": "<link>"` to that interview's file.

## Analytics
Switch one on in `site-config.json` under `analytics`:
- `plausibleDomain`: `"stanleystsocial.com"` for Plausible (recommended: no cookies, so no consent banner).
- `ga4Id`: `"G-XXXXXXX"` for Google Analytics 4. The site then shows a small cookie choice (Accept / No thanks).
  Until someone accepts, Google gets cookieless pings only (Consent Mode), which it uses to estimate the traffic it can't see.

Tracked events: platform clicks (Spotify, Apple, YouTube, Instagram), "Listen" and "Watch" clicks on each
interview (with the guest's name), "Register interest" clicks and signups (which boxes were ticked, never the email).

## Search engines
1. Google Search Console: add the domain property `stanleystsocial.com`, verify (DNS record in your domain
   settings, or paste the HTML tag code into `searchVerification.google`), then submit `https://stanleystsocial.com/sitemap.xml`.
2. Bing Webmaster Tools: import from Search Console (one click), or use `searchVerification.bing`.

Already built in: page titles and descriptions with both "St" and "Street", structured data (podcast, articles,
breadcrumbs, videos), sitemap, robots.txt, canonical links, RSS discovery, related-interview links,
a 404 page, and redirects from the other domains.

## One-off setup

1. Put this folder in a new GitHub repository (branch `main`).
2. In `site-config.json`, add the podcast's RSS feed URL and the platform links.
3. In the repository's Settings → Actions → General, allow "Read and write permissions" for workflows.
4. Connect the repository to Netlify: no build command, publish directory `public`.
5. Add `stanleystsocial.com` as the main domain and the other domains as aliases, then add the DNS records Netlify gives you in GoDaddy.

## Build it locally

```
node scripts/build.mjs            # fetch the feed and build
node scripts/build.mjs --offline  # build from the saved episodes
node --test tests/*.test.mjs      # run the tests
```
