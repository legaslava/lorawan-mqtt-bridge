'use strict';
// Спрощена модель радіоканалу EU868, BW 125 кГц

const REQUIRED_SNR = { 7: -7.5, 8: -10, 9: -12.5, 10: -15, 11: -17.5, 12: -20 };
const NOISE_FLOOR = -117; // dBm

const round1 = (x) => Math.round(x * 10) / 10;

// Log-distance path loss + випадкові завмирання ±3 дБ
function link(distanceM, txPower, random = Math.random) {
  const pathLoss = 40 + 29 * Math.log10(distanceM);
  const fading = (random() - 0.5) * 6;
  const rssi = txPower - pathLoss + fading;
  const snr = Math.min(10, rssi - NOISE_FLOOR);
  return { rssi: Math.round(rssi), snr: round1(snr) };
}

const isReceived = (snr, sf) => snr >= REQUIRED_SNR[sf];

// EU868: DR0 = SF12 ... DR5 = SF7
const dataRate = (sf) => 12 - sf;

// Час передачі кадру (формула Semtech), мс
function airtimeMs(sf, payloadLen) {
  const tSym = (2 ** sf) / 125;
  const de = sf >= 11 ? 1 : 0;
  const phyLen = payloadLen + 13; // службові байти LoRaWAN
  const n = 8 + Math.max(Math.ceil((8 * phyLen - 4 * sf + 44) / (4 * (sf - 2 * de))) * 5, 0);
  return round1((8 + 4.25 + n) * tSym);
}

module.exports = { REQUIRED_SNR, link, isReceived, dataRate, airtimeMs };
