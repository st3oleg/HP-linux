# hub

## Navigazione per l’IA

Per avvio del Rover e stato dei dispositivi apri [dashboard.html](dashboard.html), poi [app.py](app.py). Per la Base apri [collect_base.py](collect_base.py). Per missioni e mappe condivise segui [recordings.py](recordings.py) e [map_store.py](map_store.py). Per la riproduzione apri [riproduzione.js](riproduzione.js) e la [guida Rover](../../boyz-terminator-main/docs/riproduzione-traccia.md). Per servizi e schema PostgreSQL consulta [compose.yaml](compose.yaml) e [init.sql](init.sql).

[Indice della cartella superiore](../README_HP-linux.md).

## Plancia di Riproduzione

**Stato 8.29.2** · Integrazione locale in [plancia.js](plancia.js) e [plancia.css](plancia.css). Verificati in Chrome i comandi con risposte simulate, la navigazione C1/C2/C3 e la separazione da Gestione. Serve il collaudo con entrambi i dispositivi aggiornati. Vedi il [riepilogo del progetto](../../boyz-terminator-main/Visione/WEB/Stato_progetto.md) nel workspace completo.

Apri Gestione, scegli traccia e geofence e conferma. La pagina `/riproduzione.html` apre C1. C2 ingrandisce la mappa, C3 la videocamera. Seleziona un riquadro per ingrandirlo e **Indietro** per tornare a C1. Il cambio di vista conserva la sessione. I due cursori PWM modificano la stessa proposta. Premi **Applica e valida** a Rover fermo e verifica i valori confermati.

**Mostra sensori** legge USB 1 e LiDAR tramite l’HP. Richiede un unico Rover configurato e il servizio di percezione già avviato in modalità live sul Raspberry. La pagina attende almeno 500 ms tra due richieste, scarta i dati oltre 1,5 s e disattiva la vista quando la scheda viene nascosta. Gli avvisi non arrestano il Rover. **STOP** e **Esc** mantengono il comando di arresto.

Prova locale con Chrome e Playwright da HP-linux tramite `node tests/plancia.cjs`. Per includere Leaflet imposta `LEAFLET_DIR` sulla cartella che contiene `leaflet-1.9.4.js` e `leaflet-1.9.4.css`. Le risposte del Rover e i comandi motore sono simulati. Verificare su HP e Rover a macchina ferma prima della prova sul campo.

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
