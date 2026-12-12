import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLighterPack } from '../../src/shared/lighterpack';

const HEADER = 'Item Name,Category,desc,qty,weight,unit,url,price,worn,consumable';
const fixture = readFileSync(new URL('../Fixtures/inventory.csv', import.meta.url), 'utf8');

describe('parseLighterPack', () => {
  it('parses the converted fixture into 60 rows without errors', () => {
    const { rows, errors } = parseLighterPack(fixture);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(60);
  });

  it('reads "Black Diamond Distance Carbon FLZ" into desc of row "Backpack"', () => {
    const [first] = parseLighterPack(fixture).rows;
    expect(first).toMatchObject({ line: 1, name: 'Backpack', category: 'Außen' });
    expect(first!.description).toContain('Black Diamond Distance Carbon FLZ');
  });

  it('converts 1 lb to 45359 cg', () => {
    const { rows } = parseLighterPack(`${HEADER}\nBag,Cat,,1,1,lb,,,,`);
    expect(rows[0]).toMatchObject({ weightCg: 45359, quantity: 1, priceCents: null, worn: false });
  });

  it('treats worn "Worn" as true and "" as false', () => {
    const { rows } = parseLighterPack(`${HEADER}\nA,,,1,1,g,,,Worn,\nB,,,1,1,g,,,,\nC,,,1,1,g,,,0,\nD,,,1,1,g,,,false,`);
    expect(rows.map((r) => r.worn)).toEqual([true, false, false, false]);
  });

  it('reports a missing header', () => {
    const { rows, errors } = parseLighterPack('Item Name,Category\nA,B');
    expect(rows).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/desc/);
  });

  it('handles quoted multiline desc', () => {
    const { rows, errors } = parseLighterPack(`${HEADER}\nA,C,"line one\nline, two",2,5,g,,,,\nB,C,,1,1,g,,,,`);
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ description: 'line one\nline, two', quantity: 2 });
    expect(rows[1]!.line).toBe(2);
  });

  it('matches headers case-insensitively and parses decimals and prices', () => {
    const { rows } = parseLighterPack(
      ` item name ,CATEGORY,DESC,QTY,WEIGHT,UNIT,URL,PRICE,WORN,CONSUMABLE\nA,,,,"12,5",,,"131,90",,`,
    );
    expect(rows[0]).toMatchObject({ weightCg: 1250, priceCents: 13190, quantity: 1 });
  });

  it('reports an unterminated quote as a file-level error without rows', () => {
    const { rows, errors } = parseLighterPack(`${HEADER}\nA,C,"never closed,1,1,g,,,,\nB,C,,1,1,g,,,,`);
    expect(rows).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.line).toBe(0);
  });

  it('excludes a row with too many fields and reports its line', () => {
    const { rows, errors } = parseLighterPack(`${HEADER}\nA,C,,1,1,g,,,,\nB,C,,1,1,g,,,,,extra\nD,C,,1,1,g,,,,`);
    expect(rows.map((r) => r.name)).toEqual(['A', 'D']);
    expect(errors.map((e) => e.line)).toEqual([2]);
  });

  it('excludes rows with errors and drops non-http urls with a warning', () => {
    const { rows, errors } = parseLighterPack(
      `${HEADER}\n,C,,1,1,g,,,,\nA,C,,1,1,stone,,,,\nB,C,,1,x,g,,,,\nOk,C,,1,,g,ftp://x,0,,`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ line: 4, name: 'Ok', weightCg: 0, url: '', priceCents: 0 });
    expect(errors.map((e) => e.line)).toEqual([1, 2, 3, 4]);
  });
});
