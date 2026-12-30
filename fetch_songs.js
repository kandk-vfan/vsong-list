// 再生リスト「おうた」の配信から、コメントのセトリを集めて songs.txt に追加する。
// すでに songs.txt にある配信には触らないので、手で直した内容は消えない。
const fs = require("fs");
const https = require("https");

const API_KEY = process.env.YOUTUBE_API_KEY;
const PLAYLIST_ID = "PLbCFPLi58UHFRJ19D2e0O6YNyBvgU1JtX"; // 再生リスト「おうた」
const SONGS_FILE = "songs.txt";

if (!API_KEY) {
  console.error("Missing YOUTUBE_API_KEY");
  process.exit(1);
}

/* ----- YouTube Data API ----- */

function api(path, params) {
  const query = new URLSearchParams({ ...params, key: API_KEY });

  return new Promise((resolve, reject) => {
    https.get(`https://www.googleapis.com/youtube/v3/${path}?${query}`, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          const json = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
          if (json.error) {
            const error = new Error(`${path}: ${json.error.message}`);
            error.reason = json.error.errors?.[0]?.reason;
            reject(error);
            return;
          }
          resolve(json);
        } catch (error) {
          reject(error);
        }
      });
    }).on("error", reject);
  });
}

async function fetchPlaylist(playlistId) {
  const items = [];
  let pageToken = "";

  do {
    const json = await api("playlistItems", {
      part: "snippet,contentDetails",
      playlistId,
      maxResults: 50,
      ...(pageToken && { pageToken })
    });
    items.push(...(json.items || []));
    pageToken = json.nextPageToken || "";
  } while (pageToken);

  return items.map(item => ({
    id: item.contentDetails.videoId,
    title: item.snippet.title,
    description: item.snippet.description || "",
    channelId: item.snippet.channelId,
    date: item.contentDetails.videoPublishedAt || "" // 非公開や削除の動画では空になる
  }));
}

async function fetchComments(videoId) {
  try {
    const json = await api("commentThreads", {
      part: "snippet",
      videoId,
      order: "relevance",
      textFormat: "plainText",
      maxResults: 100
    });
    return (json.items || []).map(item => {
      const c = item.snippet.topLevelComment.snippet;
      return { author: c.authorDisplayName, text: c.textOriginal || c.textDisplay || "" };
    });
  } catch (error) {
    if (error.reason === "commentsDisabled") return [];
    throw error;
  }
}

/* ----- セトリの読み取り ----- */

const TIME = "(?:(\\d{1,2}):)?(\\d{1,2}):(\\d{2})(?!\\d)";
const TIME_LINE = new RegExp(`^[^\\d]{0,4}${TIME}(.*)$`);
const END_TIME = new RegExp(`^\\s*[～〜~\\-－–—]*\\s*(?:${TIME})?\\s*[～〜~]*\\s*`);
const SEPARATOR = /\s+(?:[-－–—]\s+)+/g;

// 「feat. 〇〇」を取る。かっこ付きならかっこの中だけ、かっこなしなら行の終わりまで
function removeFeat(str) {
  return str
    .replace(/\s*[(（\[]\s*(?:feat\.?|ft\.|featuring)[^)）\]]*[)）\]]/gi, "")
    .replace(/(?:\s*feat\.|\s+(?:feat|ft\.|featuring)(?=\s)).*$/i, "")
    .trim();
}

function parseSong(time, raw) {
  const warnings = [];

  // 「※JOYSOUND」は捨てて、それ以外の「※〇〇」は備考にする
  const [body, ...marks] = raw.split("※");
  const note = marks.map(s => s.trim()).filter(s => s && !/^joysound/i.test(s)).join("、");

  const text = body.trim().replace(/^\d{1,3}\s*[.．]\s*/, "");
  const separators = [...text.matchAll(SEPARATOR)];

  let title = text;
  let artist = "";

  if (separators.length) {
    const last = separators[separators.length - 1];
    title = text.slice(0, last.index);
    artist = text.slice(last.index + last[0].length);
    if (separators.length > 1) warnings.push("「 - 」が2か所以上あり、最後の場所で分けた");
    if (/[-－–—]\s+[-－–—]/.test(last[0])) warnings.push("「-」が続いていた");
  }

  title = removeFeat(title);
  artist = removeFeat(artist);
  if (!artist) warnings.push("アーティスト名を読み取れない");
  if (note) warnings.push("備考が付いている");

  // songs.txt の区切り文字と重ならないようにする
  title = title.replace(/\|/g, "｜");
  artist = artist.replace(/\|/g, "｜").replace(/ \/ /g, "/");

  return { time, title, artist, note, raw: raw.trim(), warnings };
}

