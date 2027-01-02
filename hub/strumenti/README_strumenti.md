# Strumenti di Prova C1

## Stato dopo la fase 11

Il tag Git `c1-prima-dei-moduli-238e72a` conserva la versione HP precedente alla riorganizzazione. Il branch di lavoro è `debug/c1-prova-hp`.

| Componente | Dove intervenire |
|---|---|
| Invio e ricezione tra plancia e iframe | [canale.js](canale.js) |
| Collegamento al Telemetro, ridimensionamento e diagnostica LiDAR | [lidar/telemetro.js](lidar/telemetro.js) |
| Layout, selezione e ingrandimento delle viste | [plancia.js](../plancia.js) e [plancia.css](../plancia.css) |
| Video USB 1 | [Pagina indipendente](video/index.html) e [gestione WebRTC](video/video.js) |
| Registro e player condiviso | [sensori-diretti.js](../sensori-diretti.js) e [autopilota-video.js](../autopilota-video.js) |
| Mappa RTK | [Interfaccia](mappa/index.html) e [livelli Leaflet](mappa/mappa.js) |
| Supervisione, tastiera e blocco delle interazioni | [prova-c1.js](../prova-c1.js) |
| Vista di guida | [Pagina](vista-guida/index.html), [messaggi](vista-guida/vista.js) e [renderer condiviso](../guidance-view.js) |

Video, Telemetro, mappa RTK e Vista di guida sono iframe indipendenti. Il Rover serve il Telemetro. L’HP serve la pagina video, che riceve la USB 1 direttamente dal Rover sulla porta 8443 al percorso /usb1/whep. Per ogni nuova estrazione creare una sottocartella dello strumento, aggiungere rotte esplicite in [app.py](../app.py) e includere i file in [Dockerfile](../Dockerfile) e [Dockerfile.dockerignore](../Dockerfile.dockerignore).

## Comunicazione

Per gli strumenti a messaggi la plancia chiama `connectInstrument` una volta per iframe con l'URL configurato e i tipi di messaggio previsti. Il canale controlla origine esatta, finestra mittente e tipo. In uscita usa l'origine esplicita. Ogni strumento seleziona i propri campi e gestisce il caricamento del riquadro. Cambiare vista ridimensiona il riquadro esistente.

La pagina /strumenti/video/index.html funziona anche da sola. Il player si avvia quando la pagina è visibile e chiude la sessione quando viene nascosta. Comunica alla plancia gli eventi `c1-video` di tipo `status` e `frame` senza trasferire immagini. Il registro conta le notifiche nel browser. La pagina dei soli sensori richiede un riavvio del video tramite `c1-video-control` all’inizio della misura. Nella plancia la registrazione osserva la sessione già attiva. Il riquadro video lascia alla plancia la gestione dei clic e della tastiera.

Il Telemetro riceve `c1-lidar-log-control` con `active` booleano e risponde con `c1-lidar-log` di tipo `ready`, `sample` o `error`. Il registro conserva tempi, conteggi, stato e codici HTTP. Se il riquadro viene ricaricato durante la registrazione, la plancia rinnova la richiesta. Il collegamento diagnostico richiede il Telemetro del Rover con supporto a `c1-log=1`.

La plancia conserva comandi, STOP, Esc, Spazio, watchdog e validazione delle richieste. Durante la guida blocca le interazioni nel Telemetro. I messaggi diagnostici non attivano comandi di movimento.

## Fase 4 · Diagnostica del Telemetro

La plancia ascolta gli esiti delle letture già eseguite dal Telemetro quando la scheda è visibile. Mostra il tempo di risposta e conserva in memoria l’ultimo problema con l’orario. Un registro avviato dopo il problema include un evento `previous_issue` con l’ora originale. Un timeout indica che una richiesta ha superato 1,1 s. Un campione può risultare scaduto anche con HTTP 200.

Dopo tre secondi senza eventi controllare se la vista è in pausa. Se manca la diagnostica verificare che il Rover serva la versione con supporto a `c1-log=1`. A guida inattiva **Ricollega LiDAR** ricarica solo l’iframe e ripristina le opzioni iniziali del Telemetro. In officina i ritorni rappresentano anche pareti e oggetti. Una geometria inadatta al centraggio dei filari può produrre una stima incerta con il collegamento attivo.

## Fase 5 · Mappa RTK

