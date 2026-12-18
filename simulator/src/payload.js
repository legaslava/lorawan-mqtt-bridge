'use strict';
// Кодування бінарних payload (big-endian), як це робить прошивка пристрою

const rnd = (min, max) => min + Math.random() * (max - min);

function bytes(...fields) { // [значення, кількість байтів]
  return fields.map(([v, n]) => {
    const mod = 2 ** (8 * n);
    const u = ((Math.round(v) % mod) + mod) % mod; // доповняльний код
    return u.toString(16).padStart(n * 2, '0');
  }).join('').toUpperCase();
}

// state зберігає значення між передачами
function encode(device, state) {
  state.battery = Math.max(3000, (state.battery ?? (device.type === 'soil' ? 3320 : 3650)) - rnd(0, 2));
  const bat = [state.battery, 2];
  switch (device.type) {
    case 'environment':
      return bytes([rnd(18, 32) * 100, 2], [rnd(35, 70) * 2, 1], bat);
    case 'gps-tracker':
      state.lat = (state.lat ?? device.lat) + rnd(-0.0005, 0.0005);
      state.lon = (state.lon ?? device.lon) + rnd(-0.0005, 0.0005);
      return bytes([state.lat * 10000, 3], [state.lon * 10000, 3], [rnd(0, 60), 1], bat);
    case 'water-meter':
      state.pulses = (state.pulses ?? 125000) + Math.floor(rnd(0, 15));
      return bytes([state.pulses, 4], [state.leak || Math.random() < 0.05 ? 1 : 0, 1], bat);
    case 'soil':
      return bytes([rnd(15, 60) * 10, 2], [rnd(-2, 22) * 10, 2], bat);
    default:
      throw new Error(`Невідомий тип: ${device.type}`);
  }
}

module.exports = { encode, bytes };
