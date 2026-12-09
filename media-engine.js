import { FFmpeg } from './vendor/index.js';

const core = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core';
const integrity = {
  js:'sha256-Z6SPEWRfhUOfP95PIRkELBazdLkQIGt6eiTzQuKNyuM=',
  wasm:'sha256-n1eUelvVMNjwDFs/LLKjSS+qfl2CMxU0LWqGVtCmt7c='
};
const fileTypes = {mp4:'video/mp4',wav:'audio/wav',mp3:'audio/mpeg'};
const cacheName = 'sovren-ffmpeg-core-0.12.10';
let engine;
let running = false;

async function engineAsset(type, signal) {
  const request = new Request(core + '.' + type + '?release=0.12.10', {integrity:integrity[type],signal});
  const cache = await globalThis.caches?.open(cacheName).catch(() => undefined);
  const local = await cache?.match(request);
  if (local) return local.blob();
  const response = await fetch(request);
  if (!response.ok) throw new Error('Для первой загрузки FFmpeg нужно подключение к интернету.');
  const blob = await response.blob();
  if (cache) await cache.put(request,new Response(blob)).catch(() => {});
  return blob;
}

async function start(ffmpeg, signal) {
  const blobs = await Promise.all(['js','wasm'].map(type => engineAsset(type,signal)));
  signal.throwIfAborted();
  const [coreURL,wasmURL] = blobs.map(blob => URL.createObjectURL(blob));
  try { await ffmpeg.load({coreURL,wasmURL}); }
  finally { URL.revokeObjectURL(coreURL); URL.revokeObjectURL(wasmURL); }
}

async function task(files, signal, report, perform) {
  if (running) throw new Error('Дождись завершения текущей операции.');
  if (files.reduce((size,file) => size + file.size,0) > 160*1024**2) {
    throw new Error('Для мобильного экспорта используй исходники общим размером до 160 МБ.');
  }
  running = true;
  const ffmpeg = engine ??= new FFmpeg();
  const scratch = new Set();
  const cleanup = () => { ffmpeg.terminate(); engine = undefined; };
  const progress = ({progress:value,time}) => report(Number.isFinite(value)?Math.min(.98,Math.max(0,value)):0,time);
  let log = '';
  const attachLog = ({message}) => { if (message) log = message; };
  signal.addEventListener('abort',cleanup,{once:true});
  ffmpeg.on('progress',progress);
  ffmpeg.on('log',attachLog);
  try {
    signal.throwIfAborted();
    if (!ffmpeg.loaded) await start(ffmpeg,signal);
    const entries = [];
    for (const [index,file] of files.entries()) {
      signal.throwIfAborted();
      const suffix = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,8) || 'bin';
      const name = 'media-' + index + '.' + suffix;
      scratch.add(name);
      await ffmpeg.writeFile(name,new Uint8Array(await file.arrayBuffer()));
      entries.push(name);
    }
    const clean = path => {scratch.add(path);return path;};
    const execute = async args => {
      signal.throwIfAborted();
      log = '';
      if (await ffmpeg.exec(args) !== 0) throw new Error('FFmpeg не смог обработать файлы. ' + log);
    };
    return await perform({ffmpeg,entries,clean,execute});
  } catch (error) {
    if (!ffmpeg.loaded) cleanup();
    throw error instanceof Error ? error : new Error(String(error));
  } finally {
    signal.removeEventListener('abort',cleanup);
    ffmpeg.off('progress',progress);
    ffmpeg.off('log',attachLog);
    if (ffmpeg.loaded) await Promise.allSettled([...scratch].map(path=>ffmpeg.deleteFile(path)));
    running = false;
  }
}

export function detectSceneCuts(file,{from,to,threshold,report}) {
  const signal=new AbortController().signal;
  const duration=to-from;
  const onProgress=(_,time)=>{if (Number.isFinite(time)) report(.05+.93*Math.min(1,Math.max(0,time/1e6/duration)));};
  return task([file],signal,onProgress,async ({ffmpeg,entries,execute})=>{
    const cuts=[];
    const onLog=({message})=>{
      const match=/Parsed_showinfo.*pts_time:\s*([0-9.]+)/.exec(message);
      if (match) cuts.push(from+Number(match[1]));
    };
    ffmpeg.on('log',onLog);
    try {
      report(.05);
      const filter='[0:v]scale=160:-2,split[clock][scan];[scan]select=gt(scene\\,'+threshold+'),showinfo[cuts]';
      await execute(['-ss',String(from),'-t',String(duration),'-i',entries[0],'-an',
        '-filter_complex',filter,'-map','[clock]','-map','[cuts]','-fps_mode','passthrough',
        '-stats_period','0.1','-f','null','-']);
      return [...new Set(cuts)].sort((a,b)=>a-b);
    } finally {ffmpeg.off('log',onLog);}
  });
}