Il riquadro /strumenti/mappa/index.html carica Leaflet e le immagini satellitari. La plancia riceve la telemetria del Rover, controlla il fix e convalida la selezione della missione. Alla ricezione di `c1-map-ready` invia con `c1-map` lo stato corrente, poi i singoli aggiornamenti. I punti della traccia usano latitudine e longitudine. Il geofence usa l’ordine GeoJSON longitudine e latitudine. La mappa mostra anche il tratto di avvicinamento, il percorso registrato e i picchi di scostamento.

Per vedere traccia e geofence confermare la selezione in Gestione e tornare a Prova C1 nella stessa scheda. Senza traccia, la mappa segue il Rover fino al trascinamento manuale. **Centra** ripristina il seguito o inquadra la traccia con il Rover. **C2** ingrandisce la mappa. Durante la guida il riquadro resta in sola visualizzazione per mantenere la tastiera nella plancia. Con dati GPS scaduti il marcatore scompare.

## Fase 6 · Vista di guida

La pagina `/strumenti/vista-guida/index.html` riusa il modello del Rover e il renderer di Riproduzione. Quando il riquadro invia `c1-guidance-ready`, la plancia ripristina fotogramma, eventuale motivo di arresto e zoom con `c1-guidance`. La plancia riceve la geometria dal Rover e gestisce i pulsanti, la rotellina, il focus e la supervisione. Il riquadro disegna i dati ricevuti e indica quando mostra l’ultimo fotogramma per perdita di collegamento.

## Fase 7 · Letture della plancia

Ogni pagina mostra solo i valori assegnati da [plancia.js](../plancia.js). Modificare [motori](telemetria/motori.html) per PWM SX/DX, [telemetria](telemetria/telemetria.html) per il ping, [parametri](telemetria/parametri.html) per errore laterale e distanza dal confine, [errori](telemetria/errori.html) per blocco e tempi. Conservare numero e ordine dei campi b in accordo con le sorgenti in plancia.

[lettura.js](telemetria/lettura.js) riceve i testi tramite c1-reading e comunica solo l’altezza con c1-reading-size. Le letture originali rimangono visibili fino alla prima risposta. La plancia conserva comandi, validazione, STOP e gestione dei dati scaduti.

## Fase 8 · Registrazione e controlli

A guida inattiva il [riquadro](registrazione/index.html) usa [stili propri](registrazione/pannello.css). Il [ponte nella plancia](registrazione/ponte.js) accede al documento della stessa origine e sincronizza pulsanti, selezione traccia, avvisi e otto verifiche. La plancia esegue le azioni sui controlli originali. Mantenere gli ID coerenti con capture-original quando si aggiunge un campo.

Durante la guida o quando la plancia blocca gli strumenti, il pannello originale sostituisce l’iframe. Così la tastiera resta nella plancia e si può terminare la registrazione. Il pannello originale resta disponibile anche se il modulo non si carica. Il registro sensori da 10 secondi è separato.

## Fase 9 · Parametri di guida modificabili

Il [riquadro](parametri/index.html) ha [stili propri](parametri/profilo.css). Il [ponte](parametri/ponte.js) sposta lo stesso modulo replay-parameters della plancia nel documento della stessa origine. In questo modo rimangono unici i campi, la bozza, i gestori degli eventi e la validazione. Quando la plancia blocca gli strumenti (anche nello stato ready) o la pagina del riquadro manca, il modulo resta nella plancia. Esc dal riquadro richiama gli arresti della plancia.

Per cambiare i campi intervenire su setupParameters in prova-c1.js e sulla struttura di base in prova-c1.html. Il cursore rapido di plancia.js usa lo stesso valore del profilo. Restano centrali limiti, abilitazioni, comunicazione con HP e Rover e Applica e valida. Il target rettilinei resta escluso dai set salvati.

## Fase 10 · Comandi manuali

Il [riquadro manuale](manuale/index.html) ha [stili propri](manuale/comandi.css). Il [ponte](manuale/ponte.js) sposta nella pagina della stessa origine i pulsanti originali e lo stato. Se al caricamento il Rover è impegnato, il riquadro ha già il focus o il modulo manca, restano nella plancia. Lo STOP principale resta sempre nella plancia.

