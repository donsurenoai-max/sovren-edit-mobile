import { alignAudio, renderProject } from './media-engine.js';

(() => {
  const root = document.getElementById('sovren-editor-mock');
  const get = id => root.querySelector('#edit-' + id);
  const position = get('position');
  const video = get('video');
  const controls = ['in','out','offset','speed','remove','split'];
  const sampleSignal = [3,6,2,9,4,8,2,10,5,11,4,7,3,1,7,9,2,5,8,2,10,7,2,4,9,5,1,6];
  let serial = 3;
  let selected = 'clip-3';
  let playhead = 4;
  let duration = 24;
  let playing = false;
  let timer;
  let activeUrl;
  const media = new Map();
  const audioPlayers = new Map();
  let mediaBusy = false;
  let activeResult;
  let resultUrl;
  let installPrompt;
  let tracks = [
    {id:1,kind:'video',label:'Видео 1',clips:[{id:'clip-1',title:'Камера.mp4',at:0,from:0,to:18,length:18}]},
    {id:2,kind:'audio',label:'Звук камеры',reference:true,clips:[{id:'clip-2',title:'Камера · звук',at:0,from:0,to:18,length:18}]},
    {id:3,kind:'audio',label:'Аудио 2',sampleMic:true,clips:[{id:'clip-3',title:'Микрофон.wav',at:1.24,from:0,to:18,length:18}]}
  ];
  const ratios = ['16:9','5:4','7:5','4:3','5:3','3:2','9:16','4:5','5:7','3:4','3:5','2:3'];
  const sequences = [{name:'Интервью · Черновик', ratio:'16:9', tracks, markers:[], mode:'contain', history:[]}];
  let selectedSequence = 0;
  let firstVideoLoaded = false;
  let busy = false;
  const current = () => sequences[selectedSequence];
  const ratioValue = ratio => {const [w,h]=ratio.split(':').map(Number);return w/h;};
  const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
  const round = value => Math.round(value * 100) / 100;
  const speed = clip => clip.rate || 1;
  const dimensions = ratio => {
    const aspect = ratioValue(ratio);
    const even = value => Math.round(value / 2) * 2;
    return aspect >= 1 ? [1920,even(1920/aspect)] : [even(1920*aspect),1920];
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  function remember(snapshot = {tracks:copy(tracks), markers:[...current().markers], ratio:current().ratio, sourceSize:current().sourceSize}) {
    current().history.push(snapshot);
    if (current().history.length > 25) current().history.shift();
  }
  function invalidateMarkers() { current().markers = []; }
  for (const id of ['ratio','reframe-ratio']) {
    for (const ratio of ratios) get(id).append(new Option(ratio,ratio));
  }
  const fmt = time => time.toLocaleString('ru',{minimumFractionDigits:2,maximumFractionDigits:2});
  const timestamp = time => String(Math.floor(time / 60)).padStart(2,'0') + ':' + (time % 60).toFixed(2).padStart(5,'0');
  const durationOf = clip => (clip.to - clip.from) / speed(clip);
  const choose = () => {
    for (const track of tracks) {
      const clip = track.clips.find(item => item.id === selected);
      if (clip) return {track,clip};
    }
    return {};
  };
  const make = (tag,text) => {const node=document.createElement(tag); if (text) node.textContent=text; return node;};
  const notify = text => { get('status').textContent = text; };

  const paths = {
    move:'M5 3l14 9-7 1-3 7z', track:'M4 12h16m-12-4-4 4 4 4m8-8 4 4-4 4',
    trim:'M4 5v14m16-14v14M7 12h10m-7-3-3 3 3 3m4-6 3 3-3 3',
    ripple:'M4 5v14M7 12h13m-4-4 4 4-4 4', razor:'M5 17 17 5l3 3L8 20zM9 13l2 2m2-6 2 2',
    snap:'M5 13V9a7 7 0 0 1 14 0v4h-4V9a3 3 0 0 0-6 0v4zM5 17v2m14-2v2',
    undo:'M9 5l-5 5 5 5m-5-5h10a5 5 0 0 1 0 10', scenes:'M3 5h18v14H3zm9 0v3m0 3v2m0 3v3',
    reframe:'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M9 8h6v8H9z',
    plus:'M12 5v14M5 12h14', minus:'M5 12h14', play:'M7 4l13 8-13 8z', pause:'M8 5v14m8-14v14',
    lock:'M6 11h12v10H6zm2 0V7a4 4 0 0 1 8 0v4', unlock:'M6 11h12v10H6zm2 0V7a4 4 0 0 1 7-3',
    eye:'M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6zm13 0a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
    eyeOff:'M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6zM4 4l16 16',
    volume:'M3 9h4l5-4v14l-5-4H3zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
    muted:'M3 9h4l5-4v14l-5-4H3zm13 0 5 6m0-6-5 6',
    video:'M3 6h12v12H3zm12 4 6-4v12l-6-4', music:'M9 18V5l11-2v13M9 18a3 2 0 1 1-6 0 3 2 0 0 1 6 0zm11-2a3 2 0 1 1-6 0 3 2 0 0 1 6 0z',
    sync:'M3 12h2m3-4v8m4-12v16m4-12v8m3-4h2'
  };
  function icon(name) {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',paths[name]);
    svg.append(path);
    return svg;
  }
  for (const button of root.querySelectorAll('[data-icon]')) {
    button.append(icon(button.dataset.icon));
    button.title=button.getAttribute('aria-label');
  }
  for (const [id,name] of [['add-video','video'],['add-audio','music'],['sync','sync']]) {
    get(id).querySelector('i').replaceWith(icon(name));
  }
  let tool='move', snap=true;
  const toolButtons=[...root.querySelectorAll('[data-tool]')];
  for (const button of toolButtons) button.addEventListener('click',()=>{
    tool=button.dataset.tool;
    toolButtons.forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
    get('timeline').dataset.tool=tool;
  });
  get('snap').addEventListener('click',()=>{
    snap=!snap;
    get('snap').setAttribute('aria-pressed',String(snap));
  });

  let previewTime=0;
  let synchronizingPreview=false;
  function showPreview() {
    if (!activeUrl || video.readyState < 1 || video.seeking) return;
    const target=Math.max(0,Math.min(previewTime,video.duration-.01));
    const tolerance=playing && !synchronizingPreview ? .35 : .012;
    synchronizingPreview=false;
    if (Math.abs(video.currentTime-target)>tolerance) {
      video.currentTime=target;
      return;
    }
    if (playing && video.paused) video.play().catch(()=>{});
  }
  video.addEventListener('loadedmetadata',showPreview);
  video.addEventListener('seeked',showPreview);

  function updateCursor() {
    position.value=String(playhead);
    get('cursor').style.left=(playhead / duration * 100)+'%';
    get('time').textContent=timestamp(playhead);
    const editing=choose();
    get('split').disabled=!editing.clip||!!editing.track.locked;
    const active = tracks.flatMap(track => track.kind === 'video' && !track.hidden ? track.clips : [])
      .find(clip => clip.url && playhead >= clip.at && playhead < clip.at + durationOf(clip));
    if (active) {
      previewTime=active.from+(playhead-active.at)*speed(active);
      if (activeUrl !== active.url) {
        video.pause();
        activeUrl=active.url;
        synchronizingPreview=true;
        video.src=active.url;
      }
      video.hidden=false; get('sample').hidden=true;
      video.playbackRate=speed(active);
      get('frame').style.setProperty('--focus',current().mode==='motion' ? (active.focus ?? 50)+'%' : '50%');
      showPreview();
    } else {
      video.pause();
      activeUrl=undefined;
      video.hidden=true; get('sample').hidden=firstVideoLoaded;
    }
    const audible = new Set();
    if (playing) {
      for (const track of tracks) {
        if (track.muted) continue;
        const clip = track.clips.find(item => item.url && playhead >= item.at && playhead < item.at + durationOf(item));
        if (!clip) continue;
        audible.add(clip.id);
        let player = audioPlayers.get(clip.id);
        if (!player) {
          player = new Audio(clip.url);
          player.preload = 'metadata';
          audioPlayers.set(clip.id,player);
        }
        player.playbackRate=speed(clip);
        const wanted=clip.from+(playhead-clip.at)*speed(clip);
        if (Math.abs(player.currentTime-wanted)>.18) player.currentTime=wanted;
        if (player.paused && !player.error) player.play().catch(()=>{});
      }
    }
    for (const [id,player] of audioPlayers) if (!audible.has(id)) player.pause();
  }

  const timeline=get('timeline'), timelineContent=get('timeline-content'), ruler=get('ruler');
  const touches=new Map();
  let zoom=1, pinch, pointer, blockTimelineClick=false;
  const rulerWidth=()=>ruler.getBoundingClientRect().width;
  function drawRuler() {
    const width=rulerWidth();
    const raw=duration*66/Math.max(1,width);
    const magnitude=10**Math.floor(Math.log10(raw));
    const interval=([1,2,5,10].find(value=>value*magnitude>=raw))*magnitude;
    ruler.replaceChildren();
    for (let time=0;time<=duration;time+=interval) {
      const tick=make('span',interval<1?timestamp(time).slice(0,-1):timestamp(time).split('.')[0]);
      tick.style.left=(time/duration*100)+'%';
      ruler.append(tick);
    }
    timelineContent.style.setProperty('--minor-tick',(interval/duration*25)+'%');
    timelineContent.style.setProperty('--major-tick',(interval/duration*100)+'%');
    for (const time of current().markers) {
      const marker=make('i');
      marker.className='edit-marker';
      marker.style.left=(time/duration*100)+'%';
      marker.setAttribute('aria-label','Склейка '+timestamp(time));
      ruler.append(marker);
    }
  }
  function timeAt(x) {
    const bounds=ruler.getBoundingClientRect();
    return clamp((x-bounds.left)/bounds.width,0,1)*duration;
  }
  function applyZoom(value,anchor,x) {
    zoom=clamp(value,1,24);
    const label=parseFloat(getComputedStyle(timeline).getPropertyValue('--track-name'));
    timelineContent.style.width=(label+(timeline.clientWidth-label)*zoom)+'px';
    const bounds=ruler.getBoundingClientRect();
    timeline.scrollLeft+=bounds.left+(anchor/duration)*bounds.width-x;
    drawRuler();
  }
  const center=()=>timeline.getBoundingClientRect().left+timeline.clientWidth*.6;
  for (const [id,factor] of [['zoom-in',1.55],['zoom-out',1/1.55]]) {
    get(id).addEventListener('click',()=>applyZoom(zoom*factor,timeAt(center()),center()));
  }
  new ResizeObserver(()=>applyZoom(zoom,timeAt(center()),center())).observe(timeline);
  const twoFingers=()=>{
    const [a,b]=touches.values();
    return {x:(a.x+b.x)/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  };
  timeline.addEventListener('contextmenu',event=>event.preventDefault());
  root.addEventListener('gesturestart',event=>event.preventDefault(),{passive:false});
  root.addEventListener('gesturechange',event=>event.preventDefault(),{passive:false});
  timeline.addEventListener('pointerdown',event=>{
    if (event.button!==0 || !event.target.closest('.edit-lane,#edit-ruler')) return;
    if (event.pointerType==='touch') touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if (touches.size===2) {
      if (pointer?.clip) pointer.clip.dispatchEvent(new Event('edit-cancel-drag'));
      const {x,distance}=twoFingers();
      pinch={zoom,distance,anchor:timeAt(x)};
      blockTimelineClick=true;
      return;
    }
    if (pinch || touches.size>1) return;
    blockTimelineClick=false;
    const clip=event.target.closest('.edit-clip');
    pointer={id:event.pointerId,x:event.clientX,scroll:timeline.scrollLeft,clip,
      scrub:!clip && !!event.target.closest('#edit-ruler')};
    if (!clip) {
      timeline.setPointerCapture(event.pointerId);
      if (pointer.scrub && event.pointerType!=='touch') seekTo(timeAt(event.clientX));
    }
  },true);
  timeline.addEventListener('pointermove',event=>{
    if (touches.has(event.pointerId)) touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if (pinch) {
      if (touches.size>=2) {
        const {x,distance}=twoFingers();
        applyZoom(pinch.zoom*distance/pinch.distance,pinch.anchor,x);
      }
      return;
    }
    if (pointer?.id!==event.pointerId) return;
    if (pointer.scrub) {
      if (event.pointerType!=='touch' || Math.abs(event.clientX-pointer.x)>3 || pointer.moved) {
        pointer.moved=true;
        seekTo(timeAt(event.clientX));
      }
      return;
    }
    const delta=event.clientX-pointer.x;
    if (Math.abs(delta)>9 && !pointer.clip?.dataset.dragging && event.pointerType==='touch') {
      blockTimelineClick=true;
      timeline.scrollLeft=pointer.scroll-delta;
    }
  },true);
  function finishPointer(event) {
    if (!pinch && pointer?.id===event.pointerId && pointer.scrub && event.type==='pointerup' && event.pointerType==='touch') {
      seekTo(timeAt(event.clientX));
    }
    touches.delete(event.pointerId);
    if (!touches.size) pinch=undefined;
    if (pointer?.id===event.pointerId) pointer=undefined;
  }
  timeline.addEventListener('pointerup',finishPointer,true);
  timeline.addEventListener('pointercancel',finishPointer,true);

  function render() {
    const ends = tracks.flatMap(track => track.clips.map(clip => clip.at + durationOf(clip)));
    duration = Math.max(24, Math.ceil(Math.max(0, ...ends)) + 2);
    position.max=String(duration);
    playhead=Math.min(playhead,duration);
    drawRuler();
    const sequenceSelect=get('sequence-select');
    sequenceSelect.replaceChildren(...sequences.map((sequence,index)=>new Option(sequence.name,String(index))));
    sequenceSelect.value=String(selectedSequence);
    const aspect=current().ratio;
    if (![...get('ratio').options].some(option=>option.value===aspect)) get('ratio').append(new Option(aspect,aspect));
    get('ratio').value=aspect;
    get('dimensions').textContent=(current().sourceSize || dimensions(aspect)).join(' × ');
    get('frame').style.setProperty('--frame-ratio',aspect.replace(':',' / '));
    get('frame').style.setProperty('--frame-width',Math.min(700,Math.round(ratioValue(aspect)*235))+'px');
    get('frame').style.setProperty('--fit',current().mode==='contain'?'contain':'cover');
    const list=get('tracks');
    list.replaceChildren();
    for (const track of tracks) {
      const row=make('div'); row.className='edit-track';
      const label=make('div',track.label);
      label.className='edit-track-name';
      label.append(make('small',track.kind==='video'?'Кадры':'Волна'));
      const lock=make('button');
      lock.append(icon(track.locked?'lock':'unlock'));
      lock.type='button';
      lock.setAttribute('aria-label',(track.locked?'Разблокировать ':'Заблокировать ')+track.label);
      lock.setAttribute('aria-pressed',String(!!track.locked));
      lock.addEventListener('click',()=>{remember();track.locked=!track.locked; render();});
      const toggles=make('div'); toggles.className='edit-track-toggles';
      toggles.append(lock);
      const mute=make('button');
      mute.append(icon(track.muted?'muted':'volume'));
      mute.type='button';
      mute.setAttribute('aria-label',(track.muted?'Включить звук ':'Выключить звук ')+track.label);
      mute.setAttribute('aria-pressed',String(!!track.muted));
      mute.addEventListener('click',()=>{remember();track.muted=!track.muted;render();});
      toggles.append(mute);
      if (track.kind==='video') {
        const visibility=make('button');
        visibility.type='button';
        visibility.append(icon(track.hidden?'eyeOff':'eye'));
        visibility.setAttribute('aria-label',(track.hidden?'Показать ':'Скрыть ')+track.label);
        visibility.setAttribute('aria-pressed',String(!!track.hidden));
        visibility.addEventListener('click',()=>{remember();track.hidden=!track.hidden;render();});
        toggles.append(visibility);
      }
      label.append(toggles);
      const lane=make('div'); lane.className='edit-lane';
      lane.classList.toggle('is-disabled',!!(track.hidden || track.kind==='audio'&&track.muted));
      for (const clip of track.clips) {
        const node=make('button');
        node.type='button'; node.className='edit-clip'; node.dataset.kind=track.kind;
        node.setAttribute('aria-pressed',String(clip.id===selected));
        node.setAttribute('aria-label',clip.title+' на '+track.label);
        node.style.left=(clip.at/duration*100)+'%';
        node.style.width=(durationOf(clip)/duration*100)+'%';
        node.append(make('span',clip.title));
        for (const side of ['left','right']) {
          const handle=make('span');handle.className='edit-handle';handle.dataset.edge=side;
          handle.setAttribute('aria-hidden','true');node.append(handle);
        }
        if (track.kind==='audio') {
          const wave=make('div');
          wave.className='edit-wave'; wave.setAttribute('aria-hidden','true');
          for (const height of sampleSignal) {
            const bar=make('i');bar.style.height=height+'px';wave.append(bar);
          }
          node.append(wave);
        }
        wireGesture(node, lane, track, clip);
        lane.append(node);
      }
      row.append(label,lane); list.append(row);
    }
    if (!tracks.length) list.append(make('p','Добавь дорожку, чтобы начать монтаж.'));
    const {track,clip}=choose();
    get('clip-title').textContent=clip?.title??'Клип не выбран';
    get('clip-type').textContent=track ? (track.kind==='video'?'Видеодорожка':'Аудиодорожка') : 'Выбери клип на шкале времени';
    controls.forEach(id=>get(id).disabled=!clip||!!track.locked);
    get('in').value=String(clip?.from??0);
    get('out').value=String(clip?.to??0);
    get('offset').value=String(clip?.at??0);
    get('speed').value=String(speed(clip||{})*100);
    get('in').max=get('out').max=String(clip?.length??0);
    const canDemo=tracks.some(item=>item.reference)&&tracks.some(item=>item.sampleMic&&!item.locked);
    const canAlign=tracks.some(item=>item.kind==='video'&&item.clips.some(value=>value.url))&&
      tracks.some(item=>item.kind==='audio'&&!item.locked&&item.clips.some(value=>value.url));
    get('sync').disabled=mediaBusy||(!canDemo&&!canAlign);
    get('export').disabled=mediaBusy;
    get('scenes').disabled=busy||!clip||track.kind!=='video'||!!track.locked;
    get('undo').disabled=!current().history.length;
    updateCursor();
  }

  function setClip() {
    const {clip,track}=choose();
    if (!clip||track.locked) return;
    if (get('in').value===''||get('out').value===''||get('offset').value==='') return;
    const from=Math.max(0,Number(get('in').value));
    const to=Math.min(clip.length,Number(get('out').value));
    if (to-from<.099) { notify('Конец клипа должен быть позже начала.'); render(); return; }
    remember();
    clip.from=from;clip.to=to;clip.at=clamp(Number(get('offset').value),0,600);
    clip.rate=clamp(Number(get('speed').value)||100,25,400)/100;
    invalidateMarkers();
    notify('Длина клипа: '+fmt(durationOf(clip))+' с.');
    render();
  }

  for (const id of ['in','out','offset','speed']) get(id).addEventListener('change',setClip);
  function setPlaying(value) {
    if (playing===value) return;
    playing=value;
    const button=get('play');
    button.replaceChildren(icon(playing?'pause':'play'));
    button.setAttribute('aria-label',playing?'Приостановить':'Воспроизвести');
    cancelAnimationFrame(timer);
    if (!playing) {video.pause();updateCursor();return;}
    const end=Math.max(0,...tracks.flatMap(track=>track.clips.map(clip=>clip.at+durationOf(clip))));
    if (!end) {setPlaying(false);return;}
    if (playhead>=end) playhead=0;
    updateCursor();
    const start=performance.now(), origin=playhead;
    function tick(now) {
      playhead=Math.min(end,origin+(now-start)/1000);
      updateCursor();
      if (playhead>=end) setPlaying(false);
      else timer=requestAnimationFrame(tick);
    }
    timer=requestAnimationFrame(tick);
  }
  function seekTo(time) {
    setPlaying(false);
    playhead=clamp(time,0,duration);
    updateCursor();
  }
  position.addEventListener('input',()=>seekTo(Number(position.value)));
  get('play').replaceChildren(icon('play'));
  get('play').addEventListener('click',()=>setPlaying(!playing));

  get('sync').addEventListener('click',async ()=>{
    if (mediaBusy) return;
    const active=choose();
    const mic=active.track?.kind==='audio'&&!active.track.locked&&active.clip?.url
      ? active.track : tracks.find(track=>track.kind==='audio'&&!track.locked&&track.clips.some(clip=>clip.url));
    const camera=active.track?.kind==='video'&&active.clip?.url
      ? active.track : tracks.find(track=>track.kind==='video'&&track.clips.some(clip=>clip.url));
    if (mic && camera) {
      const sequence=current();
      const reference=active.track===camera?active.clip:camera.clips.find(clip=>clip.url);
      const target=active.track===mic?active.clip:mic.clips.find(clip=>clip.url);
      mediaBusy=true;
      get('progress').hidden=false;
      get('progress').removeAttribute('value');
      notify('Анализирую звуковые дорожки. При первой обработке загружается FFmpeg…');
      render();
      try {
        const {shift}=await alignAudio(reference,target,media,new AbortController().signal,()=>{});
        if (current()!==sequence||!mic.clips.includes(target)) return;
        const after=reference.at+shift;
        if (after<0 && target.from-after*speed(target)>=target.to-.1) throw new Error('В текущих границах клипы не перекрываются.');
        remember();
        const movement=after-target.at;
        for (const clip of mic.clips) {
          const next=clip.at+movement;
          if (clip===target && next<0) clip.from=round(clip.from-next*speed(clip));
          clip.at=round(Math.max(0,next));
        }
        selected=target.id;
        notify('Микрофон выровнен по звуку камеры. Смещение '+fmt(movement)+' с. При необходимости отключи звук камеры.');
      } catch (error) { notify(error.message); }
      finally {mediaBusy=false;get('progress').hidden=true;render();}
      return;
    }
    const sample=tracks.find(item=>item.sampleMic&&!item.locked);
    const reference=tracks.find(item=>item.reference);
    if (!sample || !reference) return;
    remember();
    const first=sample.clips[0];
    const delta=reference.clips[0].at-first.at;
    for (const clip of sample.clips) clip.at=Math.max(0,clip.at+delta);
    selected=first.id;
    notify('Демо: микрофон выровнен по звуку камеры. Смещение '+fmt(delta)+' с.');
    render();
  });

  get('split').addEventListener('click',()=>{
    const {track,clip}=choose();
    if (clip) splitAt(track,clip,playhead);
  });

  get('remove').addEventListener('click',()=>{
    const {track}=choose();
    if (!track||track.locked) return;
    remember();
    tracks.splice(tracks.indexOf(track),1);
    selected=tracks[0]?.clips[0]?.id;
    invalidateMarkers();
    notify('Дорожка удалена.');
    render();
  });

  for (const kind of ['video','audio']) {
    const input=get('file-'+kind);
    get('add-'+kind).addEventListener('click',()=>input.click());
    input.addEventListener('change',()=>{
      if (input.files.length) remember();
      for (const file of input.files) {
        const key=++serial;
        const url=URL.createObjectURL(file);
        media.set(url,file);
        const clip={id:'clip-'+key,title:file.name,at:0,from:0,to:8,length:8,url};
        const track={id:key,kind,label:(kind==='video'?'Видео ':'Аудио ')+key,clips:[clip]};
        const target=current();
        const sample=tracks.filter(item=>item.clips.every(value=>!value.url));
        if (kind==='video' && !firstVideoLoaded && target===sequences[0]) {
          tracks.splice(0, tracks.length, ...tracks.filter(item=>!sample.includes(item)));
        }
        tracks.push(track);
        selected=clip.id;
        const probe=make(kind);
        probe.preload='metadata';
        probe.addEventListener('loadedmetadata',()=>{
          if (Number.isFinite(probe.duration)&&probe.duration>0) clip.length=clip.to=Math.min(probe.duration,600);
          if (kind==='video' && !firstVideoLoaded && probe.videoWidth && probe.videoHeight) {
            firstVideoLoaded = true;
            const w=probe.videoWidth,h=probe.videoHeight;
            target.ratio=findRatio(w,h);
            target.sourceSize=[w,h];
            notify('Формат первого видео: '+w+' × '+h+' · '+target.ratio+'.');
          }
          render();
        },{once:true});
        probe.src=url;
      }
      input.value='';
      notify('Медиа добавлено на новую дорожку.');
      render();
    });
  }

  function findRatio(w,h) {
    const match=ratios.find(ratio=>Math.abs(ratioValue(ratio)-w/h)<.006);
    if (match) return match;
    function gcd(a,b) {while(b) [a,b]=[b,a%b];return a;}
    const factor=gcd(w,h);
    return (w/factor)+':'+(h/factor);
  }

  function splitAt(track,clip,time) {
    if (track.locked) return;
    const cut=round(clip.from+(time-clip.at)*speed(clip));
    if (cut<=clip.from+.08||cut>=clip.to-.08) {notify('Поставь указатель внутри клипа.');return;}
    remember();
    const second={...clip,id:'clip-'+(++serial),at:time,from:cut};
    clip.to=cut;
    track.clips.splice(track.clips.indexOf(clip)+1,0,second);
    selected=second.id;
    notify('Клип разрезан на две части.');
    render();
  }

  function wireGesture(node,lane,track,clip) {
    let gesture;
    let swallowed=false;
    function cancel(redraw=true) {
      if (!gesture) return;
      clearTimeout(gesture.timer);
      if (gesture.armed) {
        for (const original of gesture.siblings) Object.assign(original.clip, {at:original.at,from:original.from,to:original.to});
        if (redraw!==false) render();
        else for (const item of gesture.siblings) {
          item.node.style.left=(item.at/duration*100)+'%';
          item.node.style.width=(durationOf(item.clip)/duration*100)+'%';
        }
      }
      delete node.dataset.dragging;
      gesture=undefined;
    }
    node.addEventListener('edit-cancel-drag',()=>{swallowed=true;cancel(false);});
    node.addEventListener('contextmenu',event=>event.preventDefault());
    node.addEventListener('pointerdown',event=>{
      if (event.button!==0||event.pointerType==='touch'&&!event.isPrimary||track.locked||tool==='razor') return;
      swallowed=false;
      const mode=tool;
      const edge=event.target.dataset.edge || ((mode==='trim'||mode==='ripple') ?
        (event.clientX-node.getBoundingClientRect().left < node.getBoundingClientRect().width/2?'left':'right') : '');
      const siblings=track.clips.map((value,index)=>({clip:value,at:value.at,from:value.from,to:value.to,node:lane.children[index]}));
      const initial=siblings.find(value=>value.clip===clip);
      gesture={pointer:event.pointerId,x:event.clientX,y:event.clientY,edge,tool:mode,siblings,initial,armed:false,
        snapshot:{tracks:copy(tracks),markers:[...current().markers],ratio:current().ratio,sourceSize:current().sourceSize}};
      gesture.timer=setTimeout(()=>{
        gesture.armed=true;
        node.dataset.dragging='true';
        notify(edge?'Перетащи край клипа.':'Перетащи '+(mode==='track'?'дорожку.':'клип.'));
      },1000);
      node.setPointerCapture(event.pointerId);
    });
    node.addEventListener('pointermove',event=>{
      if (!gesture||event.pointerId!==gesture.pointer) return;
      if (!gesture.armed) {
        if (Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)>9) cancel();
        return;
      }
      const {initial,edge,tool,siblings}=gesture;
      const delta=(event.clientX-gesture.x)/lane.getBoundingClientRect().width*duration;
      const rate=speed(clip);
      const targets=tracks.flatMap(value=>value.clips.filter(item=>item!==clip).flatMap(item=>[item.at,item.at+durationOf(item)]));
      function snapped(value) {
        if (!snap) return value;
        const next=targets.find(target=>Math.abs(target-value)<.20);
        return next??value;
      }
      if (edge==='left') {
        const start = tool==='ripple'? initial.from+delta*rate :
          initial.from+(snapped(initial.at+delta)-initial.at)*rate;
        clip.from=round(clamp(start,tool==='ripple'?0:Math.max(0,initial.from-initial.at*rate),initial.to-.10));
        clip.at=tool==='ripple'?initial.at:round(initial.at+(clip.from-initial.from)/rate);
      } else if (edge==='right') {
        const end=snapped(initial.at+(initial.to-initial.from)/rate+delta);
        clip.to=round(clamp(initial.from+(end-initial.at)*rate,initial.from+.10,clip.length));
      } else if (tool==='track') {
        const minimum=Math.min(...siblings.map(item=>item.at));
        const maximum=Math.max(...siblings.map(item=>item.at+(item.to-item.from)/speed(item.clip)));
        const movement=clamp(delta,-minimum,Math.max(0,duration-maximum));
        siblings.forEach(item=>{item.clip.at=round(item.at+movement);});
      } else {
        clip.at=round(clamp(snapped(initial.at+delta),0,Math.max(0,duration-durationOf(clip))));
      }
      if (edge&&tool==='ripple') {
        const oldDuration=(initial.to-initial.from)/rate;
        const movement=durationOf(clip)-oldDuration;
        for (const item of siblings) {
          if (item!==initial&&item.at>=initial.at+oldDuration-.01) item.clip.at=round(Math.max(0,item.at+movement));
        }
      }
      for (const item of siblings) {
        item.node.style.left=(item.clip.at/duration*100)+'%';
        item.node.style.width=(durationOf(item.clip)/duration*100)+'%';
      }
    });
    node.addEventListener('pointerup',event=>{
      if (!gesture||event.pointerId!==gesture.pointer) return;
      clearTimeout(gesture.timer);
      if (gesture.armed) {
        swallowed=true;
        remember(gesture.snapshot);
        invalidateMarkers();
        selected=clip.id;
        notify('Позиция '+fmt(clip.at)+' с · длина '+fmt(durationOf(clip))+' с.');
        render();
      }
      delete node.dataset.dragging;
      gesture=undefined;
    });
    node.addEventListener('pointercancel',cancel);
    node.addEventListener('click',event=>{
      if (swallowed || blockTimelineClick) return;
      selected=clip.id;
      if (tool==='razor'&&!track.locked) {
        const bounds=lane.getBoundingClientRect();
        splitAt(track,clip,event.detail? (event.clientX-bounds.left)/bounds.width*duration : playhead);
      } else render();
    });
  }

  get('undo').addEventListener('click',()=>{
    const previous=current().history.pop();
    if (!previous) return;
    ({tracks}=previous);
    Object.assign(current(),{tracks,markers:previous.markers,ratio:previous.ratio,sourceSize:previous.sourceSize});
    if (!choose().clip) selected=tracks[0]?.clips[0]?.id;
    notify('Последняя правка отменена.');
    render();
  });
  get('ratio').addEventListener('change',()=>{
    remember();
    current().ratio=get('ratio').value;
    current().sourceSize=undefined;
    render();
  });
  get('sequence-select').addEventListener('change',()=>{
    selectedSequence=Number(get('sequence-select').value);
    tracks=current().tracks;
    selected=tracks[0]?.clips[0]?.id;
    playhead=0;
    render();
  });

  function awaitFrame(media,event) {
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{media.removeEventListener(event,done); reject(new Error('Не удалось прочитать кадр.'));},1800);
      function done(){clearTimeout(timer);resolve();}
      media.addEventListener(event,done,{once:true});
    });
  }
  async function analyze(clip,threshold) {
    const media=make('video');
    media.muted=true;
    media.preload='auto';
    const metadata=awaitFrame(media,'loadedmetadata');
    media.src=clip.url;
    try {
      await metadata;
      const width=32,height=18, canvas=make('canvas');
      canvas.width=width;canvas.height=height;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      const length=Math.min(clip.to,media.duration)-clip.from;
      const step=Math.max(.16,length/56);
      const cuts=[];
      let previous, focus=0, focusWeight=0;
      for (let time=clip.from+.04;time<clip.from+length-.04;time+=step) {
        const seek=awaitFrame(media,'seeked');
        media.currentTime=time;
        await seek;
        context.drawImage(media,0,0,width,height);
        const pixels=context.getImageData(0,0,width,height).data;
        if (previous) {
          let sum=0, xSum=0, weight=0;
          for (let i=0;i<pixels.length;i+=4) {
            const diff=(Math.abs(pixels[i]-previous[i])+Math.abs(pixels[i+1]-previous[i+1])+Math.abs(pixels[i+2]-previous[i+2]))/3;
            sum+=diff;
            if (diff>20) {weight+=diff;xSum+=((i/4)%width)*diff;}
          }
          const change=sum/(width*height);
          if (change>=threshold && (!cuts.length || time-cuts.at(-1)>.38)) cuts.push(time-step/2);
          else if (weight>width*height) {focus+=xSum;focusWeight+=weight;}
        }
        previous=pixels;
      }
      return {cuts,focus:focusWeight?clamp(focus/focusWeight/(width-1)*100,12,88):50};
    } finally {media.removeAttribute('src');media.load();}
  }
  get('scenes').addEventListener('click',()=>{
    const {clip}=choose();
    if (!clip) return;
    get('scenes-source').textContent=clip.title+(clip.url?' · анализ кадров':' · демонстрационный клип');
    get('scenes-dialog').showModal();
  });
  get('cancel-scenes').addEventListener('click',()=>get('scenes-dialog').close());
  get('scenes-form').addEventListener('submit',async event=>{
    event.preventDefault();
    if (busy) return;
    const {track,clip}=choose();
    if (!clip||track.locked) return;
    const sequence=current(), threshold=Number(get('sensitivity').value), apply=get('apply-scenes').checked;
    busy=true;get('scenes-dialog').close();render();
    notify('Ищу резкие изменения между соседними кадрами…');
    try {
      const result=clip.url ? await analyze(clip,threshold) : {cuts:[5.4,10.7,14.6]};
      if (sequence!==current()||!track.clips.includes(clip)) return;
      const cuts=result.cuts.map(round).filter(time=>time>clip.from+.1&&time<clip.to-.1);
      remember();
      current().markers=cuts.map(time=>clip.at+(time-clip.from)/speed(clip));
      if (apply && cuts.length) {
        const points=[clip.from,...cuts,clip.to];
        const segments=points.slice(0,-1).map((from,index)=>({...clip,id:'clip-'+(++serial),
          at:clip.at+(from-clip.from)/speed(clip),from,to:points[index+1]}));
        track.clips.splice(track.clips.indexOf(clip),1,...segments);
        selected=segments[0].id;
      }
      notify((clip.url?'':'Демо: ')+'найдено склеек '+cuts.length+(apply&&cuts.length?' · клип разделён.':'.'));
    } catch (error) { notify(error.message); }
    finally {busy=false;render();}
  });

  function reframeSize() {get('reframe-size').textContent=dimensions(get('reframe-ratio').value).join(' × ');}
  get('reframe').addEventListener('click',()=>{
    get('reframe-ratio').value='9:16';
    get('reframe-name').value=current().name.split(' · ')[0]+' · 9:16';
    reframeSize();
    get('reframe-dialog').showModal();
  });
  get('reframe-ratio').addEventListener('change',()=>{
    reframeSize();
    get('reframe-name').value=current().name.split(' · ')[0]+' · '+get('reframe-ratio').value;
  });
  get('cancel-reframe').addEventListener('click',()=>get('reframe-dialog').close());
  get('reframe-form').addEventListener('submit',async event=>{
    event.preventDefault();
    const mode=get('reframe-mode').value;
    const ratio=get('reframe-ratio').value;
    const name=get('reframe-name').value.trim();
    if (!name||busy) return;
    const sequence={name,ratio,mode,tracks:copy(tracks),markers:[...current().markers],history:[]};
    sequences.push(sequence);
    selectedSequence=sequences.length-1;
    tracks=sequence.tracks;
    get('reframe-dialog').close();
    notify('Создана копия · '+dimensions(ratio).join(' × ')+'.');
    render();
    if (mode==='motion') {
      const clips=tracks.filter(track=>track.kind==='video').flatMap(track=>track.clips).filter(clip=>clip.url);
      if (clips.length) {
        busy=true;
        get('reframe').disabled=true;
        try {
          for (const clip of clips) {
            try {clip.focus=(await analyze(clip,38)).focus;}
            catch {clip.focus=50;}
          }
          if (sequence===current()) {notify('Кадрирование настроено по средней области движения.');render();}
        } finally {busy=false;get('reframe').disabled=false;if(sequence===current())render();}
      }
    }
  });

  get('export').addEventListener('click',()=>get('export-dialog').showModal());
  get('close-export').addEventListener('click',()=>get('export-dialog').close());
  get('format').addEventListener('change',()=>{get('resolution').disabled=['wav','mp3'].includes(get('format').value);});
  get('export-form').addEventListener('submit',async event=>{
    event.preventDefault();
    if (mediaBusy) return;
    get('export-dialog').close();
    if (!tracks.some(track=>track.clips.some(clip=>clip.url))) {
      notify('Добавь своё видео или аудио, чтобы экспортировать файл.');
      return;
    }
    const format=get('format').value;
    const ext=format==='silent'?'mp4':format;
    const resolution={'720p':1280,'1080p':1920,'4K':3840}[get('resolution').value];
    const sequence=current();
    const snapshot=copy(tracks);
    mediaBusy=true;
    get('export-output').hidden=true;
    const progress=get('progress');
    progress.hidden=false;
    progress.removeAttribute('value');
    notify('Готовлю экспорт. Первая загрузка FFmpeg требует интернета.');
    render();
    try {
      const output=await renderProject({tracks:snapshot,media,ratio:sequence.ratio,mode:sequence.mode,ext,silent:format==='silent',resolution,
        signal:new AbortController().signal,report:value=>{progress.value=value;notify('Экспорт · '+Math.round(value*100)+'%');}});
      activeResult=output;
      if (resultUrl) URL.revokeObjectURL(resultUrl);
      resultUrl=URL.createObjectURL(output);
      get('result-name').textContent=output.name+' · '+fmt(output.size/1024**2)+' МБ';
      const link=get('download-result');
      link.href=resultUrl;
      link.download=output.name;
      get('share-result').hidden=!navigator.canShare?.({files:[output]});
      get('export-output').hidden=false;
      notify('Экспорт завершён.');
    } catch (error) { notify(error.message); }
    finally {mediaBusy=false;progress.hidden=true;render();}
  });
  get('share-result').addEventListener('click',async()=>{
    if (!activeResult) return;
    try {await navigator.share({files:[activeResult]});}
    catch (error) {if(error.name!=='AbortError') notify('Используй кнопку «Скачать».');}
  });
  const install=get('install');
  install.hidden=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;install.hidden=false;});
  window.addEventListener('appinstalled',()=>{install.hidden=true;});
  install.addEventListener('click',async()=>{
    if (!installPrompt) {get('install-dialog').showModal();return;}
    const prompt=installPrompt;
    installPrompt=null;
    await prompt.prompt();
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
  render();
})();
