# hub

## Navigazione per l’IA

Per avvio del Rover e stato dei dispositivi apri [dashboard.html](dashboard.html), poi [app.py](app.py). Per la Base apri [collect_base.py](collect_base.py). Per missioni e mappe condivise segui [recordings.py](recordings.py) e [map_store.py](map_store.py). Per la riproduzione apri [riproduzione.js](riproduzione.js) e la [guida Rover](../../boyz-terminator-main/docs/riproduzione-traccia.md). Per servizi e schema PostgreSQL consulta [compose.yaml](compose.yaml) e [init.sql](init.sql).

[Indice della cartella superiore](../README_HP-linux.md).

## Download di video e LiDAR

Nella plancia HP `plancia.html`, premi **REC FILARE + VIDEO + LiDAR** e poi **Salva sessione**. Serve il software Rover aggiornato per registrare i tre flussi sul Raspberry.

In **Registrazioni**, **Sincronizza nuove missioni** importa il JSON delle sessioni dal Rover. Seleziona la missione per scaricare gli allegati disponibili. Il download richiede che il Rover sia online e usa la connessione già configurata tra HP e Rover. I file video e LiDAR vengono trasferiti solo quando premi il rispettivo link.

## Inventario della cartella

### File

- [.gitignore](.gitignore)
- [app.py](app.py)
- [plancia.html](plancia.html)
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
- [plancia-gcs-worker.js](plancia-gcs-worker.js) gestisce WebSocket e presenza GCS per Plancia.
- [scatter_analysis.html](scatter_analysis.html)
- [setup_base.py](setup_base.py)
- [setup_demo.py](setup_demo.py)
- [setup_rover.py](setup_rover.py)
- [start-hub.sh](start-hub.sh)
- [vigneto.html](vigneto.html)
- [vineyard.js](vineyard.js)

### Cartelle di servizio

- [__pycache__/](__pycache__/) contiene metadati o file generati localmente.
