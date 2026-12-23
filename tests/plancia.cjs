// Run from HP-linux with Playwright and local Chrome. All network and motor channels are mocked.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(2500);
    const errors = [];
    const leaflet = process.env.LEAFLET_DIR;
    if (leaflet) assert.equal(require('crypto').createHash('sha256')
      .update(fs.readFileSync(leaflet+'/leaflet-1.9.4.js')).digest('base64'),
      '20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=');
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    await page.addInitScript(()=>{
      window.sent = [];
      sessionStorage.setItem('terminator-replay-selection',JSON.stringify({device:'r',filename:'a.json',hub_selection:'token',
        fence:{type:'Polygon',coordinates:[[[12,45],[12.001,45],[12.001,45.001],[12,45.001],[12,45]]]}}));
      window.Worker = class {
        constructor(){ window.bridge = this; }
        terminate(){}
        emit(status){this.onmessage({data:{kind:'status',status}})}
        postMessage(msg){
          if(msg.kind==='command') sent.push(msg.command);
          if(msg.kind==='connect') setTimeout(()=>{
            this.onmessage({data:{kind:'open'}});
            this.emit({state:'capabilities',manual:true,nearby_join:true,stationary_compass:true,
              trace_recording:true,media_recording:true,full_recording:true,replay_parameters:{
                fields:{straight_pwm_pct:{default:60,min:40,max:70,step:1},lidar_centering:{default:0,min:0,max:1}}
              }});
          },30);
        }
      };
      window.WebSocket = class {
        static OPEN=1;static CONNECTING=0;static CLOSED=3;
        constructor(){window.steps=this;this.readyState=1;setTimeout(()=>this.onopen?.(),10)}
        send(msg){
          const command=JSON.parse(msg);sent.push(command);
          if(command.type==='motor_step') setTimeout(()=>this.onmessage({data:JSON.stringify({
            type:'command_ack',command_id:command.command_id,accepted:false,detail:'Mock'})}),10);
        }
        close(){this.readyState=3;this.onclose?.()}
      };
    });
    let mode='live',jpeg;
    await page.route('**/*',r=>{
      const url=new URL(r.request().url());
      if(leaflet && url.href.startsWith('https://unpkg.com/leaflet@1.9.4/dist/leaflet.'))
        return r.fulfill({path:leaflet+'/leaflet-1.9.4.'+url.pathname.split('.').pop()});
      if(url.origin!=='https://hp.test') return r.abort();
      const f=url.pathname.slice(1);
      if(f==='runtime-config.js')return r.fulfill({contentType:'text/javascript',
        body:'window.TERMINATOR_CONFIG={sharedMap:true,hubWebOrigin:location.origin,roverHttpsOrigin:"https://rover.test"}'});
      if(f==='api/v1/recordings/perception')return r.fulfill({json:{mode,age:30,jpeg,fps:3,latency:300,
        frame:{points:[-30,180],uv:[100,120],tracks:[{box:[40,40,120,240],id:1,misura:{distanza_m:2,laterale_m:0}}]},
        danger:{stop_simulato:true}}});
      if(f==='api/v1/recordings')return r.fulfill({json:{recordings:[{device_id:'r',filename:'a.json',title:'A',points:2}]}});
      if(f.endsWith('/mission'))return r.fulfill({json:{points:[{lat:45.0002,lon:12.0002},{lat:45.0004,lon:12.0002}]}});
      if(f==='gestione.html')return r.fulfill({path:'hub/riproduzione.html'});
      if(!f.includes('/') && fs.existsSync('hub/'+f))return r.fulfill({path:'hub/'+f});
      return r.fulfill({json:{presets:[],recordings:[],features:[]}});
    });
    await page.goto('https://hp.test/riproduzione.html');
    jpeg=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=640;c.height=480;return c.toDataURL('image/jpeg').split(',')[1]});
    const click=selector=>page.locator(selector).click();
    const emit=(state,extra={})=>page.evaluate(data=>bridge.emit(data),{state,detail:'Test',...extra});
    const last=async type=>assert.equal(await page.evaluate(()=>sent.at(-1)?.type),type);
    await page.waitForFunction(()=>window.bridge && sent.some(c=>c.type==='join_nearby'));
    await emit('stopped',{resume_available:false});
    await page.waitForSelector('#quick-pwm:enabled');
    assert.equal(await page.locator('.presets [aria-pressed=true]').innerText(),'C1');
    for(const n of [2,3,1])await click('.presets button:nth-of-type('+n+')');
    for(let i=1;i<=4;i++){
      await click('.view:nth-child('+i+')>button');
      assert.equal(await page.locator('.main-view').count(),1);
      await click('#overview');
    }
    for(const id of ['guidance-zoom-in','guidance-zoom-out','guidance-center',...(leaflet?['drive-map-center']:[]),'sensors','people','rays'])await click('#'+id);
    await page.waitForSelector('#alert-state.error');
    mode='demo';
    await page.waitForFunction(()=>document.querySelector('#camera-status').textContent==='Dati non disponibili');
    await click('#sensors');
    await page.locator('#quick-pwm').press('ArrowRight');
    assert.equal(await page.inputValue('#parameter-straight_pwm_pct'),'61');
    await page.locator('#parameter-straight_pwm_pct').press('ArrowLeft');
    assert.equal(await page.inputValue('#quick-pwm'),'60');
    await click('#parameter-lidar_centering');
    for(const id of ['drive-rec','drive-rec-all']) {
      await click('#'+id);
      await last('capture_set');
      assert.equal(await page.getAttribute('#'+id,'aria-pressed'),'true');
      await click('#'+id);
      assert.equal(await page.getAttribute('#'+id,'aria-pressed'),'false');
    }
    await page.evaluate(()=>steps.onmessage({data:JSON.stringify({type:'telemetry',motors:{driver_left_pct:51,driver_right_pct:58}})}));
    assert.equal(await page.innerText('#drive-sx'),'51%');
    assert.equal(await page.innerText('#drive-dx'),'58%');
    await page.fill('#replay-preset-name','prova');
    await Promise.all([page.waitForRequest(r=>r.method()==='PUT'),click('#replay-preset-save')]);
    for(const dir of ['forward','reverse','left','right']){
      await click('[data-drive='+dir+']');
      await last('motor_step');
      await page.waitForSelector('#replay-join:enabled');
    }
    for(const id of ['replay-join','load','quick-apply','replay-parameters-apply']){
      await click('#'+id);
      await last(id==='load'?'prepare':'join_nearby');
      await emit('ready',{validation:{points_count:2,length_m:20,entry_radius_m:5}});
      if(id==='replay-parameters-apply')break;
      await click(id==='load'?'#pad-stop':'#replay-stop');
      await last('stop');
      await emit('stopped',{resume_available:false});
    }
    await click('#replay-start');
    await last('start');
    await emit('running',{trace_recording:true});
    assert.ok(await page.isDisabled('#quick-apply'));
    assert.ok(await page.isDisabled('#quick-pwm'));
    assert.ok(await page.isDisabled('[data-drive=forward]'));
    await emit('trace_samples',{samples:[1,2,3].map(i=>({sequence:i,timestamp:1700000000+i,fix_timestamp:i,phase:'traccia',progress_m:i,
      lat:45.0002+i*.00001,lon:12.0002+(i%2?.000003:-.000003),fix_valid:true,drive:{}}))});
    await page.keyboard.press('Space');
    await last('stop');
    await emit('stopped',{resume_available:true,trace_sample_count:3});
    await click('#replay-peaks-next');
    await click('#replay-peaks-prev');
    if(leaflet) await click('#replay-peaks-list li:first-child button');
    await click('#replay-resume');
    await last('resume');
    await page.keyboard.press('Escape');
    await last('stop');
    await emit('stopped',{resume_available:true});
    for(const id of ['replay-diagnostics-download','replay-trace-download','replay-drive-download']){
      await Promise.all([page.waitForEvent('download'),click('#'+id)]);
    }
    for(const a of await page.locator('.sections a').all())await a.click();
    await page.evaluate(()=>steps.close());
    await click('#manual-connect');
    await page.evaluate(()=>bridge.emit({state:'capabilities',stationary_compass:false}));
    await click('#measure-heading');
    await last('measure');
    for(const w of [1440,768,390]){
      await page.setViewportSize({width:w,height:820});
      assert.equal(await page.evaluate(()=>document.body.scrollWidth),w);
      await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
      assert.ok(await page.evaluate(()=>document.querySelector('#replay-stop').getBoundingClientRect().top<20));
    }
    await page.goto('https://hp.test/gestione.html');
    assert.equal(await page.locator('.cockpit').count(),0);
    assert.deepEqual(errors,[]);
    console.log('OK: C1/C2/C3, controls, telemetry, exports, layouts, Gestione. Leaflet:',!!leaflet);
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
