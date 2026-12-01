# Hub Terminator per HP Linux

Per architettura, mappa delle pagine, aggiornamento e diagnosi, apri la [guida Hub dispositivi](docs/hub-dispositivi.md).

Questo repository contiene l'API, PostgreSQL e la dashboard per l'HP con Ubuntu. Per installare e collaudare l'hub con Rover e Base simulati, segui la [guida della fase 2](docs/fase-2-hub-ubuntu.md).

Per acquisire dati reali, segui la [guida per collegare la Base RTK](docs/collegare-base.md).

L'hub può [registrare un Rover e avviarne il servizio su richiesta](docs/registrare-rover.md#avvio-su-richiesta). Il pulsante **Apri la pagina del Rover** verifica `/healthz` sul Rover e apre Autopilota sull’HP quando Tailscale Serve è configurato.

Per aggiornare un'installazione esistente, esegui questi comandi dalla radice del repository sull'HP.

```bash
git switch main
git pull --ff-only origin main
bash hub/start-hub.sh
```

Per creare l'icona **Avvia Hub Terminator** sul Desktop di Ubuntu, esegui una volta `bash hub/start-hub.sh --install-desktop` e abilita **Consenti avvio** dal menu dell'icona, se richiesto. L'icona usa la configurazione locale, mostra l'esito nel terminale e apre la dashboard in Firefox quando l'hub risponde.

La dashboard mostra **HP Ubuntu · Online** quando il servizio web risponde e riesce a leggere PostgreSQL. Se l'HP o il servizio è spento, la pagina non è raggiungibile. Per cambiare il nome della scheda, imposta `HUB_DISPLAY_NAME` nel file locale `hub/.env`.

La configurazione locale in `hub/.env` resta sull'HP. PostgreSQL conserva gli eventi nel volume Docker `pgdata`.

## Mappa condivisa

Il pulsante **Mappa** apre `/index.html` sull'HP. I perimetri e le preferenze di visibilità dei widget sono salvati nel volume Docker `mapdata`. La Mappa legge la telemetria direttamente dal Rover registrato e usa i campioni archiviati se la richiesta fallisce. La consultazione può attivare il servizio Rover tramite il socket systemd. I dati della Base arrivano dal collettore dell'Hub. Le pagine operative del Rover restano accessibili tramite i loro indirizzi diretti. I perimetri della mappa condivisa sono per la visualizzazione e non sono inviati al Rover come geofence operativo.

Per aprire la mappa HP anche dall'index di Windows, imposta `hubMapUrl` nel suo `runtime-config.js` con l'URL HTTPS della dashboard restituito da `tailscale serve status`. Sul Rover, dopo aver aggiornato il software, viene riutilizzato `ROVER_HUB_URL` se già configurato. Altrimenti imposta `ROVER_MAP_HUB_URL` con lo stesso indirizzo HTTPS nel servizio del Rover. Se HP non risponde, l'index di partenza usa il suo archivio locale e la sua fonte di telemetria configurata. Per un file aperto direttamente su Windows, imposta anche `apiBaseUrl` per la Base oppure `roverWsUrl` con il WebSocket del Rover. Aggiungi `?locale=1` all'URL dell'index di partenza per aprire direttamente la copia locale.

Per recuperare perimetri già disegnati, apri l'index con `?locale=1` nello stesso browser e allo stesso indirizzo usati in precedenza. Premi **Esporta**, poi apri la mappa dall'Hub e usa **Importa su HP**. L'importazione aggiunge i poligoni e salta quelli con geometria identica. Ripeti dagli altri browser o indirizzi che contengono perimetri da conservare.

Le copie `hub/index.html` e `hub/impostazioni_widgets.html` permettono di installare l'Hub in autonomia. Quando modifichi queste pagine nella cartella `static` del Rover, aggiorna anche le copie nell'Hub prima di ricostruire l'immagine.

## Analisi Scatter

Dalla Mappa Live, apri **Analisi Scatter**. **Avvia** raccoglie direttamente dal Rover un campione valido per secondo GNSS, fino a 1 Hz. Il Rover tiene in memoria gli ultimi 900 campioni. L'HP recupera i campioni arretrati dopo ritardi temporanei finché sono in memoria. **Ultimi 15 minuti** usa i campioni archiviati in PostgreSQL, ricevuti normalmente ogni 10 secondi e disponibili anche a Rover spento. Interpreta la dispersione solo quando il Rover era fermo.

