import { describe, expect, it } from 'vitest';
import type { ExternalCategory } from '../marketplaces/marketplace.types.js';
import { rankCategories, searchWords } from './category.rules.js';

const cat = (id: string, name: string, path: string[] = [], leaf = true): ExternalCategory => ({ id, name, path, leaf });

describe('category suggestions', () => {
  it('searches by the meaningful words', () => {
    expect(searchWords('Шкарпетки та носки для чоловіків')).toEqual(['шкарпетки', 'чоловіків', 'носки']);
  });

  it('ignores word order, sections and unrelated categories', () => {
    const found = [
      cat('1', 'Шкарпетки', ['Одяг'], false),
      cat('2', 'Жіночі шкарпетки', ['Одяг']),
      cat('3', 'Чоловічі шкарпетки', ['Одяг']),
      cat('3', 'Чоловічі шкарпетки', ['Одяг']),
      cat('4', 'Чоловічі годинники'),
      cat('5', 'Каструлі'),
    ];
    expect(rankCategories('Шкарпетки чоловічі', found).map((c) => c.id)).toEqual(['3', '2', '4']);
  });

  it('uses the parent section to choose between equal names', () => {
    const found = [cat('1', 'Шкарпетки', ['Дітям']), cat('2', 'Шкарпетки', ['Чоловікам'])];
    expect(rankCategories('Шкарпетки чоловікам', found)[0]!.id).toBe('2');
  });
});
