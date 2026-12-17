# Hub dispositivi

L'HP Ubuntu ospita le pagine web e i dati condivisi. Sul Lenovo apri [Hub dispositivi](https://stefano-hp-notebook.taildc6798.ts.net/). Sull'HP puoi aprire la dashboard anche su `http://127.0.0.1:8090/`. La plancia usa l'origine HTTPS dell'HP anche quando la dashboard è stata aperta dal collegamento locale.

## Pagine e dati

| Voce | Indirizzo sull'HP | Funzione |
| --- | --- | --- |
| Hub dispositivi | `/` | Stato di HP, Rover e Base. Apertura di Autopilota con avvio su richiesta. |
| Mappa Live | `/index.html` | Posizione del Rover e della Base, FIX, satelliti, RTCM, coordinate e perimetri. |
| Impostazioni widget | `/impostazioni_widgets.html` | Visibilità dei widget condivisa tra browser. |
| Analisi Scatter | `/scatter_analysis.html` | Campioni GNSS live e storico degli ultimi 15 minuti. |
| Vigneto | `/vigneto.html` | Rilievo del vigneto e anteprima dei filari. |
| Registrazioni | `/registrazioni.html` | Consultazione, download e sincronizzazione delle missioni. |
| Gestione | `/gestione.html` | Scelta, modifica ed eliminazione delle tracce, gestione geofence e conferma della coppia per Riproduzione. |
| Riproduzione | `/riproduzione.html` | Quattro riquadri ridimensionabili per mappa con prua, Vista di guida, comandi motori e guida supervisionata. |
| Autopilota | `/autopilota.html` | Teleoperazione con WebRTC sulla USB principale, snapshot secondari e salvataggio delle missioni. |

Il vecchio indirizzo HP `/missioni.html` reindirizza a Registrazioni. I segnalibri di Vigneto devono usare `/vigneto.html`. Il server locale del PC continua a generare i mondi Webots dai rilievi esportati. Le pagine Camera singole restano strumenti di prova sul Rover. La vecchia plancia del Rover rimane disponibile finché il collaudo della plancia HP è completo.

PostgreSQL conserva gli eventi nel volume Docker `pgdata`. Il volume `mapdata` conserva perimetri, preferenze dei widget e missioni condivise. Conserva questi volumi e la configurazione locale `hub/.env` quando ricostruisci l'Hub. I commit Git contengono il software. I dati nei volumi e le credenziali richiedono backup separati.

## Collegamenti tra i dispositivi

