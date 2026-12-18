"""Make today's "Where to watch tonight" social image (1080x1350 PNG) from the live site.

    pip install pillow
    python scripts/daily_image.py                      # today, from https://gamerecon.onrender.com
    python scripts/daily_image.py --date 20261218 --out tonight.png

Times are US Eastern. Team names and channels only (no logos: those belong to the leagues).
"""
import argparse
import json
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

SITE = "https://gamerecon.onrender.com"
PRIORITY = ["nfl", "nba", "nhl", "mlb", "cfb", "cbb", "epl", "ucl", "mls", "wnba", "laliga", "ligamx",
            "seriea", "bundesliga", "ligue1", "nwsl", "cbase"]
W, H, PAD, MAX_GAMES, PER_LEAGUE = 1080, 1350, 64, 8, 3
BG, SURFACE, INK, MUTED, ACCENT = "#121315", "#1b1d21", "#f0f2f5", "#9aa1b1", "#2f8cff"
FONT_DIRS = [Path("C:/Windows/Fonts"), Path("/usr/share/fonts/truetype/dejavu"), Path("/Library/Fonts")]


def font(names, size):
    for d in FONT_DIRS:
        for n in names:
            if (d / n).exists():
                return ImageFont.truetype(str(d / n), size)
    return ImageFont.load_default(size)


def eastern(dt):
    """UTC → US Eastern, with US daylight-saving rules (2nd Sunday of March to 1st Sunday of November)."""
    y = dt.year
    start = datetime(y, 3, 8, 7, tzinfo=timezone.utc)   # 2am EST = 7:00 UTC
    start += timedelta(days=(6 - start.weekday()) % 7)
    end = datetime(y, 11, 1, 6, tzinfo=timezone.utc)    # 2am EDT = 6:00 UTC
    end += timedelta(days=(6 - end.weekday()) % 7)
    return dt + timedelta(hours=-4 if start <= dt < end else -5)


def games(site, day):
    with urllib.request.urlopen(f"{site}/api/day?date={day}", timeout=60) as r:
        events = json.load(r)["events"]
    picked = [e for e in events if e.get("kind") == "match" and e["league"] in PRIORITY
              and e.get("state") != "post" and e.get("nets")]
    picked.sort(key=lambda e: (PRIORITY.index(e["league"]), e["date"]))
    # Mix leagues: national-TV games first, at most PER_LEAGUE from each.
    picked.sort(key=lambda e: (all(n["market"] != "National" for n in e["nets"]), PRIORITY.index(e["league"])))
    out, per = [], {}
    for e in picked:
        if per.get(e["league"], 0) < PER_LEAGUE:
            per[e["league"]] = per.get(e["league"], 0) + 1
            out.append(e)
    return sorted(out[:MAX_GAMES], key=lambda e: e["date"])


def draw(events, day, out, site):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    title = font(["bahnschrift.ttf", "impact.ttf", "DejaVuSans-Bold.ttf"], 92)
    big = font(["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"], 38)
    small = font(["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"], 28)
    d.text((PAD, PAD), "WHERE TO WATCH", font=title, fill=INK)
    d.text((PAD, PAD + 96), "TONIGHT", font=title, fill=ACCENT)
    dt = datetime.strptime(day, "%Y%m%d")
    d.text((PAD, PAD + 205), f"{dt:%A, %B} {dt.day} · times ET", font=small, fill=MUTED)
    y, row_h = PAD + 270, 104
    for e in events:
        d.rounded_rectangle((PAD, y, W - PAD, y + row_h - 14), radius=18, fill=SURFACE)
        t = eastern(datetime.fromisoformat(e["date"].replace("Z", "+00:00")))
        d.text((PAD + 24, y + 14), f"{t:%I:%M %p}".lstrip("0"), font=small, fill=MUTED)
        d.text((PAD + 24, y + 46), e["league"].upper(), font=small, fill=ACCENT)
        matchup = f"{e['away']['short']} @ {e['home']['short']}"
        d.text((PAD + 190, y + 12), matchup, font=big, fill=INK)
        d.text((PAD + 190, y + 54), " · ".join(n["name"] for n in e["nets"][:3]), font=small, fill=MUTED)
        y += row_h
    if not events:
        d.text((PAD, y), "No big games on TV today.", font=big, fill=MUTED)
    d.text((PAD, H - PAD - 36), f"Prices & every game → {site.split('//')[-1]}", font=small, fill=INK)
    img.save(out)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", default=date.today().strftime("%Y%m%d"), help="YYYYMMDD (default: today)")
    ap.add_argument("--site", default=SITE)
    ap.add_argument("--out", default=None, help="PNG path (default: where-to-watch-<date>.png)")
    a = ap.parse_args()
    out = a.out or f"where-to-watch-{a.date}.png"
    draw(games(a.site, a.date), a.date, out, a.site)
    print(f"Saved {out}")
