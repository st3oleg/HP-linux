FROM python:3.12-slim
WORKDIR /app
COPY hub/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY hub/app.py hub/dashboard.html hub/dashboard-background.png hub/collect_base.py .
COPY schemas/hub-event-v1.schema.json ./schema.json
COPY hub/map_store.py hub/index.html hub/impostazioni_widgets.html hub/scatter_analysis.html .
COPY hub/recordings.py hub/vigneto.html hub/vineyard.js hub/registrazioni.html hub/riproduzione.html hub/riproduzione.js hub/autopilota.html hub/autopilota-video.js .
COPY hub/replay-control-worker.js hub/replay-lap-area.js .
COPY hub/prova-video-ws.html hub/prova-video-ws.js .
COPY hub/prova-video-webrtc.html hub/prova-video-webrtc.js hub/video-trial.js .
COPY hub/prova-c1.html hub/prova-c1.js hub/plancia.js hub/plancia.css hub/prova-sensori.html hub/sensori-diretti.js .
COPY hub/guidance-view.js hub/guidance-chassis.json .
COPY hub/strumenti/percezione/index.html hub/strumenti/percezione/live.js hub/strumenti/percezione/vista.css ./strumenti/percezione/
COPY hub/strumenti/manuale/index.html hub/strumenti/manuale/ponte.js hub/strumenti/manuale/comandi.css ./strumenti/manuale/
COPY hub/strumenti/parametri/index.html hub/strumenti/parametri/ponte.js hub/strumenti/parametri/profilo.css ./strumenti/parametri/
COPY hub/strumenti/registrazione/index.html hub/strumenti/registrazione/ponte.js hub/strumenti/registrazione/pannello.css ./strumenti/registrazione/
COPY hub/strumenti/telemetria/errori.html hub/strumenti/telemetria/lettura.css hub/strumenti/telemetria/lettura.js hub/strumenti/telemetria/motori.html hub/strumenti/telemetria/parametri.html hub/strumenti/telemetria/telemetria.html ./strumenti/telemetria/
COPY hub/strumenti/vista-guida/index.html hub/strumenti/vista-guida/vista.js ./strumenti/vista-guida/
COPY hub/strumenti/mappa/index.html hub/strumenti/mappa/mappa.js ./strumenti/mappa/
COPY hub/strumenti/video/index.html hub/strumenti/video/video.js ./strumenti/video/
COPY hub/strumenti/canale.js ./strumenti/
COPY hub/strumenti/lidar/telemetro.js ./strumenti/lidar/
RUN install -d -o 10001 -g 10001 -m 0750 /app/map-data
USER 10001:10001
CMD ["waitress-serve", "--listen=0.0.0.0:8080", "--max-request-body-size=5000000", "--call", "app:create_app"]