async function probe(ffmpeg,path,execute) {
  const streams = new Set();
  const onLog = ({message}) => {
    const stream = /Stream #0:\d+(?:\[[^\]]+\])?(?:\([^)]*\))?: (Video|Audio):/.exec(message);
    if (stream) streams.add(stream[1].toLowerCase());
  };
  ffmpeg.on('log',onLog);
  try {
    await execute(['-i',path,'-map','0:v?','-map','0:a?','-c','copy','-t','0','-f','null','-']);
    return streams;
  } finally { ffmpeg.off('log',onLog); }
}

const f = number => Number(number.toFixed(5)).toString();
const length = clip => (clip.to-clip.from)/(clip.rate||1);
function atempo(rate) {
  const result = [];
  while (rate > 2) { result.push('atempo=2');rate/=2; }
  while (rate < .5) { result.push('atempo=0.5');rate*=2; }
  result.push('atempo='+f(rate));
  return result.join(',');
}
function frameSize(ratio,long) {
  const [w,h] = ratio.split(':').map(Number);
  const even = n => Math.max(2,Math.round(n/2)*2);
  return w>=h ? [long,even(long*h/w)] : [even(long*w/h),long];
}
function fitVideo(width,height,clip,mode) {
  if (mode==='contain') return `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`;
  const focus = Math.min(1,Math.max(0,(clip.focus??50)/100));
  return `scale=${width}:${height}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${width}:${height}:(iw-ow)*${f(focus)}:(ih-oh)/2`;
}
export async function renderProject({tracks, media, ratio, mode, ext, silent, resolution, signal, report}) {
  const audioOnly = ext === 'wav' || ext === 'mp3';
  const visual = tracks.filter(track=>track.kind==='video' && !track.hidden).reverse().flatMap(track=>track.clips)
    .filter(clip=>clip.url && media.has(clip.url));
  const sound = (silent ? [] : tracks).filter(track=>!track.muted).flatMap(track=>track.clips)
    .filter(clip=>clip.url && media.has(clip.url));
  const urls = [...new Set([...(audioOnly?[]:visual),...sound].map(clip=>clip.url))];
  if (silent && !visual.length) throw new Error('Включи видеодорожку для экспорта.');
  if (!urls.length) throw new Error('Добавь свои файлы для экспорта.');
  const through = Math.max(...[...(audioOnly?[]:visual),...sound].map(clip=>clip.at+length(clip)));
  if (!Number.isFinite(through)||through<.1) throw new Error('На таймлайне нет клипов достаточной длины.');
  return task(urls.map(url=>media.get(url)),signal,report,async ({ffmpeg,entries,clean,execute})=>{
    const verified=[];
    for (const path of entries) {
      verified.push(await probe(ffmpeg,path,execute));
    }
    const videoClips=audioOnly?[]:visual.filter(clip=>verified[urls.indexOf(clip.url)].has('video'));
    const audioClips=sound.filter(clip=>verified[urls.indexOf(clip.url)].has('audio'));
    if (audioOnly&&!audioClips.length) throw new Error('Нет активной аудиодорожки.');
    const graph=[];
    const total=f(through);
    const [width,height]=frameSize(ratio,resolution);
    let outputVideo;
    if (!audioOnly) {
      graph.push(`color=c=black:s=${width}x${height}:r=30:d=${total}[layer0]`);
      videoClips.forEach((clip,index)=>{
        const id=urls.indexOf(clip.url);
        graph.push(`[${id}:v:0]trim=start=${f(clip.from)}:end=${f(clip.to)},setpts=(PTS-STARTPTS)/${f(clip.rate||1)},fps=30,${fitVideo(width,height,clip,mode)},setsar=1,format=yuv420p,setpts=PTS+${f(clip.at)}/TB[clip${index}]`);
        graph.push(`[layer${index}][clip${index}]overlay=eof_action=pass:repeatlast=0:enable='between(t,${f(clip.at)},${f(clip.at+length(clip))})'[layer${index+1}]`);
      });
      outputVideo=`[layer${videoClips.length}]`;
    }
    const audioLabels=[];
    audioClips.forEach((clip,index)=>{
      const id=urls.indexOf(clip.url);
      const label=`[a${index}]`;
      const tempo=clip.rate&&clip.rate!==1?','+atempo(clip.rate):'';
      graph.push(`[${id}:a:0]atrim=start=${f(clip.from)}:end=${f(clip.to)},asetpts=PTS-STARTPTS${tempo},aresample=48000,adelay=${Math.round(clip.at*1000)}:all=1${label}`);
      audioLabels.push(label);
    });
    if (audioLabels.length) graph.push(audioLabels.join('')+`amix=inputs=${audioLabels.length}:duration=longest:normalize=0,alimiter=limit=0.95:level=0:latency=1,apad,atrim=duration=${total}[mix]`);
    const args=entries.flatMap(path=>['-i',path]);
    args.push('-filter_complex_threads','1','-filter_complex',graph.join(';'));
    if (outputVideo) args.push('-map',outputVideo);
    if (audioLabels.length) args.push('-map','[mix]');
    if (ext==='mp4') {
      args.push('-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-movflags','+faststart');
      if (audioLabels.length) args.push('-c:a','aac','-b:a','160k');
    } else if (ext==='mp3') args.push('-c:a','libmp3lame','-b:a','192k');
    else args.push('-c:a','pcm_s16le');
    const output=clean('sovren-edit.'+ext);
    await execute([...args,'-t',total,'-threads','1',output]);
    const data=await ffmpeg.readFile(output);
    if (!data.byteLength) throw new Error('FFmpeg вернул пустой файл.');
    return new File([data],output,{type:fileTypes[ext]});
  });
}

