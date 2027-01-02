// ===== 設定 =====
// 歌枠のデータは、歌リスト（hjm）のものをそのまま使う
const SONG_DATA_URL = "../hjm/data.json";
const YOMI_URL = "../common/yomi.json";

const KINDS = {
  song: { icon: "🎤", label: "歌枠", className: "song" },
  game: { icon: "🎮", label: "ゲーム", className: "game" },
  talk: { icon: "💬", label: "雑談", className: "talk" },
  short: { icon: "📱", label: "ショート", className: "short" },
  members: { icon: "🔒", label: "メン限", className: "members-only" }
};
// 今は見られない配信の表示（歌リストと同じ言い方）
const LOCKED_LABELS = { unlisted: "限定公開", gone: "非公開/削除" };
const WEEKDAYS = [..."日月火水木金土"];
const ARTIST_CHIP_COUNT = 16;

// ===== 共通の道具 =====
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const NEW_TAB = 'target="_blank" rel="noopener"';

const escapeHtml = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// 「・」でつなぐ。途中で改行されるときは、項目の切れ目で折り返す
const joinInfo = items => items.filter(Boolean)
  .map((item, index, all) => `<span class="info">${item}${index < all.length - 1 ? "・" : ""}</span>`).join("");
// 漢字・ひらがな・カタカナの切れ目と「（」の前で折り返せるようにする。
// 長い英単語は途中で切れないので、スマホで少し小さくするための印を付ける
const softBreak = text => text
  .split(/([A-Za-zÀ-ÿ]{7,})/)
  .map((part, index) => index % 2
    ? `<span class="long-word">${escapeHtml(part)}</span>`
    : escapeHtml(part).replace(/([^ァ-ヶー])(?=[ァ-ヶ])|([ぁ-んァ-ヶー])(?=[一-龠])|.(?=（)/g, "$&<wbr>"))
  .join("");
const videoUrl = videoId => `https://www.youtube.com/watch?v=${videoId}`;
const shortUrl = videoId => `https://www.youtube.com/shorts/${videoId}`;

// 読みの順に並べる（歌リストと同じ決め方）
let yomiMap = {};
function normalize(str){
  return str.replace(/^[\s　]+|[\s　]+$/g, "");
}
function getYomi(text, artist) {
  const key = normalize(text);
  return yomiMap[`${key}||${normalize(artist || "")}`] || yomiMap[key] || key;
}
const compareYomi = (a, b) => a.localeCompare(b, "ja");

// 日本時間での年月日
function toJst(date) {
  const d = new Date(new Date(date).getTime() + 9 * 3600 * 1000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: WEEKDAYS[d.getUTCDay()] };
}
const formatDate = date => {
  const { year, month, day } = toJst(date);
  return `${year}/${month}/${day}`;
};

