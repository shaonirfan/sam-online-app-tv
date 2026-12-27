import json, os, time, urllib.request, urllib.parse
def get(p, **q):
    u = "https://api.opensubtitles.com/api/v1/" + p + "?" + "&".join(f"{k}={urllib.parse.quote(str(v).lower())}" for k, v in sorted(q.items()))
    r = urllib.request.Request(u, headers={"Api-Key": os.environ["OS_KEY"].strip(), "User-Agent": "SAMOnlineTV v1.4.0", "Accept": "application/json"})
    time.sleep(1.2)
    try: return json.load(urllib.request.urlopen(r, timeout=30))
    except urllib.error.HTTPError as e: print("HTTP", e.code, p, q, e.read()[:200]); return {}
def subs(t, **q):
    d = get("subtitles", languages="en", **q); print("\n##", t, q, "total", d.get("total_count"), "pages", d.get("total_pages"))
    for x in d.get("data", [])[:60]:
        a = x["attributes"]; f = a.get("feature_details") or {}
        print(" ", a.get("release"), "|", a.get("download_count"), "|", {k: f.get(k) for k in ("feature_type", "title", "movie_name", "year", "parent_title", "season_number", "episode_number", "feature_id")})
def feats(**q):
    d = get("features", **q); print("\n## features", q)
    for x in d.get("data", [])[:12]: a = x["attributes"]; print(" ", x.get("type"), {k: a.get(k) for k in ("feature_id", "title", "original_title", "year", "title_aka", "imdb_id")}, "en:", (a.get("subtitles_counts") or {}).get("en"))
    return d.get("data", [])
subs("as the app asks", query="hail mary", year=2026)
fs = feats(query="hail mary", year=2026); feats(query="hail mary")
for x in fs:
    a = x["attributes"]
    if (a.get("title") or "").lower() == "hail mary": subs("by id", id=a["feature_id"])
subs("walle", query="wall-e", year=2008)
subs("episode", query="breaking bad", season_number=1, episode_number=5, type="episode")