- Il pulsante **Apri la pagina del Rover** fa verificare all'HP `HEAD /healthz` sul Rover. La connessione alla porta 8080 attiva `terminator-rover.socket`. Dopo la risposta HTTP 200, il browser apre Autopilota sull'HP.
- Il browser del Lenovo raggiunge direttamente il Rover per WebSocket, telemetria di guida e video. Tailscale Serve offre `/ws`, `/video/csi`, `/video/usb1` e `/video/usb2`. Il WebSocket della plancia usa `wss://` e accetta l'origine HTTPS configurata dell'HP. L'HP ospita l'interfaccia. Il Rover mantiene controllo, watchdog e arresto a bordo.
- La Mappa sull'HP legge `/api/map/telemetry` sul Rover e indica la fonte del dato. Se la richiesta non riesce, può mostrare l'ultimo campione archiviato. Il Rover calcola l'età del fix. Il pallino del Rover passa davanti al marcatore dell'antenna nelle sovrapposizioni. Il collettore Base fornisce la sua posizione di riferimento. Le correzioni RTCM seguono il collegamento diretto Base–Rover.
- In **Analisi Scatter → Avvia**, il Rover raccoglie al massimo un campione valido per secondo GNSS. Tiene in memoria gli ultimi 900 campioni e l'HP può recuperare quelli arretrati dopo un ritardo. **Ultimi 15 minuti** legge lo storico degli eventi HP, normalmente a intervalli di 10 secondi. Per la Base al momento arriva la sola posizione di riferimento.
- I perimetri condivisi servono a mappa e preparazione delle tracce. **Valida con la posizione attuale del Rover** verifica geometria e posa a bordo e restituisce un'anteprima. L'operazione lascia la guida sotto controllo manuale.
- **Riproduzione** usa una connessione diretta tra browser e Rover. Le spunte riportano collegamento, posizione, traccia e margine, geofence, profilo, RTK FIX, RTCM, prua WT9011DCL e ingresso. Il Rover verifica la posa con due FIX a motori fermi. La corsa parte con **Avvia riproduzione**, va in pausa con **Spazio** e si arresta con **STOP** o **Esc**. La **Vista di guida** mostra la geometria e la curvatura calcolate a bordo. [Procedura dalla pagina HP](../README_HP-linux.md#riproduzione)

Per importare vecchi perimetri dal browser, apri la copia precedente con `?locale=1` sullo stesso indirizzo e nello stesso browser in cui erano salvati. Usa **Esporta**, poi **Importa su HP** dalla Mappa Live condivisa. L'importazione salta le geometrie identiche. L'index di riserva sul Rover resta disponibile con `?locale=1`.

## Come leggere Analisi Scatter

Sull'HP la pagina mostra i grafici del Rover. Il riquadro **Come leggere questa diagnostica** compare a destra su schermi larghi e sotto su schermi piccoli. La Base fornisce la posizione di riferimento, quindi sull'HP non compare un grafico Base. La copia diretta sul Rover può ancora mostrare il pannello Base se riceve campioni GNSS con timestamp.

- Il **grafico a dispersione** mostra i campioni rispetto alla loro posizione media, lungo gli assi est–ovest e nord–sud.
- L'**istogramma radiale** conta i campioni in base alla distanza dal centro. La larghezza di ogni bin è il raggio selezionato diviso 30. Con un raggio di 15 cm, ogni bin misura 5 mm.
- Il **CEP (50%)** è il raggio mediano delle distanze dal centro. Il **2DRMS** è due volte la radice della media delle distanze al quadrato. È sensibile ai campioni lontani e non corrisponde necessariamente al raggio che contiene il 95% della serie.

Queste metriche descrivono la dispersione rispetto alla media dei campioni. Per valutare l'accuratezza assoluta serve una posizione di riferimento nota. Le coordinate del Rover sono arrotondate a sette decimali, pari a circa 11 mm nord–sud e 8 mm est–ovest alla latitudine del vigneto. La larghezza dei bin è una scelta grafica e non indica la minima distanza rilevabile.

## Aggiornamento e collaudo

I due repository usano `main` dopo il fast-forward da `hp-unico-server-web`. Esegui i push dal PC. Sul Rover e sull'HP usa il pull.

**Sul Rover fermo**, aggiorna il checkout persistente. Verifica con `findmnt -T /home/terminator/Documents -o TARGET,SOURCE,FSTYPE,OPTIONS`. Con `overlayroot` attivo, le scritture nello strato temporaneo possono sparire al riavvio.

```bash
cd /home/terminator/Documents
git fetch origin
git switch main
git pull --ff-only origin main
git log -1 --oneline
```

Se è cambiata l'unità socket, installala nel filesystem persistente e ricarica systemd. Le istruzioni per i due indirizzi in ascolto, Tailscale Serve e le credenziali sono nella [guida Rover](registrare-rover.md).

```bash
sudo install -m 644 deploy/systemd/terminator-rover.socket /etc/systemd/system/
sudo systemctl daemon-reload
```

L'unità socket usa `FreeBind=yes` per poter aprire l'indirizzo Tailscale durante il boot. La dipendenza di ordinamento `After=tailscaled.service` è stata rimossa. Se `systemctl` restituisce `not-found` dopo il riavvio, verifica che i file e il link di abilitazione in `/etc/systemd/system/sockets.target.wants/` siano nel filesystem persistente. Il pull scarica i sorgenti delle unità. L'installazione e l'abilitazione sono operazioni sul Raspberry.

**Sull'HP Ubuntu**, configura `HUB_ROVER_HTTPS_ORIGIN=https://terminator.taildc6798.ts.net` in `hub/.env` per questa installazione. Tieni password e token fuori da Git e dai log. Poi aggiorna e ricostruisci:

```bash
cd "$HOME/HP-linux"
git fetch origin
git switch main
git pull --ff-only origin main
git log -1 --oneline
bash hub/start-hub.sh
curl -fsS http://127.0.0.1:8090/healthz
```

Per verificare che la ricostruzione abbia incluso l'interfaccia, il worker di supervisione e il modello della Vista di guida, controlla le rotte HTTP dal terminale HP.

```bash
for asset in riproduzione.html riproduzione.js replay-control-worker.js replay-lap-area.js guidance-view.js guidance-chassis.json; do
  curl -fsS -o /dev/null "http://127.0.0.1:8090/$asset" || break
  printf '%s OK\n' "$asset"
done
```

Il profilo e il controllore web si aggiornano dal repository Rover. L'import di `modules.web_replay` va verificato sul Raspberry prima del riavvio del servizio. [Aggiornare e verificare il Raspberry](https://github.com/st3oleg/boyz-terminator/blob/main/docs/riproduzione-traccia.md#aggiornare-e-verificare-il-raspberry)

Dopo il riavvio del Rover, verifica che il socket sia `active (listening)` prima di aprire la plancia. Esegui `sudo ss -ltnp 'sport = :8080'` per controllare `100.73.187.83:8080` e `127.0.0.1:8080`. Controlla i quattro percorsi con `sudo tailscale serve status`.

Per una prova locale di attivazione, usa `bash deploy/systemd/test-rover-socket.sh` prima di qualsiasi richiesta al Rover. Il test avvia il servizio tramite `/healthz`. Per provare l'avvio a freddo dall'Hub, usa invece **Apri la pagina del Rover** come prima richiesta.

## Missioni e ripristino

Autopilota salva prioritariamente su HP. Se manca una ricevuta entro 15 secondi, il Rover salva localmente e la plancia avvisa l'operatore. Con la protezione dalla scrittura attiva, imposta `ROVER_MISSIONS_DIR` su un percorso scrivibile persistente per conservare anche i salvataggi di emergenza. **Sincronizza nuove missioni** resta disponibile in Registrazioni.

Per migrare i file storici esegui sul Rover, a registrazione ferma e sul filesystem persistente:

```bash
cd /home/terminator/Documents
(
  set -a
  . "$HOME/.config/terminator/rover-01.env" &&
  python3 -m tools.migrate_missions
)
```

Prima controlla i file nell'archivio HP. Ripeti il blocco aggiungendo `--move` solo dopo la verifica di tutte le copie. Il comando confronta le ricevute con il checksum e sposta i file confermati in `missions-migrate-backup`. In questa installazione sono state confermate e spostate 10 missioni.

## Diagnosi rapida

| Sintomo | Controllo |
| --- | --- |
| Rover con porta chiusa | Sul Rover controlla `systemctl status terminator-rover.socket --no-pager -l` e il log del boot con `sudo journalctl -b -u terminator-rover.socket --no-pager`. |
| Stato FIX diverso fra plancia e mappa | Sull'HP confronta `curl -fsS http://100.73.187.83:8080/api/map/telemetry` e `curl -fsS http://127.0.0.1:8090/api/v1/map/state`. Cerca `source: live`, `rtk_status` e l'età del fix. |
| Plancia HP offline o video assente | Verifica l'origine HTTPS configurata, le route Serve sul Rover e i due indirizzi della porta 8080. Controlla separatamente la presenza delle camere collegate. |
| Riproduzione bloccata o arrestata | Leggi il requisito evidenziato e **Motivo blocco**. Sul Raspberry cerca `[REPLAY]` nel journal di `terminator-rover.service` per vedere motivi di arresto, età dei sensori o tempi della risposta del browser. |
| Comandi manuali ricevuti e motori fermi | Verifica lo stato della sicura fisica dei motori. In `automatico.html` verifica anche che il Rover abbia confermato il rilascio della trazione. |
| Uplink Base HTTP 401 | Verifica le credenziali dell'invio Rover → Base. L'uplink alla Base e la telemetria diretta della mappa HP sono collegamenti distinti. |

## Punto di ripresa per la web app

**3 dicembre 2026, mattina.** La base frontend è il commit `f1ac491`. Il prototipo autonomo `hub/HeroProva.html` è nel [ramo di backup](https://github.com/st3oleg/HP-linux/blob/backup/2026-12-02-web-app/hub/HeroProva.html). Usa telemetria simulata. Le pagine operative usano i dati dell'Hub e del Rover.

| Funzione | Codice di partenza |
| --- | --- |
| Accesso dalla Mappa Live | `hub/index.html` apre **Gestione**. |
| Gestione e Riproduzione | `hub/recordings.py` serve entrambe le route con `hub/riproduzione.html`. `hub/riproduzione.js` seleziona il flusso in base alla route e consegna missione e geofence tramite `sessionStorage` nella stessa scheda. |
| Vista di guida e plancia | `hub/guidance-view.js` disegna traiettoria locale e direzione comandata. La mappa è in alto a sinistra, il Radiocomando con WASD e PWM effettivo è in alto a destra, la Vista di guida 3D è in basso a sinistra e i controlli scorrevoli sono in basso a destra. I divisori sono trascinabili. Mappa e Vista di guida hanno zoom con rotella e pulsanti **Centra** indipendenti. |
| Guida e diagnostica | Il Rover usa il protocollo WebSocket `terminator-replay-v3`. I segnali a bordo determinano le spunte, il motivo di blocco e la disponibilità dei comandi. L'Hub serve l'interfaccia e archivia missioni e perimetri. |

Per il collaudo della nuova web app, verifica prima con un Rover simulato il passaggio Gestione → Riproduzione, la modifica e il salvataggio della missione, i quattro riquadri, i due zoom e gli stati di attesa, pronto, pausa, ripresa, arresto e collegamento interrotto. Con il cursore in un campo di testo, verifica che WASD lasci scrivere. Verifica poi con i dispositivi la catena HTTPS e i flussi GNSS/RTCM. Usa i log di riproduzione e i dati Scatter per confrontare direzione comandata e traiettoria effettiva.

L'archivio PostgreSQL e i dati `mapdata` stanno nei volumi dell'HP. Le missioni, i log di corsa, le configurazioni e le credenziali locali richiedono un salvataggio dedicato sul dispositivo. I commit Git conservano i sorgenti e la documentazione.

[Codice 0 e note Rover](https://github.com/st3oleg/boyz-terminator/blob/main/docs/codice-0-inizio-dicembre.md#punto-di-ripresa-per-il-3-dicembre-2026) · [Guida Antenna](https://github.com/st3oleg/boyz-antenna/blob/main/README.md)

## Stato delle verifiche

Il **2 dicembre 2026, nel pomeriggio**, l'operatore ha riportato il primo giro ad anello chiuso all'incirca con Riproduzione dall'HP. [Codice 0 di inizio dicembre](https://github.com/st3oleg/boyz-terminator/blob/main/docs/codice-0-inizio-dicembre.md)

Sono stati osservati il socket del Rover in ascolto dopo il riavvio, l'attivazione tramite `/healthz` con HTTP 200 e la migrazione delle 10 missioni. La raccolta Scatter, l'ordine dei marcatori e le rotte della plancia sono stati verificati in locale con dati simulati o controlli del codice. Resta da confermare sui dispositivi il collaudo congiunto della plancia HTTPS, dei video disponibili, della disconnessione con arresto e della raccolta Scatter. A Rover fermo e con GNSS valido continuo, una prova live di 30 secondi deve produrre circa 30 campioni. La rimozione delle pagine legacy del Rover resta successiva al collaudo.

## Video di Autopilota

### Autopilota pre-Plancia

**Promemoria del 16 dicembre 2026 — Ristudiare questa versione quando si riprenderà l’indagine sui cali di potenza.** Secondo l’operatore, Autopilota funzionava molto bene e i salti di potenza erano rari. Usare come riferimento la coppia di commit con messaggio `Ripristina main allo stato pre-Plancia`.

| Repository | Commit di riferimento | Ora italiana | Cartella sul dispositivo |
| --- | --- | --- | --- |
| Rover | [`8436116`](https://github.com/st3oleg/boyz-terminator/commit/8436116) | 15:16:36 | `/home/terminator/Documents` |
| HP | [`c402bc5`](https://github.com/st3oleg/HP-linux/commit/c402bc5) | 15:16:37 | `~/HP-linux` |

Il terminale del Raspberry confermava `8436116`. Per l’HP, `c402bc5` era il riferimento su GitHub e sul PC locale. La revisione installata sull’HP non è stata verificata direttamente in quella prova.

Per il confronto futuro, partire dal video MJPEG con acquisizione USB predefinita a 640×480 e 4 fps. Nella versione WebRTC successiva, aprire `?video=mjpeg` cambia il trasporto ma lascia invariata la frequenza di acquisizione. Confrontare le due versioni a parità di terreno, carico e stato della batteria, annotando frequenza e durata dei cali. Il riscontro iniziale è qualitativo e la causa resta da accertare.

Per rileggere il codice storico senza cambiare la versione in uso, eseguire `git show 8436116:telemetry_server.py` nel repository Rover e `git show c402bc5:hub/autopilota.html` nel repository HP. Un pull di `main` segue gli aggiornamenti successivi.

### 16 dicembre 2026 — Risolta la dipendenza della guida dalla freschezza video in Autopilota

Con HP `1e1bd35` e Rover `69a636e`, Autopilota usa WebRTC senza importare il radiocomando sperimentale. Solo nella pagina Prova video WebRTC un fotogramma vecchio di almeno 1 secondo può provocare il rilascio del comando attivo. Autopilota mantiene STOP e la supervisione del collegamento di guida. La prova dell’operatore ha confermato una marcia molto più regolare. Restano brevi cali occasionali da diagnosticare. La causa del saltellamento precedente non è stata isolata.

Il browser contatta MediaMTX sul Rover via HTTPS 8443 (WHEP) e UDP 8189. Servono entrambi i percorsi usb1 e usb2. Ricostruisci l’immagine HP con lo script autopilota-video.js. Il player riceve soltanto video e non apre il radiocomando della pagina di prova. Il canale /ws resta quello di Autopilota. Un errore del video ritenta solo la sessione video. Se l’immagine si blocca il comando di marcia può restare attivo. Non dedurre lo stato dei motori dall’immagine.

Per controllare FPS, stima di latenza e telemetria nella console del browser apri `/autopilota.html?diagnostica=1`. Per usare il trasporto precedente apri `/autopilota.html?video=mjpeg` a veicolo fermo. L’acquisizione delle webcam si configura sul Rover. Il browser senza supporto WebRTC o requestVideoFrameCallback usa MJPEG. La CSI resta MJPEG.

### Registro passivo della trazione

Apri Autopilota con `?diagnostica=1` nella sola scheda di guida. La dicitura **Log locale** indica che il browser conserva gli ultimi 6.000 eventi in memoria. La raccolta usa il WebSocket e le statistiche video già presenti. Non invia richieste aggiuntive al Raspberry e non registra immagini o coordinate.

Premi **Segna calo** appena percepisci un’anomalia, se puoi farlo in sicurezza. Il marcatore indica il momento del clic. Per l’analisi considera anche i secondi precedenti. A Rover fermo premi **Scarica JSON** prima di ricaricare o chiudere la scheda. Il download conserva il registro in memoria fino al ricambio degli eventi. Il campo `discarded` conta gli eventi già sovrascritti.

Nel file, `ms` è il tempo monotono in millisecondi dall’avvio del registro sul browser. `rover_ms` è l’ora del Raspberry in millisecondi Unix. Confronta gli intervalli sullo stesso orologio. I campioni `sample` riportano le coppie [SX, DX] prima e dopo trim, rampa e uscita software. `requested_us` è la durata richiesta degli impulsi. `heartbeat_sent` attesta solo l’invio lato browser. Gli eventi `command`, `ack`, `turn`, `ws_close`, `webrtc` e `video` aiutano a ricostruire la sequenza attorno a ogni `marker`.

La telemetria a circa 5 Hz può perdere cali brevi. Il ritardo `loop_delay_ms` riguarda il risveglio della telemetria, non misura l’utilizzo CPU. Il log non misura il PWM fisico né la potenza elettrica.

Verifica offline con `node --test tests/autopilota-video.test.cjs`. Il browser, la rete e i fotogrammi sono simulati.

## Registrare una corsa da Riproduzione

Collega il Rover. Sotto **Scarica traccia percorsa** e **Scarica dati guida (CSV)** scegli una sola modalità.

- **Registra traccia + LiDAR + USB 1** richiede la capacità `media_recording`. Salva FIX validi distinti, video e LiDAR.
- **Registra tutto** richiede anche `full_recording`. Aggiunge il registro di guida a bordo con la traccia di riferimento, i PWM, la velocità GPS e lo stato RTCM. Collega i file automatici di GPS RTK, IMU, raggi LiDAR e scostamenti tramite `full_recording.sensor_id`.

A guida ferma il comando prepara la cattura alla partenza. In marcia acquisisce da quel momento. Controlla che i contatori aumentino. Se il quarto pulsante rimane disabilitato dopo il collegamento, verifica la versione del Rover. Prima di chiudere la pagina esporta anche il JSONL, il CSV e il registro errori locali.

**Termina registrazione** chiude video, LiDAR allegato e l'eventuale registro guida. Scostamenti e sensori automatici continuano fino a pausa, STOP o fine corsa. Attendi l'esito e riattiva la modalità prima della ripresa. Dopo una riconnessione possono esserci più file. Copia dal Raspberry anche `missions/scostamenti/` e l'intera cartella `missions/media/<id>/`. Il CSV distingue `OK` da `OK interpolato`. La stima temporale riguarda solo il registro. I campioni persi durante il trasferimento restano mancanti.

In **Registrazioni** sincronizza le nuove missioni e seleziona `Riproduzione_AAAA-MM-GG_HH-MM-SS_<id>.json`. La data e l'ora sono quelle di inizio registrazione in Italia. Il suffisso distingue le sessioni avviate nello stesso secondo. Scarica subito anche video e LiDAR dal Raspberry. Sincronizzare il JSON non mette al sicuro gli allegati presenti sull'overlay temporaneo. Verifica prima della prova che USB 1 inquadri la direzione voluta e che la diagnostica LiDAR sia chiusa. La registrazione è passiva, senza riconoscimento o arresto ostacoli. Per riprendere le orme usa un percorso sgombro. Tieni le persone fuori dalla traiettoria e posiziona o recupera il manichino solo a trazione disabilitata.

### Telemetro dal vivo

Il link **Telemetro LiDAR** nella barra di Riproduzione apre in una nuova scheda `/telemetro.html` sul Rover configurato in HUB_ROVER_HTTPS_ORIGIN. Il Raspberry deve includere la fase 7.3.2. La pagina è indipendente dai comandi e si può usare a Rover fermo senza avviare Riproduzione. Chiudi la vecchia diagnostica sulla porta 8085. [Istruzioni e limiti](https://github.com/st3oleg/boyz-terminator/blob/main/docs/telemetro-lidar.md).