function formatMinutes(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}時間${m ? `${m}分` : ""}` : `${m}分`;
}

// 長さの表示。歌枠は最後の曲の終わりから出しているので「約」を付ける
function formatLength(stream) {
  if (!stream.seconds) return "";
  const minutes = Math.floor(stream.seconds / 60);
  if (stream.kind === "short") return minutes ? `${minutes}分${stream.seconds % 60}秒` : `${stream.seconds}秒`;
  return stream.kind === "song" ? `約${formatMinutes(Math.round(minutes / 10) * 10)}` : formatMinutes(minutes);
}

// 配信タイトルから【歌枠】や「初見さん歓迎」などを除く
function cleanTitle(title) {
  const cleaned = title
    .replace(/【[^】]*】/g, " ")
    .replace(/[#＃][^\s#＃]+/g, " ")
    .replace(/(寝る前に)?一曲(いかがですか|聞いてって).*$/, "")
    .replace(/🦊?\s*(初見さん|歌うの大好き).*$/u, "")
    .replace(/\s+/g, " ")
    .replace(/[\s🌙]+$/u, "")
    .trim();
  return cleaned || title;
}

const isLocked = stream => stream.status in LOCKED_LABELS;
const watchButton = stream => isLocked(stream)
  ? `<span class="locked-label">🔒 ${LOCKED_LABELS[stream.status]}</span>`
  : stream.members
  ? `<a class="btn members" href="${videoUrl(stream.videoId)}" ${NEW_TAB}>▶ YouTubeで見る<small>🔒 メンバー限定</small></a>`
  : `<a class="btn red" href="${stream.kind === "short" ? shortUrl(stream.videoId) : videoUrl(stream.videoId)}" ${NEW_TAB}>▶ YouTubeで見る</a>`;

const thumbnail = stream => isLocked(stream) ? "" :
  `<a href="${stream.kind === "short" ? shortUrl(stream.videoId) : videoUrl(stream.videoId)}" ${NEW_TAB} tabindex="-1" aria-hidden="true"><img src="https://i.ytimg.com/vi/${stream.videoId}/mqdefault.jpg" alt="" loading="lazy"></a>`;

const songList = songs => `
  <details class="songs">
    <summary>歌った曲（${songs.length}曲）</summary>
    <ol>${songs.map(song => `<li>${escapeHtml(song.title)}<small>${escapeHtml(song.artist)}</small></li>`).join("")}</ol>
  </details>`;

// 選ばれているボタンの見た目を切り替える
function markSelected(selector, isSelected) {
  $$(selector).forEach(button => {
    const on = isSelected(button);
    button.classList.toggle("on", on);
    button.setAttribute("aria-pressed", on);
  });
}

// ===== データをまとめる =====
const toSeconds = time => (time || "").split(":").reduce((total, part) => total * 60 + Number(part), 0);

// 歌リストのデータを、配信ごとにまとめる
function buildSongStreams(data) {
  const songKey = song => `${song.title}\n${song.artist}`;
  const sung = data.filter(item => item.title && !item.noSongs);
  const counts = {};
  sung.forEach(song => { counts[songKey(song)] = (counts[songKey(song)] || 0) + 1; });

  const streams = new Map();
  data.forEach(item => {
    if (!streams.has(item.videoId)) {
      streams.set(item.videoId, {
        kind: "song",
        videoId: item.videoId,
        title: cleanTitle(item.videoTitle).replace(/[\s🌙！!。]+$/u, ""),
        date: item.date,
        note: item.streamNote || "",
        status: item.status,
        members: item.status === "members",
        seconds: 0,
        songs: []
      });
    }
    if (!item.title || item.noSongs) return;

    const stream = streams.get(item.videoId);
    stream.seconds = Math.max(stream.seconds, toSeconds(item.endTime || item.time));
    stream.songs.push({
      title: item.title,
      artist: item.artist,
      count: counts[songKey(item)],
      guitar: (item.note || "").includes("弾き語り")
    });
  });

  return {
    streams: [...streams.values()],
    songCount: Object.keys(counts).length,
    singCount: sung.length
  };
}

const portalStatus = stream => stream.gone ? "gone" : stream.members ? "members" : "public";

// ゲームの配信に #番号 を付ける
function buildGames(games) {
  return games.map(game => ({
    ...game,
    streams: game.streams.map((stream, index) => ({
      ...stream, kind: "game", status: portalStatus(stream), number: index + 1, game
    }))
  }));
}

const buildVideos = (group, kind) => ({
  playlist: group.playlist,
  streams: group.streams.map(stream => ({
    ...stream, kind, status: portalStatus(stream), title: cleanTitle(stream.title)
  }))
});

// ===== カレンダー =====
// ゲーム以外のメン限は「メン限」として見せる
const displayKind = stream => KINDS[stream.members && stream.kind !== "game" ? "members" : stream.kind];

// ショートはカレンダーには出さず、「1年のまとめ」にだけ入れる
function setupCalendar(allStreams, shortStreams) {
  const dialog = $("#dayDialog");
  const days = new Map();
  allStreams.forEach(stream => {
    const { year, month, day } = toJst(stream.date);
    const key = `${year}-${month}-${day}`;
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(stream);
  });
  // 1日に複数あるときは、見られる配信を先にする
  const dayKeys = [...days.keys()].sort((a, b) => new Date(days.get(a)[0].date) - new Date(days.get(b)[0].date));
  days.forEach(streams => streams.sort((a, b) => isLocked(a) - isLocked(b) || new Date(a.date) - new Date(b.date)));

  // 月は「年×12＋月」の通し番号で扱う
  const monthOf = key => {
    const [year, month] = key.split("-").map(Number);
    return year * 12 + month - 1;
  };
  const monthIndexes = dayKeys.map(monthOf);
  const firstMonth = Math.min(...monthIndexes);
  const lastMonth = Math.max(...monthIndexes);
  let currentMonth = lastMonth;
  let currentDay = "";

  // 年月の選択ボックス（新しい月が上。年ごとに区切る）
  let options = "";
  for (let index = lastMonth; index >= firstMonth; index--) {
    const year = Math.floor(index / 12);
    if (index === lastMonth || index % 12 === 11) options += `<optgroup label="${year}年">`;
    options += `<option value="${index}">${year}年${index % 12 + 1}月</option>`;
    if (index === firstMonth || index % 12 === 0) options += "</optgroup>";
  }
  $("#monthSelect").innerHTML = options;

  const cellDetail = stream => {
    if (stream.kind === "song" && !stream.members) return `${stream.songs.length}曲`;
    if (stream.kind !== "game") return "";
    const fullName = stream.game.title.split(/[：:]/)[0];
    // short（略称）があれば、スマホではそちらを出す。なければ正式名を折り返して出す
    const short = stream.game.short;
    return `<span class="full-name${short ? " has-short" : ""}">${softBreak(fullName)}</span>${short ? `<span class="short-name">${softBreak(short)}</span>` : ""}#${stream.number}`;
  };

  function renderMonth() {
    const year = Math.floor(currentMonth / 12);
    const month = currentMonth % 12 + 1;
    const firstWeekday = new Date(year, month - 1, 1).getDay();
    const dayCount = new Date(year, month, 0).getDate();
    const counts = new Map();
    let html = WEEKDAYS.map(name => `<div class="weekday">${name}</div>`).join("") + "<i></i>".repeat(firstWeekday);

    for (let day = 1; day <= dayCount; day++) {
      const key = `${year}-${month}-${day}`;
      const streams = days.get(key);
      if (!streams) {
        html += `<div class="day empty">${day}</div>`;
        continue;
      }
      streams.forEach(stream => counts.set(displayKind(stream), (counts.get(displayKind(stream)) || 0) + 1));

      const kind = displayKind(streams[0]);
      const detail = streams.length > 1 ? `ほか${streams.length - 1}件` : cellDetail(streams[0]);
      html += `<button class="day ${kind.className}${isLocked(streams[0]) ? " locked" : ""}" data-key="${key}">${day}<span class="icon">${kind.icon}</span><strong>${kind.label}</strong><small>${detail}</small></button>`;
    }

    $("#calendarGrid").innerHTML = html;
    $("#monthSelect").value = currentMonth;
    $("#monthCount").innerHTML = Object.values(KINDS)
      .filter(kind => counts.has(kind))
      .map(kind => `<span>${kind.icon}${kind.label} ${counts.get(kind)}</span>`)
      .join("　") || "この月の配信はありません";
    $("#lockedNote").classList.toggle("hidden", !$(".day.locked"));
    $("#prevMonth").disabled = currentMonth <= firstMonth;
    $("#nextMonth").disabled = currentMonth >= lastMonth;
    markDay();
  }

  const moveTo = month => { currentMonth = month; renderMonth(); };
  const markDay = () => $$("button.day").forEach(cell => cell.classList.toggle("on", cell.dataset.key === currentDay));

  function showDay(key) {
    currentDay = key;
    if (monthOf(key) !== currentMonth) moveTo(monthOf(key));
    markDay();
    $("#prevDay").disabled = key === dayKeys[0];
    $("#nextDay").disabled = key === dayKeys[dayKeys.length - 1];
    $("#dayDetail").innerHTML = days.get(key).map(stream => {
      const kind = displayKind(stream);
      const { year, month, day, weekday } = toJst(stream.date);
      const title = stream.kind === "game" ? `${stream.game.title} #${stream.number}` : stream.title;
      const info = joinInfo([`${year}年${month}月${day}日（${weekday}）`, formatLength(stream)]);
      return `
        <div class="day-item">
          <span class="tag ${kind.className}">${kind.icon} ${kind.label}</span> <span class="sub">${info}</span>
          <h3>${escapeHtml(title)}</h3>
          ${stream.note ? `<p>${escapeHtml(stream.note)}</p>` : ""}
          ${stream.songs?.length ? songList(stream.songs) : ""}
          <div class="buttons">
            ${watchButton(stream)}
            ${stream.kind === "game" ? `<button class="btn" data-open-game="${stream.videoId}">このゲームの配信一覧</button>` : ""}
          </div>
        </div>`;
    }).join("");
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  const moveDay = step => showDay(dayKeys[dayKeys.indexOf(currentDay) + step]);

  $("#calendarGrid").addEventListener("click", event => {
    const cell = event.target.closest("button.day");
    if (cell) showDay(cell.dataset.key);
  });
  $("#dayDetail").addEventListener("click", event => {
    const button = event.target.closest("[data-open-game]");
    if (!button) return;
    dialog.close();
    openGame(button.dataset.openGame);
  });
  $("#prevDay").addEventListener("click", () => moveDay(-1));
  $("#nextDay").addEventListener("click", () => moveDay(1));
  $("#closeDialog").addEventListener("click", () => dialog.close());
  // 画面の外側を押しても閉じる
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
  $("#prevMonth").addEventListener("click", () => moveTo(currentMonth - 1));
  $("#nextMonth").addEventListener("click", () => moveTo(currentMonth + 1));
  $("#monthSelect").addEventListener("change", event => moveTo(Number(event.target.value)));
  renderMonth();

  setupYear([...allStreams, ...shortStreams], month => { moveTo(Math.min(Math.max(month, firstMonth), lastMonth)); showView("month"); });
}

