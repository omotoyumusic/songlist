const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {webcrypto} = require('node:crypto');
const vm = require('node:vm');
const read = file => readFileSync(__dirname + '/' + file, 'utf8');
const elements = {};
for (const id of ['sort-mode','wiki-dialog','wiki-url','wiki-form','wiki-preview','wiki-error','wiki-remove','wiki-song-name','wiki-copy-dialog','wiki-copy-url']) {
  elements['#'+id] = {
    dataset:{}, classList:{add(){},remove(){},toggle(){}}, value:'',
    removeAttribute(k) { delete this[k]; }, focus(){}, select(){this.selected=true;},
    showModal(){this.open=true;}, close(){this.open=false;}
  };
}
const window = {location:{hash:''}, matchMedia:()=>({matches:false}),localStorage:{}};
const clipboard = [];
const navigator = {clipboard:{writeText:async text => clipboard.push(text)}};
const context = vm.createContext({window,navigator,URL,URLSearchParams,crypto:webcrypto,structuredClone,console,document:{querySelector:key=>elements[key]}});
for (const file of ['songlist-core.js','songlist-practice.js']) vm.runInContext(read(file),context);
const script = read('app.js').replace('  start();\n})();', `  window.api = {
    chordWikiUrl, songRow, songCard, openWikiSettings, saveWikiLink, copyWikiLink, csvCell, csvToSongs,
    init(list) {
      songs=list; user={id:'owner'}; loadState='ready'; render=()=>{}; announce=()=>{};
      drafts={ write(){},remove(){} }; persistSongs=async()=>true;
    },
    share(value){sharedListMode=value;}, current(){return songs[0];}
  };\n})();`);
vm.runInContext(script,context);
const api=window.api;
const song = {id:'1',artist:'テスト',title:'曲名',key:'A',transpose:0,notes:'秘密',visible:true,extra:{tags:['タグ']}};
const href='https://ja.chordwiki.org/wiki/%E6%9B%B2?key=-2&capo=0#part';
const evt={preventDefault(){}};
(async()=>{
  api.init([song]);
  assert.equal(api.chordWikiUrl(' http://ja.chordwiki.org/wiki/曲?key=-2&capo=0#part '),href);
  assert.equal(api.chordWikiUrl('https://ja.chordwiki.org/wiki.cgi?c=view&p=test'),'https://ja.chordwiki.org/wiki.cgi?c=view&p=test');
  for (const url of ['https://ja.chordwiki.org/','https://ja.chordwiki.org/wiki/','javascript:alert(1)','https://ja.chordwiki.org.fake.example/wiki/test','https://bad.example@ja.chordwiki.org/wiki/test','https://ja.chordwiki.org@bad.example/wiki/test','https://ja.chordwiki.org:3333/wiki/test','https://ja.chordwiki.org/wiki/../login',href.repeat(120),null,{}]) assert.equal(api.chordWikiUrl(url),'');
  console.log('PASS ChordWiki domain, Japanese characters, query and fragment validation');
  for (const row of [api.songRow(song),api.songCard(song)]) {
    assert.match(row,/wiki-settings.*quick-sung.*operation-menu"/);
    assert.doesNotMatch(row,/data-wiki-link/);
  }
  api.openWikiSettings(song);
  elements['#wiki-url'].value='https://example.org/';
  await api.saveWikiLink(evt);
  assert.ok(elements['#wiki-dialog'].open); assert.equal(api.current(),song);
  elements['#wiki-url'].value=href;
  await api.saveWikiLink(evt);
  assert.equal(api.current().extra.chordWikiUrl,href); assert.equal(api.current().notes,song.notes);
  assert.deepEqual(api.current().extra.tags,song.extra.tags); assert.ok(!elements['#wiki-dialog'].open);
  assert.match(api.songCard(api.current()),/wiki-settings linked/);
  console.log('PASS Owner settings order, validation and save without changing song data');
  api.share(true);
  for (const row of [api.songRow(api.current()), api.songCard(api.current())]) {
    assert.match(row,/data-wiki-link href="[^"]+&amp;capo=0#part" target="_blank" rel="noopener noreferrer".*?>Wiki<\/a>.*data-action="search-menu"/);
    assert.doesNotMatch(row,/wiki-settings|quick-sung|秘密/);
  }
  assert.match(api.songRow(song),/wiki-link" type="button" disabled/);
  const click={type:'click',target:{closest:()=>({href})},preventDefault(){throw new Error('Navigation blocked');}};
  const pending=api.copyWikiLink(click);
  assert.deepEqual(clipboard,[href]); await pending;
  navigator.clipboard.writeText=async()=>{throw new Error('denied');};
  await api.copyWikiLink(click);
  assert.equal(elements['#wiki-copy-url'].value,href); assert.ok(elements['#wiki-copy-url'].selected);
  assert.ok(elements['#wiki-copy-dialog'].open);
  await api.saveWikiLink({...evt,submitter:elements['#wiki-remove']});
  assert.equal(api.current().extra.chordWikiUrl,href);
  console.log('PASS Read-only Wiki link, disabled state, immediate copy and denied-copy fallback');
  api.share(false);
  const csv=extra=>['アーティスト名,曲名,追加データ(JSON)', ['テスト','曲名',JSON.stringify(extra)].map(api.csvCell).join(',')].join('\n');
  assert.equal(api.csvToSongs(csv(api.current().extra))[0].extra.chordWikiUrl,href);
  assert.throws(()=>api.csvToSongs(csv({chordWikiUrl:'https://example.org/'})));
  const merge=window.SonglistCore.mergeSongs([song],[api.current()],[{...song,extra:{...song.extra,tags:['タグ2']}}]);
  assert.equal(merge.conflicts.length,0); assert.equal(merge.songs[0].extra.chordWikiUrl,href); assert.equal(merge.songs[0].extra.tags[0],'タグ2');
  api.openWikiSettings(api.current());
  assert.equal(elements['#wiki-preview'].href,href);
  elements['#wiki-url'].value=href+'2';
  await api.saveWikiLink(evt);
  assert.equal(api.current().extra.chordWikiUrl,href+'2');
  api.openWikiSettings(api.current());
  await api.saveWikiLink({...evt,submitter:elements['#wiki-remove']});
  assert.deepEqual(JSON.parse(JSON.stringify(api.current())),song);
  console.log('PASS CSV, merge with concurrent tags, link update and removal');
})().catch(error=>{console.error(error);process.exitCode=1;});
