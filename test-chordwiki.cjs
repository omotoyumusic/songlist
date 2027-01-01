const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {webcrypto} = require('node:crypto');
const vm = require('node:vm');
const read = file => readFileSync(__dirname + '/' + file, 'utf8');
const elements = {};
for (const id of ['sort-mode','search-input','show-hidden','artist-filter','tag-filter','practice-filter','wiki-filter','wiki-dialog','wiki-url','wiki-form','wiki-preview','wiki-error','wiki-remove','wiki-song-name','wiki-copy-dialog','wiki-copy-url','operation-items','operation-song-name','operation-dialog']) {
  elements['#'+id] = {
    id, dataset:{}, classList:{add(){},remove(){},toggle(){}}, value:'',
    removeAttribute(k) { delete this[k]; }, focus(){}, select(){this.selected=true;},
    showModal(){this.open=true;}, close(){this.open=false;}
  };
}
const window = {location:{hash:'',search:'',pathname:'/songlist/',origin:'https://example.test'}, matchMedia:()=>({matches:false}),localStorage:{}};
const clipboard = [];
const navigator = {clipboard:{writeText:async text => clipboard.push(text)}};
const context = vm.createContext({window,navigator,URL,URLSearchParams,crypto:webcrypto,structuredClone,console,document:{querySelector:key=>elements[key]}});
for (const file of ['songlist-core.js','songlist-practice.js']) vm.runInContext(read(file),context);
const script = read('app.js').replace('  start();\n})();', `  window.api = {
    chordWikiUrl, songRow, songCard, openWikiSettings, saveWikiLink, copyWikiLink, csvCell, csvToSongs,
    switchListPreset, refreshWikiPreview, filteredSongs, sungKey, openOperationMenu, handleListAction, searchLinks, viewerUrl, applyUrlFilters,
    init(list) {
      songs=list; user={id:'owner'}; loadState='ready'; render=()=>{}; announce=()=>{}; updateDataUi=()=>{};
      drafts={ write(){},remove(){} }; persistSongs=async()=>true;
    },
    share(value){sharedListMode=value;}, current(){return songs[0];}
  };\n})();`);