// ===== 1年のまとめ =====
function showView(view) {
  markSelected("[data-view]", button => button.dataset.view === view);
  $("#monthView").classList.toggle("hidden", view !== "month");
  $("#yearView").classList.toggle("hidden", view !== "year");
}

// 同じ名前のものを数えて、多い順に並べる。yomiOf を渡すと、同じ回数のものは読みの順にする
function ranking(names, yomiOf) {
  const counts = new Map();
  names.forEach(name => counts.set(name, (counts.get(name) || 0) + 1));
  return [...counts].sort((a, b) => b[1] - a[1] || (yomiOf ? compareYomi(yomiOf(a[0]), yomiOf(b[0])) : 0));
}

function setupYear(allStreams, openMonth) {
  const kinds = Object.values(KINDS);
  const years = [...new Set(allStreams.map(stream => toJst(stream.date).year))].sort((a, b) => b - a);
  let index = 0;

  $("#yearSelect").innerHTML = years.map((year, i) => `<option value="${i}">${year}年</option>`).join("");

  // 同じ回数なら同じ順位にする。5位と同じ回数のものは、6件目以降も出す
  const rankingList = (rows, unit) => `<ol class="ranking">${rows.filter(row => row[1] >= rows[Math.min(4, rows.length - 1)][1]).map(([name, count]) => {
    const rank = rows.findIndex(row => row[1] === count) + 1;
    const [main, side] = name.split("\n");
    return `<li><b>${rank}</b><span>${escapeHtml(main)}${side ? `<small>${escapeHtml(side)}</small>` : ""}</span><em>${count}${unit}</em></li>`;
  }).join("")}</ol>`;

  function render() {
    const year = years[index];
    const streams = allStreams.filter(stream => toJst(stream.date).year === year);
    const countOf = (list, kind) => list.filter(stream => displayKind(stream) === kind).length;
    const hours = Math.round(streams.reduce((total, stream) => total + stream.seconds, 0) / 3600);
    const months = Array.from({ length: 12 }, (_, i) => streams.filter(stream => toJst(stream.date).month === i + 1));
    const max = Math.max(...months.map(list => list.length));

    $("#yearSelect").value = index;
    $("#prevYear").disabled = index === years.length - 1;
    $("#nextYear").disabled = index === 0;
    $("#yearSummary").innerHTML = `
      <p class="year-total"><strong>${streams.length}</strong>本<span>合計 約${hours.toLocaleString()}時間</span></p>
      <ul class="year-kinds">${kinds.map(kind => `
        <li><i class="bar-${kind.className}"></i>${kind.icon} ${kind.label}<b>${countOf(streams, kind)}</b></li>`).join("")}</ul>
      <div class="year-months">${months.map((list, i) => `
        <button data-month="${year * 12 + i}" ${list.length ? "" : "disabled"} aria-label="${i + 1}月 ${list.length}本">
          <span>${i + 1}月</span>
          <span class="bar" style="width:${list.length / max * 100}%">${kinds.map(kind => {
            const count = countOf(list, kind);
            return count ? `<i class="bar-${kind.className}" style="flex:${count}"></i>` : "";
          }).join("")}</span>
          <b>${list.length || ""}</b>
        </button>`).join("")}</div>
      <p class="sub">月を押すと、その月のカレンダーが開きます（ショートはカレンダーには出ません）。非公開/削除になった配信も数えています。</p>`;

    const songs = streams.flatMap(stream => stream.songs || []);
    const songRanking = ranking(songs.map(song => `${song.title}\n${song.artist}`), name => getYomi(...name.split("\n")));
    const artistRanking = ranking(songs.map(song => song.artist).filter(Boolean), name => getYomi(name));
    const games = ranking(streams.filter(stream => stream.kind === "game").map(stream => stream.game.title));
    $("#yearRecords").innerHTML = `
      ${songs.length ? `<div class="box">
        <h2>🎤 歌の記録</h2>
        <p class="record-total">${songRanking.length.toLocaleString()}曲・${songs.length.toLocaleString()}歌唱</p>
        <div class="record-columns">
          <div><h3>よく歌った曲</h3>${rankingList(songRanking, "回")}</div>
          <div><h3>よく歌ったアーティスト</h3>${rankingList(artistRanking, "回")}</div>
        </div>
      </div>` : ""}
      ${games.length ? `<div class="box">
        <h2>🎮 遊んだゲーム</h2>
        <p class="record-total">${games.length}本</p>
        <ul class="played">${games.map(([title, count]) => `<li><span>${escapeHtml(title)}</span><em>${count}回</em></li>`).join("")}</ul>
      </div>` : ""}`;
  }

  const moveTo = i => { index = i; render(); };
  $$("[data-view]").forEach(button => button.addEventListener("click", () => showView(button.dataset.view)));
  $("#yearSelect").addEventListener("change", event => moveTo(Number(event.target.value)));
  $("#prevYear").addEventListener("click", () => moveTo(index + 1));
  $("#nextYear").addEventListener("click", () => moveTo(index - 1));
  $("#yearSummary").addEventListener("click", event => {
    const button = event.target.closest("[data-month]");
    if (button) { openMonth(Number(button.dataset.month)); window.scrollTo(0, 0); }
  });
  showView("month");
  render();
}

