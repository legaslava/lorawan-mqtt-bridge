// JavaScript-трансформація openHAB: сирий uplink JSON -> нормалізований JSON
(function (input) {
  var msg = JSON.parse(input);
  var hex = msg.data;

  function uint(offset, len) { return parseInt(hex.substr(offset * 2, len * 2), 16); }
  function int(offset, len) {
    var v = uint(offset, len);
    var max = Math.pow(2, 8 * len);
    return v >= max / 2 ? v - max : v;
  }
  function round(v, d) { var k = Math.pow(10, d); return Math.round(v * k) / k; }

  // Значення за замовчуванням: JSONPath у правилах завжди знаходить поле
  var out = {
    devEUI: msg.devEUI,
    name: msg.deviceInfo.name,
    type: msg.deviceInfo.type,
    room: msg.deviceInfo.room,
    timestamp: new Date(msg.rxTimeMs).toISOString(),
    fCnt: msg.fCnt,
    rssi: msg.rxInfo.rssi,
    snr: msg.rxInfo.snr,
    sf: msg.txInfo.sf,
    dr: msg.txInfo.dr,
    txPower: msg.txInfo.txPower,
    airtimeMs: msg.txInfo.airtimeMs,
    gatewayId: msg.rxInfo.gatewayId,
    lat: msg.deviceInfo.lat,
    lon: msg.deviceInfo.lon
  };

  var sizes = { 1: 5, 2: 9, 3: 7, 4: 6 };
  if (!sizes[msg.fPort] || hex.length !== sizes[msg.fPort] * 2) {
    throw new Error('Невірний fPort або довжина payload');
  }
  out.battery = round(uint(sizes[msg.fPort] - 2, 2) / 1000, 3);

  if (msg.fPort === 1) {
    out.temperature = round(int(0, 2) / 100, 2);
    out.humidity = uint(2, 1) / 2;
  } else if (msg.fPort === 2) {
    out.lat = round(int(0, 3) / 10000, 4);
    out.lon = round(int(3, 3) / 10000, 4);
    out.speed = uint(6, 1);
  } else if (msg.fPort === 3) {
    out.volume = round(uint(0, 4) / 1000, 3);
    out.leak = (uint(4, 1) & 1) === 1 ? 'ON' : 'OFF';
  } else {
    out.moisture = round(uint(0, 2) / 10, 1);
    out.soilTemp = round(int(2, 2) / 10, 1);
  }
  return JSON.stringify(out);
})(input)