function envelope(bytes) {
  const data = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const width = 80;
  const count = Math.floor(data.byteLength / (width*2));
  const result = new Float64Array(count);
  for (let frame=0;frame<count;frame++) {
    let squares=0;
    for (let i=0;i<width;i++) {
      const value=data.getInt16((frame*width+i)*2,true)/32768;
      squares += value*value;
    }
    result[frame]=Math.log1p(Math.sqrt(squares/width)*30);
  }
  return result;
}

export function matchWaveform(a,b,report=()=>{}) {
  const maxLag=Math.min(1200,Math.floor(Math.min(a.length,b.length)*.65));
  const minOverlap=Math.max(30,Math.floor(Math.min(a.length,b.length)*.3));
  let best=-1,bestLag=0;
  for (let lag=-maxLag;lag<=maxLag;lag++) {
    if (lag%40===0 && maxLag) report((lag+maxLag)/(2*maxLag));
    const start=Math.max(0,lag),end=Math.min(a.length,b.length+lag);
    if (end-start<minOverlap) continue;
    let x=0,y=0,xx=0,yy=0,xy=0,count=0;
    for (let i=start;i<end;i+=2) {
      const one=a[i],two=b[i-lag];
      x+=one;y+=two;xx+=one*one;yy+=two*two;xy+=one*two;count++;
    }
    const denom=Math.sqrt(Math.max(0,(xx-x*x/count)*(yy-y*y/count)));
    if (denom<.00001) continue;
    const score=(xy-x*y/count)/denom;
    if (score>best) {best=score;bestLag=lag;}
  }
  return {shift:bestLag/100,confidence:best};
}

export async function alignAudio(reference,target,media,signal,report) {
  let phase=0, duration=0;
  const onProgress=(_,time)=>{
    if (Number.isFinite(time)&&duration) report(.05+.4*(phase+Math.min(1,Math.max(0,time/1e6/duration))));
  };
  return task([media.get(reference.url),media.get(target.url)],signal,onProgress,async ({ffmpeg,entries,clean,execute})=>{
    const waveforms=[];
    for (const [i,clip] of [reference,target].entries()) {
      phase=i;
      duration=Math.min(45,clip.to-clip.from)/ (clip.rate||1);
      report(.05+.4*phase);
      const output=clean('audio-'+i+'.pcm');
      await execute(['-i',entries[i],'-ss',f(clip.from),'-t',f(Math.min(45,clip.to-clip.from)),'-vn','-map','0:a:0',
        '-af',atempo(clip.rate||1),'-ac','1','-ar','8000','-f','s16le',output]);
      waveforms.push(envelope(await ffmpeg.readFile(output)));
    }
    report(.85);
    await new Promise(resolve=>setTimeout(resolve,0));
    const result=matchWaveform(...waveforms,value=>report(.85+.13*value));
    if (result.confidence<.45) throw new Error('Совпадение слабое. Выбери участок с одинаковым звуком или сдвинь дорожку вручную.');
    return result;
  });
}
