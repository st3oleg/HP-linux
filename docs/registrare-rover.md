# Registrare un Rover nell'hub

La registrazione crea un'identità e un token dedicati. Si può fare con il Rover spento. Dopo l'applicazione della configurazione, la dashboard mostra il Rover in attesa fino al primo evento.

Dalla cartella `hub` sull'HP, sostituisci `NOME-HP` con il nome HTTPS restituito da Tailscale Serve. Il file di configurazione per il Rover viene creato con permessi `600` sotto la cartella personale.

```bash
mkdir -p "$HOME/.config/terminator"
python3 setup_rover.py rover-01 https://NOME-HP.ts.net/api/v1/events --output "$HOME/.config/terminator/rover-01.env"
sudo docker compose --profile base up -d --wait --no-deps web
```

Il programma riusa l'identità se è già configurata come Rover. Lascia intatti gli altri dispositivi. Trasferisci il file di credenziali direttamente al Rover tramite un canale privato e caricalo nell'ambiente del servizio Rover. Il file contiene il token e va tenuto fuori dal repository.

La scheda passa a online quando il software Rover, configurato per l'invio dei dati all'hub, riceve la prima conferma di acquisizione. Questa procedura prepara l'hub. Il collaudo sul Raspberry si esegue dopo l'installazione del codice Rover predisposto per l'invio.

La scheda usa l'ultimo campione di stato per posizione, ora GNSS, FIX e RTCM. L'ultimo evento rilevato può essere un indice missione. La posizione eventualmente rimasta in memoria resta associata al suo orario originale.

## Collegamento alla pagina diretta

Per aggiungere il collegamento, ripeti la registrazione con `--dashboard-url` seguito dall'URL diretto del Rover, per esempio `http://INDIRIZZO-ROVER:8080/autopilota.html`. Ometti `--output` se hai già creato il file di credenziali. Applica poi la configurazione al servizio web come sopra. Usa `--clear-dashboard-url` per rimuovere il collegamento.

Per il Rover attuale usa `http://100.73.187.83:8080/autopilota.html`. L'HP e il browser devono poter raggiungere questo indirizzo su Tailscale.

## Avvio su richiesta

Sul Raspberry aggiorna `/home/terminator/Documents/telemetry_server.py` e copia anche `deploy/systemd/` dal repository Rover. Prima di abilitare il socket, ferma l'eventuale istanza avviata manualmente o il vecchio servizio che occupa la porta 8080. Esegui l'installazione con il Rover fermo.

```bash
cd /home/terminator/Documents
sudo install -m 644 deploy/systemd/terminator-rover.{socket,service} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now terminator-rover.socket
```

Il socket è in ascolto sull'IP Tailscale del Rover. La prima connessione alla porta 8080 avvia `telemetry_server.py` con `BASE_TAILSCALE_HOST=100.85.248.82`. Il Rover legge le coordinate della Base da `GET /api/state`. Il servizio rimane in esecuzione dopo la chiusura della pagina. Se usi un indirizzo Tailscale diverso, aggiorna `ListenStream=` nel file socket e l'URL nell'hub. Il file di credenziali opzionale per l'invio eventi resta in `/home/terminator/.config/terminator/rover-01.env`.

Aggiorna prima il Rover a una versione che espone `/healthz` nel filesystem persistente, poi ricostruisci l'Hub sull'HP con `bash hub/start-hub.sh`. Quando premi **Apri la pagina del Rover**, la connessione attiva il socket systemd. L'Hub attende la risposta HTTP 200 da `HEAD /healthz`, quindi il browser apre la plancia sull'HP. Per attivare il collegamento diretto della plancia, configura la sezione seguente. Il controllo di disponibilità conferma che il servizio HTTP è pronto. Lo stato dei sensori e della guida si verifica dalla plancia. Se il Rover è irraggiungibile, l'hub chiede di controllare alimentazione, connessione Internet e Tailscale. Se la porta risponde ma la pagina non è pronta, controlla sul Raspberry:

