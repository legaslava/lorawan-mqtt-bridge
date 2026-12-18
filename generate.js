'use strict';
// Генерує things та items з config/devices.json:  node generate.js
const fs = require('fs');
const { devices } = require('./config/devices.json');

// поле JSON, суфікс item, тип, підпис, формат
const common = [
  ['rssi', 'RSSI', 'Number', 'RSSI', '%.0f dBm'],
  ['snr', 'SNR', 'Number', 'SNR', '%.1f dB'],
  ['sf', 'SF', 'Number', 'Spreading Factor', 'SF%.0f'],
  ['dr', 'DR', 'Number', 'Data Rate', 'DR%.0f'],
  ['txPower', 'TxPower', 'Number', 'Потужність TX', '%.0f dBm'],
  ['airtimeMs', 'Airtime', 'Number', 'Час в ефірі', '%.1f мс'],
  ['battery', 'Battery', 'Number', 'Батарея', '%.2f В'],
  ['fCnt', 'FCnt', 'Number', 'Номер кадру', '%.0f'],
  ['timestamp', 'Time', 'String', 'Час (UTC)', '%s'],
];
const specific = {
  environment: [['temperature', 'Temperature', 'Number', 'Температура', '%.1f °C'], ['humidity', 'Humidity', 'Number', 'Вологість', '%.1f %%']],
  'gps-tracker': [['speed', 'Speed', 'Number', 'Швидкість', '%.0f км/год']],
  'water-meter': [['volume', 'Volume', 'Number', "Об'єм води", '%.3f м³'], ['leak', 'Leak', 'Switch', 'Протікання', '%s']],
  soil: [['moisture', 'Moisture', 'Number', 'Вологість ґрунту', '%.1f %%'], ['soilTemp', 'SoilTemp', 'Number', 'Температура ґрунту', '%.1f °C']],
};
const history = ['RSSI', 'SNR', 'SF', 'DR', 'Battery', 'Temperature', 'Humidity', 'Speed', 'Volume', 'Moisture', 'SoilTemp'];

let things = `Bridge mqtt:broker:local "Mosquitto" [ host="mosquitto", port=1883, secure=false, clientID="openhab-lorawan" ] {
`;
let items = `Group gRaw
Group gStatus "Статус пристроїв"
Group gHistory
Group gAlert
Group:Number:AVG gRSSI "RSSI усіх пристроїв"
Group:Number:AVG gSNR "SNR усіх пристроїв"
Group:Number:AVG gSF "SF усіх пристроїв"

String Alert_Last "Остання тривога [%s]"
String Gateway_Status "Шлюз [%s]" { channel="mqtt:topic:local:gateway:status" }

`;
things += `    Thing topic gateway "Gateway" {
    Channels:
        Type string : status [ stateTopic="lorawan/gateway/status" ]
    }
`;

for (const d of devices) {
  const p = d.prefix;
  const base = `lorawan/${d.devEUI}`;
  const ch = `mqtt:topic:local:${p.toLowerCase()}`;
  things += `    Thing topic ${p.toLowerCase()} "${d.name}" {
    Channels:
        Type string : uplink [ stateTopic="${base}/up", transformationPattern="JS:decode.js" ]
        Type string : status [ stateTopic="${base}/status" ]
        Type string : adr [ stateTopic="${base}/adr" ]
        Type string : down [ stateTopic="${base}/down/sent" ]
    }
`;
  items += `// ${d.name} (${d.devEUI})
String ${p}_Raw "${d.name}: нормалізовані дані [%s]" (gRaw) { channel="${ch}:uplink" }
String ${p}_Status "${d.name} [%s]" (gStatus) { channel="${ch}:status" }
String ${p}_ADR "Остання команда ADR [%s]" { channel="${ch}:adr" }
String ${p}_Down "Останній downlink [%s]" { channel="${ch}:down" }
String ${p}_Alert "Тривога [%s]" (gAlert)
Location ${p}_Location "Координати [%s]"
`;
  for (const [, suffix, type, label, fmt] of [...common, ...specific[d.type]]) {
    const groups = [];
    if (history.includes(suffix)) groups.push('gHistory');
    if (['RSSI', 'SNR', 'SF'].includes(suffix)) groups.push('g' + suffix);
    const g = groups.length ? ` (${groups.join(', ')})` : '';
    const shown = ['RSSI', 'SNR', 'SF'].includes(suffix) ? `${d.name}: ${label}` : label;
    items += `${type} ${p}_${suffix} "${shown} [${fmt}]"${g}\n`;
  }
  items += '\n';
}
things += `}

Thing http:url:lns "LoRaWAN NS HTTP API" [ baseURL="http://simulator:3000/api", refresh=10 ] {
    Channels:
        Type number : uplinks [ stateExtension="/stats", stateTransformation="JSONPATH:$.totalUplinks", mode="READONLY" ]
        Type number : loss [ stateExtension="/stats", stateTransformation="JSONPATH:$.lossPercent", mode="READONLY" ]
        Type number : online [ stateExtension="/stats", stateTransformation="JSONPATH:$.onlineDevices", mode="READONLY" ]
        Type string : command [ commandExtension="/command", commandMethod="POST", mode="WRITEONLY" ]
}
`;
items += `Number LNS_Uplinks "Прийнято uplink [%.0f]" { channel="http:url:lns:uplinks" }
Number LNS_Loss "Втрати пакетів [%.1f %%]" { channel="http:url:lns:loss" }
Number LNS_Online "Пристроїв онлайн [%.0f]" { channel="http:url:lns:online" }
String LNS_Command "Керування" { channel="http:url:lns:command", autoupdate="false" }
`;
fs.writeFileSync('openhab/conf/things/lorawan.things', things);
fs.writeFileSync('openhab/conf/items/lorawan.items', items);

