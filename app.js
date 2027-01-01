(() => {
  const $ = (selector) => document.querySelector(selector);
  const config = window.SONGLIST_CONFIG || {};
  const hiragana = Array.from('あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽゔ');
  const keys = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B', 'Cm', 'C#m', 'Dbm', 'Dm', 'D#m', 'Ebm', 'Em', 'Fm', 'F#m', 'Gbm', 'Gm', 'G#m', 'Abm', 'Am', 'A#m', 'Bbm', 'Bm'];
  const pitchByName = { C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11 };
  const sharpNotes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const flatNotes = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });
  let songs = [];
  let user = null;
  let supabase = null;
  let pendingImport = [];
  let toastTimer = 0;
  const Core = window.SonglistCore;
  const Practice = window.SonglistPractice;
  let editorPractice = null;
  let historyEditing = null;
  let historyLimit = 100;
  let historySongId = '';
  let drafts;
  try { drafts = Core.draftStore(window.localStorage); }
  catch (_) { drafts = Core.draftStore({ get length() { throw new Error('Storage unavailable'); }, setItem() { throw new Error('Storage unavailable'); } }); }
  const draftId = crypto.randomUUID();
  let revision = 0;
  let baseSongs = [];
  let loadState = 'idle';
  let dirty = false;
  let saving = false;
  let saveTask = null;
  let stamp = 0;
  let storageError = false;
  let pendingDrafts = [];
  let restoreSource = null;
  let conflictState = null;
  let shareRecord = null;
  let pageLimit = 100;
  let incrementalList = null;
  let listRenderGeneration = 0;
  const authReturnParams = new URLSearchParams(window.location.hash.slice(1));
  const authQueryParams = new URLSearchParams(window.location.search);
  let recoveryMode = authReturnParams.get('type') === 'recovery';
  const confirmationReturn = authQueryParams.get('auth') === 'confirmed' || authReturnParams.get('type') === 'signup';
  const authLinkError = authReturnParams.get('error_code') || authQueryParams.get('error_code') || authReturnParams.get('error') || authQueryParams.get('error');
  let authBusy = false;
  let mailCooldown = 0;
  let loadGeneration = 0;
  let activeListLoad = null;
  const mobileLayout = window.matchMedia('(max-width: 700px)');
  const openMobileSongs = new Set();
  let renderedListScope = '';
  let renderedListFilter = '';
  let sharedListMode = false;
  let sharedListRecord = null;
  let authMode = 'signup';
  let artistView = false;
  const collapsedArtists = new Set();
  let sessionRevision = 0, sessionSelected = new Set(), sessionBusy = false;

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function getKanaInitial(value) {
    if (!value) return '';
    const char = normalizeReading(value).charAt(0);
    if (hiragana.includes(char)) return char;
    return '';
  }

  function normalizeReading(value) {
    return Array.from(String(value || '').normalize('NFKC').trim(), (char) => {
      const code = char.charCodeAt(0);
      return code >= 0x30a1 && code <= 0x30f6 ? String.fromCharCode(code - 0x60) : char;
    }).join('');
  }

  function inferReadingFromName(value) {
    const text = String(value || '').trim();
    return /^[\u3041-\u3096\u3099\u309a\u30a1-\u30f6ー・\s　]+$/u.test(text) ? normalizeReading(text) : '';
  }

  function syncInferredReading(nameInput, readingInput) {
    const previous = readingInput.dataset.autoReading;
    if (!readingInput.value || (previous !== undefined && readingInput.value === previous)) {
      const inferred = inferReadingFromName(nameInput.value);
      readingInput.value = inferred;
      readingInput.dataset.autoReading = inferred;
    } else {
      delete readingInput.dataset.autoReading;
    }
  }

  function fillKeySelect(select, selected) {
    select.innerHTML = '<option value="">未設定</option>' + keys.map((key) => '<option value="' + key + '">' + key + '</option>').join('');
    const normalized = normalizeKey(selected);
    if (keys.includes(normalized)) select.value = normalized;
    else if (selected) {
      const option = document.createElement('option');
      option.value = selected;
      option.textContent = selected + '（登録済み）';
      select.append(option);
      select.value = selected;
    }
  }

  function normalizeKey(value) {
    return String(value || '').normalize('NFKC').trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  }

  function keyInfo(key) {
    const match = normalizeKey(key).match(/^([A-G](?:#|b)?)(m?)$/i);
    if (!match) return null;
    const tonic = match[1].charAt(0).toUpperCase() + match[1].slice(1);
    if (!(tonic in pitchByName)) return null;
    const minor = match[2].toLowerCase() === 'm';
    const flatPreferred = ['F', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm'].includes(tonic + (minor ? 'm' : ''));
    return { pitch: pitchByName[tonic], minor, flat: tonic.includes('b') || flatPreferred };
  }

  function keyName(pitch, minor, flat) {
    const table = flat ? flatNotes : sharpNotes;
    return table[((pitch % 12) + 12) % 12] + (minor ? 'm' : '');
  }

  function sungKey(song) {
    const parsed = keyInfo(song.key);
    if (!parsed) return '';
    return keyName(parsed.pitch + Number(song.transpose || 0), parsed.minor, parsed.flat);
  }

  function parallelKey(key) {
    const parsed = keyInfo(key);
    if (!parsed) return '';
    return keyName(parsed.pitch + (parsed.minor ? 3 : -3), !parsed.minor, parsed.flat);
  }

  function signed(value) {
    const number = Number(value || 0);
    return number === 0 ? '±0' : number > 0 ? '+' + number : String(number);
  }

  function localDate() {
    const date = new Date();
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function formatDate(value) {
    if (!value) return '未記録';
    const match = String(value).match(/^(\d{4})-(\d\d)-(\d\d)$/);
    return match ? match[1] + '.' + match[2] + '.' + match[3] : value;
  }

  function announce(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('show'), 2800);
  }

  function userDisplayName(account = user) {
    if (!account) return '';
    const metadata = account.user_metadata || {};
    return String(metadata.full_name || metadata.name || 'ユーザー').trim();
  }

  const defaultMainColor = '#24804b';
  function normalizeMainColor(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : defaultMainColor;
  }

  function applyMainColor(value) {
    const color = normalizeMainColor(value);
    const channels = color.slice(1).match(/../g).map(part => parseInt(part, 16) / 255);
    const [r, g, b] = channels;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const delta = max - min, lightness = (max + min) / 2;
    let hue = 145;
    if (delta) {
      if (max === r) hue = 60 * ((g - b) / delta);
      else if (max === g) hue = 60 * (2 + (b - r) / delta);
      else hue = 60 * (4 + (r - g) / delta);
    }
    const saturation = delta ? delta / (1 - Math.abs(2 * lightness - 1)) : 0;
    const root = document.documentElement;
    root.style.setProperty('--theme-hue-shift', String(color === defaultMainColor ? 0 : hue - 145));
    root.style.setProperty('--theme-saturation', String(color === defaultMainColor ? 1 : saturation / .56));
    const accent = color === defaultMainColor ? color : 'hsl(' + hue + ' ' + Math.min(85, saturation * 100) + '% ' + Math.max(22, Math.min(39, lightness * 100)) + '%)';
    root.style.setProperty('--theme-main', accent);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  }

  function accountMainColor() {
    return normalizeMainColor(sharedListMode ? sharedListRecord?.main_color : user?.user_metadata?.main_color);
  }

  async function saveMainColor(event) {
    event.preventDefault();
    if (!personalView() || !supabase) return;
    const accountId = user.id;
    const color = normalizeMainColor($('#main-color').value);
    const button = $('#theme-save');
    button.disabled = true;
    $('#theme-error').classList.add('hidden');
    try {
      const { data, error } = await supabase.auth.updateUser({ data: { main_color: color } });
      if (error || !data?.user) throw error || new Error('Missing user');
      if (user?.id !== accountId) return;
      user = data.user;
      applyMainColor(accountMainColor());
      announce('メインカラーを保存しました。');
    } catch (_) {
      if (user?.id === accountId) showError($('#theme-error'), 'カラーを保存できませんでした。再度お試しください。');
    } finally { button.disabled = false; }
  }

  function personalView() {
    return Boolean(user && !sharedListMode);
  }

  function updateListTitle() {
    const name = sharedListMode ? sharedListRecord?.display_name : userDisplayName();
    $('#list-title').textContent = name ? name + 'のソングリスト' : 'マイソングリスト';
  }

  function setSyncState(label, state) {
    $('#sync-label').textContent = label;
    $('#sync-status').classList.remove('ok', 'warn');
    if (state) $('#sync-status').classList.add(state);
  }

  function updatePreview() {
    const tempSong = { key: $('#song-key').value, transpose: Number($('#transpose-value').value || 0) };
    const effective = sungKey(tempSong);
    const relative = parallelKey(effective);
    const preview = $('#key-preview');
    preview.innerHTML = '<span class="key-chip">' + escapeHtml(effective || '—') + '</span><span class="parallel-link">/</span><span class="parallel-chip">' + escapeHtml(relative || '—') + '</span>';
  }

  function updateTransposeOutput() {
    const value = Math.max(-24, Math.min(24, Number($('#transpose-value').value || 0)));
    $('#transpose-value').value = value;
    $('#transpose-output').textContent = signed(value);
    if (editorPractice) {
      editorPractice.presets.find((p) => p.id === editorPractice.activePresetId).transpose = value;
      refreshPresetChoices();
      const input = [...document.querySelectorAll('#preset-rows input[data-preset-field="transpose"]')].find((el) => el.dataset.presetId === editorPractice.activePresetId);
      if (input && input !== document.activeElement) input.value = value;
    }
    updatePreview();
  }

  function sortSongs(list, mode = $('#sort-mode').value) {
    const counts = mode === 'count' ? new Map(list.map((song) => [song.id, sharedListMode ? (song.singingCount ?? 0) : Practice.get(song).history.length])) : null;
    return list.sort((left, right) => {
      if (counts) {
        const difference = counts.get(right.id) - counts.get(left.id);
        if (difference) return difference;
      }
      if (mode === 'recent') return (right.lastSung || '').localeCompare(left.lastSung || '') || collator.compare(left.artist, right.artist) || collator.compare(left.title, right.title);
      const storedOrderField = mode === 'title' ? 'titleSortIndex' : 'artistSortIndex';
      const storedOrder = sharedListMode && Number.isInteger(left[storedOrderField]) && Number.isInteger(right[storedOrderField])
        ? left[storedOrderField] - right[storedOrderField]
        : null;
      if (storedOrder !== null) return storedOrder;
      if (mode === 'title') return collator.compare(left.songKana || left.title, right.songKana || right.title) || collator.compare(left.title, right.title) || collator.compare(left.artistKana || left.artist, right.artistKana || right.artist);
      return collator.compare(left.artistKana || left.artist, right.artistKana || right.artist) || collator.compare(left.artist, right.artist) || collator.compare(left.songKana || left.title, right.songKana || right.title) || collator.compare(left.title, right.title);
    });
  }

  function songTags(song) {
    return Array.isArray(song?.extra?.tags)
      ? [...new Set(song.extra.tags.filter(tag => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean))]
      : [];
  }

  function tagMarkup(song) {
    const tags = songTags(song);
    return tags.length ? '<div class="song-tags">' + tags.map(tag => '<span class="song-tag">' + escapeHtml(tag) + '</span>').join('') + '</div>' : '';
  }

  function chordWikiUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim()) || /[\x00-\x1f\\]/.test(value)) return '';
    try {
      const url = new URL(value.trim());
      if (!/^(?:(?:ja|en|www)\.)?chordwiki\.org$/.test(url.hostname) || url.port || url.username || url.password) return '';
      const songPage = /^\/wiki\/[^/]/.test(url.pathname) || (url.pathname === '/wiki.cgi' && url.search.length > 1);
      if (!songPage) return '';
      url.protocol = 'https:';
      return url.href.length <= 4096 ? url.href : '';
    } catch (_) { return ''; }
  }

  function wikiDestination(song, { mode, storedUrl = song?.extra?.chordWikiUrl } = {}) {
    if (!song) return '';
    // The original key overrides the shift for this link only, even for saved wiki.cgi URLs.
    return Core.chordWikiUrlWithKey(chordWikiUrl(storedUrl), mode === 'original' ? 0 : song.transpose);
  }

  function wikiAnchor(song, url, classes, content, label, mode) {
    const keyMode = mode ? ' data-wiki-key="' + mode + '"' : '';
    return '<a class="' + classes + '" data-wiki-link="' + escapeHtml(song.id) + '" href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer"' + keyMode + label + '>' + content + '</a>';
  }

  function wikiKeyChoices(song) {
    const configured = wikiDestination(song);
    const original = configured && wikiDestination(song, { mode: 'original' });
    const choice = (mode, url, label) => {
      if (!url) return '<button class="button" type="button" disabled>' + label + '</button>';
      return wikiAnchor(song, url, 'button', label + '<span aria-hidden="true">↗</span>',
        ' title="' + label + 'で新しいタブを開いてURLをコピー"', mode);
    };
    return '<div class="wiki-key-choices" role="group" aria-label="ChordWiki 直リンク">' +
      '<strong>ChordWiki 直リンク' + (configured ? '' : '（未設定）') + '</strong>' +
      choice('configured', configured, '設定キー') + choice('original', original, '原曲キー') + '</div>';
  }

  function wikiLink(song, ownerIcon = personalView()) {
    const url = wikiDestination(song);
    const id = escapeHtml(song.id);
    const icon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.8 1.8M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.8-1.8"/></svg>';
    if (ownerIcon && !url) {
      return '<button type="button" class="operation-menu-button wiki-settings" data-action="wiki-settings" data-id="' + id + '" aria-haspopup="dialog" aria-controls="wiki-dialog" title="ChordWikiのリンクを設定" aria-label="' + escapeHtml(song.title) + 'のChordWikiのリンクを設定">' + icon + '</button>';
    }
    const title = url ? 'ChordWikiを新しいタブで開いてURLをコピー' : 'ChordWikiのリンク未設定';
    const label = ' title="' + title + '" aria-label="Wiki・' + escapeHtml(song.title) + 'の' + title + '"';
    if (!url) return '<button class="search-menu-button wiki-link" type="button" disabled' + label + '>Wiki</button>';
    const classes = ownerIcon ? 'operation-menu-button wiki-settings linked' : 'search-menu-button wiki-link';
    return wikiAnchor(song, url, classes, ownerIcon ? icon : 'Wiki', label);
  }

  async function copyWikiLink(event) {
    if (event.defaultPrevented || (event.type === 'auxclick' && event.button !== 1)) return;
    const link = event.target.closest('a[data-wiki-link]');
    if (!link) return;
    // Resolve again on activation, even if the preset changed after rendering.
    const song = songs.find(item => item.id === link.dataset.wikiLink);
    const destination = wikiDestination(song, {
      mode: link.dataset.wikiKey,
      storedUrl: link.id === 'wiki-preview' ? $('#wiki-url').value : undefined
    });
    if (!destination) { event.preventDefault(); return; }
    link.href = destination;
    const url = link.href;
    // Start copying during the original tap. Leave native new-tab navigation intact.
    try {
      await navigator.clipboard.writeText(url);
      announce('ChordWikiのURLをコピーしました。');
    } catch (_) {
      const field = $('#wiki-copy-url');
      field.value = url;
      const dialog = $('#wiki-copy-dialog');
      if (!dialog.open) dialog.showModal();
      field.focus({ preventScroll:true });
      field.select();
    }
  }

  function refreshWikiPreview() {
    const link = $('#wiki-preview');
    link.dataset.wikiLink = $('#wiki-form').dataset.id;
    const song = songs.find(item => item.id === link.dataset.wikiLink);
    const url = wikiDestination(song, { storedUrl: $('#wiki-url').value });
    if (url) link.href = url;
    else link.removeAttribute('href');
    link.classList.toggle('hidden', !url);
    $('#wiki-error').classList.add('hidden');
  }

  function openWikiSettings(song) {
    const form = $('#wiki-form');
    form.dataset.id = song.id;
    form.dataset.account = user.id;
    $('#wiki-song-name').textContent = song.artist + ' / ' + song.title;
    $('#wiki-url').value = chordWikiUrl(song.extra?.chordWikiUrl);
    $('#wiki-remove').classList.toggle('hidden', !song.extra?.chordWikiUrl);
    refreshWikiPreview();
    $('#wiki-dialog').showModal();
    $('#wiki-url').focus({ preventScroll:true });
  }

  async function saveWikiLink(event) {
    event.preventDefault();
    const form = $('#wiki-form');
    if (!canMutate() || form.dataset.account !== user.id) return;
    const song = songs.find(item => item.id === form.dataset.id);
    if (!song) return showError($('#wiki-error'), '曲が見つかりません。画面を閉じて一覧を確認してください。');
    const remove = event.submitter === $('#wiki-remove');
    const url = remove ? '' : chordWikiUrl($('#wiki-url').value);
    if (!remove && !url) {
      showError($('#wiki-error'), 'ChordWikiの曲ページのURLを入力してください。');
      $('#wiki-url').focus({ preventScroll:true });
      return;
    }
    const extra = { ...song.extra };
    if (url) extra.chordWikiUrl = url;
    else delete extra.chordWikiUrl;
    if (Core.equal(extra, song.extra)) return $('#wiki-dialog').close();
    if (!commitSongs(songs.map(item => item === song ? { ...song, extra } : item))) {
      return showError($('#wiki-error'), '保存できませんでした。端末の空き容量と保存設定を確認してください。');
    }
    $('#wiki-dialog').close();
    if (await persistSongs()) announce(url ? 'ChordWikiのリンクを保存しました。' : 'ChordWikiのリンクを解除しました。');
  }

  function quickSongActions(song) {
    const id = escapeHtml(song.id);
    const name = escapeHtml(song.title);
    const recorded = song.lastSung === localDate();
    return '<span class="quick-song-actions">' + wikiLink(song) + '<button type="button" class="operation-menu-button quick-sung' + (recorded ? ' recorded-today' : '') + '" data-action="quick-sung" data-id="' + id + '" title="今日歌った" aria-label="' + name + 'を今日歌ったとして記録">☑️</button><button type="button" class="operation-menu-button" data-action="operation-menu" data-id="' + id + '" aria-haspopup="dialog" aria-controls="operation-dialog" title="曲の設定" aria-label="' + name + 'の設定">⚙️</button></span>';
  }

  function searchRowNumber(value) {
    const match = String(value || '').normalize('NFKC').trim().match(/^(?:#|no\.?)?\s*(\d+)$/i);
    return match ? Number(match[1]) : null;
  }

  const songSearchCache = new WeakMap();
  const wikiFilterCache = new WeakMap();

  function searchableFields(song, personal) {
    const tags = songTags(song);
    const inputs = [song.artist, song.artistKana, song.title, song.songKana, song.key, song.transpose, personal ? song.notes : '', ...tags];
    const cached = songSearchCache.get(song);
    if (cached && cached.inputs.length === inputs.length && cached.inputs.every((value, index) => value === inputs[index])) return cached.fields;
    const values = [song.artist, song.artistKana, song.title, song.songKana, song.key, sungKey(song), ...tags];
    if (personal) values.push(song.notes);
    const fields = values.map((value) => normalizeReading(value).toLocaleLowerCase('ja'));
    songSearchCache.set(song, { inputs, fields });
    return fields;
  }

  function hasWikiLink(song) {
    const url = song.extra?.chordWikiUrl;
    const cached = wikiFilterCache.get(song);
    if (cached && cached.url === url) return cached.valid;
    const valid = Boolean(chordWikiUrl(url));
    wikiFilterCache.set(song, { url, valid });
    return valid;
  }

  function filteredSongs() {
    const query = $('#search-input').value;
    const rowNumber = searchRowNumber(query);
    const terms = rowNumber === null ? normalizeReading(query).toLocaleLowerCase('ja').split(/\s+/u).filter(Boolean) : [];
    const personal = personalView();
    const showHidden = personal && $('#show-hidden').checked;
    const artistFilter = $('#artist-filter').value;
    const tagFilter = $('#tag-filter').value;
    const practiceFilter = $('#practice-filter').value;
    const wikiOnly = $('#wiki-filter').value === 'linked';
    const cutoff = practiceFilter === 'recent' ? dateBefore(30) : practiceFilter === 'older' ? dateBefore(90) : '';
    const list = songs.filter((song) => {
      if (!song.visible && !showHidden) return false;
      if (artistFilter && song.artist !== artistFilter) return false;
      if (tagFilter && !songTags(song).includes(tagFilter)) return false;
      if (practiceFilter === 'never' && song.lastSung) return false;
      if (practiceFilter === 'recent' && (!song.lastSung || song.lastSung < cutoff)) return false;
      if (practiceFilter === 'older' && song.lastSung && song.lastSung >= cutoff) return false;
      if (wikiOnly && !hasWikiLink(song)) return false;
      if (!terms.length) return true;
      const fields = searchableFields(song, personal);
      return terms.every((term) => fields.some((value) => value.includes(term)));
    });
    const sorted = sortSongs(list);
    if (rowNumber === null) return sorted;
    return rowNumber > 0 && rowNumber <= sorted.length ? [sorted[rowNumber - 1]] : [];
  }

  function actionButton(action, id, label, title, icon, extra) {
    return '<button class="row-action ' + (extra || '') + '" type="button" data-action="' + action + '" data-id="' + escapeHtml(id) + '" title="' + escapeHtml(title) + '" aria-label="' + escapeHtml(title) + '">' + (icon || escapeHtml(label)) + '</button>';
  }

  function songRow(song, index = 0) {
    const key = sungKey(song);
    const relative = parallelKey(key);
    const original = song.key || '—';
    const chordSearch = '<button class="search-menu-button" type="button" data-action="search-menu" data-id="' + escapeHtml(song.id) + '" title="Chordwiki・YouTube・カラオケ・コード譜・歌詞・JASRAC" aria-label="' + escapeHtml(song.title) + 'を検索">検索 ▾</button>';
    const searchCell = '<td class="search-cell"><div class="row-actions search-actions">' + chordSearch + '</div></td>';
    const actionCell = personalView() ? '<td class="operations-cell">' + quickSongActions(song) + '</td>' : '';
    const transposeLabel = '(' + signed(song.transpose) + ')';
    const quickKey = personalView()
      ? '<span class="transpose-label key-chip">' + escapeHtml(transposeLabel) + '</span><span class="base-key">' + escapeHtml(original) + '</span><span class="key-arrow">→</span><button class="key-nudge" type="button" data-action="transpose" data-delta="-1" data-id="' + escapeHtml(song.id) + '" aria-label="半音下げる">−</button><span class="key-chip" title="自分が歌うキー">' + escapeHtml(key || '—') + '</span><button class="key-nudge" type="button" data-action="transpose" data-delta="1" data-id="' + escapeHtml(song.id) + '" aria-label="半音上げる">＋</button><span class="parallel-link">/</span><span class="parallel-chip" title="平行調">' + escapeHtml(relative || '—') + '</span>'
      : '<span class="transpose-label key-chip">' + escapeHtml(transposeLabel) + '</span><span class="base-key">' + escapeHtml(original) + '</span><span class="key-arrow">→</span><span class="key-chip" title="自分が歌うキー">' + escapeHtml(key || '—') + '</span><span class="parallel-link">/</span><span class="parallel-chip" title="平行調">' + escapeHtml(relative || '—') + '</span>';
    const hiddenMark = song.visible ? '' : '<span class="hidden-pill">非表示</span>';
    const notesCell = personalView() ? '<td><div class="note-cell" title="' + escapeHtml(song.notes || '') + '"><span>' + escapeHtml(song.notes || '—') + '</span></div></td>' : '';
    const artistReading = personalView() ? '<div class="cell-scroll reading-scroll" title="アーティスト名の読み仮名"><span class="artist-reading">' + escapeHtml(song.artistKana) + '</span></div>' : '';
    const songReading = personalView() ? '<div class="cell-scroll reading-scroll" title="曲名の読み仮名"><span class="song-reading">' + escapeHtml(song.songKana) + '</span></div>' : '';
    const artistAddButton = personalView() ? '<button class="artist-add-button" type="button" data-action="add-artist" data-id="' + escapeHtml(song.id) + '" title="このアーティストの曲を追加" aria-label="' + escapeHtml(song.artist) + 'の曲を追加"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>' : '';
    return '<tr class="' + (song.visible ? '' : 'is-hidden-song') + '" data-song-id="' + escapeHtml(song.id) + '" data-kana-group="' + kanaGroup(song) + '">' +
      '<td class="song-number">' + (index + 1) + '</td><td><div class="artist-cell"><div class="artist-main"><div class="artist-info"><div class="cell-scroll"><span class="artist-name" title="' + escapeHtml(song.artist) + '">' + escapeHtml(song.artist) + hiddenMark + '</span></div>' + artistReading + '</div>' + artistAddButton + '</div></div></td>' +
      '<td><div class="song-cell"><div class="cell-scroll"><button class="song-name song-title-search" type="button" data-action="search-menu" data-id="' + escapeHtml(song.id) + '" aria-haspopup="dialog" aria-controls="search-dialog" aria-label="' + escapeHtml(song.artist + ' ' + song.title + 'の検索先を選ぶ') + '">' + escapeHtml(song.title) + '</button></div>' + songReading + tagMarkup(song) + '</div></td>' +
      '<td class="key-column-cell"><div class="key-stack"><div class="key-cell">' + quickKey + '</div>' + (personalView() ? presetSwitcher(song) : '') + '</div></td>' +
      '<td class="search-cell wiki-cell">' + wikiLink(song, false) + '</td>' + searchCell +
      '<td class="last-cell"><div class="cell-scroll date-scroll"><span class="date-cell ' + (song.lastSung ? 'date-recorded' : 'date-empty') + '">' + escapeHtml(formatDate(song.lastSung)) + '</span>' + (personalView() ? '<button class="history-link" type="button" data-action="history" data-id="' + escapeHtml(song.id) + '">履歴 ' + Practice.get(song).history.length + '回</button>' : (Number.isInteger(song.singingCount) ? '<span class="public-singing-count">歌唱履歴' + song.singingCount + '回</span>' : '')) + '</div></td>' +
      notesCell + actionCell + '</tr>';
  }

  function artistGroupsMarkup(list, firstIndex = 0) {
    const groups = new Map();
    list.forEach((song, index) => {
      if (!groups.has(song.artist)) groups.set(song.artist, []);
      groups.get(song.artist).push({ song, number: firstIndex + index + 1 });
    });
    return [...groups].map(([artist, entries]) => {
      const rows = entries.map(({ song, number }) => {
        const id = escapeHtml(song.id);
        const title = escapeHtml(song.title);
        const key = sungKey(song);
        const controls = personalView() ? quickSongActions(song) : wikiLink(song, false);
        return '<div class="artist-song" data-song-id="' + id + '" data-kana-group="' + kanaGroup(song) + '">' +
          '<div class="artist-song-main"><span class="artist-song-number">' + number + '</span><button class="song-title-search artist-song-title" type="button" data-action="search-menu" data-id="' + id + '" aria-haspopup="dialog">' + title + '</button>' +
          (!song.visible ? '<span class="hidden-pill">非表示</span>' : '') + '</div>' +
          '<div class="artist-song-controls">' + controls + '<div class="artist-song-meta"><span>(' + signed(song.transpose) + ')</span><span>' + escapeHtml(key || '—') + '</span></div></div></div>';
      }).join('');
      return '<details class="artist-group" data-artist="' + escapeHtml(artist) + '"' + (collapsedArtists.has(artist) ? '' : ' open') + '><summary><strong>' + escapeHtml(artist) + '</strong><span class="artist-group-count">' + entries.length + '曲</span></summary><div class="artist-song-list">' + rows + '</div></details>';
    }).join('');
  }

  function captureListPosition() {
    if (artistView) return null;
    const table = $('#song-list');
    const mobile = mobileLayout.matches;
    const rows = mobile ? $('#mobile-song-list').children : table.querySelectorAll('tbody tr');
    const boundary = mobile ? (window.visualViewport?.offsetTop || 0) : table.getBoundingClientRect().top + (table.querySelector('thead')?.offsetHeight || 0);
    const anchor = [...rows].find(row => {
      const rect = row.getBoundingClientRect();
      return rect.bottom > boundary && rect.top < (mobile ? window.innerHeight : table.getBoundingClientRect().bottom);
    });
    return {
      id: anchor?.dataset.songId,
      top: anchor?.getBoundingClientRect().top,
      fallback: mobile ? window.scrollY : table.scrollTop,
      count: rows.length,
      mobile
    };
  }

  function restoreListPosition(position) {
    if (!position) return;
    const table = $('#song-list');
    const rows = position.mobile ? $('#mobile-song-list').children : table.querySelectorAll('tbody tr');
    const anchor = [...rows].find(row => row.dataset.songId === position.id);
    if (anchor && Number.isFinite(position.top)) {
      const difference = anchor.getBoundingClientRect().top - position.top;
      if (position.mobile) window.scrollTo({top: Math.max(0, window.scrollY + difference), behavior:'instant'});
      else table.scrollTop += difference;
    } else if (position.mobile) {
      window.scrollTo({top: position.fallback, behavior:'instant'});
    } else table.scrollTop = position.fallback;
  }

  function render() {
    const scope = sharedListMode ? 'share:' + new URLSearchParams(window.location.search).get('list') : 'user:' + (user?.id || '');
    const filter = JSON.stringify([$('#search-input').value, $('#artist-filter').value, $('#practice-filter').value, $('#wiki-filter').value, $('#tag-filter').value, $('#sort-mode').value, $('#show-hidden').checked, mobileLayout.matches, artistView]);
    const position = renderedListScope === scope && renderedListFilter === filter ? captureListPosition() : null;
    renderedListFilter = filter;
    updateSessionQueue();
    if (renderedListScope !== scope) {
      collapsedArtists.clear();
      try { artistView = window.localStorage.getItem('songlist-display:' + scope) === 'artist'; } catch (_) { artistView = false; }
    }
    $('#display-mode-toggle').setAttribute('aria-pressed', String(artistView));
    $('#artist-view').classList.toggle('hidden', !artistView);
    $('#song-list').classList.toggle('hidden', artistView);
    $('#mobile-song-list').classList.toggle('hidden', artistView);
    const generation = ++listRenderGeneration;
    incrementalList = null;
    updateArtistOptions();
    updateTagOptions();
    if (renderedListScope !== scope) openMobileSongs.clear();
    else document.querySelectorAll('.song-card').forEach((card) => {
      if (card.open) openMobileSongs.add(card.dataset.songId);
      else openMobileSongs.delete(card.dataset.songId);
    });
    renderedListScope = scope;
    const focused = document.activeElement?.dataset;
    const focusKey = focused?.action ? {action:focused.action,id:focused.id,delta:focused.delta} : null;
    if ($('#history-dialog').open) renderHistory();
    if ($('#review-dialog').open && (personalView() || sharedListMode)) renderReview();
    const list = filteredSongs();
    updateKanaIndex(list);
    $('#random-song-button').disabled = loadState !== 'ready' || !list.length;
    $('#request-open').disabled = loadState !== 'ready';
    $('#practice-list-open').disabled = loadState !== 'ready';
    const canEdit = personalView();
    const countScope = canEdit ? songs : songs.filter((song) => song.visible);
    const artistCount = new Set(countScope.map((song) => song.artist)).size;
    $('#artist-count').textContent = artistCount.toLocaleString('ja-JP');
    $('#song-count').textContent = countScope.length.toLocaleString('ja-JP');
    const isFiltered = Boolean($('#search-input').value.trim() || $('#artist-filter').value || $('#practice-filter').value || $('#wiki-filter').value || $('#tag-filter').value);
    $('#search-clear').classList.toggle('hidden', !isFiltered);
    $('#result-count').textContent = isFiltered ? '検索結果 ' + list.length.toLocaleString('ja-JP') + ' 曲' : '全 ' + list.length.toLocaleString('ja-JP') + ' 曲';
    $('.sort-note').innerHTML = '<span class="sort-symbol">↕</span> ' + ({ artist: 'アーティスト五十音順', title: '曲名五十音順', recent: '最後に歌った日順', count: '歌唱回数が多い順' }[$('#sort-mode').value] || 'アーティスト五十音順');
    $('#empty-state').classList.toggle('hidden', list.length > 0 || loadState !== 'ready');
    const emptyLibrary = canEdit && loadState === 'ready' && songs.length === 0;
    $('#empty-title').textContent = emptyLibrary ? '最初の1曲を登録しましょう' : '曲が見つかりませんでした';
    $('#empty-description').textContent = emptyLibrary ? '「曲を追加」から登録するか、CSVでまとめて取り込めます。' : isFiltered ? '読み仮名でも検索できます。キーワードを短くするか、検索をクリアしてください。' : '表示できる曲がありません。';
    $('#empty-add').classList.toggle('hidden', !emptyLibrary);
    $('#empty-clear').classList.toggle('hidden', !isFiltered || emptyLibrary);
    if (!list.length) {
      $('#song-list').innerHTML = '';
      $('#mobile-song-list').innerHTML = '';
      $('#artist-groups').innerHTML = '';
      $('#artist-view').classList.add('hidden');
      $('#list-progress').textContent = '';
      updateDataUi();
      return;
    }
    const wikiCol = '<col class="wiki">';
    const wikiHead = '<th class="search-heading wiki-heading" scope="col" title="設定キーのChordWikiを開いてURLをコピー"><span class="fit-heading">Wiki</span></th>';
    const actionHead = canEdit ? '<th class="actions-heading" scope="col"><span class="fit-heading">操作</span></th>' : '';
    const actionCol = canEdit ? '<col class="actions">' : '';
    const notesHead = canEdit ? '<th scope="col">備考</th>' : '';
    const notesCol = canEdit ? '<col class="notes">' : '';
    const listType = canEdit ? ' owner-list' : ' public-list';
    const rowNumber = searchRowNumber($('#search-input').value);
    const firstIndex = rowNumber === null ? 0 : rowNumber - 1;
    if (artistView) {
      $('#song-list').replaceChildren();
      $('#mobile-song-list').replaceChildren();
      $('#artist-groups').innerHTML = artistGroupsMarkup(list, firstIndex);
      pageLimit = list.length;
      $('#list-progress').textContent = '';
      updateDataUi();
      scheduleKanaLayout();
      return;
    }
    $('#artist-groups').replaceChildren();
    const numberDigits = String(firstIndex + list.length).length;
    const numberWidth = Math.max(30, numberDigits * 8 + 12);
    const anchorIndex = position?.id ? list.findIndex(song => song.id === position.id) : -1;
    pageLimit = Math.min(list.length, Math.max(100, position?.count || 0, anchorIndex + 1));
    const shown = list.slice(0, pageLimit);
    $('#list-progress').textContent = list.length > pageLimit ? '残りの曲を表示しています…' : '';
    if (mobileLayout.matches) {
      if ($('#song-list').hasChildNodes()) $('#song-list').replaceChildren();
      $('#mobile-song-list').style.setProperty('--card-number-width', Math.max(21, numberDigits * 7 + 3) + 'px');
      $('#mobile-song-list').innerHTML = shown.map((song, index) => songCard(song, firstIndex + index)).join('');
      $('#mobile-song-list').querySelectorAll('.song-card').forEach((card) => { card.open = openMobileSongs.has(card.dataset.songId); });
    } else {
      if ($('#mobile-song-list').hasChildNodes()) $('#mobile-song-list').replaceChildren();
      $('#song-list').innerHTML = '<table class="song-table' + listType + '" style="--number-column-width:' + numberWidth + 'px"><colgroup><col class="number"><col class="artist"><col class="title"><col class="key">' + wikiCol + '<col class="search"><col class="last">' + notesCol + actionCol + '</colgroup><thead><tr><th class="song-number" scope="col">No.</th><th scope="col">アーティスト</th><th scope="col">曲名</th><th class="key-heading" scope="col"><span class="fit-heading">（移調）原曲 → 歌うキー / 平行調</span></th>' + wikiHead + '<th class="search-heading" scope="col" title="Chordwiki・YouTube・カラオケ・コード譜・歌詞・JASRAC"><span class="fit-heading">検索</span></th><th class="last-heading" scope="col"><span class="fit-heading">最後に歌った日</span></th>' + notesHead + actionHead + '</tr></thead><tbody>' + shown.map((song, index) => songRow(song, firstIndex + index)).join('') + '</tbody></table>';
      fitTableColumns();
    }
    if (pageLimit < list.length && loadState === 'ready') {
      incrementalList = { generation, list, mobile: mobileLayout.matches };
      scheduleMoreSongs(incrementalList);
    }
    updateDataUi();
    restoreListPosition(position);
    if (focusKey) [...document.querySelectorAll('[data-action]')].find((el) => el.dataset.action === focusKey.action && el.dataset.id === focusKey.id && el.dataset.delta === focusKey.delta && el.offsetParent)?.focus({preventScroll:true});
  }

  function scheduleMoreSongs(state) {
    if (state.frame) return;
    state.frame = window.requestAnimationFrame(() => { state.frame = 0; appendMoreSongs(state.generation); });
  }
  function appendMoreSongs(generation, through = pageLimit + 60) {
    const state = incrementalList;
    if (!state || state.generation !== generation || generation !== listRenderGeneration || state.mobile !== mobileLayout.matches) return;
    const end = Math.min(state.list.length, Math.max(pageLimit, through));
    if (end > pageLimit) {
      const chunk = state.list.slice(pageLimit, end);
      const container = state.mobile ? $('#mobile-song-list') : $('#song-list table')?.tBodies[0];
      if (!container) return;
      container.insertAdjacentHTML('beforeend', chunk.map((song, index) => (state.mobile ? songCard : songRow)(song, pageLimit + index)).join(''));
      if (state.mobile) chunk.forEach((song) => { if (openMobileSongs.has(song.id)) { const card = [...container.children].find((node) => node.dataset.songId === song.id); if (card) card.open = true; } });
      pageLimit = end;
    }
    if (pageLimit >= state.list.length) {
      incrementalList = null;
      $('#list-progress').textContent = '';
      if (!state.mobile) fitTableColumns();
      scheduleKanaLayout();
    } else scheduleMoreSongs(state);
  }

  function updateAccessUi() {
    applyMainColor(accountMainColor());
    const canShowApp = Boolean(user || sharedListMode);
    if (!user) document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    $('#review-open-button').classList.toggle('hidden', !canShowApp);
    $('#public-session-link').classList.toggle('hidden', !sharedListMode);
    $('#request-open').classList.toggle('hidden', !sharedListMode);
    if (sharedListMode) {
      const url = new URL('session.html', window.location.href);
      url.searchParams.set('list', new URLSearchParams(window.location.search).get('list'));
      $('#public-session-link').href = url.toString();
    }
    $('#auth-gate').classList.toggle('hidden', canShowApp || recoveryMode);
    $('#recovery-gate').classList.toggle('hidden', !recoveryMode);
    $('#app-shell').classList.toggle('hidden', !canShowApp || recoveryMode);
    document.querySelectorAll('.user-only').forEach((element) => element.classList.toggle('hidden', !personalView()));
    $('#auth-button').classList.toggle('hidden', !sharedListMode);
    $('#logout-button').classList.toggle('hidden', !personalView());
    $('#account-settings-button').classList.toggle('hidden', !personalView());
    $('#hidden-filter-wrap').classList.toggle('hidden', !personalView());
    $('.overview-share').classList.toggle('hidden', !canShowApp);
    $('#share-button').classList.toggle('hidden', !personalView());
    $('#sharing-status').classList.toggle('hidden', !personalView());
    updateListTitle();
    if (!user && !sharedListMode) setSyncState('ログインしてください', '');
    render();
  }

  async function initializeAuth() {
    if (!config.supabaseUrl || !config.supabaseAnonKey) return;
    let bootstrapping = true;
    let startupSession;
    try {
      const module = await import('https://esm.sh/@supabase/supabase-js@2.118.0');
      supabase = module.createClient(config.supabaseUrl, config.supabaseAnonKey);
      supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'INITIAL_SESSION') return; // getSession below is the single startup path.
        if (bootstrapping) startupSession = session;
        if (event === 'PASSWORD_RECOVERY') {
          recoveryMode = true;
          user = session?.user || null;
          updateAccessUi();
          return;
        }
        if (bootstrapping || sharedListMode) return;
        const nextUser = session?.user || null;
        if (user?.id === nextUser?.id) {
          if (nextUser) { user = nextUser; applyMainColor(accountMainColor()); }
          return;
        }
        ++loadGeneration; activeListLoad = null; openMobileSongs.clear();
        user = nextUser;
        songs = []; baseSongs = []; dirty = false; pendingDrafts = []; conflictState = null;
        shareRecord = null; loadState = 'idle'; revision = 0;
        const accountId = nextUser?.id;
        setTimeout(() => {
          if (user?.id !== accountId) return;
          updateAccessUi();
          if (user) void loadSongsForCurrentUser();
        }, 0);
      });
      const result = await supabase.auth.getSession();
      bootstrapping = false;
      if (result.error) throw result.error;
      user = (startupSession === undefined ? result.data.session : startupSession)?.user || null;
      updateAccessUi();
      if (!user && !recoveryMode && (confirmationReturn || authLinkError)) {
        setAuthMode('login');
        showError($('#auth-error'), authLinkError
          ? '確認リンクが無効または期限切れです。メールアドレスを入力し、確認メールを再送して最新のメールを開いてください。'
          : 'メールの確認後は、登録したメールアドレスとパスワードでログインしてください。確認が未完了の場合は確認メールを再送してください。');
      }
    } catch (error) {
      bootstrapping = false;
      console.error('Auth initialization failed', error);
      if (!recoveryMode && (confirmationReturn || authLinkError)) {
        setAuthMode('login');
        showError($('#auth-error'), '確認リンクを処理できませんでした。ログインをお試しいただき、確認が未完了の場合は最新の確認メールを開いてください。');
      } else showError($('#auth-error'), '接続できません。通信状態を確認してページを再読み込みしてください。');
      setSyncState('接続できません', 'warn');
    }
  }

  function publicSongSnapshot(list) {
    const visibleSongs = list.filter((song) => song.visible);
    const artistOrder = new Map(sortSongs(visibleSongs.slice(), 'artist').map((song, index) => [song.id, index]));
    const titleOrder = new Map(sortSongs(visibleSongs.slice(), 'title').map((song, index) => [song.id, index]));
    return visibleSongs.map((song) => ({
      id: song.id,
      artist: song.artist,
      artistKana: song.artistKana,
      title: song.title,
      songKana: song.songKana,
      artistSortIndex: artistOrder.get(song.id),
      titleSortIndex: titleOrder.get(song.id),
      key: song.key,
      transpose: song.transpose,
      lastSung: song.lastSung,
      visible: true
    }));
  }

  async function loadSharedList() {
    const shareId = new URLSearchParams(window.location.search).get('list');
    if (!shareId || !config.supabaseUrl || !config.supabaseAnonKey) throw new Error('閲覧用URLが正しくありません。');
    // This RPC already exposes only the enabled share's public projection.
    // Read it anonymously without loading the auth SDK or inspecting a saved session.
    const headers = { apikey:config.supabaseAnonKey, 'Content-Type':'application/json' };
    if (config.supabaseAnonKey.startsWith('eyJ')) headers.Authorization = 'Bearer ' + config.supabaseAnonKey;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(),20000);
    let response;
    try {
      response = await fetch(config.supabaseUrl.replace(/\/+$/u,'') + '/rest/v1/rpc/get_public_song_list_with_theme', {
        method:'POST', headers, body:JSON.stringify({p_share_id:shareId}),
        credentials:'omit', cache:'no-store', signal:controller.signal
      });
      if (!response.ok) throw new Error('Shared list request failed: ' + response.status);
      const rows = await response.json();
      const data = Array.isArray(rows) ? rows[0] : rows;
      if (!data || !Array.isArray(data.songs)) throw new Error('この閲覧用リストは見つからないか、共有が停止されています。');
      return data;
    } finally { window.clearTimeout(timeout); }
  }

  function loadSongsForCurrentUser() {
    const accountId = user?.id;
    if (!sharedListMode && !accountId) {
      ++loadGeneration; activeListLoad = null;
      loadState = 'idle'; render(); return Promise.resolve();
    }
    const scope = sharedListMode ? 'share:' + new URLSearchParams(window.location.search).get('list') : 'user:' + accountId;
    if (activeListLoad?.scope === scope) return activeListLoad.promise;
    if (dirty || saving) { announce('未保存の変更を保存または書き出してから再読み込みしてください。'); return Promise.resolve(); }
    const request = { scope, generation:++loadGeneration, promise:null };
    activeListLoad = request;
    request.promise = performListLoad(request,accountId);
    return request.promise;
  }

  async function performListLoad(request,accountId) {
    const isCurrent = () => request.generation === loadGeneration && (sharedListMode || user?.id === accountId);
    loadState = 'loading';
    setSyncState(sharedListMode ? '閲覧用リストを読み込み中' : '読み込み中', 'warn'); render();
    try {
      if (sharedListMode) {
        const data = await loadSharedList();
        if (!isCurrent()) return;
        sharedListRecord = data;
        applyMainColor(accountMainColor());
        songs = data.songs.map(normalizeSong);
      } else {
        const { data, error } = await supabase.rpc('get_my_song_list');
        if (error) throw error;
        if (!isCurrent()) return;
        if (!data || !Array.isArray(data.songs) || !Number.isSafeInteger(data.revision)) throw new Error('Invalid server response');
        songs = data.songs.map(normalizeSong);
        baseSongs = structuredClone(songs); revision = data.revision; shareRecord = data.share;
        try { pendingDrafts = drafts.list(accountId).filter((d) => d.draftId !== draftId); }
        catch (_) { storageError = true; }
      }
      if (!isCurrent()) return;
      loadState = 'ready';
      setSyncState(sharedListMode ? '閲覧用リスト' : '保存済み', 'ok');
    } catch (error) {
      if (!isCurrent()) return;
      console.error('List load failed', error);
      loadState = 'error';
      setSyncState('読み込みに失敗', 'warn');
    } finally {
      if (activeListLoad === request) activeListLoad = null;
    }
    if (isCurrent()) { updateListTitle(); render(); }
  }

  function normalizeSong(song, index) {
    const title = song.title || song.song || '';
    return {
      id: String(song.id || 'song-' + (index + 1)),
      artistKana: normalizeReading(song.artistKana) || getKanaInitial(song.artist || ''),
      artist: String(song.artist || ''),
      songKana: normalizeReading(song.songKana) || getKanaInitial(title),
      title: String(title),
      artistSortIndex: Number.isInteger(song.artistSortIndex) ? song.artistSortIndex : null,
      titleSortIndex: Number.isInteger(song.titleSortIndex) ? song.titleSortIndex : null,
      key: String(song.key || ''),
      transpose: Math.max(-24, Math.min(24, Number(song.transpose || 0) || 0)),
      lastSung: String(song.lastSung || ''),
      ...(Number.isInteger(song.singingCount) && song.singingCount >= 0 ? { singingCount: song.singingCount } : {}),
      ...(song.singingMonths && typeof song.singingMonths === 'object' && !Array.isArray(song.singingMonths) ? { singingMonths: Object.fromEntries(Object.entries(song.singingMonths).filter(([month,count]) => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) && Number.isSafeInteger(count) && count > 0)) } : {}),
      notes: String(song.notes || ''),
      visible: song.visible !== false,
      extra: song.extra && typeof song.extra === 'object' ? song.extra : {}
    };
  }

  function persistSongs() {
    if (!personalView() || loadState !== 'ready' || pendingDrafts.length || conflictState) return Promise.resolve(false);
    if (saveTask) return saveTask;
    if (!dirty) return Promise.resolve(true);
    const accountId = user.id;
    saveTask = (async () => {
      saving = true; updateDataUi();
      try {
        while (dirty && user?.id === accountId && !conflictState) {
          const savedStamp = stamp;
          const snapshot = structuredClone(songs);
          const { data, error } = await supabase.rpc('save_my_song_list', { p_songs: orderedSongs(snapshot), p_expected_revision: revision });
          if (error) throw error;
          if (user?.id !== accountId) return false;
          if (!data || !Number.isSafeInteger(data.revision)) throw new Error('Invalid save response');
          if (!data.ok) {
            const remote = data.songs.map(normalizeSong);
            const merge = Core.mergeSongs(baseSongs, songs, remote);
            if (merge.conflicts.length) {
              conflictState = { merge, remote, revision: data.revision };
              showConflicts(); return false;
            }
            baseSongs = remote; revision = data.revision; songs = merge.songs.map(normalizeSong);
            dirty = !sameSongs(songs, baseSongs); stamp++;
            if (dirty) storeDraft(songs); else finishDraft(accountId);
            render();
            continue;
          }
          revision = data.revision; baseSongs = snapshot;
          if (stamp === savedStamp) { dirty = false; finishDraft(accountId); }
          else storeDraft(songs);
        }
        return !dirty;
      } catch (error) {
        console.error('List save failed', error);
        announce('保存できませんでした。変更はこの端末に保持しています。「再送」で保存できます。');
        return false;
      } finally {
        saving = false; saveTask = null;
        if (user?.id === accountId) {
          setSyncState(dirty ? '未保存の変更あり' : '保存済み', dirty ? 'warn' : 'ok');
          updateDataUi();
        } else if (dirty) { setTimeout(() => void persistSongs(), 0); }
      }
    })();
    return saveTask;
  }

  function openSongDialog(song, defaults = {}) {
    if (!canMutate()) return;
    const editing = Boolean(song);
    $('#duplicate-hint').classList.add('hidden');
    $('#artist-picker').value = '';
    fillArtistPicker();
    $('#song-dialog-title').textContent = editing ? '曲を編集' : defaults.artist ? '同じアーティストに曲を追加' : '曲を追加';
    const artistContext = $('#artist-context');
    artistContext.classList.toggle('hidden', editing || !defaults.artist);
    artistContext.textContent = defaults.artist ? '「' + defaults.artist + '」のアーティスト名・読み仮名を引き継ぎました。新しい曲の情報を入力してください。' : '';
    $('#song-id').value = editing ? song.id : '';
    $('#artist-reading').value = editing ? song.artistKana : defaults.artistKana || '';
    $('#song-reading').value = editing ? song.songKana : '';
    delete $('#artist-reading').dataset.autoReading;
    delete $('#song-reading').dataset.autoReading;
    $('#artist-name').value = editing ? song.artist : defaults.artist || '';
    $('#song-title').value = editing ? song.title : defaults.title || '';
    editorPractice = Practice.get(editing ? song : { id:'new', transpose:0, extra:{} });
    $('#preset-editor').open = false;
    renderPresetEditor();
    fillKeySelect($('#song-key'), editing ? song.key : '');
    $('#transpose-value').value = editing ? song.transpose : 0;
    updateTransposeOutput();
    $('#last-sung').value = formatDate(editing ? song.lastSung : '');
    $('#song-notes').value = editing ? song.notes : '';
    $('#song-tags').value = editing ? songTags(song).join(', ') : '';
    $('#song-visible').checked = editing ? song.visible : true;
    $('#form-error').classList.add('hidden');
    $('#song-dialog').showModal();
    if (defaults.artist && !editing) $('#song-title').focus({preventScroll:true});
    else $('#artist-name').focus({preventScroll:true});
  }

  function showError(element, message) {
    element.textContent = message;
    element.classList.remove('hidden');
  }

  async function saveSong(event) {
    event.preventDefault();
    if (!canMutate()) return;
    const id = $('#song-id').value;
    const artist = $('#artist-name').value.trim();
    const title = $('#song-title').value.trim();
    const artistKana = normalizeReading($('#artist-reading').value);
    const songKana = normalizeReading($('#song-reading').value);
    const previous = id ? songs.find((song) => song.id === id) : null;
    if (!artist || !title || (!artistKana && (!previous || artist !== previous.artist)) || (!songKana && (!previous || title !== previous.title))) {
      showError($('#form-error'), 'アーティスト名・曲名と、それぞれの読み仮名を入力してください。');
      return;
    }
    const tags = [...new Set($('#song-tags').value.split(/[,、，]/u).map(tag => tag.trim()).filter(Boolean))];
    if (tags.length > 20 || tags.some(tag => tag.length > 40)) {
      return showError($('#form-error'), 'タグは20個まで、1個40文字以内で入力してください。');
    }
    if (!validateEditorPresets()) return;
    const practice = { ...editorPractice, history: previous ? Practice.get(previous).history : [] };
    practice.presets.find((p) => p.id === practice.activePresetId).transpose = Number($('#transpose-value').value);
    const song = normalizeSong({
      id: id || crypto.randomUUID(),
      artistKana: artistKana || (previous && artist === previous.artist ? previous.artistKana : ''), artist, songKana: songKana || (previous && title === previous.title ? previous.songKana : ''), title,
      key: $('#song-key').value,
      transpose: $('#transpose-value').value,
      lastSung: previous?.lastSung || '',
      notes: $('#song-notes').value.trim(),
      visible: $('#song-visible').checked,
      extra: { ...(previous?.extra || {}), practice, tags }
    });
    const duplicate = songs.find((item) => item.id !== id && songIdentity(item) === songIdentity(song));
    if (duplicate) {
      $('#duplicate-hint').classList.remove('hidden');
      $('#duplicate-edit').dataset.id = duplicate.id;
      showError($('#form-error'), '同じアーティスト・曲名が登録済みです。既存の曲を編集してください。別バージョンは曲名に区別を付けて登録できます。');
      return;
    }
    const next = previous ? songs.map((item) => item.id === id ? song : item) : [...songs, song];
    if (!commitSongs(next)) return;
    $('#song-dialog').close();
    try {
      if (await persistSongs()) announce(previous ? '曲の内容を更新しました。' : '曲を追加しました。');
    } catch (_) { /* The local backup is retained when remote saving fails. */ }
  }

  async function handleListAction(event) {
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    if (button.matches('button')) event.preventDefault();
    const action = button.dataset.action;
    const song = songs.find((item) => item.id === button.dataset.id);
    if (!song) return;
    if (action === 'search-menu') { event.preventDefault(); return openSearchMenu(song); }
    if (action === 'work-info') { event.preventDefault(); return openWorkInfo(song); }
    if (action === 'operation-menu') { event.preventDefault(); if (canMutate()) openOperationMenu(song); return; }
    if (action === 'history') return openHistory(song.id);
    if (action === 'add-session') {
      event.preventDefault();
      if (canMutate()) queueSessionSong(song);
      return;
    }
    if (!canMutate()) return;
    if (action === 'wiki-settings') return openWikiSettings(song);
    if (action === 'add-artist') return openSongDialog(null, { artist: song.artist, artistKana: song.artistKana });
    if (action === 'edit') return openSongDialog(song);
    if (action === 'key-settings') { openSongDialog(song); $('#preset-editor').open = true; $('#preset-choice').focus({preventScroll:true}); return; }
    if (action === 'sung' || action === 'quick-sung') { event.preventDefault(); return recordToday(song, action === 'quick-sung'); }
    let next = songs;
    if (action === 'delete') {
      if (!window.confirm('「' + song.artist + ' / ' + song.title + '」を削除しますか？')) return;
      next = songs.filter((item) => item.id !== song.id);
    } else {
      const updated = { ...song };
      if (action === 'toggle-visible') updated.visible = !song.visible;
      else if (action === 'transpose') Object.assign(updated, Practice.transpose(song, song.transpose + Number(button.dataset.delta)));
      else return;
      next = songs.map((item) => item.id === song.id ? updated : item);
    }
    if (commitSongs(next)) await persistSongs();
  }

  function setAuthMode(mode) {
    authMode = mode;
    const isSignup = mode === 'signup';
    $('#auth-heading').innerHTML = isSignup ? '自分だけの<br><span>ソングリストを。</span>' : 'おかえりなさい。<br><span>ログインしましょう。</span>';
    $('#auth-intro').textContent = isSignup
      ? 'アカウントを作成して、歌いたい曲やキーを自分専用のリストに保存しましょう。'
      : 'ログインすると、あなた専用のソングリストを開けます。';
    $('#auth-password').autocomplete = isSignup ? 'new-password' : 'current-password';
    $('#auth-confirm-field').classList.toggle('hidden', !isSignup);
    $('#auth-password-confirm').disabled = !isSignup;
    $('#auth-password-confirm').required = isSignup;
    $('#auth-password-confirm').value = '';
    $('#auth-password-visible').checked = false;
    $('#auth-password').type = 'password';
    $('#auth-password-confirm').type = 'password';
    $('#auth-submit-button').textContent = isSignup ? '無料で新規登録' : 'ログイン';
    $('#auth-switch-prompt').textContent = isSignup ? 'すでにアカウントをお持ちですか？' : '初めてご利用ですか？';
    $('#auth-mode-toggle').textContent = isSignup ? 'ログイン' : '新規登録';
    $('#auth-error').classList.add('hidden');
    $('#auth-message').classList.add('hidden');
  }

  function accountMailRedirect(kind) {
    const url = new URL(window.location.pathname, window.location.origin);
    if (kind === 'signup') url.searchParams.set('auth', 'confirmed');
    return url.toString();
  }

  async function authSubmit(event, signUp) {
    event.preventDefault();
    signUp = signUp === undefined ? authMode === 'signup' : signUp;
    $('#auth-error').classList.add('hidden');
    $('#auth-message').classList.add('hidden');
    if (!supabase) {
      showError($('#auth-error'), '現在接続できません。通信状態を確認して再度お試しください。');
      return;
    }
    const email = $('#auth-email').value.trim();
    const password = $('#auth-password').value;
    if (!$('#auth-form').reportValidity()) return;
    if (signUp && password !== $('#auth-password-confirm').value) {
      showError($('#auth-error'), '確認用パスワードが一致しません。');
      $('#auth-password-confirm').focus();
      return;
    }
    if (authBusy) return;
    authBusy = true; $('#auth-submit-button').disabled = true;
    try {
    const result = signUp
      ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: accountMailRedirect('signup') } })
      : await supabase.auth.signInWithPassword({ email, password });
    if (result.error) {
      showError($('#auth-error'), authErrorMessage(result.error));
      return;
    }
    if (signUp && !result.data.session) {
      setAuthMode('login');
      $('#auth-password').value = '';
      $('#auth-message').textContent = '確認メールを送信しました。メール内のリンクで登録を完了してください。届かない場合は迷惑メールを確認し、下の「確認メールを再送」をお試しください。';
      $('#auth-message').classList.remove('hidden');
      return;
    }
    const signedInUser = result.data.user || result.data.session?.user;
    const alreadyLoading = user?.id === signedInUser?.id && (loadState === 'loading' || loadState === 'ready');
    user = signedInUser;
    updateAccessUi();
    if (!alreadyLoading) await loadSongsForCurrentUser();
    announce('ログインしました。自分専用のリストを表示しています。');
    } catch (error) { showError($('#auth-error'), '通信に失敗しました。時間をおいて再度お試しください。'); }
    finally { authBusy = false; $('#auth-submit-button').disabled = false; }
  }

  function openProfileDialog() {
    $('#profile-display-name').value = userDisplayName();
    $('#profile-error').classList.add('hidden');
    $('#profile-dialog').showModal();
    $('#profile-display-name').focus({preventScroll:true});
  }

  async function saveProfile(event) {
    event.preventDefault();
    const name = $('#profile-display-name').value.trim();
    if (!name || !user || !supabase) return;
    let result;
    try { result = await supabase.auth.updateUser({ data: { full_name: name } }); }
    catch (_) { return showError($('#profile-error'), '表示名を保存できませんでした。通信状態を確認して再度お試しください。'); }
    if (result.error) {
      showError($('#profile-error'), '表示名を保存できませんでした。時間をおいて再度お試しください。');
      return;
    }
    user = result.data.user;
    updateListTitle();
    $('#profile-dialog').close();
    if (shareRecord) {
      try {
        const { data, error } = await supabase.rpc('manage_my_song_share', { p_action: 'rename', p_display_name: name });
        if (error) throw error;
        shareRecord = data;
      } catch (_) { return announce('自分の表示名は保存しました。共有名は「共有設定」で更新してください。'); }
    }
    announce('表示名を更新しました。');
  }

  async function changePassword(event) {
    event.preventDefault();
    $('#password-error').classList.add('hidden');
    $('#password-message').classList.add('hidden');
    const password = $('#new-password').value;
    if (password !== $('#confirm-password').value) {
      showError($('#password-error'), '確認用パスワードが一致しません。');
      return;
    }
    let result;
    try { result = await supabase.auth.updateUser({ password }); }
    catch (_) { return showError($('#password-error'), 'パスワードを変更できませんでした。通信状態を確認して再度お試しください。'); }
    if (result.error) {
      showError($('#password-error'), 'パスワードを変更できませんでした。時間をおいて再度お試しください。');
      return;
    }
    $('#password-form').reset();
    $('#password-message').textContent = 'パスワードを変更しました。';
    $('#password-message').classList.remove('hidden');
  }

  async function deleteAccount() {
    if (!user || !supabase) return;
    if (saving) return announce('保存が完了してからアカウントを削除してください。');
    const accountId = user.id;
    const confirmation = 'アカウントと曲リストを削除します。元に戻せません。続けますか？';
    if (!window.confirm(confirmation)) return;
    $('#delete-account-error').classList.add('hidden');
    $('#delete-account-button').disabled = true;
    $('#delete-account-button').textContent = '削除しています…';
    try {
      const { error } = await supabase.functions.invoke('delete-songlist-account', { method: 'POST' });
      if (error) throw error;
    } catch (_) {
      showError($('#delete-account-error'), 'アカウントの削除を確認できませんでした。通信状態を確認し、再度お試しください。');
      return;
    } finally {
      $('#delete-account-button').disabled = false;
      $('#delete-account-button').textContent = 'アカウントを削除';
    }
    let draftCleanupFailed = false;
    try { for (const draft of drafts.list(accountId)) drafts.remove(accountId, draft.draftId); }
    catch (_) { draftCleanupFailed = true; }
    if (user && user.id !== accountId) {
      announce(draftCleanupFailed ? 'アカウントを削除しました。端末に残った下書きはブラウザーのサイトデータから削除してください。' : 'アカウントを削除しました。');
      return;
    }
    dirty = false; pendingDrafts = [];
    try { await supabase.auth.signOut({ scope: 'local' }); } catch (_) { /* The account was already removed. */ }
    if (user && user.id !== accountId) return;
    ++loadGeneration; activeListLoad = null; openMobileSongs.clear();
    user = null;
    songs = []; baseSongs = []; conflictState = null; shareRecord = null; revision = 0; loadState = 'idle';
    $('#account-settings-dialog').close();
    updateAccessUi();
    announce(draftCleanupFailed ? 'アカウントを削除しました。端末に残った下書きはブラウザーのサイトデータから削除してください。' : 'アカウントを削除しました。');
  }

  function csvCell(value) {
    const text = String(value == null ? '' : value);
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function exportCsv() {
    const headers = ['ID', 'アーティスト名の読み仮名', 'アーティスト名', '曲名の読み仮名', '曲名', '原曲キー', '自分が歌うキー（移調）', '最後に歌った日', '備考', '一覧に表示', '追加データ(JSON)'];
    const rows = [headers, ...songs.map((song) => [song.id, song.artistKana, song.artist, song.songKana, song.title, song.key, song.transpose, song.lastSung, song.notes, song.visible ? 'true' : 'false', JSON.stringify(song.extra || {})])];
    const content = '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'songlist-' + localDate() + '.csv';
    anchor.click();
    URL.revokeObjectURL(url);
    announce('CSVを書き出しました。');
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let value = '';
    let quoted = false;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (quoted) {
        if (char === '"' && text[index + 1] === '"') { value += '"'; index += 1; }
        else if (char === '"') quoted = false;
        else value += char;
      } else if (char === '"') quoted = true;
      else if (char === ',') { row.push(value); value = ''; }
      else if (char === '\n') { row.push(value.replace(/\r$/, '')); rows.push(row); row = []; value = ''; }
      else value += char;
    }
    if (quoted) throw new Error('CSVの引用符が閉じられていません。ファイルの内容を確認してください。');
    if (value || row.length) { row.push(value.replace(/\r$/, '')); rows.push(row); }
    return rows;
  }

  function columnIndex(header, candidates) {
    return header.findIndex((name) => candidates.includes(String(name || '').trim()));
  }

  function cleanImportedCell(value) {
    const text = String(value || '').trim();
    return ['#N/A', '#REF!', '#VALUE!', '#DIV/0!'].includes(text) ? '' : text;
  }

  function csvToSongs(text) {
    const rows = parseCsv(text.replace(/^\uFEFF/, ''));
    const headerIndex = rows.findIndex((row) => row.includes('アーティスト名') && row.includes('曲名'));
    if (headerIndex < 0) throw new Error('アーティスト名と曲名の列が見つかりません。CSVの形式を確認してください。');
    const header = rows[headerIndex].map((item) => item.trim());
    const original = header.includes('キー') && header.includes('最後に歌った') && header.includes('VE500');
    const columns = {
      id: columnIndex(header, ['ID', 'id']),
      artistKana: columnIndex(header, ['アーティスト名の読み仮名', 'アーティストの読み仮名', 'アーティストの頭文字', 'artistKana', 'artistReading']),
      artist: columnIndex(header, ['アーティスト名', 'artist']),
      songKana: columnIndex(header, ['曲名の読み仮名', '曲名の頭文字', 'songKana', 'songReading']),
      title: columnIndex(header, ['曲名', 'title', 'song']),
      key: columnIndex(header, ['原曲キー', 'key']),
      transpose: columnIndex(header, ['自分が歌うキー（移調）', '自分が歌うキー', 'transpose']),
      lastSung: columnIndex(header, ['最後に歌った日', '最後に歌った', 'lastSung']),
      notes: columnIndex(header, ['備考', '転調など', 'notes']),
      visible: columnIndex(header, ['一覧に表示', 'visible']),
      extra: columnIndex(header, ['追加データ(JSON)', 'extra'])
    };
    const valueAt = (row, key, fallback) => columns[key] >= 0 ? cleanImportedCell(row[columns[key]]) : fallback;
    const imported = [];
    for (const row of rows.slice(headerIndex + 1)) {
      const artist = original ? cleanImportedCell(row[1]) : valueAt(row, 'artist', '');
      const title = original ? cleanImportedCell(row[2]) : valueAt(row, 'title', '');
      if (!artist || !title) continue;
      const rawTranspose = original ? cleanImportedCell(row[5]) : valueAt(row, 'transpose', '0');
      const match = rawTranspose.match(/[-+]?\d+/);
      const rawDate = original ? cleanImportedCell(row[4]) : valueAt(row, 'lastSung', '');
      const normalizedDate = /^\d{8}$/.test(rawDate) ? rawDate.slice(0, 4) + '-' + rawDate.slice(4, 6) + '-' + rawDate.slice(6, 8) : rawDate;
      let extra = {};
      const rawExtra = original ? null : valueAt(row, 'extra', '');
      if (rawExtra) {
        try {
          extra = JSON.parse(rawExtra);
          if (!extra || typeof extra !== 'object' || Array.isArray(extra)) throw new Error('Invalid additional data');
          if (Object.hasOwn(extra, 'chordWikiUrl')) {
            extra.chordWikiUrl = chordWikiUrl(extra.chordWikiUrl);
            if (!extra.chordWikiUrl) throw new Error('Invalid ChordWiki URL');
          }
          if (Object.hasOwn(extra, 'practice')) {
            const practice = extra.practice;
            if (!practice || typeof practice !== 'object' || Array.isArray(practice)) throw new Error('Invalid practice data');
            if (Object.hasOwn(practice, 'history')) {
              const history = practice.history;
              if (!Array.isArray(history) || history.some((record) => !record || !record.id || !Practice.validDate(record.date)) ||
                  new Set(history.map((record) => String(record.id))).size !== history.length) throw new Error('Invalid singing history');
            }
          }
        } catch (_) {
          throw new Error('「' + artist + ' / ' + title + '」の追加データ(JSON)を読み取れません。CSVの内容を確認してください。');
        }
      }
      if (original) {
        extra = {
          ve500: cleanImportedCell(row[3]),
          sourceTransposeText: rawTranspose,
          spotlight: cleanImportedCell(row[6]), sourceVisibilityMark: cleanImportedCell(row[7]),
          chordwikiTitle: cleanImportedCell(row[8]), chordSearchText: cleanImportedCell(row[9]),
          parallelKeyHint: cleanImportedCell(row[11]), recordingType: cleanImportedCell(row[17]),
          g: cleanImportedCell(row[13]), sourceNumber: cleanImportedCell(row[14]),
          tempo: cleanImportedCell(row[18]), content: cleanImportedCell(row[19]), voice: cleanImportedCell(row[20]), season: cleanImportedCell(row[21])
        };
      }
      const importedSong = normalizeSong({
        id: original ? '' : valueAt(row, 'id', ''),
        artistKana: original ? cleanImportedCell(row[0]) : valueAt(row, 'artistKana', getKanaInitial(artist)),
        artist, songKana: original ? getKanaInitial(title) : valueAt(row, 'songKana', getKanaInitial(title)), title,
        key: original ? cleanImportedCell(row[10]) : valueAt(row, 'key', ''),
        transpose: match ? Number(match[0]) : 0,
        lastSung: normalizedDate, notes: original ? cleanImportedCell(row[12]) : valueAt(row, 'notes', ''),
        visible: original ? true : valueAt(row, 'visible', 'true').toLowerCase() !== 'false', extra
      }, imported.length);
      if (!original && rawExtra && Array.isArray(extra.practice?.history)) {
        const latest = extra.practice.history.map((record) => record.date).sort().at(-1) || '';
        if (columns.lastSung < 0) importedSong.lastSung = latest;
        else if (importedSong.lastSung !== latest) {
          throw new Error('「' + artist + ' / ' + title + '」の最後に歌った日と歌唱履歴が一致しません。CSVの内容を確認してください。');
        }
      }
      // Keep column presence until merge, so partial CSVs cannot erase missing fields.
      importedSong._importFields = {
        artistKana: !original && columns.artistKana >= 0,
        songKana: !original && columns.songKana >= 0,
        key: original || columns.key >= 0,
        transpose: original || columns.transpose >= 0,
        lastSung: original || columns.lastSung >= 0,
        notes: original || columns.notes >= 0,
        visible: !original && columns.visible >= 0,
        extra: !original && columns.extra >= 0 && Boolean(rawExtra)
      };
      imported.push(importedSong);
    }
    if (!imported.length) throw new Error('取り込める曲データがありません。');
    return imported;
  }

  function mergeImportedSongs(existingSongs, incomingSongs) {
    const merged = existingSongs.slice();
    const indexes = new Map();
    existingSongs.forEach((song, index) => {
      const key = songIdentity(song);
      if (!indexes.has(key)) indexes.set(key, []);
      indexes.get(key).push(index);
    });
    const claimedIds = new Set(existingSongs.map((song) => song.id));
    const incomingKeys = new Set();
    incomingSongs.forEach((incoming) => {
      const key = songIdentity(incoming);
      if (incomingKeys.has(key)) throw new Error('CSV内で「' + incoming.artist + ' / ' + incoming.title + '」が重複しています。行を整理してから取り込んでください。');
      incomingKeys.add(key);
      const matches = indexes.get(key) || [];
      if (matches.length > 1) throw new Error('既存リストで「' + incoming.artist + ' / ' + incoming.title + '」が重複しています。曲名を区別してから取り込んでください。');
      const current = matches.length ? merged[matches[0]] : null;
      let newId = current && current.id;
      if (!newId && incoming.id && !claimedIds.has(incoming.id)) newId = incoming.id;
      if (!newId) newId = crypto.randomUUID();
      claimedIds.add(newId);
      const updates = { ...incoming };
      if (current) {
        for (const field of ['artistKana','songKana','key','transpose','lastSung','notes','visible']) {
          if (!incoming._importFields?.[field]) updates[field] = current[field];
        }
        if (!incoming._importFields?.extra) {
          updates.extra = { ...current.extra, ...incoming.extra };
          if (Array.isArray(current.extra?.practice?.history) && updates.lastSung !== current.lastSung) {
            throw new Error('「' + current.artist + ' / ' + current.title + '」の最後に歌った日は、歌唱履歴から変更してください。CSVで復元する場合は追加データ(JSON)も含めてください。');
          }
        }
      }
      if (incoming._importFields?.extra && !incoming._importFields.lastSung && Array.isArray(updates.extra?.practice?.history)) {
        updates.lastSung = Practice.get({ ...current, ...updates }).history.map((record) => record.date).sort().at(-1) || '';
      }
      const next = normalizeSong({ ...current, ...updates, id: newId }, merged.length);
      if (matches.length) merged[matches[0]] = next;
      else { indexes.set(key, [merged.length]); merged.push(next); }
    });
    return merged;
  }

  async function processImport(event) {
    event.preventDefault();
    if (!canMutate()) return;
    const mode = new FormData($('#import-form')).get('import-mode');
    let importedSongs;
    if (mode === 'replace') {
      if (!window.confirm('現在の' + songs.length + '曲を、CSVの' + pendingImport.length + '曲で置き換えますか？')) return;
      importedSongs = pendingImport.map((song, index) => normalizeSong({ ...song, id: song.id || 'import-' + Date.now() + '-' + index }, index));
    } else {
      try { importedSongs = mergeImportedSongs(songs, pendingImport); }
      catch (error) { return showError($('#import-error'), error.message || 'CSVを取り込めませんでした。'); }
    }
    if (new Set(importedSongs.map((s) => s.id)).size !== importedSongs.length) return showError($('#import-error'), 'CSV内のIDが重複しています。IDを一意にするか、追加・更新を選んでください。');
    if (!commitSongs(importedSongs)) return;
    $('#import-dialog').close();
    try { if (await persistSongs()) announce(pendingImport.length + '曲を取り込みました。'); }
    catch (_) { /* A local backup is retained. */ }
    $('#import-file').value = '';
  }

  async function handleShare() {
    if (!personalView() || loadState !== 'ready') return;
    $('#share-name').value = shareRecord?.display_name || userDisplayName();
    updateShareDialog();
    $('#share-error').classList.add('hidden');
    $('#share-dialog').showModal();
  }

  async function signOut() {
    if (saving) return announce('保存が終わってからログアウトしてください。');
    if (dirty && !window.confirm('未保存の変更はこの端末に残し、ログアウトしますか？同じアカウントでログインすると復元できます。')) return;
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      user = null; songs = []; baseSongs = []; dirty = false; pendingDrafts = []; conflictState = null;
      loadState = 'idle'; shareRecord = null; revision = 0;
      $('#show-hidden').checked = false;
      updateAccessUi();
    } catch (_) { announce('ログアウトできませんでした。再度お試しください。'); }
  }

  function applyUrlFilters() {
    const params = new URLSearchParams(window.location.search);
    $('#search-input').value = params.get('q') || '';
    $('#wiki-filter').value = params.get('wiki') === 'linked' ? 'linked' : '';
  }

  function syncSharedWikiFilter() {
    if (!sharedListMode) return;
    const url = new URL(window.location.href);
    if ($('#wiki-filter').value === 'linked') url.searchParams.set('wiki', 'linked');
    else url.searchParams.delete('wiki');
    history.replaceState(history.state, '', url.toString());
  }

  async function start() {
    $('#footer-year').textContent = String(new Date().getFullYear());
    fillKeySelect($('#song-key'), '');
    $('#supabase-setup-hint').classList.toggle('hidden', Boolean(config.supabaseUrl && config.supabaseAnonKey));
    const params = new URLSearchParams(window.location.search);
    sharedListMode = Boolean(params.get('list'));
    if (sharedListMode) updateAccessUi();
    if (['title','recent','count'].includes(params.get('sort'))) $('#sort-mode').value = params.get('sort');
    $('#add-button').addEventListener('click', () => openSongDialog(null));
    setupUpgradeEvents();
    setupSongRequests();
    setupPracticeEvents();
    setupKanaIndex();
    $('#empty-add').addEventListener('click', () => { if (personalView()) openSongDialog(null); });
    const clearSearch = () => { $('#search-input').value = ''; $('#artist-filter').value = ''; $('#practice-filter').value = ''; $('#wiki-filter').value = ''; $('#tag-filter').value = ''; syncSharedWikiFilter(); pageLimit = 100; render(); $('#search-input').focus({preventScroll:true}); };
    $('#search-clear').addEventListener('click', clearSearch);
    $('#empty-clear').addEventListener('click', clearSearch);
    $('#search-input').addEventListener('keydown', (event) => { if (event.key === 'Escape') clearSearch(); });
    $('#song-form').addEventListener('submit', saveSong);
    $('#wiki-form').addEventListener('submit', saveWikiLink);
    $('#wiki-url').addEventListener('input', refreshWikiPreview);
    document.addEventListener('click', copyWikiLink);
    document.addEventListener('auxclick', copyWikiLink);
    $('#song-list').addEventListener('click', handleListAction);
    $('#transpose-down').addEventListener('click', () => { $('#transpose-value').value = Number($('#transpose-value').value || 0) - 1; updateTransposeOutput(); });
    $('#transpose-up').addEventListener('click', () => { $('#transpose-value').value = Number($('#transpose-value').value || 0) + 1; updateTransposeOutput(); });
    $('#song-key').addEventListener('change', updatePreview);
    $('#artist-name').addEventListener('input', () => syncInferredReading($('#artist-name'), $('#artist-reading')));
    $('#song-title').addEventListener('input', () => syncInferredReading($('#song-title'), $('#song-reading')));
    $('#auth-button').addEventListener('click', () => { window.location.href = window.location.pathname; });
    $('#logout-button').addEventListener('click', signOut);
    $('#account-settings-button').addEventListener('click', () => {
      $('#main-color').value = accountMainColor();
      $('#theme-error').classList.add('hidden');
      $('#password-form').reset();
      $('#password-error').classList.add('hidden');
      $('#password-message').classList.add('hidden');
      $('#delete-account-error').classList.add('hidden');
      $('#account-settings-dialog').showModal();
    });
    $('#edit-display-name-button').addEventListener('click', openProfileDialog);
    $('#profile-form').addEventListener('submit', saveProfile);
    $('#password-form').addEventListener('submit', changePassword);
    $('#theme-form').addEventListener('submit', saveMainColor);
    $('#theme-reset').addEventListener('click', () => { $('#main-color').value = defaultMainColor; });
    $('#delete-account-button').addEventListener('click', deleteAccount);
    $('#auth-form').addEventListener('submit', (event) => authSubmit(event));
    $('#auth-password-visible').addEventListener('change', (event) => {
      const type = event.target.checked ? 'text' : 'password';
      $('#auth-password').type = type;
      $('#auth-password-confirm').type = type;
    });
    $('#auth-mode-toggle').addEventListener('click', () => setAuthMode(authMode === 'signup' ? 'login' : 'signup'));
    $('#export-button').addEventListener('click', exportCsv);
    $('#import-button').addEventListener('click', () => $('#import-file').click());
    $('#import-file').addEventListener('change', async (event) => {
      if (!canMutate()) return;
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      try {
        pendingImport = csvToSongs(await file.text());
        $('#import-summary').textContent = '「' + file.name + '」から ' + pendingImport.length + ' 曲を読み取ります。';
        $('#import-error').classList.add('hidden');
        $('#import-dialog').showModal();
      } catch (error) { announce(error.message || 'CSVを読み取れませんでした。'); event.target.value = ''; }
    });
    $('#import-form').addEventListener('submit', processImport);
    $('#share-button').addEventListener('click', handleShare);
    $('#display-mode-toggle').addEventListener('click', () => {
      artistView = !artistView;
      try { window.localStorage.setItem('songlist-display:' + renderedListScope, artistView ? 'artist' : 'table'); } catch (_) {}
      render();
    });
    $('#artist-groups').addEventListener('click', handleListAction);
    $('#artist-groups').addEventListener('change', switchListPreset);
    $('#artist-groups').addEventListener('toggle', event => {
      const group = event.target;
      if (!group.matches('details.artist-group')) return;
      if (group.open) collapsedArtists.delete(group.dataset.artist);
      else collapsedArtists.add(group.dataset.artist);
      scheduleKanaLayout();
    }, true);
    for (const [id, open] of [['artist-view-expand', true], ['artist-view-collapse', false]]) {
      $('#' + id).addEventListener('click', () => {
        $('#artist-groups').querySelectorAll('details.artist-group').forEach(group => {
          group.open = open;
          if (open) collapsedArtists.delete(group.dataset.artist);
          else collapsedArtists.add(group.dataset.artist);
        });
        scheduleKanaLayout();
      });
    }
    $('#random-song-button').addEventListener('click', () => {
      randomSongId = '';
      drawRandomSong();
      $('#random-song-dialog').showModal();
    });
    $('#random-song-again').addEventListener('click', drawRandomSong);
    $('#random-song-search').addEventListener('click', () => openRandomSongAction(openSearchMenu));
    $('#random-song-settings').addEventListener('click', () => {
      if (canMutate()) openRandomSongAction(openOperationMenu);
    });
    $('#session-open-button').addEventListener('click', () => openSession());
    $('#session-pending').addEventListener('click', () => openSession());
    $('#session-order').addEventListener('click', editSessionOrder);
    $('#session-title').addEventListener('change', () => { void saveSession(); });
    $('#search-input').addEventListener('input', () => { pageLimit = 100; render(); });
    $('#sort-mode').addEventListener('change', () => { pageLimit = 100; render(); });
    $('#show-hidden').addEventListener('change', render);
    document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => $('#' + button.dataset.close).close()));
    document.querySelectorAll('dialog').forEach(dialog => {
      let backdropPointer = false;
      dialog.addEventListener('pointerdown', event => { backdropPointer = event.target === dialog; });
      dialog.addEventListener('click', event => {
        if (backdropPointer && event.target === dialog) dialog.close();
        backdropPointer = false;
      });
      dialog.addEventListener('pointercancel', () => { backdropPointer = false; });
    });
    document.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#search-input').focus({preventScroll:true}); }
    });
    applyUrlFilters();
    setAuthMode(confirmationReturn || authLinkError ? 'login' : 'signup');
    if (!sharedListMode || recoveryMode) await initializeAuth();
    await loadSongsForCurrentUser();
  }

  function sameSongs(a, b) {
    const normalize = (list) => list.map(Core.clean).sort((x, y) => x.id.localeCompare(y.id));
    return Core.equal(normalize(a), normalize(b));
  }
  function songIdentity(song) { return Core.identity(song.artist) + '\u0000' + Core.identity(song.title); }
  function orderedSongs(list) {
    const snapshot = publicSongSnapshot(list.map((song) => ({ ...song, visible: true })));
    const indexes = new Map(snapshot.map((song) => [song.id, song]));
    return list.map((song) => ({ ...song, artistSortIndex: indexes.get(song.id).artistSortIndex, titleSortIndex: indexes.get(song.id).titleSortIndex }));
  }
  function canMutate(notify = true) {
    const allowed = personalView() && loadState === 'ready' && !pendingDrafts.length && !conflictState;
    if (!allowed && notify) announce('読み込み・下書きの復元・変更の確認を完了してから編集してください。');
    return allowed;
  }
  function storeDraft(next) {
    drafts.write(user.id, draftId, { revision, baseSongs, songs: next, stamp });
    storageError = false;
  }
  function commitSongs(next) {
    if (!canMutate()) return false;
    stamp++;
    try { storeDraft(next); }
    catch (_) {
      storageError = true; updateDataUi();
      announce('この端末に変更を保持できないため、編集を止めました。保存済みデータをCSVに書き出し、ブラウザーの空き容量や保存設定を確認してください。');
      return false;
    }
    songs = next; dirty = true; render();
    return true;
  }
  function finishDraft(accountId) {
    try {
      drafts.remove(accountId, draftId);
      if (restoreSource) drafts.remove(accountId, restoreSource.draftId, restoreSource.stamp);
      restoreSource = null;
      pendingDrafts = drafts.list(accountId).filter((item) => item.draftId !== draftId);
    } catch (_) { storageError = true; }
  }
  function updateDataUi() {
    const personal = personalView();
    const panel = $('#data-status');
    let message = '';
    if (loadState === 'loading') message = 'リストを読み込んでいます。完了するまで編集できません。';
    else if (loadState === 'error') message = sharedListMode ? 'リストを読み込めません。通信状態を確認してください。リンクが停止・変更された場合も表示されません。' : '読み込みに失敗しました。既存データを守るため、編集を停止しています。';
    else if (conflictState) message = '別の端末と同じ項目を変更しました。残す内容を選んでください。未保存の変更は端末に保持しています。';
    else if (pendingDrafts.length) message = 'この端末に未保存の下書きがあります。復元するか、CSVで内容を確認できます。';
    else if (storageError) message = '端末への下書き保存を確認できません。ブラウザーの空き容量・保存設定を確認してください。';
    else if (dirty && !saving && !saveTask) message = '未保存の変更があります。この端末に保持中です。通信が戻ったら「再送」を押してください。';
    const hidePanel = !message || (!personal && loadState !== 'error' && loadState !== 'loading');
    const statusPosition = panel.classList.contains('hidden') !== hidePanel && loadState === 'ready' ? captureListPosition() : null;
    panel.classList.toggle('hidden', hidePanel);
    $('#data-status-message').textContent = message;
    restoreListPosition(statusPosition);
    $('#reload-list').classList.toggle('hidden', loadState !== 'error');
    $('#retry-save').classList.toggle('hidden', !personal || !dirty || saving || Boolean(conflictState) || pendingDrafts.length > 0);
    $('#review-conflicts').classList.toggle('hidden', !conflictState);
    $('#draft-actions').classList.toggle('hidden', !personal || !pendingDrafts.length);
    const picker = $('#draft-select');
    const previous = picker.value;
    picker.innerHTML = pendingDrafts.map((draft) => '<option value="' + escapeHtml(draft.draftId) + '">' + escapeHtml(new Date(draft.updatedAt).toLocaleString('ja-JP')) + '・' + draft.songs.length + '曲</option>').join('');
    if (pendingDrafts.some((d) => d.draftId === previous)) picker.value = previous;
    document.querySelectorAll('#add-button,#empty-add,#import-button,#artist-manage-button,#save-song-button,[data-action]:not([data-action="search-menu"]):not([data-action="work-info"])').forEach((el) => { el.disabled = !canMutate(false); });
    $('#export-button').disabled = loadState !== 'ready';
    $('#history-open-button').disabled = loadState !== 'ready';
    $('#review-open-button').disabled = loadState !== 'ready';
    $('#history-save').disabled = !canMutate(false) || songs.length === 0;
    document.querySelectorAll('#history-records button').forEach((button) => { button.disabled = !canMutate(false); });
    $('#share-button').disabled = loadState !== 'ready' || dirty || saving || pendingDrafts.length > 0;
    $('#sharing-status').textContent = shareRecord?.enabled ? '共有中' : '共有停止中';
    if (personal && loadState === 'ready') setSyncState(conflictState ? '変更の確認が必要' : saving ? '保存中' : dirty ? '未保存の変更あり' : '保存済み', dirty || conflictState ? 'warn' : 'ok');
  }
  function selectedDraft() { return pendingDrafts.find((d) => d.draftId === $('#draft-select').value); }
  function downloadSongs(list, suffix = '') {
    const headers = ['ID','アーティスト名の読み仮名','アーティスト名','曲名の読み仮名','曲名','原曲キー','自分が歌うキー（移調）','最後に歌った日','備考','一覧に表示','追加データ(JSON)'];
    const rows = [headers, ...list.map((s) => [s.id,s.artistKana,s.artist,s.songKana,s.title,s.key,s.transpose,s.lastSung,s.notes,s.visible ? 'true' : 'false',JSON.stringify(s.extra || {})])];
    const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'songlist-' + localDate() + suffix + '.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function restoreDraft() {
    const draft = selectedDraft(); if (!draft || loadState !== 'ready') return;
    const merge = Core.mergeSongs(draft.baseSongs.map(normalizeSong), draft.songs.map(normalizeSong), baseSongs);
    restoreSource = draft; pendingDrafts = [];
    if (merge.conflicts.length) {
      conflictState = { merge, remote: baseSongs, revision }; showConflicts(); updateDataUi(); return;
    }
    stamp++;
    try { storeDraft(merge.songs); } catch (_) { pendingDrafts = [draft]; storageError = true; updateDataUi(); return; }
    songs = merge.songs.map(normalizeSong); dirty = !sameSongs(songs, baseSongs);
    if (!dirty) finishDraft(user.id);
    render(); if (dirty) await persistSongs();
  }
  const fieldNames = { artist:'アーティスト名', artistKana:'アーティストの読み', title:'曲名', songKana:'曲名の読み', key:'原曲キー', transpose:'移調', lastSung:'最後に歌った日', notes:'備考', visible:'閲覧用への表示', extra:'歌唱履歴・キー設定など', $song:'曲の追加・削除' };
  function conflictValue(value) {
    if (value === undefined) return '削除';
    if (typeof value === 'boolean') return value ? '表示' : '非表示';
    if (value?.practice) return '歌唱記録 ' + (value.practice.history?.length || 0) + '件／キー設定：' + (value.practice.presets || []).map((p) => p.name + ' (' + signed(p.transpose) + ')').join('、');
    if (value && typeof value === 'object') return value.title ? value.artist + ' / ' + value.title : JSON.stringify(value);
    return String(value || '未設定');
  }
  function showConflicts() {
    if (!conflictState) return;
    $('#conflict-items').innerHTML = conflictState.merge.conflicts.map((c, i) => '<fieldset class="conflict-item"><legend>' + escapeHtml(c.label + '：' + fieldNames[c.field]) + '</legend><label><input type="radio" name="conflict-' + i + '" value="remote" checked><span>他の端末：' + escapeHtml(conflictValue(c.remote)) + '</span></label><label><input type="radio" name="conflict-' + i + '" value="local"><span>この端末：' + escapeHtml(conflictValue(c.local)) + '</span></label></fieldset>').join('');
    if (!$('#conflict-dialog').open) $('#conflict-dialog').showModal();
  }
  async function resolveConflicts(event) {
    event.preventDefault(); if (!conflictState) return;
    const current = conflictState;
    const choices = current.merge.conflicts.map((_, i) => document.querySelector('input[name="conflict-' + i + '"]:checked').value);
    const next = Core.resolveMerge(current.merge, choices).map(normalizeSong);
    const oldBase = baseSongs, oldRevision = revision;
    baseSongs = current.remote; revision = current.revision; stamp++;
    try { storeDraft(next); } catch (_) { baseSongs = oldBase; revision = oldRevision; storageError = true; updateDataUi(); return; }
    songs = next; dirty = !sameSongs(songs, baseSongs); conflictState = null;
    $('#conflict-dialog').close();
    if (!dirty) finishDraft(user.id);
    render(); if (dirty) await persistSongs();
  }
  function updateTagOptions() {
    const select = $('#tag-filter');
    const selected = select.value;
    const tags = [...new Set(songs.filter(song => personalView() || song.visible).flatMap(songTags))].sort(collator.compare);
    const markup = '<option value="">全タグ</option>' + tags.map(tag => '<option value="' + escapeHtml(tag) + '">' + escapeHtml(tag) + '</option>').join('');
    if (select.innerHTML !== markup) {
      select.innerHTML = markup;
      if (tags.includes(selected)) select.value = selected;
    }
  }

  function updateArtistOptions() {
    const readings = new Map();
    for (const song of songs) {
      if ((personalView() || song.visible) && !readings.has(song.artist)) readings.set(song.artist,song.artistKana || song.artist);
    }
    const artists = [...readings.keys()].sort((a,b) => collator.compare(readings.get(a),readings.get(b)));
    const select = $('#artist-filter'), selected = select.value;
    const markup = '<option value="">全アーティスト</option>' + artists.map((name) => '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>').join('');
    if (select.innerHTML !== markup) { select.innerHTML = markup; if (artists.includes(selected)) select.value = selected; }
  }
  function fillArtistPicker() {
    const artists = [...new Map(songs.map((s) => [s.artist, s])).values()].sort((a,b) => collator.compare(a.artistKana || a.artist,b.artistKana || b.artist));
    $('#artist-options').innerHTML = artists.map((s) => '<option value="' + escapeHtml(s.artist) + '">' + escapeHtml(s.artistKana) + '</option>').join('');
  }
  function chooseArtist() {
    const song = songs.find((s) => Core.identity(s.artist) === Core.identity($('#artist-picker').value));
    if (!song) return;
    $('#artist-name').value = song.artist; $('#artist-reading').value = song.artistKana;
    delete $('#artist-reading').dataset.autoReading;
    $('#artist-context').textContent = '「' + song.artist + '」の名前・読み仮名を入力しました。';
    $('#artist-context').classList.remove('hidden');
  }
  function openArtistManager() {
    if (!canMutate()) return;
    const names = [...new Set(songs.map((song) => song.artist))].sort(collator.compare);
    $('#artist-source').innerHTML = names.map((name) => '<option>' + escapeHtml(name) + '</option>').join('');
    populateArtistManager(); $('#artist-manage-dialog').showModal();
  }
  function populateArtistManager() {
    const matching = songs.filter((s) => s.artist === $('#artist-source').value);
    $('#artist-new-name').value = matching[0]?.artist || '';
    $('#artist-new-reading').value = matching[0]?.artistKana || '';
    $('#artist-bulk-count').textContent = matching.length + '曲をまとめて更新します。';
    $('#artist-bulk-error').classList.add('hidden');
  }
  async function saveArtistManager(event) {
    event.preventDefault(); if (!canMutate()) return;
    const source = $('#artist-source').value, artist = $('#artist-new-name').value.trim(), kana = normalizeReading($('#artist-new-reading').value);
    if (!artist || !kana) return;
    const next = songs.map((s) => s.artist === source ? { ...s, artist, artistKana: kana } : s);
    const identities = next.map(songIdentity);
    if (new Set(identities).size < identities.length && next.some((s,i) => s.artist === artist && identities.indexOf(identities[i]) !== i)) return showError($('#artist-bulk-error'), '更新すると同じアーティスト・曲名が重複します。先に該当曲を整理してください。');
    if (!window.confirm('「' + source + '」の' + songs.filter((s) => s.artist === source).length + '曲を更新しますか？')) return;
    if (commitSongs(next)) { $('#artist-manage-dialog').close(); await persistSongs(); }
  }
  function songCard(song, index = 0) {
    const key = sungKey(song), relative = parallelKey(key);
    const personal = personalView();
    const button = (action, label, delta = '') => '<button type="button" class="button button-outline" data-action="' + action + '" data-id="' + escapeHtml(song.id) + '"' + (delta ? ' data-delta="' + delta + '"' : '') + '>' + label + '</button>';
    const fullKey = '<span class="key-chip">(' + signed(song.transpose) + ')</span> <span>' + escapeHtml(song.key || '未設定') + '</span> → <span class="key-chip">' + escapeHtml(key || '—') + '</span> / <span class="parallel-chip">' + escapeHtml(relative || '—') + '</span>';
    const actions = personal ? quickSongActions(song)
      : '<span class="card-wiki-actions">' + wikiLink(song) + '<button type="button" class="search-menu-button" data-action="search-menu" data-id="' + escapeHtml(song.id) + '" aria-label="' + escapeHtml(song.title) + 'を検索" aria-haspopup="dialog" aria-controls="search-dialog">検索</button></span>';
    return '<details class="song-card' + (!song.visible ? ' is-hidden-song' : '') + '" data-song-id="' + escapeHtml(song.id) + '" data-kana-group="' + kanaGroup(song) + '"><summary><span class="card-number">' + (index + 1) + '</span><button class="card-title song-title-search" type="button" data-action="search-menu" data-id="' + escapeHtml(song.id) + '" aria-haspopup="dialog" aria-controls="search-dialog" aria-label="' + escapeHtml(song.artist + ' ' + song.title + 'の検索先を選ぶ') + '">' + escapeHtml(song.title) + '</button><span class="card-artist">' + escapeHtml(song.artist) + (!song.visible ? '・非表示' : '') + '</span><span class="card-key">' + fullKey + '</span>' + (!personal && Number.isInteger(song.singingCount) ? '<span class="card-singing-count">歌唱履歴' + song.singingCount + '回</span>' : '') + actions + tagMarkup(song) + '<span class="card-chevron" aria-hidden="true">⌄</span></summary><div class="card-details">' +
      (personal ? presetSwitcher(song) + '<p class="card-reading">読み：' + escapeHtml(song.artistKana + ' / ' + song.songKana) + '</p><div class="card-transpose">' + button('transpose','− 半音下げる','-1') + button('transpose','＋ 半音上げる','1') + '</div>' : '') +
      '<p>最後に歌った日：' + escapeHtml(formatDate(song.lastSung)) + (personal ? ' ／ 記録 ' + Practice.get(song).history.length + '回' : '') + '</p>' +
      (personal ? '<p class="card-notes">備考：' + escapeHtml(song.notes || '未入力') + '</p>' : '') +
      '<div class="card-search-actions">' + searchLinks(song) + '</div><div class="card-actions">' + (personal ? button('operation-menu','⚙️ 設定') + button('sung','今日歌った') + button('history','歌唱履歴') + button('edit','編集') + button('add-artist','同じ歌手の曲を追加') + button('toggle-visible',song.visible ? '閲覧用から非表示' : '閲覧用に表示') + button('delete','削除') : '') + '</div></div></details>';
  }

  let practiceRequests = [];
  let requestBusy = false;
  let practiceLoadId = 0;

  function openRequestForm() {
    if (loadState !== 'ready') return;
    const owner = personalView();
    $('#song-request-form').reset();
    $('#request-message').textContent = '';
    $('#song-request-heading').textContent = owner ? '練習曲を追加' : '曲をリクエスト';
    $('#request-name-field').classList.toggle('hidden', owner);
    $('#request-submit').textContent = owner ? '追加する' : 'リクエストを送る';
    $('#request-submit').disabled = false;
    $('#song-request-dialog').showModal();
  }

  async function submitSongRequest(event) {
    event.preventDefault();
    if (requestBusy || loadState !== 'ready') return;
    const owner = personalView();
    const args = {
      p_share_id: owner ? null : new URLSearchParams(window.location.search).get('list'),
      p_artist: $('#request-artist').value.trim(),
      p_title: $('#request-title').value.trim(),
      p_requester: owner ? '' : $('#request-name').value.trim(),
      p_note: $('#request-note').value.trim()
    };
    const message = $('#request-message');
    requestBusy = true;
    $('#request-submit').disabled = true;
    try {
      let result;
      if (owner) {
        const { data, error } = await supabase.rpc('add_song_practice_request', args);
        if (error) throw error;
        result = data;
      } else {
        const headers = { apikey: config.supabaseAnonKey, 'Content-Type': 'application/json' };
        if (config.supabaseAnonKey.startsWith('eyJ')) headers.Authorization = 'Bearer ' + config.supabaseAnonKey;
        const response = await fetch(config.supabaseUrl.replace(/\/+$/u,'') + '/rest/v1/rpc/add_song_practice_request', {method:'POST', headers, body:JSON.stringify(args), credentials:'omit'});
        if (!response.ok) throw new Error();
        result = await response.json();
      }
      if (result === 'ok' || result === 'duplicate') {
        message.textContent = result === 'duplicate' ? 'この曲はすでに練習曲リストに登録されています。' : owner ? '練習曲を追加しました。' : 'リクエストを送りました。ありがとうございます！';
        if (owner) void loadPracticeRequests();
      } else {
        message.textContent = ({limited:'リクエストが集中しています。時間をおいてお試しください。', unavailable:'リクエストの受付が終了しています。', invalid:'アーティスト名と曲名を確認してください。'})[result] || '送信できませんでした。';
        $('#request-submit').disabled = false;
      }
    } catch (_) {
      message.textContent = '通信できませんでした。もう一度お試しください。';
      $('#request-submit').disabled = false;
    } finally { requestBusy = false; }
  }

  function renderPracticeRequests() {
    const filter = $('#practice-list-filter').value;
    const rows = practiceRequests.filter(row => filter === 'all' || row.completed === (filter === 'completed'));
    $('#practice-list-status').textContent = '練習中 ' + practiceRequests.filter(row => !row.completed).length + '曲 ／ 習得済み ' + practiceRequests.filter(row => row.completed).length + '曲';
    $('#practice-list-items').innerHTML = rows.map(row => {
      const search = window.SonglistCore.searchDestinations(row).find(item => item.label === 'Chordwiki');
      const button = (action, label) => '<button type="button" class="button button-outline" data-practice-action="' + action + '" data-practice-id="' + escapeHtml(row.id) + '">' + label + '</button>';
      return '<article class="practice-request-card"><strong>' + escapeHtml(row.title) + '</strong><span>' + escapeHtml(row.artist) + '</span><small>' + escapeHtml(row.source === 'request' ? 'リクエスト：' + (row.requester || '匿名') : '自分で追加') + ' ・ ' + escapeHtml(formatDate(String(row.created_at).slice(0,10))) + '</small>' + (row.note ? '<p>' + escapeHtml(row.note) + '</p>' : '') + '<div class="practice-request-actions"><a class="button button-outline" target="_blank" rel="noopener noreferrer" href="' + escapeHtml(search.href) + '">コード譜を検索</a>' + button('register','曲を登録') + button('toggle',row.completed ? '練習中に戻す' : '習得済みにする') + button('remove','削除') + '</div></article>';
    }).join('') || '<p class="subtle">該当する練習曲はありません。</p>';
  }

  async function loadPracticeRequests() {
    if (!personalView() || !supabase) return;
    const owner = user.id;
    const generation = ++practiceLoadId;
    $('#practice-list-status').textContent = '読み込み中…';
    $('#practice-list-items').replaceChildren();
    try {
      const { data, error } = await supabase.rpc('get_my_practice_requests');
      if (error) throw error;
      if (user?.id !== owner || generation !== practiceLoadId || !personalView()) return;
      practiceRequests = Array.isArray(data) ? data : [];
      renderPracticeRequests();
    } catch (_) {
      if (generation === practiceLoadId) $('#practice-list-status').textContent = '読み込めませんでした。更新ボタンをお試しください。';
    }
  }

  async function updatePracticeRequest(event) {
    const button = event.target.closest('button[data-practice-action]');
    if (!button || !personalView() || button.disabled || requestBusy) return;
    const row = practiceRequests.find(item => item.id === button.dataset.practiceId);
    if (!row) return;
    const action = button.dataset.practiceAction;
    if (action === 'register') {
      const existing = songs.find(song => Core.identity(song.artist) === Core.identity(row.artist) && Core.identity(song.title) === Core.identity(row.title));
      if (!canMutate()) return;
      openSongDialog(existing || null, {artist:row.artist, title:row.title});
      return;
    }
    if (action === 'remove' && !window.confirm('この練習曲を削除しますか？')) return;
    requestBusy = true;
    button.disabled = true;
    try {
      const {data,error} = await supabase.rpc('set_my_practice_request',{p_id:row.id,p_completed:!row.completed,p_remove:action === 'remove'});
      if (error || !data) throw new Error();
      await loadPracticeRequests();
    } catch (_) { $('#practice-list-status').textContent = '変更できませんでした。もう一度お試しください。'; }
    finally { requestBusy = false; button.disabled = false; }
  }

  function setupSongRequests() {
    $('#request-open').addEventListener('click',openRequestForm);
    $('#practice-add').addEventListener('click',openRequestForm);
    $('#song-request-form').addEventListener('submit',submitSongRequest);
    $('#practice-list-open').addEventListener('click',() => {
      practiceRequests = [];
      $('#practice-list-items').replaceChildren();
      $('#practice-list-dialog').showModal();
      void loadPracticeRequests();
    });
    $('#practice-refresh').addEventListener('click',loadPracticeRequests);
    $('#practice-list-filter').addEventListener('change',renderPracticeRequests);
    $('#practice-list-items').addEventListener('click',updatePracticeRequest);
  }

  function sessionUrl(id) {
    const url = new URL('session.html', window.location.href);
    url.search = '';
    url.searchParams.set('id', id);
    return url.toString();
  }

  let queueOwner = '';
  let queuedSongs = new Set();

  function updateSessionQueue() {
    const owner = personalView() ? user.id : '';
    if (queueOwner !== owner) {
      queueOwner = owner;
      queuedSongs = new Set();
      if (owner) {
        try {
          const saved = JSON.parse(sessionStorage.getItem('session-queue:' + owner) || '[]');
          if (Array.isArray(saved)) queuedSongs = new Set(saved);
        } catch (_) { /* Selection still works in memory. */ }
      }
    }
    if (owner && loadState === 'ready') {
      const available = new Set(songs.map(song => song.id));
      for (const id of queuedSongs) if (!available.has(id)) queuedSongs.delete(id);
    }
    const button = $('#session-pending');
    button.classList.toggle('hidden', !owner || !queuedSongs.size || loadState !== 'ready');
    button.textContent = 'セッションの選曲を確認（' + queuedSongs.size + '曲・未保存）';
  }

  function syncSessionQueue() {
    try { sessionStorage.setItem('session-queue:' + queueOwner, JSON.stringify([...queuedSongs])); }
    catch (_) { /* Selection still works in memory. */ }
    updateSessionQueue();
  }

  async function queueSessionSong(song) {
    if (!personalView() || loadState !== 'ready' || sessionBusy) return;
    sessionBusy = true;
    const owner = user.id;
    try {
      const { data, error } = await supabase.rpc('get_my_session');
      if (error) throw error;
      if (user?.id !== owner) return;
      const ids = [...new Set([...(data?.song_ids || []), song.id])];
      if (ids.length === (data?.song_ids || []).length && data?.enabled) return announce('この曲はセッションリストに登録済みです。');
      const result = await supabase.rpc('save_my_session', { p_title: data?.title || 'セッション曲リスト', p_song_ids: ids, p_expected_revision: data?.revision || 0 });
      if (result.error) throw result.error;
      if (user?.id !== owner) return;
      if (!result.data?.ok) return announce('別の端末で更新されました。もう一度お試しください。');
      queuedSongs.delete(song.id);
      syncSessionQueue();
      announce('セッションリストに追加しました。');
    } catch (_) {
      announce('追加できませんでした。通信状態を確認してもう一度お試しください。');
    } finally { sessionBusy = false; }
  }

  function renderSessionOrder() {
    const byId = new Map(songs.map(song => [song.id, song]));
    const selected = [...sessionSelected].map(id => byId.get(id)).filter(Boolean);
    $('#session-count').textContent = '演奏順（' + selected.length + '曲）';
    $('#session-order').innerHTML = selected.map((song, index) => {
      const control = (action, label, disabled) => '<button type="button" class="button button-outline" data-order="' + action + '" aria-label="' + escapeHtml(song.title + 'を' + label) + '"' + (disabled ? ' disabled' : '') + '>' + label + '</button>';
      return '<li data-order-id="' + escapeHtml(song.id) + '"><span><strong><button type="button" class="session-title-search song-title-search" data-order="search" aria-haspopup="dialog">' + (index + 1) + '. ' + escapeHtml(song.title) + '</button></strong><small>' + escapeHtml(song.artist) + (song.visible ? '' : ' ・非表示曲') + '</small></span><div>'
        + control('search','検索',false) + control('up','上へ',index === 0) + control('down','下へ',index === selected.length - 1) + control('remove','外す',false) + '</div></li>';
    }).join('') || '<li>演奏する曲がまだありません。</li>';
  }

  function editSessionOrder(event) {
    const button = event.target.closest('button[data-order]');
    if (!button || sessionBusy) return;
    const ids = [...sessionSelected];
    const id = button.closest('li').dataset.orderId;
    const index = ids.indexOf(id);
    if (index < 0) return;
    const action = button.dataset.order;
    if (action === 'search') {
      const song = songs.find(item => item.id === id);
      if (song) openSearchMenu(song);
      return;
    }
    const next = index + (action === 'up' ? -1 : 1);
    if (action === 'remove') {
      ids.splice(index, 1);
      if (queuedSongs.delete(id)) syncSessionQueue();
    } else {
      if (next < 0 || next >= ids.length) return;
      [ids[index], ids[next]] = [ids[next], ids[index]];
    }
    sessionSelected = new Set(ids);
    renderSessionOrder();
    if (action !== 'remove') {
      const row = $('#session-order').children[next];
      const order = $('#session-order');
      const bounds = order.getBoundingClientRect();
      const target = row.getBoundingClientRect();
      if (target.top < bounds.top) order.scrollTop += target.top - bounds.top;
      else if (target.bottom > bounds.bottom) order.scrollTop += target.bottom - bounds.bottom;
      row.querySelector('[data-order="' + action + '"]').focus({preventScroll:true});
    }
    void saveSession();
  }

  async function openSession() {
    if (!personalView() || loadState !== 'ready' || sessionBusy) return;
    sessionBusy = true;
    const owner = user.id;
    let loaded = false;
    try {
      const { data, error } = await supabase.rpc('get_my_session');
      if (error) throw error;
      if (user?.id !== owner || !personalView()) return;
      loaded = true;
      sessionRevision = data?.revision || 0;
      const available = new Set(songs.map((song) => song.id));
      sessionSelected = new Set((data?.song_ids || []).filter((id) => available.has(id)));
      for (const id of queuedSongs) if (available.has(id)) sessionSelected.add(id);
      $('#session-notice').textContent = '変更は自動的に反映されます。';
      renderSessionOrder();
      $('#session-title').value = data?.title || 'セッション曲リスト';

      $('#session-error').classList.add('hidden');
      $('#session-dialog').showModal();
      $('#session-dialog').scrollTop = 0;
      $('#session-order').scrollTop = 0;
    } catch (_) { announce('セッションリストを読み込めませんでした。'); }
    finally { sessionBusy = false; }
    if (loaded && queuedSongs.size) await saveSession();
  }

  async function saveSession() {
    if (!personalView() || loadState !== 'ready' || sessionBusy) return;
    const title = $('#session-title').value.trim();
    if (!title || title.length > 60) return showError($('#session-error'), 'リスト名を入力してください。');
    sessionBusy = true;
    $('#session-order').inert = $('#session-title').disabled = true;
    $('#session-notice').textContent = '保存中…';
    const owner = user.id;
    try {
      const { data, error } = await supabase.rpc('save_my_session', {
        p_title: title, p_song_ids: [...sessionSelected], p_expected_revision: sessionRevision
      });
      if (error) throw error;
      if (user?.id !== owner) return;
      if (!data?.ok) throw new Error('conflict');
      sessionRevision = data.revision;
      queuedSongs.clear();
      syncSessionQueue();
      $('#session-notice').textContent = '変更を保存しました。閲覧画面を更新すると反映されます。';
      $('#session-error').classList.add('hidden');
    } catch (error) {
      if (user?.id !== owner) return;
      $('#session-notice').textContent = '';
      showError($('#session-error'), error.message === 'conflict'
        ? '別の端末で更新されました。画面を閉じて開き直し、もう一度操作してください。'
        : '保存できませんでした。画面を閉じて開き直し、もう一度操作してください。');
    } finally {
      sessionBusy = false;
      $('#session-order').inert = $('#session-title').disabled = false;
    }
  }

  function updateShareDialog() {
    $('#share-state').textContent = shareRecord?.enabled ? '共有中' : '共有停止中';
    const filterDescription = $('#wiki-filter').value === 'linked'
      ? '共有URLを開くと、最初は「ChordWiki直リンクあり」で絞り込んで表示します。閲覧者は絞り込みを解除して、ほかの表示中の曲も閲覧できます。'
      : '共有URLを開くと、ChordWikiの絞り込みなしで表示します。';
    $('#share-description').textContent = filterDescription + ' 歌唱記録・アーティスト・タグ・検索語の絞り込みはURLに含まれません。共有対象は「表示する」が有効な ' + songs.filter((s) => s.visible).length + ' 曲とそのタグ・ChordWikiリンク、表示名、歌唱回数、月ごとの歌唱回数です。最後に歌った日以外の歌唱日・備考・非表示曲は共有しません。リンクを知る人はログインせずに閲覧・検索できます。';
    $('#share-enable').textContent = shareRecord?.enabled ? '表示名を保存してURLをコピー' : '共有を開始してURLをコピー';
    $('#share-stop').disabled = !shareRecord?.enabled;
    $('#share-rotate').disabled = !shareRecord;
    $('#share-url').value = shareRecord ? viewerUrl(shareRecord.share_id) : '';
  }
  function viewerUrl(id) {
    const url = new URL(window.location.pathname, window.location.origin);
    const sort = $('#sort-mode').value;
    url.searchParams.set('list', id); url.searchParams.set('sort', sort);
    if ($('#wiki-filter').value === 'linked') url.searchParams.set('wiki', 'linked');
    return url.toString();
  }
  async function manageShare(action) {
    if (!personalView() || loadState !== 'ready' || dirty || saving) return;
    const name = $('#share-name').value.trim();
    if (action !== 'stop' && !name) return showError($('#share-error'), '共有する表示名を入力してください。');
    if (action === 'rotate' && !window.confirm('閲覧用URLを作り直します。以前のURLは使えなくなります。続けますか？')) return;
    $('#share-error').classList.add('hidden');
    $('#share-dialog').querySelectorAll('button[data-share-action]').forEach((el) => { el.disabled = true; });
    try {
      const { data, error } = await supabase.rpc('manage_my_song_share', { p_action: action, p_display_name: name || null });
      if (error) throw error;
      shareRecord = data; updateShareDialog(); updateDataUi();
      if (action === 'enable' || action === 'rotate') {
        try { await navigator.clipboard.writeText(viewerUrl(data.share_id)); announce('閲覧用URLをコピーしました。'); }
        catch (_) { $('#share-url').focus({preventScroll:true}); $('#share-url').select(); announce('URL欄を選択しました。コピーしてお使いください。'); }
      } else announce('閲覧用リンクを停止しました。');
    } catch (_) { showError($('#share-error'), '共有設定を保存できませんでした。現在の状態を変えずに、時間をおいて再度お試しください。'); }
    finally { $('#share-enable').disabled = false; updateShareDialog(); }
  }
  function authErrorMessage(error) {
    const text = String(error?.message || '').toLowerCase();
    if (text.includes('invalid login')) return 'メールアドレスまたはパスワードが正しくありません。';
    if (text.includes('email not confirmed')) return 'メールの確認が完了していません。「確認メールを再送」をお試しください。';
    if (text.includes('rate') || error?.status === 429) return '送信が集中しています。しばらく待ってから再度お試しください。';
    if (text.includes('already registered')) return '登録済みの可能性があります。ログインまたはパスワードの再設定をお試しください。';
    return '手続きを完了できませんでした。入力内容を確認し、時間をおいて再度お試しください。';
  }
  async function sendAccountMail(kind) {
    const email = $('#auth-email').value.trim();
    if (!$('#auth-email').reportValidity() || !email || !supabase || authBusy) return;
    if (Date.now() < mailCooldown) return showError($('#auth-error'), '再送信まで1分ほどお待ちください。');
    authBusy = true; $('#auth-error').classList.add('hidden');
    $('#password-reset-button').disabled = true; $('#resend-confirmation-button').disabled = true;
    try {
      const redirect = accountMailRedirect(kind);
      const { error } = kind === 'reset' ? await supabase.auth.resetPasswordForEmail(email, { redirectTo: redirect }) : await supabase.auth.resend({ type:'signup',email,options:{emailRedirectTo:redirect} });
      if (error) throw error;
      mailCooldown = Date.now() + 60000;
      $('#auth-message').textContent = kind === 'reset' ? '該当するアカウントがある場合、パスワード再設定メールが届きます。メールのリンクを開いて新しいパスワードを設定してください。' : '確認メールの再送を受け付けました。受信箱と迷惑メールをご確認ください。';
      $('#auth-message').classList.remove('hidden');
    } catch (error) { showError($('#auth-error'), authErrorMessage(error)); }
    finally { authBusy = false; $('#password-reset-button').disabled = false; $('#resend-confirmation-button').disabled = false; }
  }
  async function saveRecoveryPassword(event) {
    event.preventDefault();
    if (!user || !supabase) return showError($('#recovery-error'), 'リンクの期限が切れている可能性があります。ログイン画面から再設定メールを送り直してください。');
    const password = $('#recovery-password').value;
    if (password !== $('#recovery-confirm').value) return showError($('#recovery-error'), '確認用パスワードが一致しません。');
    $('#recovery-submit').disabled = true;
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      $('#recovery-form').reset(); recoveryMode = false;
      history.replaceState(null, '', window.location.pathname);
      updateAccessUi(); await loadSongsForCurrentUser(); announce('パスワードを再設定しました。');
    } catch (error) { showError($('#recovery-error'), authErrorMessage(error)); }
    finally { $('#recovery-submit').disabled = false; }
  }
  function setupUpgradeEvents() {
    $('#operation-items').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button || button.disabled) return;
      $('#operation-dialog').close();
      void handleListAction(event);
    });
    document.fonts?.ready.then(() => { fitTableColumns(); scheduleKanaLayout(); });
    const closeSearchMenu = (event) => {
      if (event.defaultPrevented || (event.type === 'auxclick' && event.button !== 1)) return;
      if (event.target.closest('a[href]')) $('#search-dialog').close();
    };
    $('#search-destinations').addEventListener('click', closeSearchMenu);
    $('#search-destinations').addEventListener('auxclick', closeSearchMenu);
    $('#search-destinations').addEventListener('click', (event) => {
      void handleListAction(event);
    });
    $('#work-info-jasrac').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-work-code]');
      if (button && currentWorkInfo) void loadWorkDetails(currentWorkInfo, button.dataset.workCode);
    });
    $('#reload-list').addEventListener('click', loadSongsForCurrentUser);
    $('#retry-save').addEventListener('click', persistSongs);
    $('#review-conflicts').addEventListener('click', showConflicts);
    $('#restore-draft').addEventListener('click', restoreDraft);
    $('#download-draft').addEventListener('click', () => { const d = selectedDraft(); if (d) downloadSongs(d.songs,'-未保存'); });
    $('#discard-draft').addEventListener('click', () => {
      const d = selectedDraft();
      if (!d || !window.confirm('選択した端末内の下書きを削除し、サーバーの保存済みデータを使いますか？必要なら先に下書きCSVを書き出してください。')) return;
      try { drafts.remove(user.id,d.draftId,d.stamp); pendingDrafts = drafts.list(user.id).filter((d) => d.draftId !== draftId); }
      catch (_) { storageError = true; }
      render();
    });
    $('#conflict-form').addEventListener('submit', resolveConflicts);
    $('#mobile-song-list').addEventListener('click', handleListAction);
    $('#artist-filter').addEventListener('change', () => { pageLimit = 100; render(); });
    $('#tag-filter').addEventListener('change', () => { pageLimit = 100; render(); });
    $('#artist-picker').addEventListener('input', chooseArtist);
    $('#duplicate-edit').addEventListener('click', () => openSongDialog(songs.find((s) => s.id === $('#duplicate-edit').dataset.id)));
    $('#artist-manage-button').addEventListener('click', openArtistManager);
    $('#artist-source').addEventListener('change', populateArtistManager);
    $('#artist-bulk-form').addEventListener('submit', saveArtistManager);
    $('#share-enable').addEventListener('click', () => manageShare('enable'));
    $('#share-stop').addEventListener('click', () => manageShare('stop'));
    $('#share-rotate').addEventListener('click', () => manageShare('rotate'));
    $('#password-reset-button').addEventListener('click', () => sendAccountMail('reset'));
    $('#resend-confirmation-button').addEventListener('click', () => sendAccountMail('signup'));
    $('#recovery-form').addEventListener('submit', saveRecoveryPassword);
    $('#recovery-back').addEventListener('click', () => { recoveryMode = false; history.replaceState(null,'',window.location.pathname); updateAccessUi(); });
    window.addEventListener('beforeunload', (event) => { if (dirty || saving) { event.preventDefault(); event.returnValue = ''; } });
    window.addEventListener('online', () => { if (dirty && !conflictState) void persistSongs(); });
  }

  function dateBefore(days) {
    const date = new Date(); date.setDate(date.getDate() - days);
    return date.getFullYear() + '-' + String(date.getMonth()+1).padStart(2,'0') + '-' + String(date.getDate()).padStart(2,'0');
  }
  function searchLinks(song) {
    const items = window.SonglistCore.searchDestinations(song);
    const link = (item) => '<a class="button button-outline" href="' + escapeHtml(item.href) + '" target="_blank" rel="noopener noreferrer" aria-label="' + escapeHtml(item.ariaLabel || song.artist + ' ' + song.title + 'を' + item.label + 'で検索（新しいタブ）') + '">' + item.label + ' ↗</a>';
    const group = (name, labels, first = '') => '<section class="search-group"><h3>' + name + '</h3><div class="search-group-links">' + first + items.filter((item) => labels.includes(item.label)).map(link).join('') + '</div></section>';
    return group('動画', ['YouTube', 'YouTube カラオケ']) +
      group('歌詞・コード', ['Chordwiki', 'コード譜', '歌詞'], wikiKeyChoices(song)) +
      group('楽曲情報', ['作詞作曲検索', 'Wikipedia検索']) +
      '<button type="button" class="button button-outline" data-action="work-info" data-id="' + escapeHtml(song.id) + '">楽曲情報</button>';
  }
  async function loadWikipediaCredits(song, state) {
    const field = $('#work-info-creators');
    const fallback = (message, candidates = []) => {
      const searchUrl = 'https://www.google.com/search?q=' + encodeURIComponent(song.artist + ' ' + song.title + ' 作詞 作曲');
      const links = candidates.slice(0, 5).map((item) => '<li><a href="https://ja.wikipedia.org/?curid=' + encodeURIComponent(item.pageid) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(item.title) + ' ↗</a></li>').join('');
      field.innerHTML = '<p>' + escapeHtml(message) + '</p>' + (links ? '<p>記事の候補：</p><ul>' + links + '</ul>' : '') + '<p><a href="' + escapeHtml(searchUrl) + '" target="_blank" rel="noopener noreferrer">作詞・作曲をGoogleで検索 ↗</a></p>';
    };
    const clean = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
    const plain = (s) => String(s || '').replace(/<ref\b[^>]*>[\s\S]*?<\/ref>|<ref\b[^>]*\/>/gi, '').replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1').replace(/'{2,}/g, '').replace(/<[^>]+>|\{\{[^{}]*\}\}/g, '').trim();
    const api = async (parameters) => {
      const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...parameters });
      const response = await fetch('https://ja.wikipedia.org/w/api.php?' + params);
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (data.error) throw new Error();
      return data.query;
    };
    try {
      const results = await api({ list: 'search', srsearch: song.title + ' ' + song.artist, srlimit: '8' });
      const candidates = results.search || [];
      if (!candidates.length) { if (currentWorkInfo === state) fallback('一致するWikipediaの記事が見つかりませんでした。'); return; }
      const pages = await api({ prop: 'revisions', pageids: candidates.map((x) => x.pageid).join('|'), rvprop: 'content', rvslots: 'main' });
      const matching = (pages.pages || []).map((p) => ({ page: p, text: p.revisions?.[0]?.slots?.main?.content || '' })).filter(({ page, text }) => {
        const artistLine = text.match(/^\|\s*(?:artist|アーティスト|歌手)\s*=\s*(.*)$/im);
        const titleMatch = clean(page.title.replace(/\s*[（(].*?[）)]\s*$/, '')) === clean(song.title);
        const trackMatch = text.split('\n').some((line) => /^#(?![:*#])/.test(line) && clean(plain(line.replace(/^#+\s*/, '')).replace(/\s*[（(].*$/, '')) === clean(song.title));
        return artistLine && clean(plain(artistLine[1])) === clean(song.artist) && (titleMatch || trackMatch);
      });
      if (currentWorkInfo !== state) return;
      const directMatches = matching.filter(({ page }) => clean(page.title.replace(/\s*[（(].*?[）)]\s*$/, '')) === clean(song.title));
      const selected = directMatches.length === 1 ? directMatches[0] : matching.length === 1 ? matching[0] : null;
      if (!selected) { fallback('曲とアーティストが一致する記事を特定できませんでした。', candidates); return; }
      const { page, text } = selected;
      const section = text.split(/\n==\s*(?:収録曲|曲目|収録内容)\s*==/)[1]?.split(/\n==[^=]/)[0] || '';
      const lines = section.split('\n');
      const trackIndex = lines.findIndex((line) => /^#(?![:*#])/.test(line) && clean(plain(line.replace(/^#+\s*/, '')).replace(/\s*[（(].*$/, '')) === clean(song.title));
      const globalLines = lines.slice(0, Math.max(trackIndex, 0)).filter((line) => /全(?:曲|作詞|作曲|編曲)/.test(line));
      const trackLines = trackIndex < 0 ? [] : lines.slice(trackIndex, lines.findIndex((line, i) => i > trackIndex && /^#(?![:*#])/.test(line)) < 0 ? lines.length : lines.findIndex((line, i) => i > trackIndex && /^#(?![:*#])/.test(line)));
      const input = plain([...globalLines, ...trackLines].join('\n')).replace(/全曲/g, '');
      const credits = { 作詞: [], 作曲: [], 編曲: [] };
      const pattern = /((?:作詞|作曲|編曲)(?:\s*[・、／/]\s*(?:作詞|作曲|編曲))*)\s*[:：]\s*([^、;；/／\n]+(?:、(?!\s*(?:作詞|作曲|編曲))[^、;；/／\n]+)*)/g;
      for (const match of input.matchAll(pattern)) {
        const name = match[2].replace(/\s*\([^)]*\)\s*$/, '').trim();
        if (!name || name.length > 80) continue;
        for (const role of match[1].match(/作詞|作曲|編曲/g) || []) if (!credits[role].includes(name)) credits[role].push(name);
      }
      const searchUrl = 'https://www.google.com/search?q=' + encodeURIComponent(song.artist + ' ' + song.title + ' 作詞 作曲');
      field.innerHTML = '<div class="work-info-result">' + Object.entries(credits).map(([role, names]) => '<div>' + role + '：' + (names.length ? names.map(escapeHtml).join('、') : '情報なし') + '</div>').join('') + '</div><p><a href="https://ja.wikipedia.org/?curid=' + encodeURIComponent(page.pageid) + '" target="_blank" rel="noopener noreferrer">出典：Wikipedia「' + escapeHtml(page.title) + '」 ↗</a>（<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.ja" target="_blank" rel="noopener noreferrer">CC BY-SA</a>）</p>' + (Object.values(credits).some((names) => !names.length) ? '<p><a href="' + escapeHtml(searchUrl) + '" target="_blank" rel="noopener noreferrer">作詞・作曲をGoogleで検索 ↗</a></p>' : '');
    } catch (_) { if (currentWorkInfo === state) fallback('Wikipediaの情報を取得できませんでした。'); }
  }
  function selectReleaseCandidates(song, results) {
    const normalize = (text) => String(text || '').normalize('NFKC').toLocaleLowerCase('ja').replace(/[\s\p{P}\p{S}]/gu, '');
    const title = normalize(song.title), artist = normalize(song.artist);
    if (!title || !artist) return { tracks:[], verified:false };
    const candidates = (Array.isArray(results) ? results : []).filter((track) => track.kind === 'song' && /^\d{4}-\d{2}-\d{2}/.test(track.releaseDate || '') && normalize(track.trackName).includes(title) && !/カラオケ|オルゴール|instrumental|off\s*vocal/i.test(track.trackName || ''));
    const matched = candidates.filter((track) => normalize(track.artistName) === artist);
    const selected = matched.length ? matched : candidates;
    return { tracks:selected.slice().sort((a,b) => a.releaseDate.localeCompare(b.releaseDate)).slice(0,8), verified:matched.length > 0 };
  }
  let currentWorkInfo = null;
  async function openWorkInfo(song) {
    if ($('#search-dialog').open) $('#search-dialog').close();
    const state = { artist: song.artist, title: song.title };
    currentWorkInfo = state;
    $('#work-info-song').textContent = song.artist + ' / ' + song.title;
    $('#work-info-creators').textContent = 'Wikipediaを検索しています…';
    void loadWikipediaCredits(song, state);
    $('#work-info-release').textContent = 'Appleの配信情報を検索しています…';
    $('#work-info-jasrac').textContent = 'J-WIDを検索しています…';
    if (!$('#work-info-dialog').open) $('#work-info-dialog').showModal();
    const appleUrl = new URL('https://itunes.apple.com/search');
    appleUrl.search = new URLSearchParams({ term: song.artist + ' ' + song.title, country: 'jp', entity: 'song', limit: '30' }).toString();
    void fetch(appleUrl.toString()).then((response) => {
      if (!response.ok) throw new Error('Appleへの接続エラー');
      return response.json();
    }).then((data) => {
      if (currentWorkInfo !== state) return;
      const { tracks, verified } = selectReleaseCandidates(song, data.results);
      const notice = verified ? '' : '<p class="subtle">アーティスト名が一致する配信情報を確認できませんでした。同名曲の候補として表示します。</p>';
      $('#work-info-release').innerHTML = tracks.length ? notice + '<div class="work-info-options">' + tracks.map((track) => '<div class="work-info-result"><strong>' + escapeHtml(track.releaseDate.slice(0, 4)) + '年</strong>　' + escapeHtml(track.trackName || '') + '<br><small>' + escapeHtml(track.artistName || '') + ' / ' + escapeHtml(track.collectionName || '') + '</small></div>').join('') + '</div>' : '一致する発売年を確認できませんでした。';
    }).catch(() => { if (currentWorkInfo === state) $('#work-info-release').textContent = 'Appleの配信情報を取得できませんでした。'; });
    if (!user || !supabase || sharedListMode) {
      $('#work-info-jasrac').textContent = 'J-WIDの情報はログイン後のリストから確認できます。';
      return;
    }
    try {
      const { data, error } = await supabase.functions.invoke('songlist-work-info', { body: { artist: state.artist, title: state.title } });
      if (currentWorkInfo !== state) return;
      if (error || data?.error) throw new Error(data?.error || 'J-WIDの情報を取得できませんでした。');
      const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
      if (!candidates.length) {
        return void ($('#work-info-jasrac').textContent = '該当する作品が見つかりませんでした。');
      }
      if (candidates.length === 1) return void loadWorkDetails(state, candidates[0].code);
      $('#work-info-jasrac').innerHTML = '<p>該当する作品を選んでください。</p><div class="work-info-options">' + candidates.map((item) => '<button class="button button-outline" type="button" data-work-code="' + escapeHtml(item.code) + '">' + escapeHtml(item.title) + ' / ' + escapeHtml(item.artist || item.author || '作者・歌手名なし') + '（' + escapeHtml(item.code) + '）</button>').join('') + '</div>' + (data.truncated ? '<p class="subtle">候補の一部を表示しています。</p>' : '');
    } catch (error) { if (currentWorkInfo === state) $('#work-info-jasrac').textContent = error.message || 'J-WIDの情報を取得できませんでした。'; }
  }
  async function loadWorkDetails(state, code) {
    const request = state.detailRequest = Symbol();
    $('#work-info-jasrac').textContent = '作品の管理状況を確認しています…';
    try {
      const { data, error } = await supabase.functions.invoke('songlist-work-info', { body: { artist: state.artist, title: state.title, code } });
      if (currentWorkInfo !== state || state.detailRequest !== request) return;
      if (error || !data?.work) throw new Error(data?.error || '作品の管理状況を確認できませんでした。');
      const work = data.work;
      $('#work-info-jasrac').innerHTML = '<div class="work-info-result"><strong>' + escapeHtml(work.title) + '</strong><br>' + escapeHtml(work.artist || work.author || '') + '<br>作品コード：' + escapeHtml(work.code) + '<br>配信の管理状況：' + escapeHtml(work.management) + (work.note ? '<br><small>' + escapeHtml(work.note) + '</small>' : '') + '</div>';
    } catch (error) { if (currentWorkInfo === state && state.detailRequest === request) $('#work-info-jasrac').textContent = error.message || '作品の管理状況を確認できませんでした。'; }
  }
  let randomSongId = '';
  function pickRandomSong(candidates, previousId) {
    const available = candidates.length > 1
      ? candidates.filter(song => song.id !== previousId)
      : candidates;
    return available[Math.floor(Math.random() * available.length)];
  }

  function drawRandomSong() {
    const candidates = loadState === 'ready' ? filteredSongs() : [];
    const song = pickRandomSong(candidates, randomSongId);
    randomSongId = song?.id || '';
    $('#random-song-count').textContent = '対象 ' + candidates.length.toLocaleString('ja-JP') + '曲（現在の絞り込み）';
    $('#random-song-title').textContent = song?.title || '対象の曲がありません';
    $('#random-song-artist').textContent = song?.artist || '';
    const key = song ? sungKey(song) : '';
    $('#random-song-key').textContent = song
      ? '(' + signed(song.transpose) + ') ' + (song.key || '未設定') + ' → ' + (key || '—') + ' / ' + (parallelKey(key) || '—')
      : '';
    $('#random-song-again').disabled = candidates.length < 2;
    $('#random-song-search').disabled = !song;
    $('#random-song-settings').classList.toggle('hidden', !personalView() || !song);
  }

  function openRandomSongAction(action) {
    const song = loadState === 'ready' && filteredSongs().find(item => item.id === randomSongId);
    if (!song) { drawRandomSong(); return; }
    $('#random-song-dialog').close();
    action(song);
  }

  function openSearchMenu(song) {
    $('#search-song-name').textContent = song.artist + ' / ' + song.title;
    $('#search-dialog-title').textContent = '検索先を選ぶ';
    $('#search-destinations').innerHTML = searchLinks(song);
    $('#search-dialog').showModal();
  }
  function openOperationMenu(song) {
    $('#operation-song-name').textContent = song.artist + ' / ' + song.title;
    const visibilityLabel = song.visible ? '閲覧用から非表示にする' : '閲覧用に表示する';
    $('#operation-items').innerHTML = [
      ['toggle-visible', visibilityLabel], ['sung', '今日歌った'], ['add-session', 'セッションに追加'],
      ['wiki-settings', chordWikiUrl(song.extra?.chordWikiUrl) ? 'ChordWikiのリンクを編集' : 'ChordWikiのリンクを設定'],
      ['edit', '編集'], ['delete', '削除']
    ].map(([action, label]) => actionButton(action, song.id, label, label)).join('');
    updateDataUi();
    $('#operation-dialog').showModal();
  }

  function fitTableColumns() {
    const table = $('#song-list table');
    if (!table || mobileLayout.matches) return;
    // Measure natural content widths, including cell padding, before sizing columns.
    const measure = (selector) => Math.ceil(Math.max(0, ...[...table.querySelectorAll(selector)].map((element) => {
      const cell = element.closest('td, th');
      const style = getComputedStyle(cell);
      return element.getBoundingClientRect().width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    }))) + 2;
    const widths = [
      ['key', measure('.key-cell, .key-heading .fit-heading')],
      ['search', measure('.search-actions .search-menu-button, .search-heading .fit-heading')],
      ['last', measure('.date-scroll, .last-heading .fit-heading')]
    ];
    if (table.classList.contains('owner-list')) widths.push(['actions', measure('.quick-song-actions, .actions-heading .fit-heading')]);
    widths.forEach(([name, width]) => table.style.setProperty('--' + name + '-column-width', width + 'px'));
    if (table.classList.contains('owner-list')) {
      const fixed = Object.fromEntries(widths);
      const number = parseFloat(table.style.getPropertyValue('--number-column-width'));
      const previousFlexible = Math.max(0, table.parentElement.clientWidth - number - fixed.key - fixed.search - fixed.last - fixed.actions);
      const notes = Math.max(0, previousFlexible * .25 - fixed.search);
      const remaining = Math.max(0, previousFlexible - fixed.search - notes);
      table.querySelector('col.artist').style.width = (remaining * 32 / 75) + 'px';
      table.querySelector('col.title').style.width = (remaining * 43 / 75) + 'px';
      table.querySelector('col.notes').style.width = notes + 'px';
    }
    scheduleKanaLayout();
  }

  function presetSwitcher(song) {
    const practice = Practice.get(song);
    return '<div class="preset-switcher"><select data-action="select-preset" data-id="' + escapeHtml(song.id) + '" aria-label="' + escapeHtml(song.title) + 'のキー設定">' + practice.presets.map((p) => '<option value="' + escapeHtml(p.id) + '"' + (p.id === practice.activePresetId ? ' selected' : '') + '>' + escapeHtml(p.name + ' (' + signed(p.transpose) + ')') + '</option>').join('') + '</select><button type="button" data-action="key-settings" data-id="' + escapeHtml(song.id) + '" title="キー設定を追加・編集" aria-label="' + escapeHtml(song.title) + 'のキー設定を編集">設定</button></div>';
  }
  function refreshPresetChoices() {
    if (!editorPractice) return;
    $('#preset-choice').innerHTML = editorPractice.presets.map((p) => '<option value="' + escapeHtml(p.id) + '"' + (p.id === editorPractice.activePresetId ? ' selected' : '') + '>' + escapeHtml(p.name + ' (' + signed(p.transpose) + ')') + '</option>').join('');
  }
  function renderPresetEditor() {
    refreshPresetChoices();
    $('#preset-rows').innerHTML = editorPractice.presets.map((p) => '<div class="preset-editor-row"><label><span class="sr-only">キー設定名</span><input data-preset-id="' + escapeHtml(p.id) + '" data-preset-field="name" value="' + escapeHtml(p.name) + '" required maxlength="40" placeholder="通常・低め・弾き語り用"></label><label><span class="sr-only">原曲からの移調</span><input type="number" min="-24" max="24" step="1" required data-preset-id="' + escapeHtml(p.id) + '" data-preset-field="transpose" value="' + p.transpose + '"></label><button type="button" class="button button-outline" data-remove-preset="' + escapeHtml(p.id) + '"' + (editorPractice.presets.length === 1 ? ' disabled' : '') + '>削除</button></div>').join('');
  }
  function validateEditorPresets() {
    const presets = editorPractice?.presets || [];
    if (!presets.length || presets.some((p) => !p.name.trim() || p.name.length > 40 || !Number.isInteger(Number(p.transpose)) || Number(p.transpose) < -24 || Number(p.transpose) > 24)) {
      showError($('#form-error'),'キー設定名と、−24〜＋24の整数で移調を入力してください。'); return false;
    }
    if (new Set(presets.map((p) => Core.identity(p.name))).size !== presets.length) {
      showError($('#form-error'),'キー設定名が重複しています。区別できる名前を付けてください。'); return false;
    }
    return true;
  }
  async function switchListPreset(event) {
    const select = event.target.closest('select[data-action="select-preset"]');
    if (!select || !canMutate()) return;
    const song = songs.find((s) => s.id === select.dataset.id); if (!song) return;
    const next = Practice.setPreset(song,select.value);
    if (commitSongs(songs.map((s) => s.id === song.id ? next : s))) await persistSongs();
  }
  async function recordToday(song, quick = false) {
    const today = localDate(), previous = Practice.get(song).history;
    if (!quick && previous.some((r) => r.date === today) && !window.confirm('今日の記録があります。もう1回歌った記録を追加しますか？')) return;
    const updated = Practice.addRecord(song,today,crypto.randomUUID());
    if (!commitSongs(songs.map((s) => s.id === song.id ? updated : s))) return;
    if (await persistSongs()) announce('今日の歌唱を記録しました（記録 ' + Practice.get(updated).history.length + '回）。');
  }
  function singingReview(list, month, shared = false) {
    const songCounts = new Map(), artistCounts = new Map(), monthCounts = new Map(), days = new Set();
    let total = 0, hasLegacy = false;
    function add(song, period, count, date) {
      let row = monthCounts.get(period);
      if (!row) monthCounts.set(period, row = { count:0, songIds:new Set() });
      row.count += count; row.songIds.add(song.id);
      if (month && period !== month) return;
      total += count;
      if (date) days.add(date);
      let entry = songCounts.get(song.id);
      if (!entry) songCounts.set(song.id, entry = { song, count:0 });
      entry.count += count;
      artistCounts.set(song.artist, (artistCounts.get(song.artist) || 0) + count);
    }
    for (const song of list) {
      if (shared) {
        for (const [period,count] of Object.entries(song.singingMonths || {})) add(song,period,count,null);
      } else {
        for (const record of Practice.get(song).history) { hasLegacy ||= Boolean(record.legacy); add(song,record.date.slice(0,7),1,record.date); }
      }
    }
    const songsRanked = [...songCounts.values()].sort((a,b) => b.count-a.count || collator.compare(a.song.artistKana || a.song.artist,b.song.artistKana || b.song.artist) || collator.compare(a.song.songKana || a.song.title,b.song.songKana || b.song.title) || collator.compare(a.song.id,b.song.id));
    const artistsRanked = [...artistCounts].map(([name,count]) => ({name,count})).sort((a,b) => b.count-a.count || collator.compare(a.name,b.name));
    return { total, songCount:songCounts.size, dayCount:shared ? null : days.size, songsRanked, artistsRanked, monthCounts, hasLegacy };
  }
  function reviewMonths(month) {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
    if (!match) return [];
    const start = Number(match[1]) * 12 + Number(match[2]) - 1;
    return Array.from({length:12}, (_,i) => start-i).filter((value) => value >= 12).map((value) => String(Math.floor(value / 12)).padStart(4,'0') + '-' + String(value % 12 + 1).padStart(2,'0'));
  }
  function formatMonth(month) { return Number(month.slice(0,4)) + '年' + Number(month.slice(5,7)) + '月'; }
  function renderReview() {
    const monthly = $('#review-period').value === 'month';
    const picker = $('#review-month');
    if (!reviewMonths(picker.value).length) picker.value = localDate().slice(0,7);
    const month = monthly ? picker.value : '';
    $('#review-month-field').classList.toggle('hidden', !monthly);
    const data = singingReview(songs, month, sharedListMode);
    $('#review-scope-note').textContent = sharedListMode ? '閲覧用に表示されている曲のみを集計しています。最後に歌った日以外の歌唱日や備考は共有されません。' : '削除した曲の歌唱履歴は集計に含まれません。';
    const stats = [['歌唱回数',data.total,'回'],['歌った曲',data.songCount,'曲']];
    if (!sharedListMode) stats.push(['歌った日',data.dayCount,'日']);
    $('#review-summary').style.gridTemplateColumns = 'repeat(' + stats.length + ', minmax(0,1fr))';
    $('#review-summary').innerHTML = stats.map(([label,count,unit]) => '<div class="review-stat"><span>' + label + '</span><strong>' + count.toLocaleString('ja-JP') + '<small>' + unit + '</small></strong></div>').join('');
    const ranked = (items, name) => items.length ? items.slice(0,10).map((item,index) => '<li><span class="review-rank-number">' + (index+1) + '</span><span class="review-rank-name">' + name(item) + '</span><strong>' + item.count.toLocaleString('ja-JP') + '回</strong></li>').join('') : '<li class="review-empty">歌唱記録はありません</li>';
    $('#review-songs').innerHTML = ranked(data.songsRanked, (item) => escapeHtml(item.song.title) + '<small>' + escapeHtml(item.song.artist) + '</small>');
    $('#review-artists').innerHTML = ranked(data.artistsRanked, (item) => escapeHtml(item.name));
    $('#review-months').innerHTML = reviewMonths(month || localDate().slice(0,7)).map((item) => { const row = data.monthCounts.get(item); return '<button type="button" class="review-month-row" data-review-month="' + item + '" aria-pressed="' + (item === month) + '"><span>' + formatMonth(item) + '</span><span><strong>' + (row?.count || 0) + '</strong>回 ・ ' + (row?.songIds.size || 0) + '曲</span></button>'; }).join('');
    $('#review-legacy-note').classList.toggle('hidden', !data.hasLegacy);
  }
  function openReview() {
    if ((!personalView() && !sharedListMode) || loadState !== 'ready') return;
    $('#review-period').value = 'all';
    $('#review-month').value = localDate().slice(0,7);
    renderReview();
    if (!$('#review-dialog').open) $('#review-dialog').showModal();
  }
  function historyOptions(selected='') {
    return sortSongs(songs.slice(),'artist').map((song) => '<option value="' + escapeHtml(song.id) + '"' + (song.id === selected ? ' selected' : '') + '>' + escapeHtml(song.artist + ' / ' + song.title) + '</option>').join('');
  }
  function openHistory(songId='') {
    if (!personalView() || loadState !== 'ready') return;
    historySongId = songId;
    $('#history-add-song').innerHTML = historyOptions(songId || songs[0]?.id);
    historyLimit = 100; resetHistoryForm(); renderHistory();
    if (!$('#history-dialog').open) $('#history-dialog').showModal();
  }
  function fillHistoryPreset(record=null) {
    const song = songs.find((s) => s.id === $('#history-add-song').value);
    const fields = $('#history-new-preset');
    fields.disabled = true;
    fields.classList.add('hidden');
    $('#history-new-name').value = '';
    if (!song) { $('#history-add-preset').innerHTML = ''; return; }
    const practice = Practice.get(song);
    $('#history-add-preset').innerHTML = (record ? '<option value="$keep" selected>記録済みのキーを保持</option>' : '') + practice.presets.map((p) => '<option value="' + escapeHtml(p.id) + '"' + (!record && p.id === practice.activePresetId ? ' selected' : '') + '>' + escapeHtml(p.name + ' (' + signed(p.transpose) + ') / ' + (sungKey({key:song.key,transpose:p.transpose}) || 'キー未設定')) + '</option>').join('')
      + (record ? '<option value="$new" data-new-preset>＋ 新しいキー設定を登録</option>' : '');
    if (record) {
      const shift = $('#history-new-shift');
      shift.innerHTML = Array.from({length:49}, (_, index) => {
        const transpose = index - 24;
        const key = sungKey({key:song.key, transpose});
        return '<option value="' + transpose + '">' + signed(transpose) + (key ? ' / ' + escapeHtml(key) : '') + '</option>';
      }).join('');
      shift.value = String(Practice.shift(record.transpose ?? song.transpose));
    }
  }

  function showHistoryPresetFields() {
    const creating = $('#history-add-preset').selectedOptions[0]?.hasAttribute('data-new-preset');
    const fields = $('#history-new-preset');
    fields.disabled = !creating;
    fields.classList.toggle('hidden', !creating);
    $('#history-error').classList.add('hidden');
  }
  function resetHistoryForm() {
    historyEditing = null;
    $('#history-entry').open = false;
    $('#history-add-song').disabled = false;
    $('#history-add-date').value = localDate(); $('#history-add-date').max = localDate();
    $('#history-save').textContent = '1回として記録';
    $('#history-edit-cancel').classList.add('hidden');
    $('#history-error').classList.add('hidden');
    fillHistoryPreset();
  }
  function renderHistory() {
    const records = songs.flatMap((song) => Practice.get(song).history.map((record) => ({song,record}))).filter(({song,record}) => !historySongId || song.id === historySongId).sort((a,b) => Practice.compareRecordsNewestFirst(a.record,b.record) || collator.compare(a.song.artist,b.song.artist) || collator.compare(a.song.title,b.song.title) || a.record.id.localeCompare(b.record.id));
    $('#history-summary').textContent = records.length + '回の記録・' + new Set(records.map((r) => r.record.date)).size + '日・' + new Set(records.map((r) => r.song.id)).size + '曲';
    $('#history-legacy-note').classList.toggle('hidden', !records.some(({record}) => record.legacy));
    $('#history-records').innerHTML = records.length ? records.slice(0,historyLimit).map(({song,record}) => {
      const key = record.legacy || record.transpose == null ? '歌唱キーは未記録' : (record.presetName ? record.presetName + ' ' : '') + '(' + signed(record.transpose) + ') ' + (sungKey({key:record.key,transpose:record.transpose}) || 'キー未設定');
      return '<li class="history-record"><div><time datetime="' + escapeHtml(record.date) + '">' + escapeHtml(formatDate(record.date)) + '</time><strong>' + escapeHtml(song.title) + '</strong><span>' + escapeHtml(song.artist) + '</span><small>' + escapeHtml(key) + (record.legacy ? '・以前の最終歌唱日' : '') + '</small></div><div class="history-record-actions"><button class="button button-outline" type="button" data-history-action="edit" data-song-id="' + escapeHtml(song.id) + '" data-record-id="' + escapeHtml(record.id) + '">修正</button><button class="button button-outline" type="button" data-history-action="delete" data-song-id="' + escapeHtml(song.id) + '" data-record-id="' + escapeHtml(record.id) + '">削除</button></div></li>';
    }).join('') : '<li class="history-empty">該当する歌唱記録がありません。</li>';
    $('#history-more').classList.toggle('hidden',records.length <= historyLimit);
    $('#history-more').textContent = 'さらに表示（残り ' + Math.max(0,records.length-historyLimit) + '件）';
    document.querySelectorAll('#history-records button').forEach((b) => { b.disabled = !canMutate(false); });
    $('#history-save').disabled = !canMutate(false) || songs.length === 0;
  }
  async function saveHistoryRecord(event) {
    event.preventDefault(); if (!canMutate()) return;
    const song = songs.find((s) => s.id === $('#history-add-song').value), date = $('#history-add-date').value;
    if (!song) return showError($('#history-error'),'曲を選んでください。');
    if (!Practice.validDate(date) || date > localDate()) return showError($('#history-error'),'今日までの有効な日付を入力してください。');
    let updated;
    if (historyEditing) {
      const practice = Practice.get(song), old = practice.history.find((r) => r.id === historyEditing.recordId);
      if (!old || song.id !== historyEditing.songId) return showError($('#history-error'),'この記録は変更されています。一覧から開き直してください。');
      const presetId = $('#history-add-preset').value;
      let preset = practice.presets.find((p) => p.id === presetId);
      if ($('#history-add-preset').selectedOptions[0]?.hasAttribute('data-new-preset')) {
        const rawShift = $('#history-new-shift').value;
        const transpose = Number(rawShift);
        if (!rawShift || !Number.isInteger(transpose) || Math.abs(transpose) > 24) {
          return showError($('#history-error'),'移調を−24〜＋24から選んでください。');
        }
        const name = $('#history-new-name').value.trim() || '移調 ' + signed(transpose);
        preset = practice.presets.find((p) => Core.identity(p.name) === Core.identity(name));
        if (preset && preset.transpose !== transpose) {
          return showError($('#history-error'),'同じ名前で異なる移調が登録されています。設定名を変更してください。');
        }
        if (!preset) {
          if (practice.presets.length >= 20) return showError($('#history-error'),'キー設定は1曲につき20件まで保存できます。');
          preset = {id:crypto.randomUUID(), name, transpose};
          practice.presets.push(preset);
        }
      }
      if (presetId !== '$keep' && !preset) return showError($('#history-error'),'キー設定が変更されています。記録を開き直してください。');
      const replacement = presetId === '$keep' ? { ...old,date } : { ...old,date,key:song.key,transpose:preset.transpose,presetName:preset.name,legacy:false };
      practice.history = practice.history.map((r) => r.id === old.id ? replacement : r);
      updated = Practice.put(song,practice);
    } else updated = Practice.addRecord(song,date,crypto.randomUUID(),$('#history-add-preset').value);
    if (!commitSongs(songs.map((s) => s.id === song.id ? updated : s))) return;
    resetHistoryForm(); renderHistory();
    if (await persistSongs()) announce('歌唱履歴を保存しました。');
  }
  async function historyRecordAction(event) {
    const button = event.target.closest('[data-history-action]'); if (!button || !canMutate()) return;
    const song = songs.find((s) => s.id === button.dataset.songId); if (!song) return;
    const practice = Practice.get(song), record = practice.history.find((r) => r.id === button.dataset.recordId); if (!record) return;
    if (button.dataset.historyAction === 'edit') {
      historyEditing = { songId:song.id,recordId:record.id };
      $('#history-entry').open = true;
      $('#history-add-song').value = song.id; $('#history-add-song').disabled = true;
      $('#history-add-date').value = record.date; fillHistoryPreset(record);
      $('#history-save').textContent = '記録を更新'; $('#history-edit-cancel').classList.remove('hidden');
      $('#history-add-date').focus({preventScroll:true}); return;
    }
    if (!window.confirm(formatDate(record.date) + '「' + song.title + '」の記録を削除しますか？')) return;
    practice.history = practice.history.filter((r) => r.id !== record.id);
    const updated = Practice.put(song,practice);
    if (commitSongs(songs.map((s) => s.id === song.id ? updated : s))) {
      if (historyEditing?.recordId === record.id) resetHistoryForm();
      renderHistory(); await persistSongs();
    }
  }
  function setupPracticeEvents() {
    $('#history-open-button').addEventListener('click',() => openHistory());
    $('#review-open-button').addEventListener('click',openReview);
    $('#review-period').addEventListener('change',renderReview);
    $('#review-month').addEventListener('change',renderReview);
    $('#review-months').addEventListener('click',(event) => { const button = event.target.closest('[data-review-month]'); if (!button) return; $('#review-period').value = 'month'; $('#review-month').value = button.dataset.reviewMonth; renderReview(); $('#review-month').focus({preventScroll:true}); });
    $('#history-more').addEventListener('click',() => { historyLimit+=100; renderHistory(); });
    $('#history-form').addEventListener('submit',saveHistoryRecord);
    $('#history-entry').addEventListener('toggle',() => { if (!$('#history-entry').open && historyEditing) resetHistoryForm(); });
    $('#history-add-song').addEventListener('change',() => fillHistoryPreset());
    $('#history-add-preset').addEventListener('change',showHistoryPresetFields);
    $('#history-edit-cancel').addEventListener('click',resetHistoryForm);
    $('#history-records').addEventListener('click',historyRecordAction);
    $('#practice-filter').addEventListener('change',() => { pageLimit=100; render(); });
    $('#wiki-filter').addEventListener('change',() => { syncSharedWikiFilter(); pageLimit=100; render(); });
    $('#song-list').addEventListener('change',switchListPreset);
    $('#mobile-song-list').addEventListener('change',switchListPreset);
    $('#preset-rows').addEventListener('invalid',() => { $('#preset-editor').open = true; },true);
    $('#preset-choice').addEventListener('change',() => {
      editorPractice.activePresetId = $('#preset-choice').value;
      $('#transpose-value').value = editorPractice.presets.find((p) => p.id === editorPractice.activePresetId).transpose;
      updateTransposeOutput();
    });
    $('#preset-rows').addEventListener('input',(event) => {
      const input=event.target.closest('[data-preset-field]'); if (!input) return;
      const preset=editorPractice.presets.find((p) => p.id===input.dataset.presetId);
      if (input.dataset.presetField==='name') preset.name=input.value;
      else preset.transpose=input.value === '' ? NaN : Number(input.value);
      refreshPresetChoices();
      if (preset.id===editorPractice.activePresetId && input.dataset.presetField==='transpose' && Number.isFinite(preset.transpose)) {
        $('#transpose-value').value=preset.transpose; $('#transpose-output').textContent=signed(preset.transpose); updatePreview();
      }
    });
    $('#preset-rows').addEventListener('click',(event) => {
      const button=event.target.closest('[data-remove-preset]'); if (!button || editorPractice.presets.length<=1) return;
      editorPractice.presets=editorPractice.presets.filter((p) => p.id!==button.dataset.removePreset);
      if (!editorPractice.presets.some((p) => p.id===editorPractice.activePresetId)) editorPractice.activePresetId=editorPractice.presets[0].id;
      $('#transpose-value').value=editorPractice.presets.find((p) => p.id===editorPractice.activePresetId).transpose;
      renderPresetEditor(); updateTransposeOutput();
    });
    $('#preset-add').addEventListener('click',() => {
      if (editorPractice.presets.length>=20) return announce('キー設定は1曲につき20件まで保存できます。');
      let number=2; while(editorPractice.presets.some((p) => p.name==='設定'+number)) number++;
      const preset={id:crypto.randomUUID(),name:'設定'+number,transpose:Number($('#transpose-value').value)};
      editorPractice.presets.push(preset); editorPractice.activePresetId=preset.id;
      renderPresetEditor(); updateTransposeOutput();
      [...$('#preset-rows').querySelectorAll('input[data-preset-field="name"]')].at(-1).focus({preventScroll:true});
    });
  }

  const kanaRows = [['あ','あいうえお'],['か','かきくけこ'],['さ','さしすせそ'],['た','たちつてと'],['な','なにぬねの'],['は','はひふへほ'],['ま','まみむめも'],['や','やゆよ'],['ら','らりるれろ'],['わ','わをん'],['他','他']];
  const smallKana = { 'ぁ':'あ', 'ぃ':'い', 'ぅ':'う', 'ぇ':'え', 'ぉ':'お', 'っ':'つ', 'ゃ':'や', 'ゅ':'ゆ', 'ょ':'よ', 'ゎ':'わ', 'ゕ':'か', 'ゖ':'け', 'ゐ':'い', 'ゑ':'え' };
  const kanaNavigation = { targets:new Map(), enabled:false, dragging:false, pointerId:null, pointGroup:'', jumpedGroup:'', suppressedUntil:0, frame:0, feedbackTimer:0 };
  function kanaGroup(song) {
    const titleOrder = $('#sort-mode').value === 'title';
    const reading = titleOrder ? song.songKana || song.title : song.artistKana || song.artist;
    const first = normalizeReading(reading).normalize('NFD').replace(/[\u3099\u309a]/gu,'').replace(/^[\s\p{P}\p{S}ー]+/u,'').charAt(0);
    const initial = smallKana[first] || first;
    return (initial && kanaRows.find(([, letters]) => letters.includes(initial))?.[0]) || '他';
  }
  function kanaLabel(group) { return group === '他' ? '英数字・その他' : group + '行'; }
  function setKanaCurrent(group) {
    $('#kana-index').querySelectorAll('button').forEach((button) => {
      if (button.dataset.kanaRow === group) button.setAttribute('aria-current','location');
      else button.removeAttribute('aria-current');
    });
  }
  function updateKanaIndex(list) {
    const nav = $('#kana-index');
    if (!nav) return;
    kanaNavigation.targets = new Map();
    const alphabetical = !artistView && ['artist','title'].includes($('#sort-mode').value);
    if (alphabetical) list.forEach((song,index) => {
      const group = kanaGroup(song);
      if (!kanaNavigation.targets.has(group)) kanaNavigation.targets.set(group,{id:song.id,index,song});
    });
    kanaNavigation.enabled = loadState === 'ready' && list.length > 0 && alphabetical && !recoveryMode && Boolean(user || sharedListMode);
    const titleOrder = $('#sort-mode').value === 'title';
    nav.setAttribute('aria-label',(titleOrder ? '曲名' : 'アーティスト名') + 'の五十音インデックス');
    nav.querySelectorAll('button[data-kana-row]').forEach((button) => {
      const available = kanaNavigation.targets.has(button.dataset.kanaRow);
      button.setAttribute('aria-controls',mobileLayout.matches ? 'mobile-song-list' : 'song-list');
      button.setAttribute('aria-disabled',String(!available));
      button.setAttribute('aria-label',(button.dataset.kanaRow === '他' ? '英数字・その他' : button.dataset.kanaRow + '行') + (available ? '：上下にドラッグして行を選択' : '：該当する曲なし'));
      button.tabIndex = available ? 0 : -1;
    });
    $('#mobile-song-list').classList.toggle('has-kana-index',kanaNavigation.enabled && mobileLayout.matches);
    $('#song-list').classList.toggle('has-kana-index',kanaNavigation.enabled && !mobileLayout.matches);
    $('#kana-index-help').classList.toggle('hidden',!kanaNavigation.enabled);
    if (!kanaNavigation.enabled) {
      finishKanaGesture(false);
      nav.classList.add('hidden');
      $('#kana-index-feedback').classList.add('hidden');
    }
    scheduleKanaLayout();
  }
  function scheduleKanaLayout() {
    if (kanaNavigation.frame) return;
    kanaNavigation.frame = window.requestAnimationFrame(() => { kanaNavigation.frame=0; positionKanaIndex(); });
  }
  function kanaItems() {
    return mobileLayout.matches ? $('#mobile-song-list').children : $('#song-list table')?.tBodies[0]?.rows || [];
  }
  function positionKanaIndex() {
    const nav = $('#kana-index');
    if (!kanaNavigation.enabled) return nav.classList.add('hidden');
    if (kanaNavigation.dragging) return; // Keep the rail under the pointer during jumps.
    const mobile = mobileLayout.matches;
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop || 0;
    const viewportBottom = viewportTop + (viewport?.height || window.innerHeight);
    const controls = $('.library-controls').getBoundingClientRect();
    const container = mobile ? $('#mobile-song-list') : $('#song-list');
    const list = container.getBoundingClientRect();
    const headerBottom = mobile ? list.top : $('#song-list table')?.tHead?.getBoundingClientRect().bottom || list.top;
    const top = Math.max(viewportTop + 12,controls.bottom + 8,headerBottom + (mobile ? 0 : 4));
    const bottom = Math.min(viewportBottom - 16,list.bottom - (mobile ? 0 : 4));
    const visible = bottom - top >= 220 && !document.querySelector('dialog[open]');
    nav.classList.toggle('hidden',!visible);
    if (!visible) return;
    const height = Math.min(330,bottom-top);
    nav.style.top = (top + (bottom-top-height)/2) + 'px';
    nav.style.height = height + 'px';
    nav.style.left = mobile ? '' : (list.right + 8) + 'px';
    nav.style.right = mobile ? '' : 'auto';
    // Only measure a logarithmic number of rows/cards during scrolling.
    const items = kanaItems();
    let low=0,high=items.length-1;
    const edge = Math.max(viewportTop,controls.bottom,headerBottom) + 12;
    while (low<high) {
      const middle=Math.floor((low+high)/2);
      if (items[middle].getBoundingClientRect().bottom<=edge) low=middle+1;
      else high=middle;
    }
    setKanaCurrent(items[low]?.dataset.kanaGroup);
  }
  function showKanaFeedback(group) {
    window.clearTimeout(kanaNavigation.feedbackTimer);
    $('#kana-index-letter').textContent = group;
    $('#kana-index-caption').textContent = kanaNavigation.targets.has(group) ? kanaLabel(group) : '該当する曲なし';
    $('#kana-index-feedback').classList.remove('hidden');
    if (!kanaNavigation.dragging) kanaNavigation.feedbackTimer = window.setTimeout(() => $('#kana-index-feedback').classList.add('hidden'),650);
  }
  function jumpKana(group,spoken=false) {
    const target = kanaNavigation.targets.get(group);
    showKanaFeedback(group);
    if (!target) return;
    if (target.index >= pageLimit) {
      if (incrementalList) appendMoreSongs(incrementalList.generation, target.index + 1);
    }
    const item = [...kanaItems()].find((row) => row.dataset.songId === target.id);
    if (!item) return;
    const controls = $('.library-controls');
    if (mobileLayout.matches) {
      window.scrollTo({top:Math.max(0,window.scrollY+item.getBoundingClientRect().top-(window.visualViewport?.offsetTop || 0)-8),behavior:'auto'});
    } else {
      const container = $('#song-list');
      const rect = container.getBoundingClientRect();
      if (rect.top < controls.getBoundingClientRect().bottom) {
        window.scrollTo({top:Math.max(0,window.scrollY+rect.top-controls.offsetHeight-8),behavior:'auto'});
      }
      const headerHeight = $('#song-list table').tHead.offsetHeight;
      container.scrollTo({top:Math.max(0,container.scrollTop+item.getBoundingClientRect().top-container.getBoundingClientRect().top-headerHeight-4),behavior:'auto'});
    }
    kanaNavigation.jumpedGroup = group;
    setKanaCurrent(group);
    if (spoken) $('#kana-index-status').textContent = kanaLabel(group) + '、' + target.song.artist + '、' + target.song.title + 'へ移動しました。';
    scheduleKanaLayout();
  }
  function moveKanaPointer(event) {
    const nav = $('#kana-index');
    const buttons = [...nav.querySelectorAll('button[data-kana-row]')];
    const button = buttons.find((item) => event.clientY < item.getBoundingClientRect().bottom) || buttons.at(-1);
    if (!button) return;
    const group = button.dataset.kanaRow;
    if (group === kanaNavigation.pointGroup) return;
    kanaNavigation.pointGroup = group;
    jumpKana(group);
  }
  function finishKanaGesture(spoken=true) {
    if (!kanaNavigation.dragging) return;
    const nav = $('#kana-index');
    const pointerId = kanaNavigation.pointerId;
    kanaNavigation.dragging=false; kanaNavigation.pointerId=null;
    nav.classList.remove('is-dragging');
    if (pointerId != null && nav.hasPointerCapture(pointerId)) nav.releasePointerCapture(pointerId);
    kanaNavigation.suppressedUntil=Date.now()+450;
    const target=kanaNavigation.targets.get(kanaNavigation.jumpedGroup);
    if (spoken && target) $('#kana-index-status').textContent=kanaLabel(kanaNavigation.jumpedGroup)+'、'+target.song.artist+'、'+target.song.title+'へ移動しました。';
    kanaNavigation.feedbackTimer=window.setTimeout(() => $('#kana-index-feedback').classList.add('hidden'),450);
    scheduleKanaLayout();
  }
  function setupKanaIndex() {
    const nav=$('#kana-index');
    nav.innerHTML = kanaRows.map(([group]) => '<button type="button" data-kana-row="' + group + '" aria-controls="mobile-song-list">' + group + '</button>').join('');
    nav.addEventListener('pointerdown',(event) => {
      if (!kanaNavigation.enabled || !event.isPrimary || event.button!==0 || !event.target.closest('button[data-kana-row]')) return;
      event.preventDefault();
      kanaNavigation.dragging=true; kanaNavigation.pointerId=event.pointerId;
      kanaNavigation.pointGroup=''; kanaNavigation.jumpedGroup='';
      nav.setPointerCapture(event.pointerId); nav.classList.add('is-dragging');
      moveKanaPointer(event);
    });
    nav.addEventListener('pointermove',(event) => {
      if (!kanaNavigation.dragging || event.pointerId!==kanaNavigation.pointerId) return;
      event.preventDefault(); moveKanaPointer(event);
    });
    nav.addEventListener('pointerup',(event) => { if (event.pointerId===kanaNavigation.pointerId) finishKanaGesture(); });
    nav.addEventListener('pointercancel',() => finishKanaGesture(false));
    nav.addEventListener('lostpointercapture',() => finishKanaGesture(false));
    nav.addEventListener('click',(event) => {
      const button=event.target.closest('button[data-kana-row]');
      if (!button || !kanaNavigation.enabled || (event.detail!==0 && Date.now()<kanaNavigation.suppressedUntil) || button.getAttribute('aria-disabled')==='true') return;
      jumpKana(button.dataset.kanaRow,true);
    });
    nav.addEventListener('keydown',(event) => {
      if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      const buttons = [...nav.querySelectorAll('button[data-kana-row][aria-disabled="false"]')];
      if (!buttons.length) return;
      event.preventDefault();
      const current = buttons.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, current + (['ArrowDown','ArrowRight'].includes(event.key) ? 1 : -1)));
      buttons[next].focus({preventScroll:true});
      jumpKana(buttons[next].dataset.kanaRow,true);
    });
    window.addEventListener('scroll',scheduleKanaLayout,{passive:true});
    $('#song-list').addEventListener('scroll',scheduleKanaLayout,{passive:true});
    window.addEventListener('resize',() => { fitTableColumns(); scheduleKanaLayout(); },{passive:true});
    mobileLayout.addEventListener('change',() => render());
    window.visualViewport?.addEventListener('resize',scheduleKanaLayout,{passive:true});
    window.visualViewport?.addEventListener('scroll',scheduleKanaLayout,{passive:true});
    $('#mobile-song-list').addEventListener('toggle',scheduleKanaLayout,true);
    // Native modal dialogs temporarily cover the list and its index.
    new MutationObserver(scheduleKanaLayout).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
  }

  start();
})();
