'use strict';
window.setupCockpit = function (canControl) {
  const $ = id => document.getElementById(id);
  const board = $('drive-board');
  document.body.classList.add('cockpit');
  board.prepend($('plancia').content.cloneNode(true));
  $('drive-nav').prepend(board.querySelector('.presets'));
  $('power').append(board.querySelector('.drive-pwm'));
  const toolbar = $('drive-toolbar');
  board.prepend(toolbar);
  toolbar.prepend($('replay-start'), $('replay-resume'), $('replay-join'));
  toolbar.append($('replay-drive-status'));
  const safety = $('replay-drive').querySelector('p');
  toolbar.after(safety);
  safety.className = 'safety-note';
  $('left').prepend($('drive-motors'));
  const title = document.createElement('h2');
  title.textContent = 'Guida manuale';
  $('drive-motors-layout').prepend(title);
  const stop = $('replay-stop');
  const padStop = document.createElement('button');
  padStop.id = 'pad-stop';
  padStop.textContent = 'STOP';
  padStop.onclick = () => stop.click();
  const syncStop = () => { padStop.disabled = stop.disabled; };
  new MutationObserver(syncStop).observe(stop, {attributes:true,attributeFilter:['disabled']});
  syncStop();
  $('manual-directions').append(padStop);
  $('manual-directions').before($('manual-status'));
  $('left').append($('replay-heading-calibration'), $('replay-live-actions'), $('fence-status'));
  $('parameters-card').append($('replay-parameters'));
  $('replay-parameters').querySelector('summary').textContent = 'Profilo Rover';
  $('replay-preset').after($('replay-parameters-apply'), document.createElement('br'));
  $('right').append($('drive-controls'), $('replay-live-status'));
  $('replay-drive').querySelector('h2').textContent = 'Registrazione e controlli';

  const grid = board.querySelector('.instruments');
  const views = [...grid.children];
  views[1].append($('drive-map'));
  views[3].append($('drive-guide'));
  if (!window.L) {
    $('drive-map-center').disabled = true;
    $('drive-map').append('Mappa non disponibile · verifica la connessione');
  }
  const presets = [...document.querySelectorAll('.presets button:not(#overview)')];
  function show(view) {
    grid.classList.toggle('focus', !!view);
    views.forEach(v => v.classList.toggle('main-view', v === view));
    $('overview').hidden = !view;
  }
  function select(index) {
    presets.forEach((b,i) => b.setAttribute('aria-pressed', i === index));
    show([null, views[1], views[0]][index]);
  }
  presets.forEach((b,i) => b.onclick = () => select(i));
  $('overview').onclick = () => select(0);
  views.forEach(v => {
    let down;
    v.addEventListener('pointerdown', e => {down = [e.clientX,e.clientY];});
    const expand = () => {
      if (v.classList.contains('main-view')) select(0);
      else show(v);
    };
    v.firstElementChild.onclick = expand;
    v.addEventListener('click', e => {
      if (v.classList.contains('main-view') || e.target.closest('button,a,label,input,.leaflet-control')) return;
      if (down && Math.hypot(e.clientX-down[0], e.clientY-down[1])>5) return;
      expand();
    });
  });
  select(0);

  for (const dest of board.querySelectorAll('[data-copy]')) {
    const src = $(dest.dataset.copy);
    const copy = () => dest.textContent = src.textContent;
    new MutationObserver(copy).observe(src,{childList:true,subtree:true,characterData:true});
    copy();
  }
  const quick = $('quick-pwm');
  const apply = $('replay-parameters-apply');
  const slider = () => $('parameter-straight_pwm_pct');
  function sync() {
    const input = slider();
    quick.disabled = !input || input.disabled;
    $('quick-apply').disabled = apply.disabled || quick.disabled;
    if (input) for (const key of ['min','max','step','value']) quick[key] = input[key];
    $('quick-target').textContent = $('straight-target')?.textContent || '—';
  }
  new MutationObserver(sync).observe($('replay-parameters'), {
    childList:true,subtree:true,attributes:true,attributeFilter:['disabled']
  });
  quick.oninput = () => {
    const input = slider();
    if (input && !input.disabled) {
      input.value = quick.value;
      input.dispatchEvent(new Event('input'));
    }
    sync();
  };
  $('quick-apply').onclick = () => apply.click();
  sync();
  setupPerception($, canControl);
};