const mapping = (list) => list.map(([k, s]) => `        postUpdate(p + "_${s}", transform("JSONPATH", "$.${k}", json))`).join('\n');
const typed = Object.entries(specific).map(([t, list]) => `    if (type == "${t}") {\n${mapping(list)}\n    }`).join('\n');
const euis = devices.map((d) => `"${d.prefix}" -> "${d.devEUI}"`).join(', ');

fs.writeFileSync('openhab/conf/rules/lorawan.rules', `// Згенеровано generate.js
val EUI = newHashMap(${euis})

val raise = [ String p, String eui, String text |
    val message = p + ": " + text
    postUpdate(p + "_Alert", message)
    postUpdate("Alert_Last", message)
    logWarn("lorawan", message)
    getActions("mqtt", "mqtt:broker:local").publishMQTT("lorawan/" + eui + "/alert", message, false)
]

rule "LoRaWAN: обробка uplink"
when
    Member of gRaw received update
then
    val json = triggeringItem.state.toString
    if (!json.startsWith("{")) return;
    val p = triggeringItem.name.split("_").get(0)
    val eui = EUI.get(p)
    val type = transform("JSONPATH", "$.type", json)

${mapping(common)}
${typed}
    postUpdate(p + "_Location", transform("JSONPATH", "$.lat", json) + "," + transform("JSONPATH", "$.lon", json))

    // Публікація нормалізованих даних назад у MQTT
    getActions("mqtt", "mqtt:broker:local").publishMQTT("lorawan/" + eui + "/normalized", json, true)

    // Тривоги
    val problems = newArrayList()
    val battery = Double::parseDouble(transform("JSONPATH", "$.battery", json))
    val snr = Double::parseDouble(transform("JSONPATH", "$.snr", json))
    val sf = Double::parseDouble(transform("JSONPATH", "$.sf", json))
    if (battery < 3.3) problems.add("низький заряд батареї")
    if (snr < (-7.5 - (sf - 7) * 2.5) + 3) problems.add("слабкий сигнал")
    if (type == "environment") {
        if (Double::parseDouble(transform("JSONPATH", "$.temperature", json)) > 30) problems.add("висока температура")
    }
    if (type == "water-meter") {
        if (transform("JSONPATH", "$.leak", json) == "ON") problems.add("протікання води")
    }
    if (type == "soil") {
        if (Double::parseDouble(transform("JSONPATH", "$.moisture", json)) < 20) problems.add("сухий ґрунт")
    }

    val text = if (problems.empty) "норма" else problems.join(", ")
    val previous = gAlert.members.findFirst[ name == p + "_Alert" ].state.toString
    if (problems.empty) {
        postUpdate(p + "_Alert", text)
    } else if (previous != p + ": " + text) {
        raise.apply(p, eui, text)
    }
end

rule "LoRaWAN: пристрій offline (Last Will)"
when
    Member of gStatus changed to "offline"
then
    val p = triggeringItem.name.split("_").get(0)
    raise.apply(p, EUI.get(p), "пристрій OFFLINE")
end
`);
