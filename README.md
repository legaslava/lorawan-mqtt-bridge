# LoRaWAN + MQTT Bridge (варіант 3)

Емулятор LoRaWAN Network Server → MQTT (Mosquitto) → openHAB (декодування, правила, persistence, dashboard).

## Запуск
Потрібні Docker Desktop і VS Code.

```bash
docker compose up -d --build
```
Або у VS Code: `Terminal → Run Task → LoRaWAN: запустити`.

1. Відкрийте http://localhost:8080 і створіть адміністратора. Майстер початкового налаштування можна пропустити; не встановлюйте зайвих add-ons.
2. Зачекайте кілька хвилин: під час першого запуску openHAB завантажує add-ons (потрібен інтернет).
3. Dashboard: http://localhost:8080/basicui/app?sitemap=lorawan
4. Gauges: Settings → Pages → «+» → Create layout → вкладка Code → замініть вміст на `dashboard/gauges-page.yaml` → Save.
5. HTTP API: http://localhost:3000/api/devices та http://localhost:3000/api/stats

Якщо після першого запуску items порожні: `docker compose restart openhab`.

## Архітектура

```mermaid
flowchart LR
  D["4 end devices (SF7, 9, 10, 12)"] -->|модель радіоканалу| G[Gateway emulator]
  G --> NS["Network Server emulator (FCnt, ADR, downlink)"]
  NS <-->|MQTT| B[(Mosquitto)]
  B <-->|MQTT Binding| OH["openHAB: JS decode + Rules"]
  OH <-->|HTTP Binding| NS
  OH --> P[(rrd4j)]
  OH --> UI["Sitemap + gauges"]
```

Пристрої, шлюз і NS працюють в одному Node.js-сервісі. Кожен пристрій має окреме MQTT-з'єднання, щоб мати власний Last Will.

### Спрощення емуляції
- Немає шифрування, MIC, OTAA/ABP join та MAC-кадрів; передається тільки прикладний payload.
- Один шлюз, тому дедуплікація не потрібна.
- Інтервали 6–12 с вибрані для демо; обмеження duty cycle EU868 не моделюється.
- ADR: вікно 5 кадрів (замість типових 20), запас 10 дБ, крок 3 дБ. Спочатку знижується SF, потім потужність. Підвищення SF імітує ADR backoff пристрою (запас < -5 дБ за максимальної потужності або 3 втрачені кадри поспіль).
- Радіоканал: `RSSI = TxPower − (40 + 29·log10(d)) ± 3 дБ`, `SNR = min(10, RSSI + 117)`. Це навчальна модель, а не реальні вимірювання.
- Downlink як у Class A: чекає в черзі та надсилається після наступного uplink. Топік `down/sent` означає «відправлено», а не «підтверджено пристроєм».

## Структура MQTT-топіків

| Топік | Видавець | Retained | Вміст |
|---|---|---|---|
| `lorawan/{devEUI}/up` | NS | так | сирий uplink (HEX + radio metadata) |
| `lorawan/{devEUI}/normalized` | openHAB | так | декодовані дані |
| `lorawan/{devEUI}/status` | пристрій / брокер (LWT) | так | `online` / `offline` |
| `lorawan/{devEUI}/adr` | NS | так | остання зміна LinkADRReq |
| `lorawan/{devEUI}/alert` | openHAB | ні | текст тривоги |
| `lorawan/{devEUI}/down/set` | клієнт | ні | HEX для downlink (1–51 байт) |
| `lorawan/{devEUI}/down/sent` | NS | ні | факт відправлення downlink |
| `lorawan/gateway/status` | шлюз (LWT) | так | `online` / `offline` |

## Формат payload (big-endian)

| fPort | Пристрій | Поля (байти: тип, перетворення) | Довжина |
|---|---|---|---|
| 1 | Клімат | 0–1 int16 /100 °C; 2 uint8 /2 %; 3–4 uint16 /1000 В | 5 |
| 2 | GPS | 0–2 int24 /10000 lat; 3–5 int24 /10000 lon; 6 uint8 км/год; 7–8 батарея | 9 |
| 3 | Вода | 0–3 uint32 літри → м³ (/1000); 4 біт 0 = leak; 5–6 батарея | 7 |
| 4 | Ґрунт | 0–1 uint16 /10 %; 2–3 int16 /10 °C; 4–5 батарея | 6 |

Батарея: uint16 у мілівольтах. Приклад fPort 1: `09C4780E42` → 25.00 °C, 60 %, 3.65 В.

## Нормалізація
`openhab/conf/transform/decode.js` перетворює HEX на фізичні величини, `rxTimeMs` на ISO 8601 (UTC) і додає метадані: назву, тип, приміщення, RSSI, SNR, SF, DR, gateway ID та координати. Координати GPS-трекера беруться з payload, інших пристроїв — з конфігурації.

## Тривоги
Батарея < 3.3 В; SNR менше ніж на 3 дБ вище порога демодуляції; температура > 30 °C; протікання; вологість ґрунту < 20 %; пристрій offline. Тривоги показуються на dashboard, пишуться в лог openHAB і публікуються в MQTT. Повтор тієї самої тривоги пристрою поспіль не надсилається.

## Конфігурація
| Що | Файл |
|---|---|
| Пристрої та метадані | `config/devices.json` |
| Декодер | `openhab/conf/transform/decode.js` |
| MQTT-мапінг і HTTP Binding | `openhab/conf/things/lorawan.things` |
| Items / Rules | `openhab/conf/items/`, `openhab/conf/rules/` |
| Persistence (rrd4j) | `openhab/conf/persistence/rrd4j.persist` |
| Dashboard | `openhab/conf/sitemaps/`, `dashboard/gauges-page.yaml` |

`generate.js` створює things, items і rules з `devices.json` (`node generate.js`). Sitemap і gauges при додаванні пристрою редагуються вручну.

## Перевірка
```bash
docker compose exec mosquitto mosquitto_sub -t "lorawan/#" -v
docker compose logs -f simulator
```
Downlink через MQTT:
```bash
docker compose exec mosquitto mosquitto_pub -t lorawan/a84041000000e001/down/set -m 01FF
```

## Скриншоти
Додайте файли в `docs/screenshots/` з такими назвами.

![Огляд](docs/screenshots/overview.png)
![Графіки](docs/screenshots/charts.png)
![Gauges](docs/screenshots/gauges.png)
![MQTT](docs/screenshots/mqtt.png)