function parseSetlist(text) {
  const songs = [];
  let time = "";

  for (const line of text.split(/\r?\n/)) {
    const m = line.match(TIME_LINE);
    let rest = line.trim();

    if (m) {
      time = `${Number(m[1] || 0)}:${m[2].padStart(2, "0")}:${m[3]}`;
      rest = m[4].replace(END_TIME, "").trim();
    }

    // 時刻だけの行なら、次の行を曲名として読む
    if (!time || !rest) continue;
    songs.push(parseSong(time, rest));
    time = "";
  }

  return songs.filter(s => s.title);
}

// 曲がいちばん多く読み取れたコメント（または概要欄）をセトリとして使う
function findSetlist(sources) {
  let best = null;

  for (const source of sources) {
    const songs = parseSetlist(source.text);
    const count = songs.filter(s => s.artist).length;
    const enough = count >= 3 || (count >= 1 && /セトリ|セットリスト|set ?list/i.test(source.text));
    if (enough && (!best || count > best.count)) best = { ...source, songs, count };
  }

  return best;
}

/* ----- 書き出し ----- */

function toText(video) {
  const lines = video.setlist.songs.map(s =>
    `${s.time} ${s.title}${s.artist ? ` / ${s.artist}` : ""}${s.note ? ` | ${s.note}` : ""}`
  );
  return [`video: https://www.youtube.com/watch?v=${video.id}`, "", ...lines, "", ""].join("\r\n");
}

function report(lines) {
  const text = lines.join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
}

(async () => {
  const current = fs.existsSync(SONGS_FILE) ? fs.readFileSync(SONGS_FILE, "utf-8") : "";
  const playlist = await fetchPlaylist(PLAYLIST_ID);
  const videos = [...new Map(playlist.map(v => [v.id, v])).values()];

  const registered = videos.filter(v => current.includes(v.id));
  const hidden = videos.filter(v => !current.includes(v.id) && !v.date);
  const targets = videos.filter(v => !current.includes(v.id) && v.date);

  for (const video of targets) {
    const comments = await fetchComments(video.id);
    video.setlist = findSetlist([...comments, { author: "概要欄", text: video.description }]);
  }

  const found = targets.filter(v => v.setlist).sort((a, b) => b.date.localeCompare(a.date));
  const missing = targets.filter(v => !v.setlist);

  if (found.length) {
    fs.writeFileSync(SONGS_FILE, found.map(toText).join("") + current.replace(/^\s+/, ""));
  }

  // タイトルに「歌枠」とあるのに再生リストに入っていない配信を探す
  const channelId = playlist[0]?.channelId || "";
  const uploads = channelId ? await fetchPlaylist(channelId.replace(/^UC/, "UU")) : [];
  const ids = new Set(videos.map(v => v.id));
  const outside = uploads.filter(v => v.title.includes("歌枠") && !ids.has(v.id) && !current.includes(v.id));

  const authors = {};
  found.forEach(v => { authors[v.setlist.author] = (authors[v.setlist.author] || 0) + 1; });

  const link = v => `* [${v.title.replace(/[\[\]]/g, "")}](https://www.youtube.com/watch?v=${v.id})`;
  const section = (title, items) => items.length ? ["", `## ${title}（${items.length}件）`, "", ...items] : [];

  report([
    "# セトリの取り込み結果",
    "",
    `* 再生リストの本数: ${videos.length}`,
    `* 今回追加した配信: ${found.length}（${found.reduce((n, v) => n + v.setlist.songs.length, 0)}曲）`,
    `* 登録済みで何もしなかった配信: ${registered.length}`,
    `* セトリが見つからなかった配信: ${missing.length}`,
    `* 非公開や削除で読めなかった配信: ${hidden.length}`,
    ...section("セトリが見つからなかった配信", missing.map(link)),
    ...section("非公開や削除で読めなかった配信", hidden.map(link)),
    ...section("タイトルに「歌枠」とあるが再生リストにない配信", outside.map(link)),
    ...section("目で確かめたい行", found.flatMap(v => v.setlist.songs
      .filter(s => s.warnings.length)
      .map(s => `* ${v.id} ${s.time} \`${s.raw.replace(/`/g, "'")}\` … ${s.warnings.join("、")}`))),
    ...section("セトリを書いた人", Object.entries(authors).map(([name, n]) => `* ${name}: ${n}配信`))
  ]);
})().catch(error => {
  console.error(error.message);
  process.exit(1);
});
