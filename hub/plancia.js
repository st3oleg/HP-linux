'use strict';
window.setupCockpit = function () {
  const $ = id => document.getElementById(id) ?? window.profileField?.(id);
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
  const sensors = setupDirectSensors();
  views[1].append($('drive-map'));
  views[3].append($('drive-guide'));
  const presets = [...document.querySelectorAll('.presets button:not(#overview)')];
  function show(view) {
    grid.classList.toggle('focus', !!view);
    views.forEach(v => v.classList.toggle('main-view', v === view));
    $('overview').hidden = !view;
    const index = [null, views[1], views[0]].indexOf(view);
    presets.forEach((button, i) => button.setAttribute('aria-pressed', i === index));
    sensors.setView(view ? ['C3', 'C2', 'LiDAR', 'Guida'][views.indexOf(view)] : 'C1');
  }
  function select(index) {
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
  // Keep the original readout visible until the instrument renders its first snapshot.
  function reading(name, fallback, ids) {
    const frame = document.createElement('iframe');
    frame.title = name;
    frame.tabIndex = -1;
    frame.inert = true;
    fallback.after(frame);
    const sources = ids.map($);
    const sendValues = send => send({values:sources.map(node => node.textContent)});
    const channel = connectInstrument(frame, new URL('/strumenti/telemetria/' + name + '.html', location.href), {
      incoming:'c1-reading-size', outgoing:'c1-reading', onLoad:sendValues,
      onMessage({height}) {
        if (!Number.isInteger(height) || height < 1 || height > 1200) return;
        frame.style.height = height + 'px';
        fallback.hidden = true;
      }
    });
    const observer = new MutationObserver(() => sendValues(channel.send));
    for (const source of sources) observer.observe(source,{childList:true,subtree:true,characterData:true});
  }
  reading('motori', $('power'), ['drive-sx','drive-dx']);
  reading('telemetria', $('ping-summary'), ['replay-ping']);
  reading('parametri', $('parameter-summary'), ['cross','clearance']);
  reading('errori', $('error-summary'), ['reason-message','reason-clock']);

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
};
