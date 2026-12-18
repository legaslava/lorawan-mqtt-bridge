'use strict';
const { REQUIRED_SNR } = require('./radio');

const HISTORY = 5;          // у реальних мережах зазвичай 20; 5 — щоб ADR було видно на демо
const INSTALL_MARGIN = 10;  // дБ
const MAX_POWER = 14;
const MIN_POWER = 2;

// Повертає нові { sf, txPower } за історією SNR
function adr(snrHistory, sf, txPower) {
  if (snrHistory.length < HISTORY) return { sf, txPower, changed: false };
  const margin = Math.max(...snrHistory.slice(-HISTORY)) - REQUIRED_SNR[sf] - INSTALL_MARGIN;
  let steps = Math.floor(margin / 3);
  let newSf = sf;
  let power = txPower;

  while (steps > 0 && newSf > 7) { newSf--; steps--; }
  while (steps > 0 && power > MIN_POWER) { power = Math.max(MIN_POWER, power - 3); steps--; }
  while (steps < 0 && power < MAX_POWER) { power = Math.min(MAX_POWER, power + 3); steps++; }
  // Спрощення: імітація ADR backoff (у реальній мережі SF підвищує сам пристрій)
  if (steps < 0 && margin < -5 && newSf < 12) newSf++;

  return { sf: newSf, txPower: power, changed: newSf !== sf || power !== txPower, margin: Math.round(margin * 10) / 10 };
}

module.exports = { adr, HISTORY, MAX_POWER };
