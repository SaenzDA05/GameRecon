"""Server-rendered pages search engines and link previews can read.

    /teams                              every team, grouped by league
    /team/<league>/<team id>-<slug>     a team's next games and where to watch them
    /game/<league>/<YYYYMMDD>/<id>-<slug>  one game: time, channels, JSON-LD
    /sitemap.xml, /robots.txt

The app itself (public/index.html) stays a client-side page; these give crawlers real text.
"""
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from html import escape
from pathlib import Path

import espn

PUBLIC = Path(__file__).parent / "public"
TEAMS = json.loads((PUBLIC / "teams.json").read_text("utf-8"))
GOATCOUNTER = os.environ.get("GOATCOUNTER", "")  # GoatCounter site code, e.g. "gamerecon"
GOOGLE_VERIFY = os.environ.get("GOOGLE_SITE_VERIFICATION", "")
TEAM_RE = re.compile(r"^/team/([a-z0-9]+)/(\d+)(?:-[a-z0-9-]*)?/?$")
GAME_RE = re.compile(r"^/game/([a-z0-9]+)/(\d{8})/(\d+)(?:-[a-z0-9-]*)?/?$")
DESC = "Every game today and this week, what channel it's on, how to stream it and what it costs."


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def head_extras(base, title, desc, path):
    """Canonical, link-preview (Open Graph / Twitter) tags, and optional analytics/verification."""
    url = f"{base}{path}"
    tags = [
        f'<link rel="canonical" href="{escape(url)}">',
        '<meta property="og:site_name" content="GameRecon">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:title" content="{escape(title)}">',
        f'<meta property="og:description" content="{escape(desc)}">',
        f'<meta property="og:url" content="{escape(url)}">',
        f'<meta property="og:image" content="{escape(base)}/og.png">',
        '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">',
        '<meta name="twitter:card" content="summary_large_image">',
    ]
    if re.fullmatch(r"[A-Za-z0-9_-]{10,100}", GOOGLE_VERIFY):
        tags.append(f'<meta name="google-site-verification" content="{GOOGLE_VERIFY}">')
    if re.fullmatch(r"[a-z0-9-]{2,50}", GOATCOUNTER):
        tags.append(f'<script data-goatcounter="https://{GOATCOUNTER}.goatcounter.com/count" '
                    'async src="https://gc.zgo.at/count.js"></script>')
    return "\n  ".join(tags)


def index_html(base):
    html = (PUBLIC / "index.html").read_text("utf-8")
    return html.replace("<!--HEAD-->", head_extras(base, "GameRecon — Where to Watch Every Game", DESC, "/"))