// ===== 歌枠 =====
function songCard(stream, reason) {
  const info = joinInfo([formatDate(stream.date), formatLength(stream), `${stream.songs.length}曲`]);
  const names = stream.songs.slice(0, 3).map(song => escapeHtml(song.title)).join("／");
  return `
    <div class="card">
      ${thumbnail(stream)}
      <div>
        <span class="sub">${info}</span>
        <h3>${escapeHtml(stream.title)}</h3>
        ${reason ? `<p class="reason">${escapeHtml(reason)}</p>` : `<p class="sub">${names} など</p>`}
      </div>
      <div class="wide">
        ${songList(stream.songs)}
        <div class="buttons">${watchButton(stream)}</div>
      </div>
    </div>`;
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const LENGTH_RULES = {
  short: minutes => minutes <= 100,
  middle: minutes => minutes > 100 && minutes <= 135,
  long: minutes => minutes > 135
};
const MOOD_RULES = {
  often: { match: song => song.count >= 10, text: n => `よく歌う曲が${n}曲` },
  rare: { match: song => song.count <= 2, text: n => `歌った回数が2回以下の曲が${n}曲` },
  guitar: { match: song => song.guitar, text: n => `弾き語り${n}曲` }
};

// 質問の答えに合う歌枠を3つ選ぶ
function recommend(streams, { length, mood, artists }) {
  const lengthRule = LENGTH_RULES[length];
  const moodRule = MOOD_RULES[mood];
  let candidates = lengthRule ? streams.filter(stream => lengthRule(stream.seconds / 60)) : streams;
  let message = "";

  // 弾き語りは枠が限られるので、長さが合うものがなければ長さの条件を外す
  if (mood === "guitar") {
    const hasGuitar = stream => stream.songs.some(moodRule.match);
    if (candidates.some(hasGuitar)) {
      candidates = candidates.filter(hasGuitar);
    } else {
      candidates = streams.filter(hasGuitar);
      message = "弾き語りの枠は限られるので、長さの条件を外しています";
    }
  }

  const picks = candidates.map(stream => {
    const reasons = [];
    let score = Math.random() * 0.5;

    const artistHits = artists
      .map(artist => ({ artist, count: stream.songs.filter(song => song.artist === artist).length }))
      .filter(hit => hit.count > 0)
      .sort((a, b) => b.count - a.count);
    artistHits.forEach(hit => { score += 3 + hit.count; });
    if (artistHits.length) {
      reasons.push(artistHits.slice(0, 3).map(hit => `${hit.artist} ${hit.count}曲`).join("、"));
    }

    if (moodRule) {
      const count = stream.songs.filter(moodRule.match).length;
      score += count / stream.songs.length * 12;
      if (count) reasons.push(moodRule.text(count));
    }
    return { stream, score, reason: reasons.join("／") };
  }).sort((a, b) => b.score - a.score).slice(0, 3);

  return { picks, message };
}

function setupSongs({ streams, songCount, singCount }) {
  const playable = streams.filter(stream => stream.status === "public" && stream.songs.length > 0);
  $("#songTotal").textContent = `${songCount.toLocaleString()}曲・${singCount.toLocaleString()}歌唱`;

  // アーティストは、歌った枠が多い順にボタンへ。残りは選択ボックスへ
  const artistCounts = {};
  playable.forEach(stream => {
    new Set(stream.songs.map(song => song.artist).filter(Boolean)).forEach(artist => {
      artistCounts[artist] = (artistCounts[artist] || 0) + 1;
    });
  });
  const artists = Object.keys(artistCounts).sort((a, b) => artistCounts[b] - artistCounts[a]);
  const chip = (artist, checked) =>
    `<label><input type="checkbox" name="artist" value="${escapeHtml(artist)}"${checked ? " checked" : ""}><span>${escapeHtml(artist)}</span></label>`;

  $("#artistChips").innerHTML = artists.slice(0, ARTIST_CHIP_COUNT).map(artist => chip(artist, false)).join("");
  $("#moreArtists").insertAdjacentHTML("beforeend", artists
    .slice(ARTIST_CHIP_COUNT)
    .sort((a, b) => compareYomi(getYomi(a), getYomi(b)))
    .map(artist => `<option value="${escapeHtml(artist)}">${escapeHtml(artist)}</option>`).join(""));
  $("#moreArtists").addEventListener("change", event => {
    const select = event.target;
    if (!select.value) return;
    $("#artistChips").insertAdjacentHTML("beforeend", chip(select.value, true));
    select.selectedOptions[0].remove();
    select.value = "";
  });

  $("#quiz").addEventListener("submit", event => {
    event.preventDefault();
    const form = new FormData(event.target);
    const { picks, message } = recommend(playable, {
      length: form.get("length"),
      mood: form.get("mood"),
      artists: form.getAll("artist")
    });
    $("#quizResult").innerHTML = `
      <h3>${picks.length ? `おすすめはこの${picks.length}枠` : "合う歌枠が見つかりませんでした"}</h3>
      ${message ? `<p class="sub list-head">${message}</p>` : ""}
      <div class="list">${picks.map(pick => songCard(pick.stream, pick.reason)).join("")}</div>`;
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("#quizResult").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" });
  });

  const showRandom = () => {
    $("#randomList").innerHTML = shuffle(playable).slice(0, 3).map(stream => songCard(stream)).join("");
  };
  $("#reroll").addEventListener("click", showRandom);
  showRandom();
}

// ===== ゲーム =====
function setupGames(games) {
  $("#game").innerHTML = games.map(game => {
    const hours = Math.round(game.streams.reduce((total, stream) => total + stream.seconds, 0) / 3600);
    const total = hours ? `・合計 約${hours}時間` : "";
    return `
      <details class="fold">
        <summary><div>
          <h2>${escapeHtml(game.title)}</h2>
          <span class="sub">${game.label ? `<span class="tag game">${escapeHtml(game.label)}</span>` : ""}全${game.streams.length}回${total}</span>
        </div></summary>
        <div class="fold-body">
          ${game.playlist ? `<p><a class="btn red" href="${escapeHtml(game.playlist)}" ${NEW_TAB}>▶ 再生リストで見る</a></p>` : ""}
          ${game.streams.map(stream => {
            const locked = isLocked(stream);
            const tag = locked ? "div" : "a";
            const action = locked ? `🔒 ${LOCKED_LABELS[stream.status]}` : stream.members ? "🔒 見る" : "▶ 見る";
            return `
            <${tag} class="episode${locked ? " locked" : ""}" id="game-${stream.videoId}"${locked ? "" : ` href="${videoUrl(stream.videoId)}" ${NEW_TAB}`}>
              <b>#${stream.number}</b>
              <span>
                <span class="sub">${joinInfo([formatDate(stream.date), formatLength(stream)])}</span>
                ${stream.note ? `<span class="note">${escapeHtml(stream.note)}</span>` : ""}
              </span>
              <span class="play${stream.members ? " lock" : ""}">${action}</span>
            </${tag}>`;
          }).join("")}
        </div>
      </details>`;
  }).join("");
}

// カレンダーから、そのゲームを開いた状態で表示する
function openGame(videoId) {
  const target = document.getElementById(`game-${videoId}`).closest("details");
  showTab("game");
  $$("#game details").forEach(details => { details.open = details === target; });
  target.scrollIntoView();
}

// ===== 雑談・ショート =====
// 再生リストのボタンと、日付順のカードを出す
function renderVideoList(name, { playlist, streams }, sort) {
  const sorted = [...streams].sort((a, b) => new Date(b.date) - new Date(a.date));
  if (sort === "old") sorted.reverse();

  $(`#${name}Playlist`).parentElement.classList.toggle("hidden", !playlist);
  $(`#${name}Playlist`).href = playlist;
  $(`#${name}List`).innerHTML = sorted.map(stream => `
    <div class="card${stream.kind === "short" ? " short-card" : ""}${isLocked(stream) ? " no-image" : ""}">
      ${thumbnail(stream)}
      <div>
        <span class="sub">${joinInfo([formatDate(stream.date), formatLength(stream)])}</span>
        <h3>${escapeHtml(stream.title)}</h3>
        ${stream.note ? `<p>${escapeHtml(stream.note)}</p>` : ""}
        <div class="buttons">${watchButton(stream)}</div>
      </div>
    </div>`).join("") || "<p>まだありません</p>";
}

function setupTalk(talk) {
  let group = "public";
  let sort = "new";

  function render() {
    renderVideoList("talk", talk[group], sort);
    markSelected("[data-talk]", button => button.dataset.talk === group);
    markSelected("[data-sort]", button => button.dataset.sort === sort);
  }
  $$("[data-talk]").forEach(button => button.addEventListener("click", () => { group = button.dataset.talk; render(); }));
  $$("[data-sort]").forEach(button => button.addEventListener("click", () => { sort = button.dataset.sort; render(); }));
  render();
}

function setupShorts(shorts) {
  function render(sort) {
    renderVideoList("short", shorts, sort);
    markSelected("[data-short-sort]", button => button.dataset.shortSort === sort);
  }
  $$("[data-short-sort]").forEach(button => button.addEventListener("click", () => render(button.dataset.shortSort)));
  render("new");
}

// ===== タブ =====
function showTab(name) {
  markSelected("[data-tab]", button => button.dataset.tab === name);
  $$("main > section").forEach(section => section.classList.toggle("hidden", section.id !== name));
  window.scrollTo(0, 0);
}
$$("[data-tab]").forEach(button => button.addEventListener("click", () => showTab(button.dataset.tab)));

// サムネイルが読み込めないときは、画像の場所を詰める
document.addEventListener("error", event => {
  if (event.target.tagName !== "IMG") return;
  event.target.closest(".card")?.classList.add("no-image");
  event.target.parentElement.remove();
}, true);

// ===== はじまり =====
async function loadJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}

