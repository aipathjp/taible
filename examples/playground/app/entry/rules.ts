import type { CellValue } from '@ai-path/tb-core';

export function validQuantity(value: CellValue) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1000;
}

export function teamsFor(key: string | number, item: CellValue) {
  const teams = item === 'card' ? ['加工班', '出荷班'] : item === 'paper-small' || item === 'paper-large'
    ? ['印刷班', '製本班', '出荷班'] : [];
  return teams
    .filter(team => team !== '製本班' || key !== 'Q-304')
    .map(team => ({ label: team, value: team }));
}
