'use strict';
// Емулятор: кінцеві пристрої -> шлюз -> Network Server -> MQTT, плюс HTTP API
const http = require('http');
const mqtt = require('mqtt');
const { gateway, devices } = require('../config/devices.json');
const radio = require('./radio');
const { adr, HISTORY, MAX_POWER } = require('./adr');
const { encode } = require('./payload');

const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const stats = { totalUplinks: 0, lostUplinks: 0, downlinks: 0 };
const nodes = new Map();

const topic = (eui, type) => `lorawan/${eui}/${type}`;
const json = JSON.stringify;

// Окреме з'єднання на кожен пристрій, щоб кожен мав власний Last Will
function connect(node) {
  const statusTopic = topic(node.def.devEUI, 'status');
  const client = mqtt.connect(MQTT_URL, {
    clientId: `lora-${node.def.devEUI}`,
    keepalive: 10,
    reconnectPeriod: 3000,
    will: { topic: statusTopic, payload: 'offline', retain: true, qos: 1 },
  });
  client.on('connect', () => {
    client.publish(statusTopic, 'online', { retain: true, qos: 1 });
    client.subscribe(topic(node.def.devEUI, 'down/set'), { qos: 1 });
    console.log(`[${node.def.name}] online`);
  });
  client.on('message', (t, msg) => {
    try { queueDownlink(node, msg.toString()); } catch (e) { console.error(e.message); }
  });
  client.on('error', (e) => console.error(`[${node.def.name}] ${e.message}`));
  node.client = client;
}

function queueDownlink(node, hex) {
  if (!/^([0-9a-fA-F]{2}){1,51}$/.test(hex)) throw new Error('payload має бути HEX (1-51 байт)');
  node.queue.push(hex.toUpperCase());
  console.log(`[${node.def.name}] downlink у черзі: ${hex}`);
}

// Аварійний обрив TCP без DISCONNECT: брокер сам публікує Last Will
function setOnline(node, online) {
  if (online === node.online) return;
  node.online = online;
  if (online) {
    connect(node);
  } else {
    node.client.options.reconnectPeriod = 0;
    node.client.stream.destroy();
    console.log(`[${node.def.name}] зв'язок обірвано`);
  }
}

function uplink(node) {
  if (!node.online || !node.client.connected) return;
  const { def } = node;
  const data = encode(def, node.state);
  const fCnt = node.fCnt++;
  const { rssi, snr } = radio.link(def.distanceM, node.txPower);

  if (!radio.isReceived(snr, node.sf)) {
    stats.lostUplinks++;
    console.log(`[${def.name}] кадр ${fCnt} втрачено (SNR ${snr}, SF${node.sf})`);
    // Пристрій після кількох втрат підвищує SF (ADR backoff)
    if (++node.missed >= 3 && node.sf < 12) { node.sf++; node.missed = 0; node.history = []; }
    return;
  }
  node.missed = 0;
  stats.totalUplinks++;

  const message = {
    devEUI: def.devEUI,
    fCnt,
    fPort: def.fPort,
    data,                 // HEX payload
    rxTimeMs: Date.now(), // сирий час шлюзу; в ISO 8601 переводить декодер
    txInfo: {
      frequency: [868100000, 868300000, 868500000][fCnt % 3],
      sf: node.sf, dr: radio.dataRate(node.sf), txPower: node.txPower,
      airtimeMs: radio.airtimeMs(node.sf, data.length / 2),
    },
    rxInfo: { gatewayId: gateway.gatewayId, rssi, snr, lat: gateway.lat, lon: gateway.lon },
    deviceInfo: { name: def.name, type: def.type, room: def.room, lat: def.lat, lon: def.lon },
  };
  node.client.publish(topic(def.devEUI, 'up'), json(message), { retain: true, qos: 1 });
  node.last = message;

  // Class A: downlink можливий лише одразу після uplink
  if (node.queue.length) {
    const payload = node.queue.shift();
    stats.downlinks++;
    node.client.publish(topic(def.devEUI, 'down/sent'),
      json({ devEUI: def.devEUI, data: payload, window: 'RX1', afterFCnt: fCnt, time: new Date().toISOString() }), { qos: 1 });
  }

  node.history.push(snr);
  if (node.history.length >= HISTORY) {
    const result = adr(node.history, node.sf, node.txPower);
    if (result.changed) {
      const event = {
        devEUI: def.devEUI, command: 'LinkADRReq', margin: result.margin,
        from: { sf: node.sf, txPower: node.txPower }, to: { sf: result.sf, txPower: result.txPower },
        time: new Date().toISOString(),
      };
      node.sf = result.sf;
      node.txPower = result.txPower;
      node.client.publish(topic(def.devEUI, 'adr'), json(event), { retain: true, qos: 1 });
      console.log(`[${def.name}] ADR: ${json(event.from)} -> ${json(event.to)}`);
    }
    node.history = [];
  }
}

for (const def of devices) {
  const node = { def, sf: def.sf, txPower: MAX_POWER, fCnt: 0, missed: 0, history: [], queue: [], state: {}, online: true };
  nodes.set(def.devEUI, node);
  connect(node);
  setInterval(() => uplink(node), def.intervalSec * 1000);
}

mqtt.connect(MQTT_URL, {
  clientId: `gw-${gateway.gatewayId}`,
  will: { topic: 'lorawan/gateway/status', payload: 'offline', retain: true, qos: 1 },
}).on('connect', function () { this.publish('lorawan/gateway/status', 'online', { retain: true, qos: 1 }); });

// Команди: "toggle:<devEUI>", "leak:<devEUI>", "downlink:<devEUI>:<HEX>"
function runCommand(text) {
  const [cmd, eui, arg] = text.trim().split(':');
  const node = nodes.get(eui);
  if (!node) throw new Error('невідомий devEUI');
  if (cmd === 'toggle') setOnline(node, !node.online);
  else if (cmd === 'leak') node.state.leak = !node.state.leak;
  else if (cmd === 'downlink') queueDownlink(node, arg || '');
  else throw new Error('невідома команда');
}

http.createServer((req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(json(body));
  };
  if (req.method === 'GET' && req.url === '/api/stats') {
    const all = stats.totalUplinks + stats.lostUplinks;
    return send(200, {
      ...stats,
      lossPercent: all ? Math.round((stats.lostUplinks / all) * 1000) / 10 : 0,
      onlineDevices: [...nodes.values()].filter((n) => n.online).length,
    });
  }
  if (req.method === 'GET' && req.url === '/api/devices') {
    return send(200, [...nodes.values()].map((n) => ({ ...n.def, sf: n.sf, txPower: n.txPower, fCnt: n.fCnt, online: n.online, lastUplink: n.last || null })));
  }
  if (req.method === 'POST' && req.url === '/api/command') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      try { runCommand(body); send(200, { ok: true }); } catch (e) { send(400, { error: e.message }); }
    });
    return;
  }
  send(404, { error: 'not found' });
}).listen(3000, () => console.log('HTTP API: порт 3000'));