In prova-c1.js restano abilitazioni, gestione tastiera, cattura del puntatore e invio ai socket. Il ponte collega gli stessi gestori tastiera alla finestra figlia e richiama stopManual alla perdita del focus o alla chiusura del riquadro. Non esiste un canale postMessage di guida. In idle W/S e Q/E inviano gradini. A/D richiedono un gradino confermato e mantengono la curva dolce fino al rilascio. Per i gradini una pressione invia un comando, il rilascio non lo azzera. Durante la misura della bussola il comando continuo termina al rilascio.

## Fase 11 · Percezione informativa

Aprire **Percezione · YOLO e LiDAR via HP** sotto i quattro strumenti, a Rover fermo con trazione disabilitata. La [pagina](percezione/index.html) e il [renderer](percezione/live.js) usano il ponte HP autenticato esistente POST /api/v1/recordings/perception. Il servizio live deve essere attivo sul Rover (porta locale 8094). Il browser non riceve il token. Il pannello parte chiuso e sospende le richieste se chiuso, con scheda nascosta o strumenti bloccati. Nessun comando motori o arresto automatico.

La foto 640 × 480, le tracce di persone, i punti e gli avvisi appartengono alla stessa risposta. L’associazione temporale dei sensori è quella del servizio Rover. Non sovrapporre questi dati al WebRTC o al Telemetro diretti, che hanno tempi propri. Linea tratteggiata per traccia incerta. Distanza solo per traccia confermata con misura valida e LiDAR disponibile. Il ritorno più vicino nel raggio di 6 m può provenire da qualsiasi direzione. STOP simulato è una segnalazione del Rover. Un avviso in memoria non indica necessariamente una presenza attuale. L’assenza di avvisi non garantisce via libera.

La scadenza a 1500 ms include prudenzialmente età dichiarata, intero tempo della richiesta e decodifica. Una foto ripetuta non prolunga la validità. Con la latenza HP già osservata di circa 2,5 s i dati potrebbero scadere prima della visualizzazione. HTTP 503 può dipendere da servizio assente, dati scaduti o errore del ponte. La modalità diretta per la percezione richiederebbe un canale autorizzato sul Rover.

### Tema degli iframe

La plancia usa il colore della scheda durante il caricamento degli iframe. Guida manuale, Registrazione e controlli, Parametri e Percezione impostano anche nel documento interno lo sfondo scuro #102729 e color-scheme dark, come la telemetria. Il Telemetro è servito dal Rover e mantiene il proprio tema.

### Checklist unica delle fasi 4–11

- [ ] Dopo il ricaricamento verificare il contrasto di tutti i pannelli, anche con Percezione senza dati, e l’assenza di bande bianche cambiando vista.

Operatore, fase 12. Confermati selezione, video, LiDAR, mappa e Vista di guida. Telemetria presente, contrasto da ricontrollare. Rimangono da provare registrazione, parametri, nuovi comandi e percezione. Nel Telemetro risulta un timeout storico.

- [ ] Controllare sfondo scuro, registro sensori sotto Percezione e base rettilinei 60% (50–70% se ammesso dal profilo). La prima validazione invia il target entro i limiti Rover. I valori già confermati hanno precedenza.
- [ ] Su banco a trazione disabilitata verificare Q/E a gradini, A/D durante un comando manuale confermato, ritorno dalla curva al rilascio e STOP per azzerare la trazione.

- [ ] A Rover fermo e trazione disabilitata scegliere traccia e geofence in Gestione. Verificare che i due pulsanti si abilitino insieme. Con **Valida e vai a Prova C1** controllare nome missione, traccia e geofence nella stessa scheda. La connessione può partire automaticamente. Non premere Avvia. La Vista di guida richiede i dati di guida del Rover.

A Rover fermo, con trazione disabilitata e senza avviare la riproduzione, aprire **Prova C1** nella scheda della selezione di Gestione.

- [ ] **LiDAR**. Verificare che i punti si aggiornino. Ingrandire il riquadro, cambiare e ripristinare una spunta. Premere **Ricollega LiDAR** e controllare che il video continui.
- [ ] **Mappa RTK**. In C2 verificare traccia, geofence e pulsante **Centra**. Con fix valido confrontare posizione e orientamento con il Rover. Senza fix verificare il messaggio di indisponibilità.
- [ ] **Vista di guida**. Ingrandire il riquadro, controllare il modello e lo stato **In attesa della riproduzione**. Provare +, −, rotellina e **Centra**.
- [ ] **Continuità**. Premere **Registra 10 secondi**, passare da C1 a C2 e C3, poi tornare a C1. Verificare la continuità dei riquadri e scaricare il JSON. Il registro contiene video, LiDAR e cambi vista. Annotare separatamente eventuali anomalie di mappa e guida.