vm.runInContext(script,context);
const api=window.api;
const song = {id:'1',artist:'テスト',title:'曲名',key:'A',transpose:0,notes:'秘密',visible:true,extra:{tags:['タグ']}};
const href='https://ja.chordwiki.org/wiki/%E6%9B%B2?key=-2&capo=0#part';
const base='https://ja.chordwiki.org/';
const plain=base+'wiki/%E6%9B%B2';
const {chordWikiUrlWithKey:withKey}=window.SonglistCore;
const activation=link=>({type:'click',target:{closest:()=>link},preventDefault(){throw new Error('Navigation blocked');}});
const evt={preventDefault(){}};
(async()=>{
  for (const [transpose,key] of [[0,0],[-2,-2],[-5,-5],[-6,-6],[-12,0],[12,0],[-13,-1],[7,-5],[6,-6],[24,0],['-17',-5]]) {
    const expected=key===0 ? plain : base+'wiki.cgi?c=view&t=%E6%9B%B2&key='+key+'&symbol=';
    for (const stored of [plain,href,base+'wiki.cgi?c=view&t=曲&key=4&symbol=']) {
      assert.equal(withKey(stored,transpose),expected);
    }
  }
  for (const url of ['',null,undefined,'bad url','https://example.org/wiki/Foo','https://en.chordwiki.org/wiki/Foo',base+'wiki/%ZZ',base+'wiki.cgi?c=view',base+'wiki/']) {
    assert.equal(withKey(url,-5),url);
  }
  console.log('PASS Both ChordWiki formats, octave wrapping, stale keys and unchanged unsupported URLs');
  const title=encodeURIComponent('イエスタデイ')+'+%28Official'+encodeURIComponent('髭男')+'dism%29';
  for (const stored of [base+'wiki/イエスタデイ (Official髭男dism)',base+'wiki/'+title,base+'wiki.cgi?c=view&t='+title+'&key=2&symbol=']) {
    assert.equal(withKey(stored,-5),base+'wiki.cgi?c=view&t='+title+'&key=-5&symbol=');
    assert.equal(withKey(stored,-12),base+'wiki/'+title);
  }
  assert.equal(withKey(base+'wiki/CHA-LA+HEAD-CHA-LA',-2),base+'wiki.cgi?c=view&t=CHA-LA+HEAD-CHA-LA&key=-2&symbol=');
  assert.equal(withKey(base+'wiki.cgi?c=view&t=A%2BB+C&key=1&symbol=%23%26b',-6),base+'wiki.cgi?c=view&t=A%2BB+C&key=-6&symbol=%23%26b');
  assert.equal(withKey(base+'wiki/A%2BB%20C?symbol=flat#top',7),base+'wiki.cgi?c=view&t=A%2BB+C&key=-5&symbol=flat');
  console.log('PASS Japanese titles, parentheses, spaces, literal plus signs and symbol preservation');
  api.init([song]);
  assert.equal(api.chordWikiUrl(' http://ja.chordwiki.org/wiki/曲?key=-2&capo=0#part '),href);
  assert.equal(api.chordWikiUrl('https://ja.chordwiki.org/wiki.cgi?c=view&p=test'),'https://ja.chordwiki.org/wiki.cgi?c=view&p=test');
  for (const url of ['https://ja.chordwiki.org/','https://ja.chordwiki.org/wiki/','javascript:alert(1)','https://ja.chordwiki.org.fake.example/wiki/test','https://bad.example@ja.chordwiki.org/wiki/test','https://ja.chordwiki.org@bad.example/wiki/test','https://ja.chordwiki.org:3333/wiki/test','https://ja.chordwiki.org/wiki/../login',href.repeat(120),null,{}]) assert.equal(api.chordWikiUrl(url),'');
  console.log('PASS ChordWiki domain, Japanese characters, query and fragment validation');
  const linked = {...song,id:'linked',extra:{chordWikiUrl:plain}};
  const invalid = {...song,id:'invalid',extra:{chordWikiUrl:'https://example.org/wiki/test'}};
  const hidden = {...linked,id:'hidden',visible:false};
  for (const shared of [false,true]) {
    api.init([song,linked,invalid,hidden]); api.share(shared);
    elements['#wiki-filter'].value='linked';
    assert.deepEqual(Array.from(api.filteredSongs(),s=>s.id),['linked']);
    elements['#practice-filter'].value='never';
    assert.deepEqual(Array.from(api.filteredSongs(),s=>s.id),['linked']);
    elements['#practice-filter'].value='recent';
    assert.equal(api.filteredSongs().length,0);
    elements['#practice-filter'].value='';
    elements['#search-input'].value='一致しない';
    assert.equal(api.filteredSongs().length,0);
    elements['#search-input'].value='';
  }
  elements['#wiki-filter'].value=''; api.share(false); api.init([song]);
  const changing = {...song, id:'changing', extra:{tags:['最初'],chordWikiUrl:plain}};
  api.init([changing]); elements['#wiki-filter'].value='linked';
  assert.equal(api.filteredSongs().length,1);
  changing.extra.chordWikiUrl='https://example.org/invalid';
  assert.equal(api.filteredSongs().length,0);
  changing.extra.chordWikiUrl=plain;
  elements['#wiki-filter'].value=''; elements['#search-input'].value='最初';
  assert.equal(api.filteredSongs().length,1);
  changing.extra.tags[0]='変更後';
  assert.equal(api.filteredSongs().length,0);
  elements['#search-input'].value='変更後';
  assert.equal(api.filteredSongs().length,1);
  elements['#search-input'].value='秘密'; assert.equal(api.filteredSongs().length,1);
  api.share(true); assert.equal(api.filteredSongs().length,0);
  elements['#search-input'].value=''; api.share(false); api.init([song]);
  elements['#sort-mode'].value='artist';
  assert.equal(new URL(api.viewerUrl('example')).searchParams.has('wiki'),false);
  elements['#wiki-filter'].value='linked';
  assert.equal(new URL(api.viewerUrl('example')).searchParams.get('wiki'),'linked');
  window.location.search='?list=example&wiki=linked'; api.applyUrlFilters();
  assert.equal(elements['#wiki-filter'].value,'linked');
  window.location.search='?list=example&wiki=unexpected'; api.applyUrlFilters();
  assert.equal(elements['#wiki-filter'].value,''); window.location.search='';
  console.log('PASS ChordWiki filter in owner and shared views combines with search and respects visibility');
  for (const row of [api.songRow(song),api.songCard(song)]) {
    assert.match(row,/data-action="wiki-settings" data-id="1".*quick-sung.*operation-menu"/);
    assert.doesNotMatch(row,/data-wiki-link/);
  }
  const editFromMenu=async label=>{
    api.openOperationMenu(api.current());
    const menu=elements['#operation-items'].innerHTML;
    assert.match(menu,/data-action="wiki-settings" data-id="1"/);
    assert.ok(menu.includes('>ChordWikiのリンクを'+label+'</button>'));
    elements['#operation-dialog'].close();
    const button={dataset:{action:'wiki-settings',id:'1'},matches:()=>true};
    await api.handleListAction({...evt,target:{closest:()=>button}});
    assert.ok(elements['#wiki-dialog'].open);
  };
  await editFromMenu('設定');
  assert.equal(elements['#wiki-url'].value,'');
  elements['#wiki-url'].value='https://example.org/';
  await api.saveWikiLink(evt);
  assert.ok(elements['#wiki-dialog'].open); assert.equal(api.current(),song);
  elements['#wiki-url'].value=href;
  await api.saveWikiLink(evt);
  assert.equal(api.current().extra.chordWikiUrl,href); assert.equal(api.current().notes,song.notes);
  assert.deepEqual(api.current().extra.tags,song.extra.tags); assert.ok(!elements['#wiki-dialog'].open);
  const checkOwnerLink=async url=>{
    for (const row of [api.songRow(api.current()),api.songCard(api.current())]) {
      assert.ok(row.includes('<a class="operation-menu-button wiki-settings linked" data-wiki-link="1" href="'+url.replaceAll('&','&amp;')+'" target="_blank" rel="noopener noreferrer"'));
      assert.match(row,/<svg[^>]*>.*<\/svg><\/a>.*quick-sung.*operation-menu"/);
      assert.doesNotMatch(row,/data-action="wiki-settings"/);
    }
    const link={dataset:{wikiLink:'1'},href:'stale'};
    const pending=api.copyWikiLink(activation(link));
    assert.equal(link.href,url); assert.equal(clipboard.at(-1),url);
    await pending;
    assert.ok(!elements['#wiki-dialog'].open);
  };
  await checkOwnerLink(plain);
  assert.match(api.songRow(api.current()), /<\/td><td class="search-cell wiki-cell"><a class="search-menu-button wiki-link" data-wiki-link="1" href="https:\/\/ja\.chordwiki\.org\/wiki\/%E6%9B%B2"[^>]*>Wiki<\/a><\/td><td class="search-cell">/);
  assert.match(api.songRow(song), /<td class="search-cell wiki-cell"><button [^>]*disabled[^>]*>Wiki<\/button>/);
  clipboard.length=0;
  console.log('PASS Owner settings, validation, saved icon opens and copies on desktop and mobile');
  api.share(true);
  for (const row of [api.songRow(api.current()), api.songCard(api.current())]) {
    assert.match(row,/data-wiki-link="1" href="https:\/\/ja\.chordwiki\.org\/wiki\/%E6%9B%B2" target="_blank" rel="noopener noreferrer".*?>Wiki<\/a>.*data-action="search-menu"/);
    assert.doesNotMatch(row,/wiki-settings|quick-sung|秘密/);
  }
  assert.match(api.songRow(song),/wiki-link" type="button" disabled/);
  const link={dataset:{wikiLink:'1'},href};
  const click=activation(link);
  const pending=api.copyWikiLink(click);
  assert.equal(link.href,plain);
  assert.deepEqual(clipboard,[plain]); await pending;
  const write=navigator.clipboard.writeText;
  navigator.clipboard.writeText=async()=>{throw new Error('denied');};
  await api.copyWikiLink(click);
  assert.equal(elements['#wiki-copy-url'].value,plain); assert.ok(elements['#wiki-copy-url'].selected);
  assert.ok(elements['#wiki-copy-dialog'].open);
  navigator.clipboard.writeText=write;
  await api.saveWikiLink({...evt,submitter:elements['#wiki-remove']});
  assert.equal(api.current().extra.chordWikiUrl,href);
  console.log('PASS Read-only Wiki link, disabled state, immediate copy and denied-copy fallback');
  api.share(false);
  const csv=extra=>['アーティスト名,曲名,追加データ(JSON)', ['テスト','曲名',JSON.stringify(extra)].map(api.csvCell).join(',')].join('\n');
  assert.equal(api.csvToSongs(csv(api.current().extra))[0].extra.chordWikiUrl,href);
  assert.throws(()=>api.csvToSongs(csv({chordWikiUrl:'https://example.org/'})));
  const merge=window.SonglistCore.mergeSongs([song],[api.current()],[{...song,extra:{...song.extra,tags:['タグ2']}}]);
  assert.equal(merge.conflicts.length,0); assert.equal(merge.songs[0].extra.chordWikiUrl,href); assert.equal(merge.songs[0].extra.tags[0],'タグ2');
  await editFromMenu('編集');
  assert.equal(elements['#wiki-preview'].href,plain);
  assert.equal(elements['#wiki-url'].value,href);
  elements['#wiki-url'].value=href+'2';
  await api.saveWikiLink(evt);
  assert.equal(api.current().extra.chordWikiUrl,href+'2');
  await editFromMenu('編集');
  assert.equal(elements['#wiki-url'].value,href+'2');
  await api.saveWikiLink({...evt,submitter:elements['#wiki-remove']});
  assert.deepEqual(JSON.parse(JSON.stringify(api.current())),song);
  for (const row of [api.songRow(api.current()),api.songCard(api.current())]) {
    assert.match(row,/data-action="wiki-settings" data-id="1"/);
    assert.doesNotMatch(row,/data-wiki-link/);
  }
  console.log('PASS CSV, merge with concurrent tags, link update and removal');
  const original=base+'wiki/'+encodeURIComponent('えりあし');
  const presetSong={...song,key:'B',transpose:-12,extra:{chordWikiUrl:original,practice:{
    activePresetId:'normal',presets:[{id:'normal',name:'通常',transpose:-12},{id:'low',name:'下げ',transpose:-5}]
  }}};
  api.init([presetSong,{...presetSong,id:'2',visible:false}]);
  api.openWikiSettings(api.current());
  const preview=elements['#wiki-preview'];
  assert.equal(preview.href,original);
  const choose=value=>api.switchListPreset({target:{closest:()=>({dataset:{id:'1'},value})}});
  await choose('low');
  const shifted=base+'wiki.cgi?c=view&t='+encodeURIComponent('えりあし')+'&key=-5&symbol=';
  assert.equal(api.sungKey(api.current()),'F#');
  for (const shared of [false,true]) {
    api.share(shared);
    for (const render of [api.searchLinks,api.songCard]) {
      const html=render(api.current());
      const group=html.split('<h3>歌詞・コード</h3>')[1].split('</section>')[0];
      assert.match(group,/role="group" aria-label="ChordWiki 直リンク"><strong>ChordWiki 直リンク<\/strong>/);
      const choices=[...group.matchAll(/<a [^>]*data-wiki-link="1" href="([^"]+)" target="_blank" rel="noopener noreferrer" data-wiki-key="([^"]+)"[^>]*>([^<]+)/g)];
      assert.deepEqual(choices.map(([,url,mode,label])=>[url.replaceAll('&amp;','&'),mode,label]),[
        [shifted,'configured','設定キー'],[original,'original','原曲キー']
      ]);
      assert.match(group,/<\/a><\/div><a [^>]*href="https:\/\/www\.google\.com\/search\?q=[^"]*Chordwiki"[^>]*>Chordwiki ↗<\/a>/);
      for (const [,url,mode] of choices) {
        const direct={dataset:{wikiLink:'1',wikiKey:mode},href:'stale'};
        await api.copyWikiLink(activation(direct));
        assert.equal(direct.href,url.replaceAll('&amp;','&'));
        assert.equal(clipboard.at(-1),direct.href);
        assert.equal(api.current().transpose,-5);
        assert.equal(api.current().extra.chordWikiUrl,original);
      }
      for (const unset of [song,{...song,extra:{chordWikiUrl:'https://example.org/wiki/Test'}}]) {
        const missing=render(unset).split('<h3>歌詞・コード</h3>')[1].split('</section>')[0];
        assert.match(missing,/ChordWiki 直リンク（未設定）<\/strong><button [^>]*disabled>設定キー<\/button><button [^>]*disabled>原曲キー<\/button><\/div><a [^>]*>Chordwiki ↗<\/a>/);
        assert.doesNotMatch(missing,/data-wiki-link|wiki-settings|example\.org/);
      }
    }
  }
  api.share(false);
  console.log('PASS Grouped key links, original and configured copies, disabled fallback, both lists and mobile cards');
  await api.copyWikiLink(activation(preview));
  assert.equal(preview.href,shifted); assert.equal(clipboard.at(-1),shifted);
  assert.equal(elements['#wiki-url'].value,original);
  api.openWikiSettings(api.current());
  assert.equal(preview.href,shifted);
  elements['#wiki-url'].value=base+'wiki.cgi?c=view&t=New+Name&key=4&symbol=flat';
  api.refreshWikiPreview();
  await api.copyWikiLink(activation(preview));
  assert.equal(preview.href,base+'wiki.cgi?c=view&t=New+Name&key=-5&symbol=flat');
  assert.equal(clipboard.at(-1),preview.href);
  elements['#wiki-dialog'].close();
  await checkOwnerLink(shifted);
  api.share(true);
  assert.equal(api.filteredSongs().length,1);
  for (const row of [api.songRow(api.current()),api.songCard(api.current())]) {
    assert.ok(row.includes('href="'+shifted.replaceAll('&','&amp;')+'"'));
  }
  await api.copyWikiLink(click);
  assert.equal(link.href,shifted); assert.equal(clipboard.at(-1),shifted);
  api.share(false);
  await choose('normal');
  assert.equal(api.current().transpose,-12);
  assert.equal(api.current().extra.chordWikiUrl,original);
  assert.equal(api.searchLinks(api.current()).split('data-wiki-link="1" href="'+original+'"').length-1,2);
  await api.copyWikiLink(click);
  assert.equal(link.href,original); assert.equal(clipboard.at(-1),original);
  console.log('PASS Preset changes update desktop, mobile, edited preview and clipboard, keeping hidden songs private');
  const storedCgi=base+'wiki.cgi?c=view&t=New+Name&key=3&symbol=flat';
  api.init([{...song,transpose:-2,extra:{chordWikiUrl:storedCgi}}]);
  const legacy=api.searchLinks(api.current());
  const originalLink={dataset:{wikiLink:'1',wikiKey:'original'},href:storedCgi};
  await api.copyWikiLink(activation(originalLink));
  assert.equal(originalLink.href,base+'wiki/New+Name');
  assert.equal(clipboard.at(-1),originalLink.href);
  assert.ok(legacy.includes('href="'+originalLink.href+'"'));
  await api.copyWikiLink(click);
  assert.equal(link.href,base+'wiki.cgi?c=view&t=New+Name&key=-2&symbol=flat');
  assert.equal(clipboard.at(-1),link.href);
  assert.equal(api.current().extra.chordWikiUrl,storedCgi);
  console.log('PASS Original key strips stored CGI shift without changing future default links');
})().catch(error=>{console.error(error);process.exitCode=1;});
