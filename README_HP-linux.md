# Hub Terminator per HP Linux

Per architettura, mappa delle pagine, aggiornamento e diagnosi, apri la [guida Hub dispositivi](docs/hub-dispositivi.md).

Questo repository contiene l'API, PostgreSQL e la dashboard per l'HP con Ubuntu. Per installare e collaudare l'hub con Rover e Base simulati, segui la [guida della fase 2](docs/fase-2-hub-ubuntu.md).

Per acquisire dati reali, segui la [guida per collegare la Base RTK](docs/collegare-base.md).

L'hub può [registrare un Rover e avviarne il servizio su richiesta](docs/registrare-rover.md#avvio-su-richiesta). Il pulsante **Apri la pagina del Rover** verifica `/healthz` sul Rover e apre Autopilota sull’HP quando Tailscale Serve è configurato.

## Aggiornare l'Hub

Puoi aggiornare l'Hub dal terminale dell'HP oppure dal Lenovo via SSH. Per collegarti dal Lenovo, entrambi i PC devono essere connessi alla stessa rete Tailscale e sull'HP deve essere attivo il servizio SSH. Apri PowerShell sul Lenovo ed esegui:

```powershell
ssh stefano@100.125.71.48
```

Se l'indirizzo cambia, recupera quello attuale sull'HP con `tailscale ip -4`. Quando compare il prompt di Ubuntu, i comandi vengono eseguiti sull'HP.

Nel terminale dell'HP o nella sessione SSH, controlla il ramo e le modifiche locali:

```bash
cd "$HOME/HP-linux" && git status --short --branch
```

Se hai modifiche locali, controllale prima di aggiornare. Quando sei pronto, scarica gli aggiornamenti di `main` già pubblicati su `origin` e ricostruisci l'Hub:

```bash
cd "$HOME/HP-linux" && git switch main && git pull --ff-only origin main && bash hub/start-hub.sh
```

La sequenza si ferma al primo errore. Lo script può chiedere la password di Ubuntu per `sudo` e controlla che l'Hub risponda su `/healthz`. Per chiudere la sessione SSH quando hai finito, usa `exit`.

Per creare l'icona **Avvia Hub Terminator** sul Desktop di Ubuntu, esegui una volta `bash hub/start-hub.sh --install-desktop` e abilita **Consenti avvio** dal menu dell'icona, se richiesto. L'icona ricostruisce l'Hub dai file già presenti sull'HP, mostra l'esito nel terminale e apre la dashboard in Firefox quando l'Hub risponde. Per scaricare una nuova versione, esegui prima `git pull --ff-only origin main`.

La dashboard mostra **HP Ubuntu · Online** quando il servizio web risponde e riesce a leggere PostgreSQL. Se l'HP o il servizio è spento, la pagina non è raggiungibile. Per cambiare il nome della scheda, imposta `HUB_DISPLAY_NAME` nel file locale `hub/.env`.

La configurazione locale in `hub/.env` resta sull'HP. PostgreSQL conserva gli eventi nel volume Docker `pgdata`.

## Mappa condivisa

Il pulsante **Mappa** apre `/index.html` sull'HP. I perimetri e le preferenze di visibilità dei widget sono salvati nel volume Docker `mapdata`. La Mappa legge la telemetria direttamente dal Rover registrato e usa i campioni archiviati se la richiesta fallisce. La consultazione può attivare il servizio Rover tramite il socket systemd. I dati della Base arrivano dal collettore dell'Hub. Le pagine operative del Rover restano accessibili tramite i loro indirizzi diretti. Per usare un perimetro della mappa come geofence operativo di una missione, confermalo in **Gestione**.

