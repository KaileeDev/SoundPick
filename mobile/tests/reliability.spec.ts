import { test, expect } from '@playwright/test';
import path from 'node:path';
import { startHomeQueue } from './navigation';
function source(version: number) { return `/*!\n * @name 链接验证音源\n * @version ${version}\n */
lx.on('request', ({info}) => new Promise((resolve,reject) => lx.request('https://source.example.test/resolve?id='+info.musicInfo.songmid, {}, (e,r)=>e?reject(e):resolve(r.body.url))));
lx.send('inited', {sources:{kw:{type:'music',actions:['musicUrl'],qualitys:['128k','320k']}}});`; }
test.beforeEach(async ({page}) => {
 await page.addInitScript(() => { const Original = window.Audio; (window as any).__audios=[]; window.Audio=class extends Original {constructor(src?:string){super(src);(window as any).__audios.push(this);}}; });
});
test('URL import, update preview, rollback and initialization evidence persist', async ({page}) => {
 let version=1;
 const publisher = 'https://raw.githubusercontent.com/haonanren118/jiexiang-Music-Source/main/';
 const pinned = publisher + encodeURIComponent('杰翔音乐源-2.4.3.js');
 const current = publisher + encodeURIComponent('杰翔音乐源.js');
 const requests: string[] = [];
 await page.route('http://127.0.0.1:8788/request', route => {
   const address: string = route.request().postDataJSON().url;
   requests.push(address);
   return route.fulfill({json:{statusCode:200,headers:{'Content-Type':'application/javascript'},body:source(address === current ? version : 1)}});
 });
 await page.goto('/settings'); await page.getByRole('button',{name:'链接导入',exact:true}).click();
 await page.getByRole('textbox',{name:'音源下载链接',exact:true}).fill(pinned);
 await page.getByRole('button',{name:'下载并启用',exact:true}).click();
 await expect(page.getByText('初始化成功',{exact:true})).toBeVisible();
 await expect(page.getByText(/尚未验证实际播放/)).toBeVisible();
 await page.getByRole('button',{name:'检查更新',exact:true}).click();
 await expect(page.getByRole('dialog').getByText('检查完成，文件内容与当前版本一致。')).toBeVisible();
 await expect(page.getByRole('textbox',{name:'音源下载链接',exact:true})).toHaveValue(current);
 await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).click();
 version=2; await page.getByRole('button',{name:'检查更新',exact:true}).click();
 await expect(page.getByText('发现音源文件更新',{exact:true})).toBeVisible();
 expect(requests).toEqual([pinned, current, current]);
 await page.getByRole('button',{name:'应用更新并启用',exact:true}).click();
 await expect(page.getByText('v2',{exact:true})).toBeVisible();
 await page.reload(); await expect(page.getByText('v2',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'恢复上一版',exact:true}).click();
 await expect(page.getByText('v1',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'诊断详情',exact:true}).click();
 await expect(page.getByText('初始化 · 成功',{exact:true})).toBeVisible();
});
test('queue, paused progress and shuffle history survive restart', async ({page}) => {
 await page.goto('/');
 const nextTitle = await startHomeQueue(page);
 const nextId = await page.evaluate(title => JSON.parse(localStorage.getItem('yinxinle.library.v1')!).records.find((r: { kind: string; data: { title?: string } }) => r.kind === 'track' && r.data.title === title).data.id, nextTitle);
 await expect(page.getByTestId('player-bar').getByRole('button',{name:'暂停播放',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'下一首',exact:true}).click();
 await expect(page.getByRole('button',{name:`打开播放器，${nextTitle}`,exact:true})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('yinxinle.player.v1')||'{}').lastPlayedId)).toBe(nextId);
 await page.getByRole('button',{name:'播放模式：顺序循环',exact:true}).click();
 await page.getByRole('button',{name:'下一首',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('yinxinle.player.v1')||'{}').lastPlayedId)).not.toBe(nextId);
 await expect(page.getByTestId('player-bar').getByRole('button',{name:'暂停播放',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'上一首',exact:true}).click();
 await expect(page.getByRole('button',{name:`打开播放器，${nextTitle}`,exact:true})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('yinxinle.player.v1')||'{}').lastPlayedId)).toBe(nextId);
 await expect(page.getByTestId('player-bar').getByRole('button',{name:'暂停播放',exact:true})).toBeVisible();
 await page.getByTestId('player-bar').getByRole('button',{name:'暂停播放',exact:true}).click();
 await page.getByRole('tab',{name:'设置',exact:true}).click();
 await expect(page.getByRole('button',{name:'开始播放',exact:true})).toBeVisible();
 const slider=page.getByRole('slider',{name:'播放进度',exact:true}); const box=await slider.boundingBox();
 await slider.click({position:{x:box!.width/2,y:box!.height/2}});
 await expect.poll(()=>page.evaluate(()=>Math.abs(JSON.parse(localStorage.getItem('yinxinle.player.v1')||'{}').position-24))).toBeLessThan(1);
 const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('yinxinle.player.v1')||'{}'));
 expect(before.currentId).toBe(nextId);
 await page.reload(); await expect(page.getByRole('button',{name:`打开播放器，${nextTitle}`,exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'播放模式：随机播放',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'开始播放',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'开始播放',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__audios.at(-1).currentTime)).toBeGreaterThan(15);
 const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('yinxinle.player.v1')||'{}'));
 expect(after.queueIds).toEqual(before.queueIds); expect(after.historyIds).toEqual(before.historyIds);
});
test('a slow canceled source cannot replace a newer song; media errors retry only once', async ({page}) => {
 let firstRequest: (()=>void)|undefined, resolutions=0, broken=false;
 await page.route('http://127.0.0.1:8788/request', async route=>{
  const data=route.request().postDataJSON();
  if(data.url.includes('source.js')) {await route.fulfill({json:{statusCode:200,headers:{},body:source(1)}});return;}
  if(data.url.includes('search.kuwo.cn')) {await route.fulfill({json:{statusCode:200,headers:{},body:JSON.stringify({TOTAL:'2',abslist:[{MUSICRID:'MUSIC_1',SONGNAME:'慢歌曲',ARTIST:'验证',DURATION:'48'},{MUSICRID:'MUSIC_2',SONGNAME:'快歌曲',ARTIST:'验证',DURATION:'48'}]})}});return;}
  resolutions++;
  if(data.url.endsWith('id=1')) await new Promise<void>(resolve=>{firstRequest=resolve;});
  await route.fulfill({json:{statusCode:200,headers:{},body:JSON.stringify({url:broken?'https://audio.example.test/broken.wav':'https://audio.example.test/ok.wav'})}}).catch(()=>{});
 });
 await page.route('https://audio.example.test/ok.wav', route=>broken ? route.fulfill({status:404,body:'expired cached media'}) : route.fulfill({path:path.resolve('assets/audio/coast.wav'),contentType:'audio/wav'}));
 await page.route('https://audio.example.test/broken.wav', route=>route.fulfill({status:404,body:'missing'}));
 await page.goto('/settings'); await page.getByRole('button',{name:'链接导入',exact:true}).click();
 await page.getByRole('textbox',{name:'音源下载链接',exact:true}).fill('https://source.example.test/source.js');
 await page.getByRole('button',{name:'下载并启用',exact:true}).click();
 await expect(page.getByText('初始化成功',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'去搜索音乐',exact:true}).click();
 await page.getByRole('textbox',{name:'搜索音乐',exact:true}).fill('验证');
 await page.getByRole('radio',{name:'搜索平台：酷我',exact:true}).click();
 await page.getByRole('button',{name:'播放 慢歌曲',exact:true}).click();
 await expect.poll(()=>!!firstRequest).toBe(true);
 await page.getByRole('button',{name:'播放 快歌曲',exact:true}).click(); firstRequest?.();
 await expect.poll(()=>page.evaluate(()=>(window as any).__audios.at(-1).currentTime)).toBeGreaterThan(1);
 await expect(page.getByRole('button',{name:'打开播放器，快歌曲',exact:true})).toBeVisible();
 const history=await page.evaluate(()=>JSON.parse(localStorage.getItem('yinxinle.player.v1')||'{}').historyIds);
 expect(history).toEqual([]); // The canceled slow song was selected but never played.
 broken=true; const before=resolutions;
 await page.getByRole('button',{name:'播放 快歌曲',exact:true}).click();
 await page.getByRole('button',{name:'查看播放错误',exact:true}).click({timeout:20000});
 await expect(page.getByRole('button',{name:'重试播放',exact:true})).toBeVisible();
 expect(resolutions-before).toBe(1); // Cached URL failed, then one fresh URL was resolved and attempted.
 await page.getByRole('button',{name:'关闭',exact:true}).click();
 await page.getByRole('tab',{name:'设置',exact:true}).click(); await page.getByRole('button',{name:'诊断详情',exact:true}).click();
 await expect(page.getByText('实际播放 · 酷我音乐 · 失败',{exact:true})).toBeVisible();
});
