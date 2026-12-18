import { describe, expect, it } from 'vitest';
import { contentIssues, htmlToText } from './content.rules.js';
import { checkVariants } from './variants.rules.js';

describe('htmlToText', () => {
  it('keeps paragraphs and lists, decodes entities', () => {
    expect(htmlToText('<h2>Шкарпетки</h2><p>Бавовна&nbsp;80&#37; &amp; еластан</p><ul><li>теплі</li><li>м&rsquo;які</li></ul>')).toBe('Шкарпетки\n\nБавовна 80% & еластан\n\n• теплі\n• м&rsquo;які');
  });
  it('drops scripts and survives bad input', () => {
    expect(htmlToText('Текст<script>alert(1)</script><img src=x onerror=alert(1)>')).toBe('Текст');
    expect(htmlToText('розмір < 42 і > 39 &#99999999;')).toBe('розмір < 42 і > 39');
    expect(htmlToText('<p>&nbsp;</p>')).toBe('');
    expect(htmlToText(null)).toBe('');
  });
});

describe('contentIssues', () => {
  const good = { titleUk: 'Назва', descriptionUk: 'Опис', keywords: 'а, б', images: ['https://x/1.jpg'] };
  it('applies the rules of each marketplace', () => {
    expect(contentIssues('PROM', good)).toEqual([]);
    expect(contentIssues('PROM', { ...good, titleUk: 'а'.repeat(111) })).toEqual(['TITLE_TOO_LONG']);
    expect(contentIssues('PROM', { ...good, keywords: null })).toEqual(['NO_KEYWORDS']);
    expect(contentIssues('ROZETKA', { ...good, keywords: null })).toEqual([]);
    expect(contentIssues('ROZETKA', { titleUk: null, descriptionUk: '<p></p>', keywords: null, images: Array(16).fill('https://x') })).toEqual(['NO_TITLE_UK', 'NO_DESCRIPTION_UK', 'TOO_MANY_IMAGES']);
  });
});

describe('checkVariants', () => {
  const v = (label: string, size: string) => ({ label, options: { Розмір: size, Зайве: 'x' } });
  it('cleans options and rejects gaps and twins', () => {
    expect(checkVariants(['Розмір'], [v('a', ' 39–42 '), v('b', '43–46')])).toEqual([{ Розмір: '39–42' }, { Розмір: '43–46' }]);
    expect(() => checkVariants(['Розмір'], [v('a', ''), v('b', 'M')])).toThrow('Вкажіть «Розмір» для «a»');
    expect(() => checkVariants(['Розмір'], [v('a', 'M'), v('b', 'm')])).toThrow('однакові ознаки');
    expect(() => checkVariants(['Розмір', 'розмір'], [])).toThrow('повторюються');
  });
});