Per aprire la mappa HP anche dall'index di Windows, imposta `hubMapUrl` nel suo `runtime-config.js` con l'URL HTTPS della dashboard restituito da `tailscale serve status`. Sul Rover, dopo aver aggiornato il software, viene riutilizzato `ROVER_HUB_URL` se già configurato. Altrimenti imposta `ROVER_MAP_HUB_URL` con lo stesso indirizzo HTTPS nel servizio del Rover. Se HP non risponde, l'index di partenza usa il suo archivio locale e la sua fonte di telemetria configurata. Per un file aperto direttamente su Windows, imposta anche `apiBaseUrl` per la Base oppure `roverWsUrl` con il WebSocket del Rover. Aggiungi `?locale=1` all'URL dell'index di partenza per aprire direttamente la copia locale.

Per recuperare perimetri già disegnati, apri l'index con `?locale=1` nello stesso browser e allo stesso indirizzo usati in precedenza. Premi **Esporta**, poi apri la mappa dall'Hub e usa **Importa su HP**. L'importazione aggiunge i poligoni e salta quelli con geometria identica. Ripeti dagli altri browser o indirizzi che contengono perimetri da conservare.

Le copie `hub/index.html` e `hub/impostazioni_widgets.html` permettono di installare l'Hub in autonomia. Quando modifichi queste pagine nella cartella `static` del Rover, aggiorna anche le copie nell'Hub prima di ricostruire l'immagine.

## Analisi Scatter

Dalla Mappa Live, apri **Analisi Scatter**. **Avvia** raccoglie direttamente dal Rover un campione valido per secondo GNSS, fino a 1 Hz. Il Rover tiene in memoria gli ultimi 900 campioni. L'HP recupera i campioni arretrati dopo ritardi temporanei finché sono in memoria. **Ultimi 15 minuti** usa i campioni archiviati in PostgreSQL, ricevuti normalmente ogni 10 secondi e disponibili anche a Rover spento. Interpreta la dispersione solo quando il Rover era fermo.

Sull'HP trovi la legenda a fianco dei grafici del Rover, oppure sotto su schermi piccoli. Il collettore Base invia solo la posizione di riferimento. Per le metriche e la larghezza dei bin consulta [Come leggere Analisi Scatter](docs/hub-dispositivi.md#come-leggere-analisi-scatter). La pagina servita direttamente dal Rover mantiene il WebSocket locale. Aggiorna anche `hub/scatter_analysis.html` quando cambi la copia `static/scatter_analysis.html` nel Rover.

## Vigneto e Registrazioni

**Vigneto** apre il rilievo servito dall'HP. Puoi caricare il primo poligono della Mappa Live come copia di lavoro e analizzare le tessere satellitari nel browser. Il rilievo si esporta in JSON. Per generare il mondo Webots, importa il rilievo nella pagina del server locale sul PC.

**Registrazioni** mostra l'archivio delle missioni sull'HP. Dopo aver aggiornato l'Hub e il software Rover, accendi il Rover, selezionalo e premi **Sincronizza nuove missioni**. L'Hub usa l'indirizzo del Rover configurato durante la registrazione e copia i nuovi file JSON da `missions/`. La sincronizzazione si può ripetere per aggiungere registrazioni successive. Le copie sono identificate da Rover e nome del file e rimangono disponibili nel volume Docker `mapdata`, anche a Rover spento. L'anteprima usa le coordinate registrate e il tasto **Scarica JSON** scarica la missione completa.

Quando modifichi `vigneto.html` o `vineyard.js` sul Rover, aggiorna anche le copie nella cartella `hub`.

## Autopilota

**W/S** cambiano avanzamento e **Q/E** curvano a gradini. Le frecce replicano questi comandi. Tieni premuto **A/D** per aggiungere una curva dolce fino a 5 punti PWM per lato in versi opposti in 0,5 s. Quando rilasci, la correzione torna a zero in 0,1 s. **Spazio** o **STOP** interrompono le rampe al ricevimento del comando. Per usare i nuovi comandi aggiorna sia l'HP sia il Rover. [Comandi di guida manuale](https://github.com/st3oleg/boyz-terminator/blob/main/README_boyz-terminator-main.md#guida-manuale-in-autopilota)

## Riproduzione