def _page(base, path, title, desc, body, ld=None):
    ld_tag = f'<script type="application/ld+json">{json.dumps(ld).replace("</", "<\\/")}</script>' if ld else ""
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{escape(title)}</title>
  <meta name="description" content="{escape(desc)}">
  <meta name="theme-color" content="#0b1120">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  {head_extras(base, title, desc, path)}
  {ld_tag}
  <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Source+Sans+3:wght@400;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
  <style>
    .seo {{ max-width: 760px; margin: 0 auto; padding: 24px 16px 64px; }}
    .seo h1 {{ font-family: var(--display); font-weight: 400; font-size: 2.8rem; line-height: 1.05; margin: 18px 0 6px; }}
    .seo h2 {{ font-family: var(--display); font-weight: 400; font-size: 1.7rem; margin: 28px 0 8px; }}
    .seo a {{ color: var(--accent); }}
    .seo .row {{ background: var(--surface); border: 1px solid var(--hairline); border-radius: var(--r-card); padding: 14px 16px; margin: 10px 0; }}
    .seo .row b {{ display: block; font-size: 1.05rem; }}
    .seo .svc {{ display: block; color: var(--muted); font-size: .9rem; margin-top: 2px; text-decoration: none; }}
    .seo a.svc:hover {{ color: var(--accent); }}
    .seo .cta {{ display: inline-block; margin-top: 20px; padding: 10px 16px; border-radius: var(--r-md); background: var(--accent); color: #fff; text-decoration: none; font-weight: 600; }}
    .seo .teams a {{ display: inline-block; margin: 0 14px 6px 0; }}
  </style>
</head>
<body>
  <main class="seo">
    <a class="brand" href="/" aria-label="GameRecon home"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32">
          <defs><linearGradient id="grMark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2563eb"/><stop offset="1" stop-color="#06b6d4"/></linearGradient>
            <linearGradient id="grSweep" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".55"/></linearGradient></defs>
          <rect width="32" height="32" rx="9" fill="url(#grMark)"/>
          <g class="sweep"><path d="M16 16 L16 5.5 A10.5 10.5 0 0 1 25.1 10.75 Z" fill="url(#grSweep)"/></g>
          <circle cx="16" cy="16" r="10.5" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.4"/>
          <circle cx="16" cy="16" r="5.5" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="1"/>
          <path d="M16 2.5v4M16 25.5v4M2.5 16h4M25.5 16h4" stroke="#fff" stroke-width="2" stroke-linecap="round"/>
          <path d="M13.6 12v8l6.6-4z" fill="#fff"/>
        </svg><span class="ping"></span></span>
      <span class="brand-word">Game<b>Recon</b></span></a>
    {body}
    <p><a class="cta" href="/">See every game today on GameRecon</a></p>
    <p class="muted small">Schedules and broadcasts from ESPN. Prices are estimated US list prices — confirm with the provider.
      GameRecon is an independent fan project, not affiliated with any league, team or streaming service.</p>
  </main>
  <script src="/networks.js"></script>
  <script>
    // Localize times and list the ways to get each channel (with price) from networks.js.
    for (const t of document.querySelectorAll("time[data-local]"))
      t.textContent = new Date(t.dateTime).toLocaleString([], {{ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }});
    for (const el of document.querySelectorAll("[data-net]"))
      for (const s of servicesForNetwork(el.dataset.net)) {{
        const a = Object.assign(document.createElement("a"), {{ className: "svc", href: s.url, rel: "nofollow noopener", target: "_blank" }});
        a.textContent = `${{el.dataset.net}} → ${{s.name}} · ${{priceLabel(s)}}`;
        el.append(a);
      }}
  </script>
</body>
</html>"""


def _when(ev, url_date):
    iso = ev.get("date") or ""
    d = datetime.strptime(url_date, "%Y%m%d")
    fallback = f"{d:%a, %b} {d.day}"  # replaced with the visitor's local time by the page script
    return f'<time data-local datetime="{escape(iso)}">{escape(fallback)}</time>'


def _status_line(ev):
    if ev.get("state") == "post":
        return f"Final: {escape(ev['away']['short'])} {escape(str(ev['away'].get('score') or ''))}, " \
               f"{escape(ev['home']['short'])} {escape(str(ev['home'].get('score') or ''))}"
    if ev.get("state") == "in":
        return f"Live now — {escape(ev.get('statusText') or '')}"
    return ""


def _nets_html(ev):
    nets = ev.get("nets") or []
    if not nets:
        return '<span class="svc">Channel not announced yet</span>'
    return "".join(f'<span data-net="{escape(n["name"])}"><span class="svc">TV / stream: {escape(n["name"])}'
                   + (f' ({escape(n["market"].lower())} broadcast)' if n.get("market") in ("Home", "Away") else "")
                   + "</span></span>" for n in nets)


def _game_path(ev, date):
    return f"/game/{ev['league']}/{date}/{ev['id']}-{slug(ev['away']['short'] + ' vs ' + ev['home']['short'])}"


def _ldate(d):
    return (datetime.now(timezone.utc).date() + timedelta(days=d)).strftime("%Y%m%d")


def teams_page(base):
    parts = ["<h1>Where to watch every team</h1>",
             "<p>Pick a team to see its next games, what channel they're on and how to stream them.</p>"]
    for lid, teams in TEAMS.items():
        league = espn.LEAGUE_BY_ID.get(lid)
        if not league:
            continue
        links = "".join(f'<a href="/team/{lid}/{t["id"]}-{slug(t["name"])}">{escape(t["name"])}</a>'
                        for t in sorted(teams, key=lambda t: t["name"]))
        parts.append(f'<h2>{escape(league["name"])}</h2><div class="teams">{links}</div>')
    return 200, _page(base, "/teams", "Where to watch every team — GameRecon", DESC, "".join(parts))


def team_page(base, lid, tid):
    team = next((t for t in TEAMS.get(lid, []) if t["id"] == tid), None)
    league = espn.LEAGUE_BY_ID.get(lid)
    if not team or not league:
        return None
    games = []
    for d in range(-1, 14):  # from yesterday (late US games are "tomorrow" in UTC) through two weeks out
        date = _ldate(d)
        for ev in espn.league_day(league, date):
            if ev.get("kind") == "match" and tid in (ev["home"]["id"], ev["away"]["id"]):
                games.append((date, ev))
    name = team["name"]
    nets = list(dict.fromkeys(n["name"] for _, ev in games if ev.get("state") != "post" for n in ev.get("nets") or []))
    title = f"How to watch {name} games — TV channel & streaming | GameRecon"
    desc = (f"Where to watch {name}: " + (", ".join(nets[:5]) + ". " if nets else "")
            + "Upcoming games, channels, streaming options and estimated prices.")
    rows = "".join(
        f'<div class="row"><b><a href="{_game_path(ev, date)}">{escape(ev["away"]["name"])} at {escape(ev["home"]["name"])}</a></b>'
        f'{_when(ev, date)} {_status_line(ev)}{_nets_html(ev)}</div>'
        for date, ev in games)
    body = (f"<h1>How to watch {escape(name)}</h1>"
            f"<p>{escape(league['name'])} schedule for the next two weeks, with every channel and the ways to stream it.</p>"
            + (rows or "<p>No games in the next two weeks.</p>"))
    return 200, _page(base, f"/team/{lid}/{tid}-{slug(name)}", title, desc, body)


def game_page(base, lid, date, eid):
    league = espn.LEAGUE_BY_ID.get(lid)
    ev = next((e for e in espn.league_day(league, date) if e["id"] == eid), None) if league else None
    if not ev or ev.get("kind") != "match":
        return None
    away, home = ev["away"], ev["home"]
    nets = [n["name"] for n in ev.get("nets") or []]
    title = f"{away['short']} vs {home['short']}: where to watch, TV channel & time | GameRecon"
    desc = (f"How to watch {away['name']} at {home['name']}"
            + (f" — on {', '.join(nets)}" if nets else "") + ". Start time, streaming options and estimated prices.")
    ld = {"@context": "https://schema.org", "@type": "SportsEvent",
          "name": f"{away['name']} at {home['name']}", "startDate": ev.get("date"),
          "sport": league["name"],
          "homeTeam": {"@type": "SportsTeam", "name": home["name"]},
          "awayTeam": {"@type": "SportsTeam", "name": away["name"]},
          "eventStatus": "https://schema.org/EventScheduled",
          "location": {"@type": "Place", "name": ev.get("venue") or home["name"]}}
    team_links = " · ".join(f'<a href="/team/{lid}/{t["id"]}-{slug(t["name"])}">More {escape(t["short"])} games</a>'
                            for t in (away, home) if t["id"])
    body = (f"<h1>{escape(away['name'])} at {escape(home['name'])}</h1>"
            f'<div class="row"><b>{_when(ev, date)}</b>'
            + (f'<span class="svc">{escape(ev["venue"])}</span>' if ev.get("venue") else "")
            + (f'<span class="svc">{_status_line(ev)}</span>' if _status_line(ev) else "")
            + "</div><h2>Where to watch</h2>"
            f'<div class="row">{_nets_html(ev)}</div>'
            f"<p>{team_links}</p>")
    return 200, _page(base, _game_path(ev, date), title, desc, body, ld)


_sitemap_cache = [0.0, ""]


def sitemap(base):
    """Cached for an hour: building it fetches a week of schedules, and crawlers give up on slow sitemaps."""
    if time.time() - _sitemap_cache[0] < 3600 and _sitemap_cache[1]:
        return 200, _sitemap_cache[1]
    urls = [f"{base}/", f"{base}/teams"]
    urls += [f"{base}/team/{lid}/{t['id']}-{slug(t['name'])}" for lid, ts in TEAMS.items() if lid in espn.LEAGUE_BY_ID for t in ts]
    for d in range(0, 7):
        date = _ldate(d)
        urls += [f"{base}{_game_path(ev, date)}" for ev in espn.day(date) if ev.get("kind") == "match"]
    body = "".join(f"<url><loc>{escape(u)}</loc></url>" for u in dict.fromkeys(urls))
    xml = f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</urlset>'
    _sitemap_cache[:] = [time.time(), xml]
    return 200, xml


def robots(base):
    return 200, f"User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: {base}/sitemap.xml\n"


def route(path, base):
    """Return (status, content_type, text) for an SEO path, or None to fall through to static files."""
    if path in ("/", "/index.html"):
        return 200, "text/html; charset=utf-8", index_html(base)
    if path == "/sitemap.xml":
        return 200, "application/xml; charset=utf-8", sitemap(base)[1]
    if path == "/robots.txt":
        return 200, "text/plain; charset=utf-8", robots(base)[1]
    if path.rstrip("/") == "/teams":
        return 200, "text/html; charset=utf-8", teams_page(base)[1]
    m = TEAM_RE.match(path) or GAME_RE.match(path)
    if m:
        r = team_page(base, *m.groups()) if len(m.groups()) == 2 else game_page(base, *m.groups())
        if r:
            return r[0], "text/html; charset=utf-8", r[1]
        return 404, "text/html; charset=utf-8", _page(base, path, "Not found — GameRecon", DESC,
                                                       "<h1>That game or team isn't on the schedule</h1>")
    return None