Promise.all([
  loadJson("portal.json"),
  loadJson(SONG_DATA_URL),
  loadJson(YOMI_URL).catch(() => ({})) // 読みがなくても、ほかの表示は続ける
]).then(([portal, songData, yomi]) => {
  yomiMap = yomi;
  const songs = buildSongStreams(songData);
  const games = buildGames(portal.games);
  const talk = { public: buildVideos(portal.talk.public, "talk"), members: buildVideos(portal.talk.members, "talk") };
  const shorts = buildVideos(portal.shorts || { playlist: "", streams: [] }, "short");

  // 歌リストとポータルの両方にある配信（メン限の雑談など）は、ポータル側だけを使う
  const portalStreams = [...games.flatMap(game => game.streams), ...talk.public.streams, ...talk.members.streams];
  const portalIds = new Set(portalStreams.map(stream => stream.videoId));
  songs.streams = songs.streams.filter(stream => !portalIds.has(stream.videoId));

  setupCalendar([...songs.streams, ...portalStreams], shorts.streams);
  setupSongs(songs);
  setupGames(games);
  setupTalk(talk);
  setupShorts(shorts);
  $("#message").remove();
  $("#main").classList.remove("hidden");
}).catch(error => {
  console.error(error);
  $("#message").textContent = "データを読み込めませんでした。時間をおいて、もう一度開いてみてください。";
});