```bash
sudo systemctl status terminator-rover.socket terminator-rover.service
sudo journalctl -u terminator-rover.service -n 50 --no-pager
```

### Autopilota dall'HP con collegamento diretto al Rover

La plancia viene servita dall'HP. Il browser apre il WebSocket e i flussi video sul Rover tramite Tailscale Serve. Le pagine Camera di test restano sul Rover.

Aggiorna prima il codice del Rover e installa la nuova unità `terminator-rover.socket` nel filesystem persistente. L'unità aggiunge `127.0.0.1:8080` per il proxy Tailscale. A Rover fermo, riavvia e controlla che l'unità mostri in ascolto sia l'indirizzo Tailscale sia il loopback. Con `overlayroot`, anche la configurazione di Tailscale deve essere scritta sul filesystem persistente.

Sul Rover, verifica che i percorsi siano liberi con `sudo tailscale serve status`. Configura queste route HTTPS di Serve e limita l'accesso alla porta 443 del Rover ai dispositivi GCS autorizzati dalle regole della tailnet. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)

```bash
sudo tailscale serve --bg --https=443 --set-path=/ws http://127.0.0.1:8080/ws/hub
sudo tailscale serve --bg --https=443 --set-path=/video/csi http://127.0.0.1:8080/camera/csi
sudo tailscale serve --bg --https=443 --set-path=/video/usb1 http://127.0.0.1:8081
sudo tailscale serve --bg --https=443 --set-path=/video/usb2 http://127.0.0.1:8082
sudo tailscale serve status
```

Nel file `hub/.env` sull'HP imposta `HUB_ROVER_HTTPS_ORIGIN` all'indirizzo HTTPS del **Rover** mostrato da Serve, senza il percorso. `HUB_WEB_ORIGIN` può sovrascrivere l'indirizzo HTTPS predefinito dell'HP. Il Rover ricava l'origine web consentita da `ROVER_HUB_URL`. Se l'indirizzo della plancia è diverso, imposta `ROVER_HP_WEB_ORIGIN` nel file di ambiente del servizio sul Rover. La plancia HP richiede un solo Rover configurato nell'Hub. Ricostruisci l'Hub con `bash hub/start-hub.sh`.

Dalla GCS apri **Apri la pagina del Rover** con il Rover fermo. L'URL nella barra deve essere quello dell'HP e la plancia deve indicare **ONLINE** con la telemetria del Rover. Verifica le tre camere effettivamente collegate. Le richieste WebSocket e video del browser devono avere come destinazione l'indirizzo Tailscale del Rover. Le vecchie pagine del Rover possono essere rimosse dopo il collaudo, inclusa la prova supervisionata dell'arresto per perdita del collegamento.

### Verifica dopo l'installazione

Il 27 novembre 2026 l'operatore ha verificato l'avvio dal pulsante **Apri la pagina del Rover** e il FIX del ricevitore a Rover fermo. Per ripetere la prova, chiudi le pagine Rover che si riconnettono automaticamente, poi ferma solo il servizio sul Raspberry.

```bash
sudo systemctl stop terminator-rover.service
systemctl is-active terminator-rover.socket
systemctl is-active terminator-rover.service
```

L'esito atteso prima del clic è `active` per il socket e `inactive` per il servizio. Clicca il pulsante nell'Hub e verifica che la pagina si apra. Sulla Mappa Live controlla **Correzioni RTCM** e lo stato RTK.

Se l'Hub segnala **porta chiusa**, verifica che il socket sia attivo. Se systemd risponde `Unit ... not found`, ripeti l'installazione delle unità dal repository Rover. Il pull scarica i sorgenti delle unità. Per caricarle in systemd servono i comandi della sezione precedente.

Per la diagnostica seriale arresta entrambe le unità con `sudo systemctl stop terminator-rover.socket terminator-rover.service`. Al termine, riattiva il socket con `sudo systemctl start terminator-rover.socket`.
