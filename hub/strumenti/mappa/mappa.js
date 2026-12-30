'use strict';
const notice = document.getElementById('notice');
if (!window.L) {
  notice.textContent = 'Mappa non disponibile · verifica la connessione';
} else if (window.parent === window) {
  notice.textContent = 'Apri Prova C1 per ricevere i dati del Rover';
} else {
  startMap();
}

function startMap() {
  let followRover = true;
  let roverMarker, roverMarkerTimer, geoRoute, recordedTraceSection;
  const geoMap = L.map('geo-map', {scrollWheelZoom: true}).setView([45.9055, 12.438], 18);
  geoMap.attributionControl?.setPosition('bottomleft');
  geoMap.on('dragstart', () => { followRover = false; });
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxNativeZoom: 18, maxZoom: 22, attribution: 'Tiles © Esri',
  }).addTo(geoMap);

  const fenceLayers = L.featureGroup().addTo(geoMap);
  const approach = L.featureGroup().addTo(geoMap);
  const peaks = L.featureGroup().addTo(geoMap);
  const recordedTraceLayer = L.featureGroup().addTo(geoMap);
  const recordedTraceStyle = {color:'#e879f9', weight:3, interactive:false};
  new ResizeObserver(() => geoMap.invalidateSize({debounceMoveend:true})).observe(document.getElementById('geo-map'));

  function center() {
    if (geoRoute) {
      const bounds = geoRoute.getBounds();
      const recordedBounds = recordedTraceLayer?.getBounds();
      if (recordedBounds?.isValid()) bounds.extend(recordedBounds);
      if (roverMarker) bounds.extend(roverMarker.getLatLng());
      geoMap.fitBounds(bounds.pad(0.25), {maxZoom: 19});
    } else {
      followRover = true;
      if (roverMarker) geoMap.setView(roverMarker.getLatLng(), 19);
      else if (fenceLayers.getBounds().isValid()) geoMap.fitBounds(fenceLayers.getBounds().pad(0.2), {maxZoom:19});
    }
  }

  function showRover(data) {
    clearTimeout(roverMarkerTimer);
    if (!data || data.expires <= Date.now()) {
      roverMarker?.remove();
      roverMarker = null;
      return;
    }
    const {position, heading} = data;
    if (followRover && !geoRoute) geoMap.panTo(position, {animate: false});
    if (roverMarker) roverMarker.setLatLng(position);
    else {
      const icon = L.divIcon({
        className: 'replay-rover-marker',
        html: '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">'
          + '<circle class="replay-rover-dot" cx="12" cy="12" r="5"/>'
          + '<path class="replay-rover-arrow" d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      roverMarker = L.marker(position, {icon, title: 'Posizione Rover', pmIgnore: true, interactive: false}).addTo(geoMap);
    }
    const validHeading = Number.isFinite(heading) && heading >= 0 && heading < 360;
    const element = roverMarker.getElement();
    element.classList.toggle('has-heading', validHeading);
    element.firstElementChild.style.transform = validHeading ? 'rotate(' + heading + 'deg)' : '';
    roverMarkerTimer = setTimeout(() => showRover(null), data.expires - Date.now());
  }

  function drawRoute(latlngs) {
    geoRoute?.remove();
    geoRoute = null;
    if (latlngs.length) {
      geoRoute = L.featureGroup([
        L.polyline(latlngs, {color: '#38bdf8', weight: 4, pmIgnore: true}),
        L.circleMarker(latlngs[0], {radius: 6, color: '#22c55e', fillOpacity: 1, pmIgnore: true}),
        L.circleMarker(latlngs[latlngs.length - 1], {radius: 6, color: '#f43f5e', fillOpacity: 1, pmIgnore: true}),
      ]).addTo(geoMap);
    }
    center();
  }

  function appendPoint({position, start}) {
    if (start || !recordedTraceSection) {
      const marker = L.circleMarker(position, {...recordedTraceStyle, radius: 3, fillOpacity: 1});
      recordedTraceLayer.addLayer(marker);
      recordedTraceSection = {position, marker, line: null};
    } else {
      if (recordedTraceSection.line) recordedTraceSection.line.addLatLng(position);
      else {
        recordedTraceLayer.removeLayer(recordedTraceSection.marker);
        const line = L.polyline([recordedTraceSection.position, position], recordedTraceStyle);
        recordedTraceLayer.addLayer(line);
        recordedTraceSection.line = line;
      }
    }
  }

  function update({kind, value}) {
    switch (kind) {
      case 'rover': showRover(value); break;
      case 'route': drawRoute(value); break;
      case 'fence':
        fenceLayers.clearLayers();
        if (value) L.geoJSON(value, {style:{color:'#f59e0b',weight:4,fillOpacity:0.15}}).addTo(fenceLayers);
        if (!geoRoute && !roverMarker) center();
        break;
      case 'approach':
        approach.clearLayers();
        if (value) L.polyline(value, {color:'#f59e0b',dashArray:'6 6'}).addTo(approach);
        break;
      case 'trail':
        recordedTraceLayer.clearLayers();
        recordedTraceSection = null;
        value.forEach(appendPoint);
        break;
      case 'point': appendPoint(value); break;
      case 'peaks':
        peaks.clearLayers();
        for (const {position, label} of value) {
          L.circleMarker(position, {radius:5,color:'#431407',weight:1.5,fillColor:'#fb923c',fillOpacity:1})
            .bindTooltip(label).addTo(peaks);
        }
        peaks.getLayers()[0]?.bringToFront();
        break;
      case 'peak': {
        const marker = peaks.getLayers()[value];
        if (marker) {
          geoMap.panTo(marker.getLatLng());
          marker.openTooltip();
        }
        break;
      }
      case 'center': center(); break;
    }
  }
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== 'c1-map') return;
    notice.hidden = true;
    update(event.data);
  });
  window.parent.postMessage({type:'c1-map-ready'}, location.origin);
}
