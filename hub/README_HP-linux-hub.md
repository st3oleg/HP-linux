# hub

## Navigazione per l’IA

Per avvio del Rover e stato dei dispositivi apri [dashboard.html](dashboard.html), poi [app.py](app.py). Per la Base apri [collect_base.py](collect_base.py). Per missioni e mappe condivise segui [recordings.py](recordings.py) e [map_store.py](map_store.py). Per la riproduzione apri [riproduzione.js](riproduzione.js) e la [guida Rover](../../boyz-terminator-main/docs/riproduzione-traccia.md). Per servizi e schema PostgreSQL consulta [compose.yaml](compose.yaml) e [init.sql](init.sql).

[Indice della cartella superiore](../README_HP-linux.md).

## Prova C1 sul branch debug/c1-prova-hp

Il pulsante **Prova C1** del dashboard apre [la plancia di prova](prova-c1.html). [plancia.js](plancia.js) gestisce le viste C1, C2 e C3. [prova-c1.js](prova-c1.js) mantiene la supervisione e i comandi. [sensori-diretti.js](sensori-diretti.js) coordina il [riquadro video WebRTC](strumenti/video/index.html), il Telemetro e il registro JSON di 10 s anche nella [prova dei soli sensori](prova-sensori.html).

La [mappa RTK](strumenti/mappa/mappa.js) riceve posizione, traccia e geofence dalla plancia tramite il canale degli strumenti. Il pannello LiDAR indica durata della richiesta e ultimo problema. A guida inattiva **Ricollega LiDAR** ricarica il Telemetro. La [Vista di guida](strumenti/vista-guida/index.html) riceve i fotogrammi e lo zoom dalla plancia. Motori, telemetria, parametri ed errori hanno quattro iframe di sola lettura. A guida inattiva [Registrazione e controlli](strumenti/registrazione/index.html) usa un iframe. Durante la guida tornano i controlli originali della plancia. Il [profilo di guida](strumenti/parametri/index.html) è visualizzato in iframe quando gli strumenti sono sbloccati. La plancia conserva il modulo e la validazione. Il [riquadro manuale](strumenti/manuale/index.html) ospita i pulsanti originali. La plancia conserva comandi, protezioni e STOP principale. Il pannello facoltativo [Percezione](strumenti/percezione/index.html) mostra foto YOLO, LiDAR e avvisi tramite il ponte HP, senza comandi. WebRTC e Telemetro restano diretti. Per il collaudo delle fasi 4–11 e per intervenire su un riquadro consulta [Strumenti della plancia](strumenti/README_strumenti.md). La guida descrive i messaggi tra pagine, il collaudo, il ripristino e le fasi successive.

## Registrazione durante Riproduzione

Collega il Rover in Riproduzione. Sotto i due download scegli **Registra traccia + LiDAR + USB 1** oppure **Registra tutto**. La seconda opzione richiede un Rover che dichiari la capacità `full_recording`. La scelta prima della partenza prepara la registrazione. Durante la marcia inizia da quel momento. Nessuno dei due pulsanti avvia o arresta la trazione.

Con **Registra tutto** il Raspberry salva anche la traccia di riferimento e i campioni di guida con PWM, velocità GPS e stato delle correzioni RTCM. Il JSON della missione contiene i riferimenti ai file di scostamenti e sensori registrati automaticamente a bordo. Verifica che i contatori avanzino e attendi la conferma di salvataggio. Dopo una pausa seleziona di nuovo la modalità prima della ripresa. Per conservare anche gli export del browser scarica JSONL e CSV prima di ricaricare la pagina.

Il CSV guida espone anche `metodo_rtk`, `ritardo_scansione_ms`, `dt_imu_ms` e `intervallo_fix_ms` se disponibili. Per contare i confronti riusciti usa `confronto` e separa `OK` da `OK interpolato`. [Guida ai comandi e agli allegati](../docs/hub-dispositivi.md#registrare-una-corsa-da-riproduzione).

## Download di video e LiDAR

Nella plancia HP `autopilota.html`, premi **REC FILARE + VIDEO + LiDAR** e poi **Salva sessione**. Serve il software Rover aggiornato per registrare i tre flussi sul Raspberry.

In **Registrazioni**, **Sincronizza nuove missioni** importa il JSON delle sessioni dal Rover. Seleziona la missione per scaricare gli allegati disponibili. Il download richiede che il Rover sia online e usa la connessione già configurata tra HP e Rover. I file video e LiDAR vengono trasferiti solo quando premi il rispettivo link.

## Inventario della cartella

### File

- [.gitignore](.gitignore)
- [app.py](app.py)
- [autopilota.html](autopilota.html)
- [collect_base.py](collect_base.py)
- [compose.yaml](compose.yaml)
- [dashboard-background.png](dashboard-background.png)
- [dashboard.html](dashboard.html)
- [demo.py](demo.py)
- [device_config.py](device_config.py)
- [Dockerfile](Dockerfile)
- [Dockerfile.dockerignore](Dockerfile.dockerignore)
- [guidance-chassis.json](guidance-chassis.json)
- [guidance-view.js](guidance-view.js)
- [impostazioni_widgets.html](impostazioni_widgets.html)
- [index.html](index.html)
- [init.sql](init.sql)
- [map_store.py](map_store.py)
- [recordings.py](recordings.py)
- [registrazioni.html](registrazioni.html)
- [requirements.txt](requirements.txt)
- [riproduzione.html](riproduzione.html)
- [riproduzione.js](riproduzione.js)
- [scatter_analysis.html](scatter_analysis.html)
- [setup_base.py](setup_base.py)
- [setup_demo.py](setup_demo.py)
- [setup_rover.py](setup_rover.py)
- [start-hub.sh](start-hub.sh)
- [vigneto.html](vigneto.html)
- [vineyard.js](vineyard.js)

### Cartelle di servizio

- [__pycache__/](__pycache__/) contiene metadati o file generati localmente.
