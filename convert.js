// streams.txt を読み、YouTubeからタイトル・日付・長さを取って portal.json を作る
const fs = require("fs");
const https = require("https");

const API_KEY = process.env.YOUTUBE_API_KEY;
const BATCH_SIZE = 50;
const MEMBERS_MARK = "メン限";

function extractVideoId(url) {
  const patterns = [
    /[?&]v=([^&\s]+)/,
    /youtu\.be\/([^?&/\s]+)/,
    /youtube\.com\/live\/([^?&/\s]+)/,
    /youtube\.com\/shorts\/([^?&/\s]+)/
  ];

  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }

  return "";
}

// streams.txt を読み取る
function parseStreams(text) {
  const games = [];
  const talk = {
    public: { playlist: "", streams: [] },
    members: { playlist: "", streams: [] }
  };
  const shorts = { playlist: "", streams: [] };
  const seen = new Set();
  let current = null;
  let isMembersTalk = false;

  text.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.replace(/^\uFEFF/, "").trim();
    if (!line) return;

    const warn = message => console.warn(`streams.txt ${index + 1}行目: ${message} -> ${line}`);
    const header = line.match(/^(game|talk|shorts|short|label|playlist)\s*[:：]\s*(.*)$/);

    if (header) {
      const [, key, value] = header;

      if (key === "game") {
        current = { title: value, short: "", label: "", playlist: "", streams: [] };
        isMembersTalk = false;
        games.push(current);
      } else if (key === "talk") {
        isMembersTalk = value === MEMBERS_MARK;
        current = isMembersTalk ? talk.members : talk.public;
      } else if (key === "shorts") {
        isMembersTalk = false;
        current = shorts;
      } else if (current) {
        current[key] = value;
      } else {
        warn("game: や talk: より前に書かれています");
      }
      return;
    }

    const parts = line.split(/[|｜]/).map(part => part.trim());
    const videoId = /^https?:\/\//.test(parts[0]) ? extractVideoId(parts[0]) : "";

    if (!videoId || !current) {
      warn("読み取れませんでした");
      return;
    }
    if (seen.has(videoId)) {
      warn("同じ配信が2回書かれています");
      return;
    }
    seen.add(videoId);

    const notes = parts.slice(1).filter(Boolean);
    current.streams.push({
      videoId,
      note: notes.filter(note => note !== MEMBERS_MARK).join(" | "),
      members: isMembersTalk || notes.includes(MEMBERS_MARK)
    });
  });

  return { games, talk, shorts };
}

// "PT2H4M4S" のような長さの表記を秒数にする
function toSeconds(duration) {
  const match = (duration || "").match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return 0;
  const [d, h, m, s] = match.slice(1).map(value => Number(value || 0));
  return d * 86400 + h * 3600 + m * 60 + s;
}

function fetchBatch(ids) {
  return new Promise((resolve, reject) => {
    const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,liveStreamingDetails&id=${ids.join(",")}&key=${API_KEY}`;

    https.get(url, res => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { raw += chunk; });
      res.on("end", () => {
        try {
          const json = JSON.parse(raw);
          if (json.error) {
            reject(new Error(json.error.message));
            return;
          }
          if (!Array.isArray(json.items)) {
            reject(new Error("YouTubeの応答が想定と違います"));
            return;
          }
          resolve(json.items);
        } catch (error) {
          reject(error);
        }
      });
    }).on("error", reject);
  });
}

// 前回の portal.json から、取得済みの情報を読む
function loadPrevious() {
  const known = {};
  try {
    const data = JSON.parse(fs.readFileSync("portal.json", "utf-8"));
    const groups = [...data.games, data.talk.public, data.talk.members, ...(data.shorts ? [data.shorts] : [])];
    groups.forEach(group => group.streams.forEach(stream => {
      known[stream.videoId] = {
        title: stream.title,
        date: stream.date,
        seconds: stream.seconds
      };
    }));
  } catch (e) {
    // 初回はファイルがないので何もしない
  }
  return known;
}

(async () => {
  if (!API_KEY) throw new Error("Missing YOUTUBE_API_KEY");

  const { games, talk, shorts } = parseStreams(fs.readFileSync("streams.txt", "utf-8"));
  const groups = [...games, talk.public, talk.members, shorts];
  const ids = groups.flatMap(group => group.streams.map(stream => stream.videoId));

  const previous = loadPrevious();
  const fetched = {};

  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    for (const item of await fetchBatch(ids.slice(i, i + BATCH_SIZE))) {
      fetched[item.id] = {
        title: item.snippet.title,
        date: item.liveStreamingDetails?.actualStartTime || item.snippet.publishedAt,
        seconds: toSeconds(item.contentDetails?.duration)
      };
    }
  }

  groups.forEach(group => {
    group.streams = group.streams
      .map(stream => {
        const info = fetched[stream.videoId] || previous[stream.videoId];
        if (!info) {
          console.warn(`YouTubeから情報を取れませんでした: ${stream.videoId}`);
          return null;
        }
        // 非公開や削除になった配信は gone にして、#の番号がずれないように残す
        return {
          videoId: stream.videoId,
          title: info.title,
          date: info.date,
          seconds: info.seconds,
          note: stream.note,
          members: stream.members,
          gone: !fetched[stream.videoId]
        };
      })
      .filter(Boolean)
      .sort((a, b) => new Date(a.date) - new Date(b.date));
  });

  // ゲームは、最後に配信した日が新しい順
  const lastDate = game => new Date(game.streams[game.streams.length - 1].date);
  const sortedGames = games
    .filter(game => game.streams.length > 0)
    .sort((a, b) => lastDate(b) - lastDate(a));

  fs.writeFileSync("portal.json", JSON.stringify({ games: sortedGames, talk, shorts }, null, 2) + "\n");
  console.log(`portal.json を更新しました: ゲーム${sortedGames.length}本 / 動画${ids.length}件（うち取得${Object.keys(fetched).length}件）`);
})().catch(error => {
  // 失敗したときは、前回の portal.json を書き換えずに終わる
  console.error("portal.json を作れませんでした:", error.message);
  process.exit(1);
});