Il primo giro ad anello è stato riportato il **2 dicembre 2026, nel pomeriggio**. La coppia pubblicata di riferimento è **HP `728401a`** e **Rover `38f3662`**, push delle **14:42:19 CET** successivi al resoconto. [Codice 0 di inizio dicembre](https://github.com/st3oleg/boyz-terminator/blob/main/docs/codice-0-inizio-dicembre.md)

In Riproduzione, un tocco su **WASD** o su un pulsante cambia il gradino richiesto. Il valore resta impostato al rilascio. Dopo 0,15 s dall'ultimo cambio di richiesta, il Rover applica una rampa di 0,5 s. **Spazio**, **STOP** o **Esc** portano subito i motori a zero durante la guida manuale. Il manuale si ferma anche se la scheda perde il focus o il collegamento. Con Rover e HP aggiornati, la validazione della posa avviene a motori fermi.

La **Vista di guida** affianca la mappa durante la riproduzione. Mostra il tratto attorno al Rover in azzurro e la direzione calcolata in giallo. La vista usa un modello semplificato da `webots/worlds/meshes/chassis.STL`. Quando la corsa termina, conserva l'ultimo fotogramma e il motivo dell'arresto.

Nel riquadro comandi, **Parametri di prova** si apre sotto i pulsanti di riproduzione e mostra i valori attivi e quelli da provare. Con il Rover aggiornato puoi modificare anche PWM minimo richiesto e massimo, rampa di accelerazione, margine geofence ed età massima dei dati FIX, RTCM e bussola, entro i limiti comunicati dal Rover. Puoi salvare un massimo di 30 set con nome sull'HP e richiamarli dal menu. **Applica e valida** richiede la posa a motori fermi, verifica i limiti a bordo e prepara la corsa. Per muovere il Rover premi **Avvia riproduzione** dopo la conferma. Durante la riconnessione nella stessa pagina, i campi mostrano gli ultimi valori confermati per la corsa, compresi il cursore PWM e la spunta di simulazione LiDAR. La colonna **Attivo** si aggiorna quando il Rover recupera la corsa e a ogni nuova validazione. Se il recupero fallisce, controlla i valori e premi **Applica e valida** a Rover fermo. Il registro errori riporta i valori confermati dal Rover.

Con il Rover aggiornato, **Trazione sui rettilinei** regola il PWM richiesto sui tratti diritti della Riproduzione. Il profilo offre 40–70% con fascia di ±10 punti entro i limiti del set. A 50% la fascia è 40–60%, a 70% è 60–70%. Il limite comandato sale a 0,90 m/s solo sui rettilinei idonei. I vecchi set con limite a 0,50 m/s continuano a limitarli. Verifica il valore prima di validare. Regola il cursore a Rover fermo, premi **Applica e valida** e verifica la colonna **Attivo**. Il comando effettivo dipende da sterzo, rampa e limiti di bordo. Lo slider è bloccato durante la corsa. Il valore resta escluso dai set salvati e non modifica la traccia o il profilo motori.

Per correggere una traccia selezionala e usa **Modifica traccia** sulla mappa. Con **Partenza** o **Arrivo**, **Ritaglia** rimuove la coda fino al punto cliccato e **Linea** aggiunge un segmento fino al punto scelto. Con **Entrambe le estremità**, **Ritaglia** conserva il giro tra i due passaggi all'incrocio. Per chiudere la traccia dopo il ritaglio, premi **Collega inizio-fine**. La mappa mostra il nuovo segmento dall'arrivo alla partenza. **Indietro** e **Avanti** scorrono le modifiche della bozza. **Salva copia** archivia la versione modificata con un nuovo nome. Valida la copia in **Gestione** prima di riprodurla.

Dalla Mappa Live, apri **Gestione** per scegliere una missione, modificarla o eliminarla e scegliere o salvare il geofence. Premi **Valida e vai a Riproduzione**. L’Hub verifica che il percorso stia nel perimetro salvato e invia la coppia approvata al Rover tramite il token del dispositivo. Se hai modificato la traccia o il geofence, salva prima la copia. **Torna a Gestione** permette di cambiare la selezione. Per recuperare una registrazione già salvata a bordo, usa **Sincronizza nuove missioni** in Registrazioni. Il download delle tracce è disponibile in Registrazioni anche a Rover spento.

In **Riproduzione**, il browser registra l'interruzione quando serve riprendere la traccia o cercare un nuovo aggancio. Registra anche le verifiche di ripresa e aggancio fallite. Il resoconto riporta il motivo, l'azione richiesta, i parametri della prova e i controlli falliti con misura, limite e unità quando il Rover li trasmette. Una pausa con **Spazio** richiede la ripresa e ha un elenco vuoto di controlli falliti. **Scarica registro errori** esporta lo storico della missione nel browser e azzera il contatore dei nuovi errori.

Con HP e Rover aggiornati, **Avvia riproduzione** registra in memoria GPS, ora del FIX, prua e PWM SX/DX per tutta la corsa. La mappa aggiorna in diretta il percorso in viola al ricevimento di ogni nuovo FIX valido. **Riprendi traccia** aggiunge un tratto alla stessa prova. Se fai più prove puoi selezionarle nella scheda. **Scarica traccia percorsa** salva il JSONL sul PC. La chiusura o il ricaricamento della scheda svuota le registrazioni temporanee.

**Scarica dati guida (CSV)** include PWM, velocità, limiti e confronti RTK–LiDAR diretti o interpolati. La mappa può ricevere i campioni a blocchi. Sotto i download puoi predisporre **Registra tutto** per conservare sul Rover anche il registro guida insieme a USB 1, LiDAR e traccia. [Modalità di registrazione e salvataggio prima del riavvio](docs/hub-dispositivi.md#registrare-una-corsa-da-riproduzione).

Scegli `GeofenceTOTALEprove` in **Gestione** per evidenziarlo in arancione anche in Mappa Live, nello stesso browser. Il catalogo web conserva `MappaComandoGiusta_1795443596.json`. Le registrazioni spostate nello storico privato restano nel volume `mapdata` e si consultano da terminale.

In Riproduzione la mappa è in alto a sinistra, il **Radiocomando** con **WASD** e PWM effettivo SX/DX è in alto a destra e la **Vista di guida** 3D è in basso a sinistra. Trascina i due divisori per ridimensionare i quattro riquadri. Usa **+** e **−** in alto a destra nella Vista di guida per regolarne lo zoom. La rotella funziona su entrambe le viste. Ogni vista ha il suo pulsante **Centra**. **STOP** resta visibile mentre scorri i controlli in basso a destra.

Lo **Stato** compare accanto al radiocomando e passa sotto il WASD nei riquadri stretti. Durante la corsa usa i dati live del Rover. Il **Bersaglio locale** è il punto verso cui il controllore sta sterzando, espresso in metri est e nord dal primo punto della traccia.

Per una missione ad anello, lo **Stato** mostra anche l'**Area tra le tracce per giro** della prova selezionata. Il valore stima in m² l'integrale dello scostamento laterale assoluto lungo la missione. Il punto zero della traccia delimita i giri. Gli scostamenti dai due lati si sommano. Il calcolo usa i FIX distinti in fase traccia. Le righe parziali riportano i metri coperti e si aggiornano durante la registrazione.

Sotto **Area tra le tracce per giro**, **Picchi di scostamento** mostra due deviazioni alla volta, ordinate per scostamento geometrico. La mappa mostra i due pallini corrispondenti. Usa **Indietro** e **Avanti** per scorrere e premi una riga per centrare il pallino. Per ciascuna successione continua di FIX sullo stesso lato della traccia, la lista riporta il massimo dell'episodio.

All’apertura di **Riproduzione**, la pagina collega il Rover e cerca un ingresso in avanti dalla posa attuale per la traccia approvata. Il Rover attende due nuovi FIX RTK a motori fermi e verifica la bussola calibrata WT9011DCL. Se devi ripetere l’operazione, usa **Collega Rover** e **Valida con la posizione attuale del Rover**. Per ripetere la ricerca di un raccordo in avanti lungo al massimo 10 m usa **Aggancia da qui**. Sulla mappa la freccia indica la prua del Rover. Il pulsante **Centra** inquadra Rover e traccia. Controlla la spunta della posa e lo stato dei singoli requisiti. Quando **Avvia riproduzione** è abilitato, premilo una volta e lascia la pagina aperta. La corsa prosegue anche in secondo piano finché il browser risponde al Rover. Premi **STOP** o **Esc** per terminare. Usa un'area libera, con apparato di taglio scollegato e arresto fisico accessibile.

In caso di arresto, leggi **Motivo blocco** e risolvi il controllo segnalato. **Riprendi traccia** verifica la posa e il raccordo dall'ultimo avanzamento confermato. Se il collegamento è caduto, premi **Collega Rover** nella stessa pagina per recuperare il punto di ripresa e poi **Riprendi traccia**. [Tabella dei blocchi del Rover](https://github.com/st3oleg/boyz-terminator/blob/main/docs/riproduzione-traccia.md#controlli-di-arresto-dalla-pagina-hp)

La prima riga dei **Parametri di prova** regola il look-ahead sulla traccia da **0,50 a 3,00 m**, con **1,00 m** come valore predefinito. Il raccordo usa **1,00 m**. Con la bussola, il Rover si ferma all’ingresso, verifica la posa e, se serve, ruota sul posto verso la direzione del ramo scelto prima di ripartire.

Le tracce in cui partenza e arrivo coincidono vengono ripetute fino a **STOP**, pausa o arresto di sicurezza. La plancia segnala l’anello in ripetizione continua e mostra i metri alla fine del giro corrente.

Per le nuove acquisizioni da Autopilota, il Rover usa le credenziali già configurate per registrare le missioni sull'HP. Se manca una conferma entro 15 secondi, salva la missione nella sua cartella locale e mostra un avviso nella plancia. Il pulsante **Sincronizza nuove missioni** resta disponibile per recuperare questi file. Con `overlayroot`, imposta `ROVER_MISSIONS_DIR` su un percorso scrivibile persistente se vuoi che i salvataggi di emergenza sopravvivano al riavvio.

Per spostare le missioni storiche, usa lo strumento `python3 -m tools.migrate_missions` sul Rover con le credenziali dell'Hub esportate e la registrazione ferma. Verifica prima le copie sull'HP. Ripeti con `--move` per togliere dal catalogo attivo solo le missioni verificate e conservarne una copia di ripristino nella cartella sorella `missions-migrate-backup`. Perché lo spostamento resista al riavvio, eseguilo sul filesystem persistente.

Per usare l'avvio supervisionato dalla pagina, aggiorna sia l'HP sia il Rover. Il Rover espone `/api/map/telemetry` per la Mappa HP. La pagina locale servita dal Rover permette consultazione e anteprima.

## Sviluppi futuri

Aggiungere un registro degli accessi separato dalle schede dei dispositivi. Partire dagli accessi alla dashboard dell'HP e registrare l'identità disponibile, il servizio e l'ora. In seguito, raccogliere gli eventi dai servizi del Rover e delle antenne per coprire anche gli accessi diretti. Definire chi può consultare il registro e per quanto tempo conservarlo. Guida e correzioni RTCM continuano a usare i loro collegamenti diretti.


## Navigazione per l’IA

Per procedure e diagnosi apri l’indice di **docs**. Per modificare API, dashboard, registrazioni o mappa condivisa apri l’indice di **hub**.

[Indice della cartella superiore](../README_Terminator.md).

## Inventario della cartella

### Sottocartelle

- [docs/](docs/README_HP-linux-docs.md)
- [hub/](hub/README_HP-linux-hub.md)
- [schemas/](schemas/README_HP-linux-schemas.md)

### File

- [.gitattributes](.gitattributes)

### Cartelle di servizio

- [.git/](.git/) contiene metadati o file generati localmente.