La geometria di guida in movimento richiede una successiva prova autorizzata.

- [ ] A trazione disabilitata controllare PWM SX/DX a riposo e confrontare ping, laterale e confine con Stato, inclusi i valori assenti.
- [ ] Verificare che un eventuale blocco e i suoi tempi corrispondano a Stato e che il messaggio sparisca quando il blocco termina.
- [ ] Cambiare vista e ridimensionare la finestra. Controllare che le letture si aggiornino senza doppioni o testi tagliati e che STOP resti accessibile. Non avviare la guida.

- [ ] A trazione disabilitata e senza avviare la guida, verificare gli otto controlli, gli avvisi, il collegamento Errori e la disponibilità dei pulsanti in base allo stato del Rover.
- [ ] Se disponibili, selezionare due tracce, verificare CSV, traccia e registro errori. Cambiare vista e controllare che la selezione persista.
- [ ] Nel collaudo delle protezioni della fase 12 verificare il passaggio ai controlli originali e il ritorno senza doppie azioni, inclusi stato registrazione, Esc e Spazio.

- [ ] A Rover fermo, trazione disabilitata e senza avviare la guida, controllare valori attivi e proposti, limiti del profilo e corrispondenza dei due cursori PWM in entrambe le direzioni.
- [ ] Verificare che un PWM fuori dai limiti venga respinto. Ripristinare la bozza iniziale. Verificare salvataggio con nome nuovo e richiamo del set di prova su HP senza sovrascrivere set esistenti.
- [ ] Con valori approvati verificare Applica e valida, conferma del Rover, passaggio al pannello centrale e ritorno. Controllare che la bozza non si perda al cambio vista e che i campi siano disabilitati senza collegamento.

- [ ] A trazione disabilitata controllare disposizione W/A/S/D, STOP centrale e principale, stato del collegamento e pulsanti disabilitati a Rover scollegato.
- [ ] Nella fase 12, sempre con trazione disabilitata, verificare dai dati di comando gradini senza ripetizioni, STOP e Spazio per azzerare, Esc e perdita del focus dentro e fuori dal riquadro. Prima di riabilitare la trazione verificare entrambi i PWM a zero.
- [ ] Verificare su banco isolato il rilascio del comando continuo in misura, anche con puntatore fuori dal riquadro, annullamento del tocco o cambio finestra. Controllare che la digitazione nel profilo non attivi comandi.

- [ ] A trazione disabilitata aprire Percezione. Verificare foto, rettangoli YOLO, punti, distanza o indicazione di misura ignota. Confrontare avviso attuale e memoria. Nessuna azione sui motori.
- [ ] Registrare 10 s con il pannello aperto. Nel JSON cercare source=perception, request_ms, age_ms, fps, tracks, points, lidar, warning, memory o reason. Nessuna foto nel registro.
- [ ] Controllare che la scadenza cancelli foto e avvisi. Chiudere e riaprire il pannello e cambiare scheda. Verificare sospensione e ripartenza, senza interferenze con video diretto e Telemetro.

## Collaudo e ripristino sull’HP

Con trazione disabilitata aprire **Prova C1**, verificare video e LiDAR, poi premere **Registra 10 secondi**. Passare da C1 a C2 e C3 e tornare a C1. Scaricare il JSON e verificare gli eventi delle viste, i fotogrammi e i campioni LiDAR. Ripetere dalla pagina dei soli sensori se manca un flusso.

Per ripristinare il riferimento HP a Rover fermo, controllare che `git status --short` sia vuoto ed eseguire dalla radice di HP-linux.

```bash
git fetch origin tag c1-prima-dei-moduli-238e72a
git switch --detach c1-prima-dei-moduli-238e72a
cd hub
sudo docker compose --env-file .env up -d --build --wait --no-deps web
```

Per rientrare sul ramo di prova usare `git switch debug/c1-prova-hp` e ricostruire il servizio web.

## Fasi successive

12. Verifica delle disconnessioni, della tastiera e delle protezioni.