Il collettore Base invia la posizione di riferimento. Per il grafico Base serve una serie di misure GNSS con timestamp di fix. La pagina servita direttamente dal Rover mantiene il WebSocket locale. Aggiorna anche `hub/scatter_analysis.html` quando cambi la copia `static/scatter_analysis.html` nel Rover.

## Vigneto e Registrazioni

**Vigneto** apre il rilievo servito dall'HP. Puoi caricare il primo poligono della Mappa Live come copia di lavoro e analizzare le tessere satellitari nel browser. Il rilievo si esporta in JSON. Per generare il mondo Webots, importa il rilievo nella pagina del server locale sul PC.

**Registrazioni** mostra l'archivio delle missioni sull'HP. Dopo aver aggiornato l'Hub e il software Rover, accendi il Rover, selezionalo e premi **Sincronizza nuove missioni**. L'Hub usa l'indirizzo del Rover configurato durante la registrazione e copia i nuovi file JSON da `missions/`. La sincronizzazione si può ripetere per aggiungere registrazioni successive. Le copie sono identificate da Rover e nome del file e rimangono disponibili nel volume Docker `mapdata`, anche a Rover spento. L'anteprima usa le coordinate registrate e il tasto **Scarica JSON** scarica la missione completa.

Quando modifichi `vigneto.html` o `vineyard.js` sul Rover, aggiorna anche le copie nella cartella `hub`.

## Riproduzione

Dalla Mappa Live, **Riproduzione** apre la pagina dell'HP. Le tracce provengono dallo stesso archivio di **Registrazioni**. Puoi importare altri file JSON fino a 5 MB. Per copiare registrazioni già salvate a bordo, usa **Sincronizza nuove missioni** in Registrazioni. Puoi disegnare, importare o scegliere un geofence e salvare un nuovo perimetro nell'archivio condiviso dell'HP. La vista della traccia archiviata e il download restano disponibili a Rover spento.

Scegli `GeofenceTOTALEprove` in **Riproduzione** per evidenziarlo in arancione anche in Mappa Live, nello stesso browser. La selezione resta dopo un ricaricamento e si cancella deselezionando il geofence. Il catalogo web conserva `MappaComandoGiusta_1795443596.json`. Le registrazioni spostate nello storico privato restano nel volume `mapdata` e si consultano da terminale.

Nel blocco **Calibra orientamento**, premi **Misura orientamento GNSS** e guida il Rover in avanti in rettilineo per dieci secondi. Poi scegli la tolleranza d'ingresso, predefinita a 3 m, e premi **Valida con la posizione attuale del Rover**. Il validatore a bordo controlla il raccordo rettilineo con una tolleranza di allineamento di 45°. La retta valida compare tratteggiata sulla mappa. Il comando esegue un'anteprima e la guida resta sotto controllo manuale.

Per le nuove acquisizioni da Autopilota, il Rover usa le credenziali già configurate per registrare le missioni sull'HP. Se manca una conferma entro 15 secondi, salva la missione nella sua cartella locale e mostra un avviso nella plancia. Il pulsante **Sincronizza nuove missioni** resta disponibile per recuperare questi file. Con `overlayroot`, imposta `ROVER_MISSIONS_DIR` su un percorso scrivibile persistente se vuoi che i salvataggi di emergenza sopravvivano al riavvio.

Per spostare le missioni storiche, usa lo strumento `python3 -m tools.migrate_missions` sul Rover con le credenziali dell'Hub esportate e la registrazione ferma. Verifica prima le copie sull'HP. Ripeti con `--move` per togliere dal catalogo attivo solo le missioni verificate e conservarne una copia di ripristino nella cartella sorella `missions-migrate-backup`. Perché lo spostamento resista al riavvio, eseguilo sul filesystem persistente.

Per usare il raccordo aggiorna sia l'HP (commit `6767e2e` o successivo) sia il Rover (commit `661167d` o successivo). Il software Rover espone `/api/map/telemetry` per la Mappa HP. Quando modifichi `riproduzione.html` o `riproduzione.js`, mantieni allineate le copie nei due repository.

## Sviluppi futuri

Aggiungere un registro degli accessi separato dalle schede dei dispositivi. Partire dagli accessi alla dashboard dell'HP e registrare l'identità disponibile, il servizio e l'ora. In seguito, raccogliere gli eventi dai servizi del Rover e delle antenne per coprire anche gli accessi diretti. Definire chi può consultare il registro e per quanto tempo conservarlo. Guida e correzioni RTCM continuano a usare i loro collegamenti diretti.
