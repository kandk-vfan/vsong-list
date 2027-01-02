// ブックマークとプレイリストを、見ている人のブラウザ内(localStorage)に保存する
(() => {
  // 同じドメインの他のリストと混ざらないよう、URLのフォルダ名ごとに分ける
  const STORAGE_KEY = `vsong-list:${location.pathname.split("/")[1] || "root"}`;

  const songWatchers = new Set();

  // まだ何も保存していない人には「お気に入り」を1つ用意しておく
  function defaultData(){
    return {
      bookmarks: [],
      playlists: [{ id: "default", name: "お気に入り", songs: [] }]
    };
  }

  function read(){
    try{
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if(Array.isArray(saved?.bookmarks) && Array.isArray(saved?.playlists)){
        return saved;
      }
    }catch(e){
      // 読めないときは初期状態として扱う
    }
    return defaultData();
  }

  // 保存できないとき(容量不足、保存を禁止する設定など)は例外になる
  function write(saved){
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  }

  function findPlaylist(saved, playlistId){
    return saved.playlists.find(p => p.id === playlistId);
  }

  function notifyBookmarks(){
    window.onBookmarksChanged?.(getBookmarks());
  }

  function notifyPlaylists(){
    window.onPlaylistsChanged?.(getPlaylists());
  }

  function notifySongs(playlistId){
    [...songWatchers]
      .filter(w => !playlistId || w.playlistId === playlistId)
      .forEach(w => w.callback(getSongs(w.playlistId)));
  }

  function songKey(title, artist, videoId, time){
    return `${title}||${artist}||${videoId}||${time}`;
  }

  // ---------- 配信ブックマーク ----------

  function getBookmarks(){
    return new Set(read().bookmarks);
  }

  function toggleBookmark(videoId, shouldAdd){
    const saved = read();
    saved.bookmarks = saved.bookmarks.filter(id => id !== videoId);
    if(shouldAdd) saved.bookmarks.push(videoId);
    write(saved);
    notifyBookmarks();
  }

  // ---------- プレイリスト ----------

  function getPlaylists(){
    return read().playlists.map(p => ({ id: p.id, name: p.name }));
  }

  function createPlaylist(name){
    const saved = read();
    const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    saved.playlists.push({ id, name, songs: [] });
    write(saved);
    notifyPlaylists();
    return id;
  }

  function renamePlaylist(playlistId, name){
    const saved = read();
    const playlist = findPlaylist(saved, playlistId);
    if(!playlist) return;
    playlist.name = name;
    write(saved);
    notifyPlaylists();
  }

  function deletePlaylist(playlistId){
    const saved = read();
    saved.playlists = saved.playlists.filter(p => p.id !== playlistId);
    write(saved);
    notifyPlaylists();
  }

  // ---------- プレイリストの中の曲 ----------

  function getSongs(playlistId){
    const playlist = findPlaylist(read(), playlistId);
    return (playlist?.songs || []).map(s => ({
      ...s,
      key: songKey(s.title, s.artist, s.videoId, s.time)
    }));
  }

  function getPlaylistsContainingSong(title, artist, videoId, time){
    const key = songKey(title, artist, videoId, time);
    return Object.fromEntries(
      getPlaylists().map(p => [p.id, getSongs(p.id).some(s => s.key === key)])
    );
  }

  function addSongToPlaylist(playlistId, title, artist, videoId, time, note){
    const saved = read();
    const playlist = findPlaylist(saved, playlistId);
    if(!playlist) return;

    const key = songKey(title, artist, videoId, time);
    if(playlist.songs.some(s => songKey(s.title, s.artist, s.videoId, s.time) === key)) return;

    playlist.songs.push({ title, artist, videoId, time, note: note || "" });
    write(saved);
    notifySongs(playlistId);
  }

  function removeSongFromPlaylist(playlistId, title, artist, videoId, time){
    const saved = read();
    const playlist = findPlaylist(saved, playlistId);
    if(!playlist) return;

    const key = songKey(title, artist, videoId, time);
    playlist.songs = playlist.songs.filter(s => songKey(s.title, s.artist, s.videoId, s.time) !== key);
    write(saved);
    notifySongs(playlistId);
  }

  // orderedKeysは画面に出ている曲だけなので、非表示の曲(視聴不可など)は元の位置に残す
  function reorderPlaylistSongs(playlistId, orderedKeys){
    const saved = read();
    const playlist = findPlaylist(saved, playlistId);
    if(!playlist) return;

    const byKey = new Map(playlist.songs.map(s => [songKey(s.title, s.artist, s.videoId, s.time), s]));
    const ordered = orderedKeys.filter(k => byKey.has(k));
    const moving = new Set(ordered);
    let i = 0;

    playlist.songs = [...byKey.keys()].map(k => byKey.get(moving.has(k) ? ordered[i++] : k));
    write(saved);
    notifySongs(playlistId);
  }

  // 曲の変更を見張る。戻り値の関数を呼ぶと見張りをやめる
  function watchPlaylistSongs(playlistId, callback){
    const watcher = { playlistId, callback };
    songWatchers.add(watcher);
    callback(getSongs(playlistId));
    return () => songWatchers.delete(watcher);
  }

  // 同じブラウザの別タブで変更されたとき、こちらの表示にも反映する
  window.addEventListener("storage", (e) => {
    if(e.key !== STORAGE_KEY && e.key !== null) return;
    notifyBookmarks();
    notifyPlaylists();
    notifySongs();
  });

  window.vsongStore = {
    getBookmarks,
    toggleBookmark,
    getPlaylists,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    getPlaylistsContainingSong,
    addSongToPlaylist,
    removeSongFromPlaylist,
    reorderPlaylistSongs,
    watchPlaylistSongs
  };
})();
