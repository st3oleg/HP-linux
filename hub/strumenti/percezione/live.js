'use strict';
(() => {
  const get = id => document.getElementById(id);
  const photo = get('photo').getContext('2d');
  const scan = get('scan').getContext('2d');
  const ttl = 1500;
  let observer, active = false, generation = 0, request, next, expiry;
  let message = '', lastStamp, deadline;
  function report(text, event, metrics) {
    message = text;
    observer?.(text, event, metrics, document.querySelector('main').offsetHeight);
  }
  new ResizeObserver(() => report(message)).observe(document.querySelector('main'));

  function clear(text, event, metrics) {
    clearTimeout(expiry);
    get('images').hidden = true;
    get('notice').textContent = get('metrics').textContent = '';
    get('notice').className = '';
    for (const ctx of [photo,scan]) ctx.clearRect(0,0,640,480);
    report(text,event,metrics);
  }
  function pairs(list, draw) {
    if (!Array.isArray(list) || list.length % 2 || !list.every(Number.isFinite)) throw Error('format');
    for (let i=0; i<list.length; i+=2) draw(list[i], list[i+1]);
  }
  function draw(data, image, metrics) {
    const {frame:f, danger} = data;
    const lidar = !data.lidar_error && f.points?.length > 0;
    photo.drawImage(image,0,0);
    scan.clearRect(0,0,640,480);
    scan.strokeStyle = '#45647e';
    scan.fillStyle = '#b4cad8';
    scan.font = '18px system-ui';
    for (const radius of [80,160,240]) {
      scan.beginPath();
      scan.arc(320,240,radius,0,2*Math.PI);
      scan.stroke();
      scan.fillText(radius/40+' m',330,260-radius);
    }
    scan.fillText('▲',312,246);
    let nearest = Infinity;
    if (lidar) {
      scan.fillStyle = photo.fillStyle = '#5cfae1';
      pairs(f.points,(x,y) => {
        const distance = Math.hypot(x,y)/100;
        if (distance <= 0 || distance > 6) return;
        nearest = Math.min(nearest,distance);
        scan.fillRect(317+x*.4,237-y*.4,6,6);
      });
      pairs(f.uv,(x,y) => photo.fillRect(x-2,y-2,5,5));
    } else scan.fillText('LiDAR non disponibile',220,310);
    photo.font = 'bold 18px system-ui';
    for (const track of f.tracks) {
      if (!Array.isArray(track.box) || track.box.length !== 4 || !track.box.every(Number.isFinite)) throw Error('format');
      const [x,y,r,b] = track.box;
      const confirmed = track.state === 'confermata';
      const m = track.misura;
      const valid = lidar && confirmed && Number.isFinite(m?.distanza_m) && m.distanza_m > 0 &&
        Number.isFinite(m.laterale_m) && Math.abs(m.laterale_m) <= m.distanza_m;
      const label = (confirmed ? 'Persona' : 'Traccia incerta')+' #'+track.id+' · '+
        (valid ? m.distanza_m.toFixed(2)+' m' : 'distanza ignota');
      photo.strokeStyle = '#ffbe55';
      photo.lineWidth = 3;
      photo.setLineDash(confirmed ? [] : [7,5]);
      photo.strokeRect(x,y,r-x,b-y);
      const width = photo.measureText(label).width+12;
      const left = Math.max(0,Math.min(x,640-width)), top = Math.max(0,y-28);
      photo.fillStyle = '#081420';
      photo.fillRect(left,top,width,27);
      photo.fillStyle = '#ffbe55';
      photo.fillText(label,left+6,top+20);
    }
    const warning = danger.stop_simulato;
    const memory = warning && danger.solo_memoria;
    const notice = get('notice');
    notice.className = warning && !memory ? 'alert' : '';
    notice.textContent = (memory ? 'Avviso precedente in memoria' : warning ? 'Avviso del Rover · STOP simulato' :
      'Nessun avviso ricevuto') + (lidar ? '' : ' · LiDAR assente o non sincronizzato');
    get('metrics').textContent = f.tracks.length+' tracce YOLO · '+(lidar ? f.points.length/2 : 0)+' punti LiDAR'+
      (Number.isFinite(nearest) ? ' · ritorno più vicino entro 6 m: '+nearest.toFixed(2)+' m' : '')+
      ' · '+(Number.isFinite(data.fps) ? data.fps.toFixed(1) : '—')+' fps sul Rover';
    get('images').hidden = false;
    report('Via HP · richiesta '+metrics.request_ms+' ms · età stimata alla ricezione ≤ '+metrics.age_ms+' ms',
      'sample',{...metrics, tracks:f.tracks.length, points:lidar ? f.points.length/2 : 0,
        warning, memory, lidar:!!lidar, fps:Number.isFinite(data.fps) ? data.fps : null});
  }

  async function poll(id) {
    const start = performance.now();
    const controller = request = new AbortController();
    const timeout = setTimeout(() => controller.abort(),3500);
    let delay = 1000;
    try {
      const response = await fetch('/api/v1/recordings/perception', {
        method:'POST', headers:{'X-Map-Action':'read-perception'}, cache:'no-store',
        redirect:'error', signal:controller.signal
      });
      if (!response.ok) throw Error('HTTP '+response.status);
      const data = await response.json();
      if (id !== generation) return;
      const f = data.frame;
      if (data.mode !== 'live' || data.error || !Number.isFinite(data.age) || data.age < 0 ||
          !Number.isFinite(f?.t) || !Array.isArray(f.tracks) || typeof data.jpeg !== 'string' ||
          typeof data.danger?.stop_simulato !== 'boolean' || typeof data.danger.solo_memoria !== 'boolean') throw Error('format');
      // Rover age is measured at response creation. Include the full round trip conservatively.
      const limit = start + ttl - data.age;
      deadline = lastStamp === f.t ? Math.min(deadline,limit) : limit;
      lastStamp = f.t;
      if (performance.now() >= deadline) throw Error('stale');
      const image = new Image();
      image.src = 'data:image/jpeg;base64,'+data.jpeg;
      await image.decode();
      if (id !== generation) return;
      if (image.naturalWidth !== 640 || image.naturalHeight !== 480) throw Error('format');
      const now = performance.now();
      if (now >= deadline) throw Error('stale');
      draw(data,image,{request_ms:Math.ceil(now-start),age_ms:Math.ceil(ttl+now-deadline)});
      clearTimeout(expiry);
      expiry = setTimeout(() => clear('Dati scaduti · attesa del prossimo campione','expired'),deadline-performance.now());
      delay = Math.max(100,400-(now-start));
    } catch (error) {
      if (id !== generation) return;
      const ms = Math.ceil(performance.now()-start);
      const reason = controller.signal.aborted ? 'Timeout HP' : error.message === 'stale' ? 'Dati scaduti' :
        /^HTTP \d{3}$/.test(error.message) ? error.message :
        error instanceof TypeError ? 'Hub non raggiungibile' : 'Campione non valido';
      clear(reason+' · '+ms+' ms · verificare servizio live e collegamento HP–Rover','error',{reason,request_ms:ms});
    } finally {
      clearTimeout(timeout);
      if (id === generation && active) next = setTimeout(() => poll(id),delay);
    }
  }

  window.perception = {
    observe(fn) { observer = fn; },
    enable(value) {
      if (active === value) return;
      active = value;
      generation++;
      clearTimeout(next);
      request?.abort();
      clear(active ? 'Attesa del primo campione…' : 'Percezione sospesa',active ? 'start' : 'stop');
      if (active) poll(generation);
    }
  };
})();