function setupPerception($, canControl) {
  const camera = $('camera').getContext('2d');
  const radar = $('radar').getContext('2d');
  const toggle = $('sensors');
  let session, expiry, current;
  toggle.disabled = !canControl;
  function clear(message) {
    current = null;
    camera.clearRect(0,0,640,480);
    radar.clearRect(0,0,520,520);
    $('alert-state').textContent = 'Nessun arresto automatico';
    $('alert-state').classList.remove('error');
    $('camera-status').textContent = $('laser-status').textContent = message;
  }
  function draw() {
    if (!current) return;
    const {image, data} = current;
    const {points,uv,tracks} = data.frame;
    camera.drawImage(image,0,0);
    radar.clearRect(0,0,520,520);
    radar.strokeStyle = '#426865';
    radar.fillStyle = '#a4bfbe';
    radar.font = '16px system-ui';
    for (let r=1;r<=6;r++) {
      radar.beginPath();
      radar.arc(260,260,40*r,0,Math.PI*2);
      radar.stroke();
      radar.fillText(r+' m',265,257-40*r);
    }
    radar.fillText('▲',252,266);
    if (!data.lidar_error) {
      radar.fillStyle = camera.fillStyle = '#64e7e1';
      for (let i=0;i<points.length;i+=2) {
        if (Math.hypot(points[i],points[i+1])<=600)
          radar.fillRect(258+points[i]*.4,258-points[i+1]*.4,4,4);
      }
      if ($('rays').checked)
        for(let i=0;i<uv.length;i+=2) camera.fillRect(uv[i],uv[i+1],4,4);
    }
    if (!$('people').checked) return;
    camera.lineWidth = 3;
    camera.font = 'bold 18px system-ui';
    for (const track of tracks) {
      const [x,y,x2,y2] = track.box;
      const m = !data.lidar_error && track.state !== 'memoria' && track.misura;
      const color = data.danger?.stop_simulato ? '#ff6767' : '#ffba62';
      camera.strokeStyle = color;
      camera.strokeRect(x,y,x2-x,y2-y);
      const label = '#' + track.id + ' ' + (m ? m.distanza_m+' m' : track.state);
      const top = Math.max(23,y);
      camera.fillStyle = '#081719';
      camera.fillRect(x,top-23,camera.measureText(label).width+10,23);
      camera.fillStyle = radar.fillStyle = color;
      camera.fillText(label,x+5,top-5);
      if (m && m.distanza_m<=6) {
        const front = Math.sqrt(Math.max(0,m.distanza_m**2-m.laterale_m**2));
        radar.fillText('◆ '+track.id,253+m.laterale_m*40,266-front*40);
      }
    }
  }
  $('rays').onchange = $('people').onchange = draw;
  async function poll(signal) {
    const start = performance.now();
    try {
      const res = await fetch('/api/v1/recordings/perception', {
        method:'POST', headers:{'X-Map-Action':'read-perception'},
        signal:AbortSignal.any([signal, AbortSignal.timeout(1400)])
      });
      if (!res.ok) throw Error();
      const data = await res.json();
      if (data.mode !== 'live' || !Number.isFinite(data.age) || data.age<0 || data.error) throw Error();
      const image = new Image();
      image.src = 'data:image/jpeg;base64,'+data.jpeg;
      await image.decode();
      if (signal.aborted) return;
      const remaining = 1500-data.age-(performance.now()-start);
      if (remaining<=0 || image.width!==640 || image.height!==480) throw Error();
      current = {data,image};
      draw();
      $('camera-status').textContent = (data.fps||0).toFixed(1)+' FPS · '+data.latency+' ms';
      $('laser-status').textContent = data.lidar_error || '6 m · '+data.frame.points.length/2+' ritorni totali';
      const alert = !!data.danger?.stop_simulato;
      $('alert-state').classList.toggle('error',alert);
      $('alert-state').textContent = alert ?
        (data.danger.solo_memoria ? 'Pericolo in memoria' : 'Pericolo rilevato') + ' · nessun arresto automatico' :
        (data.spatial?.state || 'Solo osservazione');
      clearTimeout(expiry);
      expiry = setTimeout(()=>clear('Dati scaduti'),remaining);
    } catch {
      if (!signal.aborted) clear('Dati non disponibili');
    }
    if (!signal.aborted) setTimeout(()=>{if (!signal.aborted) poll(signal);},500);
  }
  function stop() {
    session?.abort();
    session = null;
    clearTimeout(expiry);
    toggle.setAttribute('aria-pressed','false');
    toggle.textContent = 'Mostra sensori';
    clear('Vista disattivata');
  }
  toggle.onclick = () => {
    if (session) return stop();
    session = new AbortController();
    toggle.setAttribute('aria-pressed','true');
    toggle.textContent = 'Disattiva vista';
    poll(session.signal);
  };
  document.addEventListener('visibilitychange',()=>{if (document.hidden) stop();});
  window.addEventListener('pagehide',stop);
}
