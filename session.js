(() => {
  const config = window.SONGLIST_CONFIG || {};
  const params = new URLSearchParams(location.search);
  const listId = params.get('list');
  const id = listId || params.get('id');
  if (listId) {
    const back = document.querySelector('#session-back');
    back.href = './?list=' + encodeURIComponent(listId);
    back.hidden = false;
  }
  const status = document.querySelector('#session-page-status');
  const list = document.querySelector('#session-page-songs');
  const pitches = {C:0,'B#':0,'C#':1,Db:1,D:2,'D#':3,Eb:3,E:4,Fb:4,'E#':5,F:5,'F#':6,Gb:6,G:7,'G#':8,Ab:8,A:9,'A#':10,Bb:10,B:11,Cb:11};
  const sharp = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  const flat = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
  function sungKey(song) {
    const match = String(song.key || '').normalize('NFKC').trim().replace(/♯/g,'#').replace(/♭/g,'b').match(/^([A-G](?:#|b)?)(m?)$/i);
    if (!match) return '未設定';
    const tonic = match[1][0].toUpperCase() + match[1].slice(1);
    if (!(tonic in pitches)) return '未設定';
    const minor = match[2].toLowerCase() === 'm';
    const notes = tonic.includes('b') || ['F','Dm','Gm','Cm','Fm','Bbm','Ebm','Abm'].includes(tonic + (minor ? 'm' : '')) ? flat : sharp;
    const shift = Number(song.transpose) || 0;
    return notes[((pitches[tonic] + shift) % 12 + 12) % 12] + (minor ? 'm' : '');
  }
  const searchDialog = document.querySelector('#session-search-dialog');
  const destinations = document.querySelector('#session-search-destinations');
  document.querySelector('#session-search-close').addEventListener('click', () => searchDialog.close());
  let backdropPointer = false;
  searchDialog.addEventListener('pointerdown', event => { backdropPointer = event.target === searchDialog; });
  searchDialog.addEventListener('pointercancel', () => { backdropPointer = false; });
  searchDialog.addEventListener('click', event => {
    if ((backdropPointer && event.target === searchDialog) || event.target.closest('a[href]')) searchDialog.close();
    backdropPointer = false;
  });
  searchDialog.addEventListener('auxclick', event => {
    if (event.button === 1 && event.target.closest('a[href]')) searchDialog.close();
  });
  function openSearch(song) {
    document.querySelector('#session-search-song').textContent = song.artist + ' / ' + song.title;
    destinations.replaceChildren();
    const items = window.SonglistCore.searchDestinations(song);
    for (const [name, labels] of [
      ['動画', ['YouTube', 'YouTube カラオケ']],
      ['歌詞・コード', ['Chordwiki', 'コード譜', '歌詞']],
      ['楽曲情報', ['作詞作曲検索', 'Wikipedia検索']]
    ]) {
      const group = document.createElement('section');
      group.className = 'search-group';
      const heading = document.createElement('h3');
      heading.textContent = name;
      const links = document.createElement('div');
      links.className = 'search-group-links';
      for (const option of items.filter(item => labels.includes(item.label))) {
        const link = document.createElement('a');
        link.className = 'button button-outline';
        link.href = option.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = option.label + ' ↗';
        links.append(link);
      }
      group.append(heading, links);
      destinations.append(group);
    }
    searchDialog.showModal();
  }

  async function load() {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '') || !config.supabaseUrl || !config.supabaseAnonKey) throw new Error();
    const headers = {apikey:config.supabaseAnonKey,'Content-Type':'application/json'};
    if (config.supabaseAnonKey.startsWith('eyJ')) headers.Authorization = 'Bearer ' + config.supabaseAnonKey;
    const response = await fetch(config.supabaseUrl.replace(/\/+$/u,'') + '/rest/v1/rpc/' + (listId ? 'get_public_session_for_list' : 'get_public_session'), {
      method:'POST',headers,body:JSON.stringify({p_share_id:id}),credentials:'omit',cache:'no-store'
    });
    if (!response.ok) throw new Error();
    const data = (await response.json())[0];
    if (!data && listId) { status.textContent = '共有中のセッション曲リストはありません。'; return; }
    if (!data || !Array.isArray(data.songs)) throw new Error();
    document.querySelector('#session-page-title').textContent = data.title;
    document.title = data.title + ' | ソングリスト';
    status.textContent = data.songs.length ? data.songs.length + '曲' : '曲はまだありません。';
    for (const song of data.songs) {
      const item = document.createElement('li');
      const title = document.createElement('strong');
      const titleButton = document.createElement('button');
      titleButton.type = 'button';
      titleButton.className = 'song-title-search session-title-search';
      titleButton.textContent = song.title;
      titleButton.setAttribute('aria-haspopup', 'dialog');
      titleButton.addEventListener('click', () => openSearch(song));
      title.append(titleButton);
      const artist = document.createElement('span');
      artist.textContent = song.artist;
      const key = document.createElement('small');
      const shift = Number(song.transpose) || 0;
      key.textContent = '(' + (shift === 0 ? '±0' : shift > 0 ? '+' + shift : shift) + ') ' + (song.key || '未設定') + ' → ' + sungKey(song);
      const search = document.createElement('button');
      search.type = 'button';
      search.className = 'button button-outline session-page-search';
      search.textContent = '検索';
      search.setAttribute('aria-haspopup', 'dialog');
      search.addEventListener('click', () => openSearch(song));
      item.append(title,artist,key,search); list.append(item);
    }
  }
  load().catch(() => { status.textContent = 'リストを読み込めませんでした。URLと通信状態をご確認ください。'; });
})();
